import nodemailer from 'nodemailer';

let transport;
function getTransport() {
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS || !process.env.MAIL_FROM) return null;
  if (!transport) {
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: String(process.env.SMTP_SECURE).toLowerCase() === 'true',
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      connectionTimeout: 10_000,
      socketTimeout: 15_000,
    });
  }
  return transport;
}

export async function queueAbsenceNotifications(client, sessionId) {
  const { rows } = await client.query(
    `SELECT s.id,s.name,s.email,s.parent_email,sub.name AS subject,a.label,c.name AS classroom,ss.started_at
     FROM attendance_records ar JOIN students s ON s.id=ar.student_id
     JOIN attendance_sessions ss ON ss.id=ar.session_id JOIN class_assignments a ON a.id=ss.assignment_id
     JOIN subjects sub ON sub.id=a.subject_id JOIN classrooms c ON c.id=a.classroom_id
     WHERE ar.session_id=$1 AND ar.status='ABSENT'`, [sessionId],
  );
  for (const student of rows) {
    for (const [recipientType, email] of [['STUDENT', student.email], ['PARENT', student.parent_email]]) {
      const address = typeof email === 'string' && email.trim() ? email.trim() : `missing-${recipientType.toLowerCase()}@invalid.local`;
      const missing = address.endsWith('@invalid.local');
      await client.query(
        `INSERT INTO email_notifications(session_id,student_id,recipient_email,recipient_type,status,last_error)
         VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(session_id,student_id,recipient_email) DO NOTHING`,
        [sessionId, student.id, address, recipientType, missing ? 'FAILED' : 'PENDING', missing ? `No ${recipientType.toLowerCase()} email address on file.` : null],
      );
    }
  }
}

export async function sendQueuedNotifications(pool, limit = 10) {
  const mailer = getTransport();
  if (!mailer) return { sent: 0, pending: true };
  const client = await pool.connect();
  let claimed;
  try {
    await client.query('BEGIN');
    await client.query(`UPDATE email_notifications SET status='PENDING',updated_at=NOW()
      WHERE status='SENDING' AND updated_at < NOW()-INTERVAL '10 minutes'`);
    const { rows } = await client.query(
      `SELECT id,recipient_email,recipient_type,student_id,session_id,attempts
       FROM email_notifications WHERE status='PENDING' AND next_attempt_at<=NOW() AND attempts<5
       ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT $1`, [limit],
    );
    claimed = rows;
    if (rows.length) await client.query(
      `UPDATE email_notifications SET status='SENDING',attempts=attempts+1,updated_at=NOW()
       WHERE id=ANY($1::uuid[])`, [rows.map((row) => row.id)],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }

  let sent = 0;
  for (const notification of claimed ?? []) {
    const attempt = Number(notification.attempts) + 1;
    try {
      const { rows } = await pool.query(
        `SELECT s.name,sub.name AS subject,a.label,ss.started_at FROM students s
         JOIN attendance_records ar ON ar.student_id=s.id JOIN attendance_sessions ss ON ss.id=ar.session_id
         JOIN class_assignments a ON a.id=ss.assignment_id JOIN subjects sub ON sub.id=a.subject_id
         WHERE s.id=$1 AND ss.id=$2`, [notification.student_id, notification.session_id],
      );
      const info = rows[0];
      if (!info) throw new Error('Finalized attendance details were not found.');
      const date = new Intl.DateTimeFormat('en', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(info.started_at));
      const contact = process.env.INSTITUTION_CONTACT || 'Please contact your institution.';
      const text = `Attendance Alert – Student Absent\n\nStudent: ${info.name}\nClass: ${info.label}\nSubject: ${info.subject}\nDate: ${date}\nStatus: Absent\n\n${contact}`;
      await mailer.sendMail({
        from: process.env.MAIL_FROM,
        to: notification.recipient_email,
        subject: 'Attendance Alert – Student Absent',
        text,
      });
      await pool.query("UPDATE email_notifications SET status='SENT',sent_at=NOW(),last_error=NULL,updated_at=NOW() WHERE id=$1", [notification.id]);
      sent += 1;
    } catch (error) {
      const failed = attempt >= 5;
      const delayMinutes = Math.min(60, 2 ** attempt);
      await pool.query(
        `UPDATE email_notifications SET status=$2,last_error=$3,
         next_attempt_at=NOW()+($4::text || ' minutes')::interval,updated_at=NOW() WHERE id=$1`,
        [notification.id, failed ? 'FAILED' : 'PENDING', String(error.message).slice(0, 500), delayMinutes],
      );
    }
  }
  return { sent, pending: false };
}
