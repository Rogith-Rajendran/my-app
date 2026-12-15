import { Router } from 'express';
import QRCode from 'qrcode';
import { randomToken, sha256 } from '../security/crypto.js';
import { audit } from '../services/audit.js';
import { queueAbsenceNotifications, sendQueuedNotifications } from '../services/notifications.js';

const router = Router();

async function ownedSession(pool, sessionId, teacherId, lock = false) {
  const { rows } = await pool.query(
    `SELECT ss.id,ss.status,ss.started_at,ss.closed_at,ss.finalized_at,ss.challenge_interval_minutes,
      ss.challenge_window_minutes,a.label,a.teacher_id,a.classroom_id,c.name AS classroom,
      sub.name AS subject,ss.current_qr_hash,ss.qr_expires_at
     FROM attendance_sessions ss JOIN class_assignments a ON a.id=ss.assignment_id
     JOIN classrooms c ON c.id=a.classroom_id JOIN subjects sub ON sub.id=a.subject_id
     WHERE ss.id=$1 AND a.teacher_id=$2 ${lock ? 'FOR UPDATE OF ss' : ''}`,
    [sessionId, teacherId],
  );
  return rows[0] ?? null;
}

router.get('/assignments', async (req, res, next) => {
  try {
    const { rows } = await req.pool.query(
      `SELECT a.id,a.label,c.name AS classroom,s.code AS subject_code,s.name AS subject,
        count(e.student_id)::int AS student_count FROM class_assignments a
       JOIN classrooms c ON c.id=a.classroom_id JOIN subjects s ON s.id=a.subject_id
       LEFT JOIN class_enrollments e ON e.assignment_id=a.id
       WHERE a.teacher_id=$1 AND a.is_active AND c.is_active AND s.is_active
       GROUP BY a.id,c.name,s.code,s.name ORDER BY a.label`, [req.user.sub],
    );
    res.json({ assignments: rows });
  } catch (error) { next(error); }
});

router.get('/sessions', async (req, res, next) => {
  try {
    const { rows } = await req.pool.query(
      `SELECT ss.id,ss.status,ss.started_at,ss.finalized_at,a.label,c.name AS classroom,s.name AS subject,
        count(ar.id) FILTER(WHERE ar.status='PRESENT')::int AS present,
        count(ar.id) FILTER(WHERE ar.status='ABSENT')::int AS absent,
        count(ar.id) FILTER(WHERE ar.status='REVIEW_REQUIRED')::int AS review
       FROM attendance_sessions ss JOIN class_assignments a ON a.id=ss.assignment_id
       JOIN classrooms c ON c.id=a.classroom_id JOIN subjects s ON s.id=a.subject_id
       LEFT JOIN attendance_records ar ON ar.session_id=ss.id WHERE a.teacher_id=$1
       GROUP BY ss.id,a.label,c.name,s.name ORDER BY ss.started_at DESC LIMIT 100`, [req.user.sub],
    );
    res.json({ sessions: rows });
  } catch (error) { next(error); }
});

router.post('/sessions', async (req, res, next) => {
  const assignmentId = req.body?.assignmentId;
  const interval = Number(req.body?.challengeIntervalMinutes ?? 12);
  const window = Number(req.body?.challengeWindowMinutes ?? 3);
  if (!assignmentId || !Number.isInteger(interval) || interval < 3 || interval > 60 || !Number.isInteger(window) || window < 1 || window > 10) {
    return res.status(400).json({ error: 'Select a class and configure valid presence challenge intervals.' });
  }
  try {
    const assignment = await req.pool.query(
      `SELECT a.id,c.latitude,c.longitude,c.wifi_required,c.bluetooth_required
       FROM class_assignments a JOIN classrooms c ON c.id=a.classroom_id
       WHERE a.id=$1 AND a.teacher_id=$2 AND a.is_active AND c.is_active`, [assignmentId, req.user.sub],
    );
    if (!assignment.rows[0]) return res.status(404).json({ error: 'Assigned class not found.' });
    if (assignment.rows[0].latitude == null || assignment.rows[0].longitude == null) return res.status(400).json({ error: 'The administrator must configure classroom coordinates before attendance can start.' });
    const { rows } = await req.pool.query(
      `INSERT INTO attendance_sessions(assignment_id,teacher_id,challenge_interval_minutes,challenge_window_minutes,
       next_presence_at) VALUES($1,$2,$3,$4,NOW()+make_interval(secs => (random()*CAST($3 AS integer)*60)::int))
       RETURNING id,status,started_at,challenge_interval_minutes,challenge_window_minutes`,
      [assignmentId, req.user.sub, interval, window],
    );
    await audit(req.pool, req.user.sub, 'ATTENDANCE_SESSION_STARTED', 'ATTENDANCE_SESSION', rows[0].id);
    res.status(201).json({ session: rows[0] });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'An active attendance session already exists for this class.' });
    next(error);
  }
});

