import { randomToken, sha256 } from '../security/crypto.js';
import { sendQueuedNotifications } from './notifications.js';

async function tickPresence(pool) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const lock = await client.query("SELECT pg_try_advisory_xact_lock(hashtext('attendance-presence-worker')) AS acquired");
    if (!lock.rows[0].acquired) { await client.query('COMMIT'); return; }

    const expired = await client.query(
      `UPDATE presence_challenges SET status='MISSED'
       WHERE status='PENDING' AND expires_at<=NOW() RETURNING id,session_id,student_id`,
    );
    for (const row of expired.rows) {
      await client.query(
        `INSERT INTO verification_logs(session_id,student_id,status,reason_code,details)
         VALUES($1,$2,'REVIEW_REQUIRED','PRESENCE_CHALLENGE_MISSED',$3)`,
        [row.session_id, row.student_id, JSON.stringify({ challengeId: row.id })],
      );
      const misses = await client.query(
        `SELECT count(*)::int AS count FROM presence_challenges
         WHERE session_id=$1 AND student_id=$2 AND status IN ('MISSED','REVIEW')`, [row.session_id, row.student_id],
      );
      if (misses.rows[0].count >= 2) await client.query(
        `UPDATE attendance_records SET status='REVIEW_REQUIRED',updated_at=NOW()
         WHERE session_id=$1 AND student_id=$2 AND status='PRESENT'`, [row.session_id, row.student_id],
      );
    }

    const due = await client.query(
      `SELECT id,assignment_id,challenge_window_minutes,challenge_interval_minutes
       FROM attendance_sessions WHERE status='ACTIVE' AND next_presence_at<=NOW()
       ORDER BY next_presence_at FOR UPDATE SKIP LOCKED LIMIT 20`,
    );
    for (const session of due.rows) {
      const students = await client.query(
        `SELECT ar.student_id FROM attendance_records ar
         WHERE ar.session_id=$1 AND ar.status='PRESENT'
          AND NOT EXISTS (SELECT 1 FROM presence_challenges pc WHERE pc.session_id=$1
            AND pc.student_id=ar.student_id AND pc.status='PENDING' AND pc.expires_at>NOW())`, [session.id],
      );
      for (const student of students.rows) await client.query(
        `INSERT INTO presence_challenges(session_id,student_id,nonce_hash,expires_at)
         VALUES($1,$2,$3,NOW()+($4::text || ' minutes')::interval)`,
        [session.id, student.student_id, sha256(randomToken()), session.challenge_window_minutes],
      );
      await client.query(
        `UPDATE attendance_sessions SET next_presence_at=NOW()+make_interval(secs =>
         (challenge_interval_minutes*(0.5+random())*60)::int) WHERE id=$1`, [session.id],
      );
    }
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}

export function startBackgroundWorkers(pool) {
  const run = () => tickPresence(pool).catch((error) => console.error('Presence worker failed:', error.message));
  const presenceTimer = setInterval(run, 15_000);
  const mailTimer = setInterval(() => sendQueuedNotifications(pool).catch((error) => console.error('Email retry worker failed:', error.message)), 30_000);
  presenceTimer.unref();
  mailTimer.unref();
  void run();
  return () => { clearInterval(presenceTimer); clearInterval(mailTimer); };
}
