import { Router } from 'express';
import { audit } from '../services/audit.js';

const router = Router();
function serializeStudent(row) {
  return { id: row.id, registerNumber: row.register_number, name: row.name, department: row.department, year: row.year, attendance: row.attendance, email: row.email ?? null, parentEmail: row.parent_email ?? null };
}

router.get('/', async (req, res, next) => {
  try {
    const { rows } = await req.pool.query(
      'SELECT id,register_number,name,department,year,attendance,email,parent_email FROM students WHERE is_active=TRUE ORDER BY created_at DESC,name ASC',
    );
    res.json(rows.map(serializeStudent));
  } catch (error) { next(error); }
});

router.post('/', async (req, res, next) => {
  const { registerNumber, name, department, year, email = null, parentEmail = null } = req.body ?? {};
  const values = [registerNumber, name, department, year].map((value) => typeof value === 'string' ? value.trim() : '');
  const normalizedEmail = typeof email === 'string' && email.trim() ? email.trim().toLowerCase() : null;
  const normalizedParentEmail = typeof parentEmail === 'string' && parentEmail.trim() ? parentEmail.trim().toLowerCase() : null;
  const validEmail = (value) => value === null || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
  if (values.some((value) => !value) || values[0].length > 50 || values[1].length > 160 || values[2].length > 120
    || !['1st Year','2nd Year','3rd Year','4th Year'].includes(values[3])
    || (email != null && typeof email !== 'string') || (parentEmail != null && typeof parentEmail !== 'string')
    || !validEmail(normalizedEmail) || !validEmail(normalizedParentEmail)) {
    return res.status(400).json({ error: 'Name, register number, department, valid year and valid optional email addresses are required.' });
  }
  try {
    const { rows } = await req.pool.query(
      `INSERT INTO students(register_number,name,department,year,email,parent_email)
       VALUES($1,$2,$3,$4,$5,$6)
       RETURNING id,register_number,name,department,year,attendance,email,parent_email`,
      [...values, normalizedEmail, normalizedParentEmail],
    );
    await audit(req.pool, req.user.sub, 'STUDENT_CREATED', 'STUDENT', rows[0].id);
    res.status(201).json(serializeStudent(rows[0]));
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'That register number is already in the student list.' });
    next(error);
  }
});

router.patch('/:id/attendance', async (req, res, next) => {
  const { attendance } = req.body ?? {};
  if (!['Present','Absent'].includes(attendance)) return res.status(400).json({ error: 'Attendance must be Present or Absent.' });
  try {
    const { rows } = await req.pool.query(
      'UPDATE students SET attendance=$1 WHERE id=$2 AND is_active=TRUE RETURNING id,register_number,name,department,year,attendance,email,parent_email',
      [attendance, req.params.id],
    );
    if (!rows[0]) return res.status(404).json({ error: 'Student not found.' });
    await audit(req.pool, req.user.sub, 'LEGACY_ATTENDANCE_UPDATED', 'STUDENT', rows[0].id, { attendance });
    res.json(serializeStudent(rows[0]));
  } catch (error) { next(error); }
});

router.delete('/:id', async (req, res, next) => {
  const client = await req.pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      'UPDATE students SET is_active=FALSE WHERE id=$1 AND is_active=TRUE RETURNING id', [req.params.id],
    );
    if (!rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Student not found.' });
    }
    await client.query('UPDATE users SET is_active=FALSE,updated_at=NOW() WHERE student_id=$1', [req.params.id]);
    await audit(client, req.user.sub, 'STUDENT_DEACTIVATED', 'STUDENT', rows[0].id);
    await client.query('COMMIT');
    res.status(204).end();
  } catch (error) {
    await client.query('ROLLBACK');
    next(error);
  } finally {
    client.release();
  }
});

export default router;