router.post('/sessions/:sessionId/qr', async (req, res, next) => {
  const client = await req.pool.connect();
  try {
    await client.query('BEGIN');
    const session = await ownedSession(client, req.params.sessionId, req.user.sub, true);
    if (!session) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Attendance session not found.' }); }
    if (session.status !== 'ACTIVE') { await client.query('ROLLBACK'); return res.status(409).json({ error: 'This attendance session is no longer active.' }); }
    const token = randomToken(32);
    const tokenHash = sha256(token);
    const expiresAt = new Date(Date.now() + 30_000);
    const qrData = JSON.stringify({ v: 1, sessionId: session.id, token });
    const qrCode = await QRCode.toDataURL(qrData, { errorCorrectionLevel: 'M', margin: 2, width: 300 });
    await client.query('UPDATE attendance_sessions SET current_qr_hash=$1,qr_expires_at=$2 WHERE id=$3 AND status=\'ACTIVE\'', [tokenHash, expiresAt, session.id]);
    await client.query('INSERT INTO qr_tokens(token_hash,session_id,expires_at) VALUES($1,$2,$3)', [tokenHash, session.id, expiresAt]);
    await audit(client, req.user.sub, 'QR_TOKEN_ROTATED', 'ATTENDANCE_SESSION', session.id);
    await client.query('COMMIT');
    res.json({ qrCode, qrData, expiresAt: expiresAt.toISOString(), refreshAfterSeconds: 25 });
  } catch (error) { await client.query('ROLLBACK'); next(error); }
  finally { client.release(); }
});

router.get('/sessions/:sessionId', async (req, res, next) => {
  try {
    const session = await ownedSession(req.pool, req.params.sessionId, req.user.sub);
    if (!session) return res.status(404).json({ error: 'Attendance session not found.' });
    const [records, logs, challenges, notifications] = await Promise.all([
      req.pool.query(
        `SELECT s.id,s.register_number,s.name,COALESCE(ar.status,'ABSENT') AS status,ar.verified_at,ar.correction_reason
         FROM class_enrollments e JOIN attendance_sessions ss ON ss.assignment_id=e.assignment_id
         JOIN students s ON s.id=e.student_id LEFT JOIN attendance_records ar ON ar.session_id=ss.id AND ar.student_id=s.id
         WHERE ss.id=$1 AND s.is_active ORDER BY s.name`, [session.id],
      ),
      req.pool.query('SELECT id,student_id,status,reason_code,details,created_at FROM verification_logs WHERE session_id=$1 ORDER BY created_at DESC LIMIT 100', [session.id]),
      req.pool.query('SELECT status,count(*)::int AS count FROM presence_challenges WHERE session_id=$1 GROUP BY status', [session.id]),
      req.pool.query('SELECT status,count(*)::int AS count FROM email_notifications WHERE session_id=$1 GROUP BY status', [session.id]),
    ]);
    res.json({ session, records: records.rows, attempts: logs.rows, challenges: challenges.rows, notifications: notifications.rows });
  } catch (error) { next(error); }
});

