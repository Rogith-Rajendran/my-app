import { createPublicKey } from 'node:crypto';
import { Router } from 'express';
import { randomToken, sha256 } from '../security/crypto.js';
import { audit } from '../services/audit.js';
import { evaluateAttendanceEvidence } from '../services/attendanceVerification.js';
import { verifyDeviceSignature } from '../services/deviceVerification.js';
import { hasWifiAttestation } from '../services/wifiVerification.js';
import { verifyBeaconAssertion } from '../services/beaconVerification.js';

const router = Router();
const attendanceMessage = (challengeId, nonce, token) => `attendance-v1|${challengeId}|${nonce}|${token}`;

async function logAttempt(pool, { sessionId = null, studentId = null, userId = null, status, reason, details = {} }) {
  await pool.query(
    'INSERT INTO verification_logs(session_id,student_id,user_id,status,reason_code,details) VALUES($1,$2,$3,$4,$5,$6)',
    [sessionId, studentId, userId, status, reason, JSON.stringify(details)],
  );
}

function result(res, status, reason, message, extra = {}, httpStatus = 200) {
  return res.status(httpStatus).json({ success: status === 'VERIFIED', status, reason, message, ...extra });
}

router.get('/device', async (req, res, next) => {
  try {
    const { rows } = await req.pool.query(
      "SELECT id,device_label,status,registered_at FROM registered_devices WHERE student_id=$1 AND status='ACTIVE'", [req.user.studentId],
    );
    res.json({ device: rows[0] ?? null });
  } catch (error) { next(error); }
});

router.post('/device/register', async (req, res, next) => {
  const publicKey = req.body?.publicKey;
  if (!req.user.studentId) return res.status(403).json({ error: 'This account is not linked to a student record.' });
  try {
    if (!publicKey || publicKey.kty !== 'EC' || publicKey.crv !== 'P-256' || publicKey.d) throw new Error('invalid public key');
    createPublicKey({ key: publicKey, format: 'jwk' });
  } catch { return res.status(400).json({ error: 'A valid P-256 public device key is required.' }); }
  try {
    const { rows } = await req.pool.query(
      `INSERT INTO registered_devices(student_id,public_key,device_label) VALUES($1,$2,$3)
       RETURNING id,device_label,status,registered_at`,
      [req.user.studentId, JSON.stringify(publicKey), String(req.body?.deviceLabel || 'Personal device').slice(0, 100)],
    );
    await audit(req.pool, req.user.sub, 'DEVICE_REGISTERED', 'REGISTERED_DEVICE', rows[0].id);
    res.status(201).json({ device: rows[0] });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'This student already has an active device. Ask an administrator to approve a replacement.' });
    next(error);
  }
});

