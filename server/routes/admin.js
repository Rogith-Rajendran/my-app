import { Router } from 'express';
import { createPublicKey } from 'node:crypto';
import { hashPassword } from '../security/crypto.js';
import { audit } from '../services/audit.js';

const router = Router();
const validEmail = (value) => typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()) && value.length <= 254;

router.get('/catalog', async (req, res, next) => {
  try {
    const [teachers, classrooms, subjects, assignments] = await Promise.all([
      req.pool.query("SELECT id,email,name FROM users WHERE role='TEACHER' AND is_active ORDER BY name"),
      req.pool.query('SELECT id,name,building,latitude,longitude,radius_meters,max_gps_accuracy_meters,wifi_required,wifi_provider,bluetooth_required,beacon_id,is_active FROM classrooms WHERE is_active ORDER BY name'),
      req.pool.query('SELECT id,code,name FROM subjects WHERE is_active ORDER BY name'),
      req.pool.query(`SELECT a.id,a.label,u.name AS teacher,s.name AS subject,c.name AS classroom,
        count(e.student_id)::int AS student_count FROM class_assignments a JOIN users u ON u.id=a.teacher_id
        JOIN subjects s ON s.id=a.subject_id JOIN classrooms c ON c.id=a.classroom_id
        LEFT JOIN class_enrollments e ON e.assignment_id=a.id WHERE a.is_active
        GROUP BY a.id,u.name,s.name,c.name ORDER BY a.label`),
    ]);
    res.json({ teachers: teachers.rows, classrooms: classrooms.rows, subjects: subjects.rows, assignments: assignments.rows });
  } catch (error) { next(error); }
});

router.post('/users', async (req, res, next) => {
  const { email: rawEmail, name, password, role, studentId } = req.body ?? {};
  const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
  if (!validEmail(email) || typeof name !== 'string' || !name.trim() || typeof password !== 'string' || password.length < 12 || !['TEACHER', 'STUDENT'].includes(role)) {
    return res.status(400).json({ error: 'Provide a valid email, name, role, and a password of at least 12 characters.' });
  }
  if (role === 'STUDENT' && !studentId) return res.status(400).json({ error: 'Select the existing student roster record for this account.' });
  const client = await req.pool.connect();
  try {
    await client.query('BEGIN');
    if (role === 'STUDENT') {
      const activeStudent = await client.query('SELECT 1 FROM students WHERE id=$1 AND is_active=TRUE', [studentId]);
      if (!activeStudent.rowCount) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Select an active student record from the roster.' });
      }
    }
    const passwordHash = await hashPassword(password);
    const { rows } = await client.query(
      `INSERT INTO users(email,name,password_hash,role,student_id) VALUES($1,$2,$3,$4,$5)
       RETURNING id,email,name,role,student_id`, [email, name.trim(), passwordHash, role, role === 'STUDENT' ? studentId : null],
    );
    if (role === 'STUDENT') await client.query('UPDATE students SET email=$1 WHERE id=$2', [email, studentId]);
    await audit(client, req.user.sub, 'USER_CREATED', 'USER', rows[0].id, { role });
    await client.query('COMMIT');
    res.status(201).json({ user: rows[0] });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23505') return res.status(409).json({ error: 'That email or student account is already registered.' });
    if (error.code === '23503') return res.status(400).json({ error: 'The selected student does not exist.' });
    next(error);
  } finally { client.release(); }
});

