import 'dotenv/config';
import pg from 'pg';
import { randomUUID, generateKeyPairSync, sign, createHash } from 'node:crypto';
import { hashPassword } from '../security/crypto.js';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const tag = randomUUID().replaceAll('-', '').slice(0, 10);
const password = `QA-${randomUUID()}-Secure!`;
const emails = [`qa-admin-${tag}@local.invalid`, `qa-teacher-${tag}@local.invalid`, `qa-student-${tag}@local.invalid`];
const ids = { users: [], students: [], rooms: [], subjects: [], assignments: [], sessions: [], devices: [] };
const summary = {};
const rosterRows = await pool.query('SELECT id,register_number,name,department,year,attendance,created_at FROM students ORDER BY id');
const originalRosterHash = createHash('sha256').update(JSON.stringify(rosterRows.rows)).digest('hex');

async function api(path, { method = 'GET', body, cookie } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  const response = await fetch(`http://127.0.0.1:${process.env.PORT || 3001}${path}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  return { status: response.status, data, cookie: response.headers.get('set-cookie')?.split(';')[0] };
}

function expect(label, actual, expected) {
  summary[label] = actual === expected ? `PASS (${actual})` : `FAIL (${label}: expected ${expected}, got ${actual})`;
  if (actual !== expected) throw new Error(summary[label]);
}

try {
  expect('existing five-row roster', rosterRows.rowCount, 5);
  const client = await pool.connect();
  let adminId;
  try {
    const { rows } = await client.query(
      `INSERT INTO users(email,name,password_hash,role) VALUES($1,'QA administrator',$2,'ADMIN') RETURNING id`,
      [emails[0], await hashPassword(password)],
    );
    adminId = rows[0].id;
    ids.users.push(adminId);
  } finally { client.release(); }

  const adminLogin = await api('/api/auth/login', { method: 'POST', body: { email: emails[0], password } });
  expect('admin login', adminLogin.status, 200);
  const admin = adminLogin.cookie;
  expect('unauthenticated roster protection', (await api('/api/students')).status, 401);

  const student = await api('/api/students', { method: 'POST', cookie: admin, body: {
    registerNumber: `SMOKE-${tag}`, name: 'Temporary QA Student', department: 'QA', year: '2nd Year', email: emails[2],
  } });
  expect('student creation API', student.status, 201);
  const studentId = student.data.id; ids.students.push(studentId);
  const teacher = await api('/api/admin/users', { method: 'POST', cookie: admin, body: { email: emails[1], name: 'QA Teacher', password, role: 'TEACHER' } });
  expect('teacher account API', teacher.status, 201); ids.users.push(teacher.data.user.id);
  const studentAccount = await api('/api/admin/users', { method: 'POST', cookie: admin, body: { email: emails[2], name: 'QA Student', password, role: 'STUDENT', studentId } });
  expect('student account API', studentAccount.status, 201); ids.users.push(studentAccount.data.user.id);

  const room = await api('/api/admin/classrooms', { method: 'POST', cookie: admin, body: {
    name: `QA Room ${tag}`, building: 'QA', latitude: 12.9716, longitude: 77.5946, radiusMeters: 30, maxGpsAccuracyMeters: 50,
  } });
  expect('classroom API', room.status, 201); ids.rooms.push(room.data.classroom.id);
  const subject = await api('/api/admin/subjects', { method: 'POST', cookie: admin, body: { code: `QA${tag}`, name: 'QA subject' } });
  expect('subject API', subject.status, 201); ids.subjects.push(subject.data.subject.id);
  const assignment = await api('/api/admin/assignments', { method: 'POST', cookie: admin, body: {
    teacherId: teacher.data.user.id, classroomId: room.data.classroom.id, subjectId: subject.data.subject.id,
    label: `QA class ${tag}`, studentIds: [studentId],
  } });
  expect('class assignment API', assignment.status, 201); ids.assignments.push(assignment.data.id);

  const teacherLogin = await api('/api/auth/login', { method: 'POST', body: { email: emails[1], password } });
  expect('teacher login', teacherLogin.status, 200);
  expect('role authorization', (await api('/api/students', { cookie: teacherLogin.cookie })).status, 403);
  const started = await api('/api/teacher/sessions', { method: 'POST', cookie: teacherLogin.cookie, body: { assignmentId: assignment.data.id, challengeIntervalMinutes: 3, challengeWindowMinutes: 1 } });
  expect('session start', started.status, 201); ids.sessions.push(started.data.session.id);
  const firstQr = await api(`/api/teacher/sessions/${started.data.session.id}/qr`, { method: 'POST', cookie: teacherLogin.cookie });
  expect('QR generation', firstQr.status, 200);
  if (!firstQr.data.qrCode.startsWith('data:image/png;base64,')) throw new Error('QR output was not an image.');
  const rotatedQr = await api(`/api/teacher/sessions/${started.data.session.id}/qr`, { method: 'POST', cookie: teacherLogin.cookie });
  expect('QR rotation', rotatedQr.status, 200);
  const qr = JSON.parse(rotatedQr.data.qrData);

  const studentLogin = await api('/api/auth/login', { method: 'POST', body: { email: emails[2], password } });
  expect('student login', studentLogin.status, 200);
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const device = await api('/api/student/device/register', { method: 'POST', cookie: studentLogin.cookie, body: { publicKey: publicKey.export({ format: 'jwk' }) } });
  expect('registered device', device.status, 201); ids.devices.push(device.data.device.id);
  const expired = await api('/api/student/attendance/challenge', { method: 'POST', cookie: studentLogin.cookie, body: { sessionId: started.data.session.id, token: JSON.parse(firstQr.data.qrData).token } });
  expect('superseded QR rejected', expired.status, 410);

  const makeChallenge = () => api('/api/student/attendance/challenge', { method: 'POST', cookie: studentLogin.cookie, body: { sessionId: started.data.session.id, token: qr.token } });
  const submit = async (challenge, latitude) => {
    const message = `attendance-v1|${challenge.data.challengeId}|${challenge.data.nonce}|${qr.token}`;
    const signature = sign('sha256', Buffer.from(message), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
    return api('/api/student/attendance/submit', { method: 'POST', cookie: studentLogin.cookie, body: {
      challengeId: challenge.data.challengeId, nonce: challenge.data.nonce, token: qr.token, signature,
      location: { latitude, longitude: 77.5946, accuracy: 5, timestamp: Date.now() },
    } });
  };
  const outsideChallenge = await makeChallenge();
  expect('student QR challenge', outsideChallenge.status, 200);
  expect('outside geofence rejection', (await submit(outsideChallenge, 12.9816)).data.status, 'REJECTED');
  const validChallenge = await makeChallenge();
  const gpsOnly = await submit(validChallenge, 12.9716);
  if (gpsOnly.status !== 200) throw new Error(`attendance submit returned HTTP ${gpsOnly.status}: ${JSON.stringify(gpsOnly.data)}`);
  expect('GPS-only attempt requires review', gpsOnly.data.status, 'REVIEW_REQUIRED');
  expect('missing proximity reason', gpsOnly.data.reason, 'PROXIMITY_INTEGRATION_NOT_CONFIGURED');
  const stored = await pool.query('SELECT status FROM attendance_records WHERE session_id=$1 AND student_id=$2', [started.data.session.id, studentId]);
  expect('attendance stored in PostgreSQL', stored.rows[0]?.status, 'REVIEW_REQUIRED');
  expect('duplicate attendance rejected', (await makeChallenge()).data.status, 'DUPLICATE');

  // A temporary PRESENT fixture lets the real scheduler exercise the continued-presence path.
  await pool.query("UPDATE attendance_records SET status='PRESENT' WHERE session_id=$1 AND student_id=$2", [started.data.session.id, studentId]);
  await pool.query('UPDATE attendance_sessions SET next_presence_at=NOW() WHERE id=$1', [started.data.session.id]);
  let presence = null;
  for (let attempt = 0; attempt < 12 && !presence; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    const response = await api('/api/student/presence/pending', { cookie: studentLogin.cookie });
    presence = response.data?.challenges?.[0] ?? null;
  }
  if (!presence) throw new Error('Presence scheduler did not issue a challenge.');
  summary['random presence scheduler'] = 'PASS';
  const pc = await api(`/api/student/presence/${presence.id}/challenge`, { method: 'POST', cookie: studentLogin.cookie });
  const pSignature = sign('sha256', Buffer.from(`presence-v1|${presence.id}|${pc.data.nonce}`), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  const pResult = await api(`/api/student/presence/${presence.id}/complete`, { method: 'POST', cookie: studentLogin.cookie, body: {
    nonce: pc.data.nonce, signature: pSignature, location: { latitude: 12.9716, longitude: 77.5946, accuracy: 5, timestamp: Date.now() },
  } });
  expect('presence without proximity goes to review', pResult.data.status, 'REVIEW_REQUIRED');

  expect('teacher closes session', (await api(`/api/teacher/sessions/${started.data.session.id}/close`, { method: 'POST', cookie: teacherLogin.cookie })).status, 200);
  expect('teacher correction', (await api(`/api/teacher/sessions/${started.data.session.id}/records/${studentId}`, { method: 'PATCH', cookie: teacherLogin.cookie, body: { status: 'ABSENT', reason: 'QA correction' } })).status, 200);
  expect('teacher finalization', (await api(`/api/teacher/sessions/${started.data.session.id}/finalize`, { method: 'POST', cookie: teacherLogin.cookie })).data.status, 'FINALIZED');
  const smtp = await api(`/api/teacher/sessions/${started.data.session.id}/notifications`, { cookie: teacherLogin.cookie });
  summary['email queue status'] = smtp.status === 200 ? `PASS (SMTP configured: ${smtp.data.smtpConfigured})` : `FAIL (${smtp.status})`;
} catch (error) {
  console.error('API smoke test failed:', error.message);
  process.exitCode = 1;
} finally {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM email_notifications WHERE session_id=ANY($1::uuid[]) OR student_id=ANY($2::uuid[])', [ids.sessions, ids.students]);
    await client.query('DELETE FROM verification_logs WHERE session_id=ANY($1::uuid[]) OR student_id=ANY($2::uuid[]) OR user_id=ANY($3::uuid[])', [ids.sessions, ids.students, ids.users]);
    await client.query('DELETE FROM audit_logs WHERE actor_id=ANY($1::uuid[]) OR entity_id=ANY($2::text[])', [ids.users, [...ids.sessions, ...ids.assignments, ...ids.rooms, ...ids.subjects, ...ids.students, ...ids.devices]]);
    await client.query('DELETE FROM presence_challenges WHERE session_id=ANY($1::uuid[])', [ids.sessions]);
    await client.query('DELETE FROM wifi_attestations WHERE session_id=ANY($1::uuid[])', [ids.sessions]);
    await client.query('DELETE FROM qr_tokens WHERE session_id=ANY($1::uuid[])', [ids.sessions]);
    await client.query('DELETE FROM device_challenges WHERE session_id=ANY($1::uuid[]) OR user_id=ANY($2::uuid[])', [ids.sessions, ids.users]);
    await client.query('DELETE FROM attendance_records WHERE session_id=ANY($1::uuid[]) OR student_id=ANY($2::uuid[])', [ids.sessions, ids.students]);
    await client.query('DELETE FROM registered_devices WHERE student_id=ANY($1::uuid[])', [ids.students]);
    await client.query('DELETE FROM class_enrollments WHERE assignment_id=ANY($1::uuid[])', [ids.assignments]);
    await client.query('DELETE FROM attendance_sessions WHERE id=ANY($1::uuid[])', [ids.sessions]);
    await client.query('DELETE FROM class_assignments WHERE id=ANY($1::uuid[])', [ids.assignments]);
    await client.query('DELETE FROM classroom_networks WHERE classroom_id=ANY($1::uuid[])', [ids.rooms]);
    await client.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [ids.users]);
    await client.query('DELETE FROM students WHERE id=ANY($1::uuid[])', [ids.students]);
    await client.query('DELETE FROM classrooms WHERE id=ANY($1::uuid[])', [ids.rooms]);
    await client.query('DELETE FROM subjects WHERE id=ANY($1::uuid[])', [ids.subjects]);
    await client.query('COMMIT');
    const after = await client.query('SELECT id,register_number,name,department,year,attendance,created_at FROM students ORDER BY id');
    const finalHash = createHash('sha256').update(JSON.stringify(after.rows)).digest('hex');
    expect('original roster unchanged', finalHash, originalRosterHash);
    summary['original roster rows'] = `PASS (${after.rowCount} preserved)`;
    console.log('Temporary API smoke records cleaned.');
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('API smoke cleanup failed:', error.message);
    process.exitCode = 1;
  } finally { client.release(); console.log(JSON.stringify(summary, null, 2)); await pool.end(); }
}
