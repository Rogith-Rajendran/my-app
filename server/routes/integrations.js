import { Router } from 'express';
import { sha256 } from '../security/crypto.js';
import { verifyControllerSignature } from '../services/wifiVerification.js';
import { rateLimit } from '../middleware/rateLimit.js';

const router = Router();

router.post('/wifi/attest', rateLimit({ keyPrefix: 'wifi-attestation', windowMs: 60_000, max: 120 }), async (req, res, next) => {
  const { challengeId, nonce, sessionId, studentId, networkIdentity, timestamp } = req.body ?? {};
  const ts = Number(timestamp);
  if (!req.rawBody || !verifyControllerSignature(req.rawBody, req.get('x-school-signature'))) {
    return res.status(401).json({ success: false, status: 'WIFI_NOT_VERIFIED', reason: 'INVALID_CONTROLLER_SIGNATURE', message: 'Network controller authentication failed.' });
  }
  if (!challengeId || !sessionId || !studentId || typeof nonce !== 'string' || typeof networkIdentity !== 'string' || !Number.isFinite(ts) || Math.abs(Date.now() - ts) > 30_000) {
    return res.status(400).json({ success: false, status: 'WIFI_NOT_VERIFIED', reason: 'INVALID_OR_STALE_ATTESTATION', message: 'The network attestation is incomplete or expired.' });
  }
  try {
    const challenge = await req.pool.query(
      `SELECT dc.id FROM device_challenges dc JOIN registered_devices d ON d.id=dc.device_id
       WHERE dc.id=$1 AND dc.challenge_hash=$2 AND dc.session_id=$3 AND dc.purpose='ATTENDANCE'
        AND d.student_id=$4 AND dc.used_at IS NULL AND dc.expires_at>NOW()
       UNION ALL
       SELECT pc.id FROM presence_challenges pc
       WHERE pc.id=$1 AND pc.nonce_hash=$2 AND pc.session_id=$3 AND pc.student_id=$4 AND pc.status='PENDING' AND pc.expires_at>NOW()`,
      [challengeId, sha256(nonce), sessionId, studentId],
    );
    if (!challenge.rowCount) return res.status(410).json({ success: false, status: 'EXPIRED', reason: 'CHALLENGE_EXPIRED', message: 'The network verification challenge expired.' });
    const { rows } = await req.pool.query(
      `SELECT ss.id AS session_id,c.id AS classroom_id,n.network_identity
       FROM attendance_sessions ss JOIN class_assignments a ON a.id=ss.assignment_id
       JOIN classrooms c ON c.id=a.classroom_id JOIN classroom_networks n ON n.classroom_id=c.id AND n.is_active
       WHERE ss.id=$1 AND ss.status='ACTIVE' AND c.wifi_required=TRUE AND n.network_identity=$2`,
      [sessionId, networkIdentity],
    );
    if (!rows[0]) return res.status(403).json({ success: false, status: 'WIFI_NOT_VERIFIED', reason: 'NETWORK_NOT_REGISTERED_FOR_CLASSROOM', message: 'The network controller did not attest a registered classroom network.' });
    await req.pool.query(
      `INSERT INTO wifi_attestations(challenge_hash,student_id,session_id,network_identity,attested_at)
       VALUES($1,$2,$3,$4,to_timestamp($5/1000.0))`,
      [sha256(nonce), studentId, sessionId, networkIdentity, ts],
    );
    await req.pool.query(
      `INSERT INTO verification_logs(session_id,student_id,status,reason_code,details)
       VALUES($1,$2,'VERIFIED','WIFI_CONTROLLER_ATTESTED',$3)`,
      [sessionId, studentId, JSON.stringify({ source: 'school-controller', networkIdentity })],
    );
    res.json({ success: true, status: 'VERIFIED', reason: 'WIFI_CONTROLLER_ATTESTED', message: 'The school network controller verified the classroom network.' });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ success: false, status: 'DUPLICATE', reason: 'ATTESTATION_REPLAYED', message: 'This network attestation has already been used.' });
    next(error);
  }
});

export default router;