router.post('/sessions/:sessionId/close', async (req, res, next) => {
  const client = await req.pool.connect();
  try {
    await client.query('BEGIN');
    const session = await ownedSession(client, req.params.sessionId, req.user.sub, true);
    if (!session) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Attendance session not found.' }); }
    if (session.status !== 'ACTIVE') { await client.query('ROLLBACK'); return res.status(409).json({ error: 'This session has already been closed.' }); }
    await client.query("UPDATE attendance_sessions SET status='REVIEW',closed_at=NOW() WHERE id=$1", [session.id]);
    await client.query(
      `INSERT INTO attendance_records(session_id,student_id,status)
       SELECT $1,e.student_id,'ABSENT' FROM class_enrollments e JOIN students s ON s.id=e.student_id AND s.is_active
       WHERE e.assignment_id=(SELECT assignment_id FROM attendance_sessions WHERE id=$1)
       ON CONFLICT(session_id,student_id) DO NOTHING`, [session.id],
    );
    await audit(client, req.user.sub, 'ATTENDANCE_SESSION_CLOSED', 'ATTENDANCE_SESSION', session.id);
    await client.query('COMMIT');
    res.json({ status: 'REVIEW', message: 'Session closed. Review uncertain attempts and correct records before finalizing.' });
  } catch (error) { await client.query('ROLLBACK'); next(error); }
  finally { client.release(); }
});

router.patch('/sessions/:sessionId/records/:studentId', async (req, res, next) => {
  const status = String(req.body?.status ?? '').toUpperCase();
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (!['PRESENT','ABSENT'].includes(status) || reason.length < 4 || reason.length > 500) return res.status(400).json({ error: 'Choose Present or Absent and provide a correction reason.' });
  const client = await req.pool.connect();
  try {
    await client.query('BEGIN');
    const session = await ownedSession(client, req.params.sessionId, req.user.sub, true);
    if (!session) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Attendance session not found.' }); }
    if (session.status !== 'REVIEW') { await client.query('ROLLBACK'); return res.status(409).json({ error: 'Close the session before reviewing records.' }); }
    const result = await client.query(
      `UPDATE attendance_records SET status=$1,corrected_by=$2,correction_reason=$3,updated_at=NOW()
       WHERE session_id=$4 AND student_id=$5 RETURNING id,status`,
      [status, req.user.sub, reason, session.id, req.params.studentId],
    );
    if (!result.rows[0]) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Student record for this session not found.' }); }
    await audit(client, req.user.sub, 'ATTENDANCE_CORRECTED', 'ATTENDANCE_RECORD', result.rows[0].id, { status, reason });
    await client.query('COMMIT');
    res.json({ record: result.rows[0] });
  } catch (error) { await client.query('ROLLBACK'); next(error); }
  finally { client.release(); }
});

router.post('/sessions/:sessionId/finalize', async (req, res, next) => {
  const client = await req.pool.connect();
  try {
    await client.query('BEGIN');
    const session = await ownedSession(client, req.params.sessionId, req.user.sub, true);
    if (!session) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Attendance session not found.' }); }
    if (session.status !== 'REVIEW') { await client.query('ROLLBACK'); return res.status(409).json({ error: 'Close the session before finalizing attendance.' }); }
    const unresolved = await client.query("SELECT count(*)::int AS count FROM attendance_records WHERE session_id=$1 AND status='REVIEW_REQUIRED'", [session.id]);
    if (unresolved.rows[0].count) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'Resolve every record requiring teacher review before finalization.' }); }
    await client.query("UPDATE attendance_sessions SET status='FINALIZED',finalized_at=NOW() WHERE id=$1", [session.id]);
    await queueAbsenceNotifications(client, session.id);
    await audit(client, req.user.sub, 'ATTENDANCE_FINALIZED', 'ATTENDANCE_SESSION', session.id);
    await client.query('COMMIT');
    sendQueuedNotifications(req.pool).catch((error) => console.error('Notification delivery worker failed:', error.message));
    res.json({ status: 'FINALIZED', message: 'Attendance finalized. Absence emails are queued; delivery requires SMTP configuration.' });
  } catch (error) { await client.query('ROLLBACK'); next(error); }
  finally { client.release(); }
});

router.get('/sessions/:sessionId/notifications', async (req, res, next) => {
  try {
    const session = await ownedSession(req.pool, req.params.sessionId, req.user.sub);
    if (!session) return res.status(404).json({ error: 'Attendance session not found.' });
    const { rows } = await req.pool.query(
      `SELECT recipient_type,status,count(*)::int AS count FROM email_notifications WHERE session_id=$1 GROUP BY recipient_type,status`, [session.id],
    );
    res.json({ notifications: rows, smtpConfigured: Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS && process.env.MAIL_FROM) });
  } catch (error) { next(error); }
});

export default router;
