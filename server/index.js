import 'dotenv/config';
import express from 'express';
import pg from 'pg';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const { Pool } = pg;
const app = express();
const port = Number(process.env.PORT || 3001);
const schemaPath = fileURLToPath(new URL('./schema.sql', import.meta.url));

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is missing. Copy .env.example to .env and set your PostgreSQL connection string.');
  process.exit(1);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
app.use(express.json({ limit: '20kb' }));

function serializeStudent(row) {
  return {
    id: row.id,
    registerNumber: row.register_number,
    name: row.name,
    department: row.department,
    year: row.year,
    attendance: row.attendance,
  };
}

app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', database: 'connected' });
  } catch {
    res.status(503).json({ error: 'Database unavailable' });
  }
});

app.get('/api/students', async (_req, res, next) => {
  try {
    const { rows } = await pool.query(
      'SELECT id, register_number, name, department, year, attendance FROM students ORDER BY created_at DESC, name ASC',
    );
    res.json(rows.map(serializeStudent));
  } catch (error) {
    next(error);
  }
});

app.post('/api/students', async (req, res, next) => {
  const { registerNumber, name, department, year } = req.body ?? {};
  const values = [registerNumber, name, department, year].map((value) => typeof value === 'string' ? value.trim() : '');
  if (values.some((value) => !value) || !['1st Year', '2nd Year', '3rd Year', '4th Year'].includes(values[3])) {
    return res.status(400).json({ error: 'Name, register number, department, and a valid year are required.' });
  }
  try {
    const { rows } = await pool.query(
      'INSERT INTO students (register_number, name, department, year) VALUES ($1, $2, $3, $4) RETURNING id, register_number, name, department, year, attendance',
      values,
    );
    res.status(201).json(serializeStudent(rows[0]));
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'That register number is already in the student list.' });
    next(error);
  }
});

app.patch('/api/students/:id/attendance', async (req, res, next) => {
  const { attendance } = req.body ?? {};
  if (!['Present', 'Absent'].includes(attendance)) {
    return res.status(400).json({ error: 'Attendance must be Present or Absent.' });
  }
  try {
    const { rows } = await pool.query(
      'UPDATE students SET attendance = $1 WHERE id = $2 RETURNING id, register_number, name, department, year, attendance',
      [attendance, req.params.id],
    );
    if (!rows[0]) return res.status(404).json({ error: 'Student not found.' });
    res.json(serializeStudent(rows[0]));
  } catch (error) {
    next(error);
  }
});

app.delete('/api/students/:id', async (req, res, next) => {
  try {
    const { rowCount } = await pool.query('DELETE FROM students WHERE id = $1', [req.params.id]);
    if (!rowCount) return res.status(404).json({ error: 'Student not found.' });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(500).json({ error: 'Something went wrong while accessing student records.' });
});

async function start() {
  await pool.query(await readFile(schemaPath, 'utf8'));
  app.listen(port, () => console.log(`Attendance API listening on http://localhost:${port}`));
}

start().catch((error) => {
  console.error('Could not start the API. Check that PostgreSQL is running and DATABASE_URL is correct.', error.message);
  process.exit(1);
});