router.post('/attendance/challenge', async (req, res, next) => {
  const { sessionId, token } = req.body ?? {};
  if (!req.user.studentId || typeof token !== 'string' || !sessionId) return result(res, 'REJECTED', 'INVALID_REQUEST', 'The attendance code is incomplete.', {}, 400);
  try {
    const { rows } = await req.pool.query(
      `SELECT ss.id,ss.status,ss.current_qr_hash,ss.qr_expires_at,q.expires_at AS token_expires,
        a.classroom_id,e.student_id,d.id AS device_id
       FROM attendance_sessions ss JOIN qr_tokens q ON q.session_id=ss.id
       JOIN class_assignments a ON a.id=ss.assignment_id
       JOIN class_enrollments e ON e.assignment_id=a.id AND e.student_id=$3
       LEFT JOIN registered_devices d ON d.student_id=e.student_id AND d.status='ACTIVE'
       WHERE ss.id=$1 AND q.token_hash=$2`, [sessionId, sha256(token), req.user.studentId],
    );
    const session = rows[0];
    if (!session) return result(res, 'REJECTED', 'INVALID_QR', 'This code is not valid for your class.', {}, 400);
    if (session.status !== 'ACTIVE') return result(res, 'EXPIRED', 'SESSION_CLOSED', 'This attendance session is closed.', {}, 410);
    if (!session.device_id) return result(res, 'DEVICE_NOT_REGISTERED', 'DEVICE_NOT_REGISTERED', 'Register your personal device before marking attendance.', {}, 403);
    if (session.current_qr_hash !== sha256(token) || new Date(session.token_expires).getTime() <= Date.now() || new Date(session.qr_expires_at).getTime() <= Date.now()) {
      await logAttempt(req.pool, { sessionId, studentId: req.user.studentId, userId: req.user.sub, status: 'EXPIRED', reason: 'QR_EXPIRED' });
      return result(res, 'EXPIRED', 'QR_EXPIRED', 'This QR code has expired. Scan the current classroom code.', {}, 410);
    }
    const duplicate = await req.pool.query('SELECT 1 FROM attendance_records WHERE session_id=$1 AND student_id=$2', [sessionId, req.user.studentId]);
    if (duplicate.rowCount) {
      await logAttempt(req.pool, { sessionId, studentId: req.user.studentId, userId: req.user.sub, status: 'DUPLICATE', reason: 'DUPLICATE_ATTENDANCE' });
      return result(res, 'DUPLICATE', 'DUPLICATE_ATTENDANCE', 'Your attendance has already been recorded for this session.', {}, 409);
    }
    const nonce = randomToken(32);
    const expiresAt = new Date(Math.min(Date.now() + 30_000, new Date(session.token_expires).getTime()));
    const { rows: challengeRows } = await req.pool.query(
      `INSERT INTO device_challenges(user_id,device_id,purpose,challenge_hash,session_id,qr_token_hash,expires_at)
       VALUES($1,$2,'ATTENDANCE',$3,$4,$5,$6) RETURNING id`,
      [req.user.sub, session.device_id, sha256(nonce), sessionId, sha256(token), expiresAt],
    );
    res.json({ challengeId: challengeRows[0].id, nonce, expiresAt: expiresAt.toISOString() });
  } catch (error) { next(error); }
});