router.post('/classrooms', async (req, res, next) => {
  const { name, building = '', latitude, longitude, radiusMeters = 30, maxGpsAccuracyMeters = 50, bluetoothRequired = false, beaconId = null, beaconPublicKey = null } = req.body ?? {};
  const parseCoord = (value) => (value == null || value === '' ? null : Number(value));
  const lat = parseCoord(latitude);
  const lon = parseCoord(longitude);
  const radius = radiusMeters == null || radiusMeters === '' ? NaN : Number(radiusMeters);
  const maxAccuracy = maxGpsAccuracyMeters == null || maxGpsAccuracyMeters === '' ? NaN : Number(maxGpsAccuracyMeters);
  const normalizedBeaconId = typeof beaconId === 'string' && beaconId.trim() ? beaconId.trim() : null;
  const normalizedBeaconKey = typeof beaconPublicKey === 'string' && beaconPublicKey.trim() ? beaconPublicKey.trim() : null;
  const coordinatesValid = (lat === null && lon === null)
    || (lat !== null && lon !== null && Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180);
  if (typeof name !== 'string' || !name.trim() || !coordinatesValid || !Number.isInteger(radius) || radius < 5 || radius > 500
    || !Number.isInteger(maxAccuracy) || maxAccuracy < 5 || maxAccuracy > 500
    || Boolean(bluetoothRequired) && (!normalizedBeaconId || !normalizedBeaconKey)) {
    return res.status(400).json({ error: 'Provide a classroom name, both latitude and longitude (or leave both blank), and a radius between 5 and 500 metres.' });
  }
  if (normalizedBeaconKey) {
    try { createPublicKey(normalizedBeaconKey); }
    catch { return res.status(400).json({ error: 'Beacon public key must be a valid PEM public key.' }); }
  }
  try {
    const { rows } = await req.pool.query(
      `INSERT INTO classrooms(name,building,latitude,longitude,radius_meters,max_gps_accuracy_meters,bluetooth_required,beacon_id,beacon_public_key)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id,name,building,latitude,longitude,radius_meters`,
      [name.trim(), String(building).slice(0, 120), lat, lon, radius, maxAccuracy, Boolean(bluetoothRequired), normalizedBeaconId, normalizedBeaconKey],
    );
    await audit(req.pool, req.user.sub, 'CLASSROOM_CREATED', 'CLASSROOM', rows[0].id);
    res.status(201).json({ classroom: rows[0] });
  } catch (error) { next(error); }
});

router.post('/classrooms/:classroomId/networks', async (req, res, next) => {
  const { networkIdentity, displayName } = req.body ?? {};
  if (typeof networkIdentity !== 'string' || networkIdentity.length < 8 || networkIdentity.length > 120 || typeof displayName !== 'string' || !displayName.trim()) {
    return res.status(400).json({ error: 'Provide an opaque controller network identity and a display name. Do not enter a student-submitted SSID.' });
  }
  try {
    const { rows } = await req.pool.query(
      `INSERT INTO classroom_networks(classroom_id,network_identity,display_name) VALUES($1,$2,$3)
       RETURNING id,classroom_id,display_name,is_active`, [req.params.classroomId, networkIdentity, displayName.trim()],
    );
    await req.pool.query("UPDATE classrooms SET wifi_required=TRUE,wifi_provider='CONTROLLER' WHERE id=$1", [req.params.classroomId]);
    await audit(req.pool, req.user.sub, 'WIFI_NETWORK_REGISTERED', 'CLASSROOM', req.params.classroomId);
    res.status(201).json({ network: rows[0], integration: 'School controller webhook required; no browser SSID evidence is accepted.' });
  } catch (error) {
    if (error.code === '23503') return res.status(404).json({ error: 'Classroom not found.' });
    if (error.code === '23505') return res.status(409).json({ error: 'That network identity is already assigned.' });
    next(error);
  }
});

router.post('/subjects', async (req, res, next) => {
  const { code, name } = req.body ?? {};
  if (typeof code !== 'string' || !code.trim() || typeof name !== 'string' || !name.trim()) return res.status(400).json({ error: 'Subject code and name are required.' });
  try {
    const { rows } = await req.pool.query('INSERT INTO subjects(code,name) VALUES($1,$2) RETURNING id,code,name', [code.trim().toUpperCase(), name.trim()]);
    await audit(req.pool, req.user.sub, 'SUBJECT_CREATED', 'SUBJECT', rows[0].id);
    res.status(201).json({ subject: rows[0] });
  } catch (error) { if (error.code === '23505') return res.status(409).json({ error: 'Subject code already exists.' }); next(error); }
});