router.post('/attendance/submit', async (req, res, next) => {
  const { challengeId, nonce, token, signature, location, beaconAssertion } = req.body ?? {};
  if (!req.user.studentId || !challengeId || typeof nonce !== 'string' || typeof token !== 'string' || typeof signature !== 'string') {
    return result(res, 'REJECTED', 'INVALID_REQUEST', 'The signed attendance request is incomplete.', {}, 400);
  }
  const client = await req.pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT dc.id AS challenge_id,dc.expires_at AS challenge_expires,dc.used_at,dc.challenge_hash,dc.qr_token_hash,
       d.public_key,ss.id AS session_id,ss.status AS session_status,ss.current_qr_hash,ss.qr_expires_at,
       q.expires_at AS token_expires,a.classroom_id,c.latitude,c.longitude,c.radius_meters,c.max_gps_accuracy_meters,
       c.wifi_required,c.bluetooth_required,c.beacon_id,c.beacon_public_key,e.student_id
       FROM device_challenges dc JOIN registered_devices d ON d.id=dc.device_id AND d.status='ACTIVE'
       JOIN attendance_sessions ss ON ss.id=dc.session_id JOIN qr_tokens q ON q.token_hash=dc.qr_token_hash
       JOIN class_assignments a ON a.id=ss.assignment_id JOIN classrooms c ON c.id=a.classroom_id
       JOIN class_enrollments e ON e.assignment_id=a.id AND e.student_id=$3
       WHERE dc.id=$1 AND dc.qr_token_hash=$2 AND dc.user_id=$4 AND dc.purpose='ATTENDANCE' AND d.student_id=$3 FOR UPDATE OF dc,ss,q`,
      [challengeId, sha256(token), req.user.studentId, req.user.sub],
    );
    const info = rows[0];
    if (!info || info.challenge_hash !== sha256(nonce) || info.qr_token_hash !== sha256(token)) {
      await client.query('ROLLBACK');
      await logAttempt(req.pool, { studentId: req.user.studentId, userId: req.user.sub, status: 'REJECTED', reason: 'INVALID_DEVICE_CHALLENGE' });
      return result(res, 'REJECTED', 'INVALID_DEVICE_CHALLENGE', 'The device challenge is invalid. Scan the current code again.', {}, 400);
    }
    if (info.used_at) {
      await client.query('ROLLBACK');
      await logAttempt(req.pool, { sessionId: info.session_id, studentId: req.user.studentId, userId: req.user.sub, status: 'REJECTED', reason: 'REPLAY_DETECTED' });
      return result(res, 'REJECTED', 'REPLAY_DETECTED', 'This verification request has already been used.', {}, 409);
    }
    if (new Date(info.challenge_expires).getTime() <= Date.now() || new Date(info.token_expires).getTime() <= Date.now()
      || new Date(info.qr_expires_at).getTime() <= Date.now() || info.current_qr_hash !== sha256(token) || info.session_status !== 'ACTIVE') {
      await client.query("UPDATE device_challenges SET used_at=NOW() WHERE id=$1", [challengeId]);
      await client.query('COMMIT');
      await logAttempt(req.pool, { sessionId: info.session_id, studentId: req.user.studentId, userId: req.user.sub, status: 'EXPIRED', reason: 'QR_OR_CHALLENGE_EXPIRED' });
      return result(res, 'EXPIRED', 'QR_OR_CHALLENGE_EXPIRED', 'The QR code or verification challenge expired. Scan the latest code.', {}, 410);
    }
    const message = `attendance-v1|${challengeId}|${nonce}|${token}`;
    if (!verifyDeviceSignature(info.public_key, message, signature)) {
      await client.query("UPDATE device_challenges SET used_at=NOW() WHERE id=$1", [challengeId]);
      await client.query('COMMIT');
      await logAttempt(req.pool, { sessionId: info.session_id, studentId: req.user.studentId, userId: req.user.sub, status: 'REJECTED', reason: 'DEVICE_SIGNATURE_INVALID' });
      return result(res, 'REJECTED', 'DEVICE_SIGNATURE_INVALID', 'This device could not be authenticated.', {}, 403);
    }
    const duplicate = await client.query('SELECT id FROM attendance_records WHERE session_id=$1 AND student_id=$2 FOR UPDATE', [info.session_id, req.user.studentId]);
    if (duplicate.rowCount) {
      await client.query("UPDATE device_challenges SET used_at=NOW() WHERE id=$1", [challengeId]);
      await client.query('COMMIT');
      await logAttempt(req.pool, { sessionId: info.session_id, studentId: req.user.studentId, userId: req.user.sub, status: 'DUPLICATE', reason: 'DUPLICATE_ATTENDANCE' });
      return result(res, 'DUPLICATE', 'DUPLICATE_ATTENDANCE', 'Your attendance has already been recorded for this session.', {}, 409);
    }

    const duplicateAgain = await client.query('SELECT 1 FROM attendance_records WHERE session_id=$1 AND student_id=$2', [info.session_id, req.user.studentId]);
    const wifiOk = !info.wifi_required || await hasWifiAttestation(req.pool, nonce, req.user.studentId, info.session_id);
    const bluetoothOk = !info.bluetooth_required || Boolean(info.beacon_id && info.beacon_public_key && beaconAssertion?.beaconId === info.beacon_id
      && verifyBeaconAssertion(info.beacon_public_key, beaconAssertion, nonce, info.session_id, req.user.studentId));
    const evaluation = evaluateAttendanceEvidence({ location, classroom: info, wifiOk, bluetoothOk, duplicate: duplicateAgain.rowCount > 0 });
    const finalStatus = evaluation.status;
    const reason = evaluation.reason;
    const evidence = evaluation.checks;
    await client.query("UPDATE device_challenges SET used_at=NOW() WHERE id=$1", [challengeId]);
    if (evaluation.recordStatus) {
      await client.query(
        `INSERT INTO attendance_records(session_id,student_id,status,verified_at,evidence)
         VALUES($1,$2,$3,$4,$5)`,
        [info.session_id, req.user.studentId, evaluation.recordStatus, evaluation.recordStatus === 'PRESENT' ? new Date() : null, JSON.stringify(evidence)],
      );
    }
    await client.query(
      `INSERT INTO verification_logs(session_id,student_id,user_id,status,reason_code,details)
       VALUES($1,$2,$3,$4,$5,$6)`,
      [info.session_id, req.user.studentId, req.user.sub, finalStatus, reason, JSON.stringify(evidence)],
    );
    await client.query('COMMIT');
    const messages = {
      VERIFIED: 'Your attendance has been verified.',
      REJECTED: 'You are outside the permitted classroom area.',
      LOCATION_UNAVAILABLE: 'Location could not be verified. Enable location permission and ask your teacher for review.',
      WIFI_NOT_VERIFIED: 'The school network controller could not verify this classroom. Your teacher can review the attempt.',
      BLUETOOTH_NOT_VERIFIED: 'The classroom beacon could not verify this device. Your teacher can review the attempt.',
      REVIEW_REQUIRED: reason === 'PROXIMITY_INTEGRATION_NOT_CONFIGURED'
        ? 'Classroom proximity verification is not configured yet. Your teacher must review this attempt.'
        : 'Verification needs teacher review.',
    };
    return result(res, finalStatus, reason, messages[finalStatus] || 'Attendance verification needs review.', { checks: evidence });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23505') return result(res, 'DUPLICATE', 'DUPLICATE_ATTENDANCE', 'Your attendance has already been recorded for this session.', {}, 409);
    next(error);
  } finally { client.release(); }
});

router.get('/history', async (req, res, next) => {
  if (!req.user.studentId) return res.status(403).json({ error: 'This account is not linked to a student record.' });
  try {
    const { rows } = await req.pool.query(
      `SELECT ss.id AS session_id,ss.started_at,ss.finalized_at,ar.status,sub.code AS subject_code,sub.name AS subject,
       a.label,c.name AS classroom FROM attendance_records ar JOIN attendance_sessions ss ON ss.id=ar.session_id
       JOIN class_assignments a ON a.id=ss.assignment_id JOIN subjects sub ON sub.id=a.subject_id
       JOIN classrooms c ON c.id=a.classroom_id WHERE ar.student_id=$1 ORDER BY ss.started_at DESC LIMIT 200`, [req.user.studentId],
    );
    const finalized = rows.filter((row) => row.finalized_at);
    const present = finalized.filter((row) => row.status === 'PRESENT').length;
    res.json({ records: rows, attendancePercentage: finalized.length ? Math.round(present / finalized.length * 100) : 0 });
  } catch (error) { next(error); }
});

router.get('/presence/pending', async (req, res, next) => {
  if (!req.user.studentId) return res.status(403).json({ error: 'This account is not linked to a student record.' });
  try {
    const { rows } = await req.pool.query(
      `SELECT pc.id,pc.session_id,pc.issued_at,pc.expires_at,a.label,sub.name AS subject,c.name AS classroom
       FROM presence_challenges pc JOIN attendance_sessions ss ON ss.id=pc.session_id
       JOIN class_assignments a ON a.id=ss.assignment_id JOIN subjects sub ON sub.id=a.subject_id
       JOIN classrooms c ON c.id=a.classroom_id
       WHERE pc.student_id=$1 AND pc.status='PENDING' AND pc.expires_at>NOW() ORDER BY pc.issued_at`, [req.user.studentId],
    );
    res.json({ challenges: rows });
  } catch (error) { next(error); }
});

router.post('/presence/:challengeId/challenge', async (req, res, next) => {
  if (!req.user.studentId) return res.status(403).json({ error: 'This account is not linked to a student record.' });
  const nonce = randomToken(32);
  try {
    const { rows } = await req.pool.query(
      `UPDATE presence_challenges SET nonce_hash=$1
       WHERE id=$2 AND student_id=$3 AND status='PENDING' AND expires_at>NOW()
       RETURNING id,session_id,expires_at`, [sha256(nonce), req.params.challengeId, req.user.studentId],
    );
    if (!rows[0]) return result(res, 'EXPIRED', 'PRESENCE_CHALLENGE_EXPIRED', 'This presence request has expired.', {}, 410);
    res.json({ challengeId: rows[0].id, sessionId: rows[0].session_id, nonce, expiresAt: rows[0].expires_at });
  } catch (error) { next(error); }
});

router.post('/presence/:challengeId/complete', async (req, res, next) => {
  if (!req.user.studentId) return res.status(403).json({ error: 'This account is not linked to a student record.' });
  const { nonce, signature, location, beaconAssertion } = req.body ?? {};
  if (typeof nonce !== 'string' || typeof signature !== 'string') return result(res, 'REJECTED', 'INVALID_REQUEST', 'The signed presence response is incomplete.', {}, 400);
  const client = await req.pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT pc.id,pc.session_id,pc.nonce_hash,pc.expires_at,pc.status,ss.status AS session_status,
       d.public_key,c.latitude,c.longitude,c.radius_meters,c.max_gps_accuracy_meters,c.wifi_required,
       c.bluetooth_required,c.beacon_id,c.beacon_public_key
       FROM presence_challenges pc JOIN attendance_sessions ss ON ss.id=pc.session_id
       JOIN class_assignments a ON a.id=ss.assignment_id JOIN classrooms c ON c.id=a.classroom_id
       JOIN registered_devices d ON d.student_id=pc.student_id AND d.status='ACTIVE'
       WHERE pc.id=$1 AND pc.student_id=$2 FOR UPDATE OF pc`, [req.params.challengeId, req.user.studentId],
    );
    const challenge = rows[0];
    if (!challenge || challenge.status !== 'PENDING' || challenge.session_status !== 'ACTIVE'
      || challenge.nonce_hash !== sha256(nonce) || new Date(challenge.expires_at).getTime() <= Date.now()) {
      await client.query('ROLLBACK');
      return result(res, 'EXPIRED', 'PRESENCE_CHALLENGE_EXPIRED', 'This presence request is invalid or expired.', {}, 410);
    }
    const signed = `presence-v1|${challenge.id}|${nonce}`;
    if (!verifyDeviceSignature(challenge.public_key, signed, signature)) {
      await client.query("UPDATE presence_challenges SET status='REVIEW',completed_at=NOW() WHERE id=$1", [challenge.id]);
      await client.query('COMMIT');
      await logAttempt(req.pool, { sessionId: challenge.session_id, studentId: req.user.studentId, userId: req.user.sub, status: 'REVIEW_REQUIRED', reason: 'PRESENCE_DEVICE_SIGNATURE_INVALID' });
      return result(res, 'REVIEW_REQUIRED', 'DEVICE_SIGNATURE_INVALID', 'Your device could not be verified. Your teacher will review this attempt.');
    }
    const classroom = challenge;
    const wifiOk = !challenge.wifi_required || await hasWifiAttestation(req.pool, nonce, req.user.studentId, challenge.session_id);
    const bluetoothOk = !challenge.bluetooth_required || Boolean(challenge.beacon_id && challenge.beacon_public_key
      && beaconAssertion?.beaconId === challenge.beacon_id
      && verifyBeaconAssertion(challenge.beacon_public_key, beaconAssertion, nonce, challenge.session_id, req.user.studentId));
    const evaluation = evaluateAttendanceEvidence({ location, classroom, wifiOk, bluetoothOk });
    const verified = evaluation.status === 'VERIFIED';
    const status = verified ? 'COMPLETED' : 'REVIEW';
    const reason = verified ? 'PRESENCE_VERIFIED' : evaluation.reason;
    await client.query('UPDATE presence_challenges SET status=$1,completed_at=NOW() WHERE id=$2', [status, challenge.id]);
    if (!verified) await client.query(
      `UPDATE attendance_records SET status='REVIEW_REQUIRED',updated_at=NOW()
       WHERE session_id=$1 AND student_id=$2 AND status='PRESENT'`, [challenge.session_id, req.user.studentId],
    );
    await client.query(
      `INSERT INTO verification_logs(session_id,student_id,user_id,status,reason_code,details)
       VALUES($1,$2,$3,$4,$5,$6)`,
      [challenge.session_id, req.user.studentId, req.user.sub, verified ? 'VERIFIED' : 'REVIEW_REQUIRED', reason,
        JSON.stringify(evaluation.checks)],
    );
    await client.query('COMMIT');
    res.json({ success: verified, status: verified ? 'VERIFIED' : 'REVIEW_REQUIRED', reason,
      message: verified ? 'Your continued presence was verified.' : 'Presence could not be fully confirmed. Your teacher will review this attempt.' });
  } catch (error) { await client.query('ROLLBACK'); next(error); }
  finally { client.release(); }
});

export default router;