router.post('/assignments', async (req, res, next) => {
  const { teacherId, classroomId, subjectId, label, studentIds = [] } = req.body ?? {};
  if (!teacherId || !classroomId || !subjectId || typeof label !== 'string' || !label.trim() || !Array.isArray(studentIds)) return res.status(400).json({ error: 'Teacher, classroom, subject, class label and roster are required.' });
  const client = await req.pool.connect();
  try {
    await client.query('BEGIN');
    const refs = await client.query(
      `SELECT (SELECT role='TEACHER' AND is_active FROM users WHERE id=$1) AS teacher_ok,
        EXISTS(SELECT 1 FROM classrooms WHERE id=$2 AND is_active) AS classroom_ok,
        EXISTS(SELECT 1 FROM subjects WHERE id=$3 AND is_active) AS subject_ok`, [teacherId, classroomId, subjectId],
    );
    if (!refs.rows[0].teacher_ok || !refs.rows[0].classroom_ok || !refs.rows[0].subject_ok) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Select an active teacher account, classroom and subject.' });
    }
    const uniqueStudentIds = [...new Set(studentIds)];
    if (uniqueStudentIds.length) {
      const activeRoster = await client.query(
        'SELECT count(*)::int AS count FROM students WHERE id=ANY($1::uuid[]) AND is_active=TRUE',
        [uniqueStudentIds],
      );
      if (activeRoster.rows[0].count !== uniqueStudentIds.length) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Every enrolled student must be an active roster record.' });
      }
    }
    const { rows } = await client.query(
      `INSERT INTO class_assignments(teacher_id,subject_id,classroom_id,label) VALUES($1,$2,$3,$4) RETURNING id`,
      [teacherId, subjectId, classroomId, label.trim()],
    );
    for (const studentId of uniqueStudentIds) await client.query('INSERT INTO class_enrollments(assignment_id,student_id) VALUES($1,$2)', [rows[0].id, studentId]);
    await audit(client, req.user.sub, 'CLASS_ASSIGNMENT_CREATED', 'CLASS_ASSIGNMENT', rows[0].id, { enrolledCount: uniqueStudentIds.length });
    await client.query('COMMIT');
    res.status(201).json({ id: rows[0].id });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23503') return res.status(400).json({ error: 'Teacher, subject, classroom or roster selection is invalid.' });
    if (error.code === '23505') return res.status(409).json({ error: 'That class assignment already exists.' });
    next(error);
  } finally { client.release(); }
});

router.patch('/students/:studentId/contact', async (req, res, next) => {
  const email = typeof req.body?.email === 'string' && req.body.email.trim() ? req.body.email.trim().toLowerCase() : null;
  const parentEmail = typeof req.body?.parentEmail === 'string' && req.body.parentEmail.trim() ? req.body.parentEmail.trim().toLowerCase() : null;
  if (email && !validEmail(email) || parentEmail && !validEmail(parentEmail)) return res.status(400).json({ error: 'Enter valid student and parent email addresses.' });
  try {
    const { rows } = await req.pool.query('UPDATE students SET email=$1,parent_email=$2 WHERE id=$3 AND is_active=TRUE RETURNING id,email,parent_email', [email, parentEmail, req.params.studentId]);
    if (!rows[0]) return res.status(404).json({ error: 'Student not found.' });
    await audit(req.pool, req.user.sub, 'STUDENT_CONTACT_UPDATED', 'STUDENT', rows[0].id);
    res.json(rows[0]);
  } catch (error) { next(error); }
});

router.post('/students/:studentId/devices/revoke', async (req, res, next) => {
  const client = await req.pool.connect();
  try {
    await client.query('BEGIN');
    const { rowCount } = await client.query(
      `UPDATE registered_devices SET status='REVOKED',revoked_at=NOW(),revoked_by=$1
       WHERE student_id=$2 AND status='ACTIVE'`, [req.user.sub, req.params.studentId],
    );
    await audit(client, req.user.sub, 'STUDENT_DEVICE_REVOKED', 'STUDENT', req.params.studentId);
    await client.query('COMMIT');
    res.json({ revoked: rowCount > 0 });
  } catch (error) { await client.query('ROLLBACK'); next(error); }
  finally { client.release(); }
});

router.get('/audit', async (req, res, next) => {
  try {
    const { rows } = await req.pool.query(
      `SELECT a.id,a.action,a.entity_type,a.entity_id,a.details,a.created_at,u.name AS actor
       FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id ORDER BY a.created_at DESC LIMIT 200`,
    );
    res.json({ logs: rows });
  } catch (error) { next(error); }
});

router.get('/reports', async (req, res, next) => {
  try {
    const { rows } = await req.pool.query(
      `SELECT ss.id AS session_id,ss.started_at,ss.finalized_at,sub.code AS subject_code,sub.name AS subject,
        c.name AS classroom,a.label,COUNT(ar.id)::int AS total,
        COUNT(*) FILTER(WHERE ar.status='PRESENT')::int AS present,
        COUNT(*) FILTER(WHERE ar.status='ABSENT')::int AS absent,
        COUNT(*) FILTER(WHERE ar.status='REVIEW_REQUIRED')::int AS review
       FROM attendance_sessions ss JOIN class_assignments a ON a.id=ss.assignment_id
       JOIN subjects sub ON sub.id=a.subject_id JOIN classrooms c ON c.id=a.classroom_id
       LEFT JOIN attendance_records ar ON ar.session_id=ss.id
       GROUP BY ss.id,sub.id,c.id,a.id ORDER BY ss.started_at DESC LIMIT 300`,
    );
    res.json({ reports: rows });
  } catch (error) { next(error); }
});

export default router;
