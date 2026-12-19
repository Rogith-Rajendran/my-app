import 'dotenv/config';
import express from 'express';
import { createPool } from './db.js';
import { runMigrations } from './migrate.js';
import { authenticate, allowRoles } from './middleware/auth.js';
import { rateLimit } from './middleware/rateLimit.js';
import authRoutes from './routes/auth.js';
import adminRoutes from './routes/admin.js';
import studentRoutes from './routes/students.js';
import studentAttendanceRoutes from './routes/studentAttendance.js';
import teacherRoutes from './routes/sessions.js';
import integrationRoutes from './routes/integrations.js';
import { startBackgroundWorkers } from './services/presenceWorker.js';

const app = express();
const port = Number(process.env.PORT || 3001);
const allowedOrigins = new Set(
  (process.env.CORS_ORIGIN || '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean),
);

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is missing. Copy .env.example to .env and set your PostgreSQL connection string.');
  process.exit(1);
}
if (!process.env.JWT_SECRET || Buffer.byteLength(process.env.JWT_SECRET) < 32) {
  console.error('JWT_SECRET must be set to a random value of at least 32 bytes.');
  process.exit(1);
}
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('PORT must be a valid TCP port.');
  process.exit(1);
}

const pool = createPool();
pool.on('error', (error) => console.error('Unexpected PostgreSQL pool error:', error.message));
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const origin = req.get('origin');
  if (origin && allowedOrigins.has(origin.replace(/\/+$/, ''))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    res.setHeader('Vary', 'Origin');
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  req.pool = pool;
  next();
});
app.use(express.json({ limit: '40kb', verify: (req, _res, buffer) => { req.rawBody = Buffer.from(buffer); } }));

app.get('/', (_req, res) => {
  res.json({ service: 'Student Attendance Management API', status: 'running', endpoints: { health: '/api/health', students: '/api/students' } });
});

app.get('/api/health', async (_req, res) => {
  try {
    const { rows } = await pool.query('SELECT current_database() AS database');
    res.json({ status: 'ok', database: 'connected', databaseName: rows[0].database });
  } catch {
    res.status(503).json({ error: 'Database unavailable' });
  }
});

app.use('/api/auth/login', rateLimit({ keyPrefix: 'login', windowMs: 15 * 60_000, max: 8, skipSuccessfulRequests: true }));
app.use('/api/auth', authRoutes);
app.use('/api/integrations', integrationRoutes);
app.use('/api/admin', authenticate, allowRoles('ADMIN'), adminRoutes);
app.use('/api/students', authenticate, allowRoles('ADMIN'), studentRoutes);
app.use('/api/teacher', authenticate, allowRoles('TEACHER'), teacherRoutes);
app.use('/api/student', authenticate, allowRoles('STUDENT'), rateLimit({ keyPrefix: 'student-verification', windowMs: 60_000, max: 25 }), studentAttendanceRoutes);

app.use((req, res) => res.status(404).json({ error: 'Endpoint not found.' }));
app.use((error, _req, res, _next) => {
  console.error('API request failed:', error.message);
  if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Request body must be valid JSON.' });
  if (error.type === 'entity.too.large') return res.status(413).json({ error: 'Request body is too large.' });
  if (error.code === '22P02') return res.status(400).json({ error: 'Invalid identifier or input format.' });
  if (error.code === '22001') return res.status(400).json({ error: 'One or more fields exceed the maximum allowed length.' });
  if (error.code === '23514') return res.status(400).json({ error: 'One or more values violate validation rules.' });
  res.status(500).json({ error: 'Something went wrong while accessing attendance data.' });
});

let server;
let stopWorkers;
async function start() {
  await runMigrations(pool);
  stopWorkers = startBackgroundWorkers(pool);
  server = app.listen(port, '0.0.0.0', () => console.log(`Attendance API listening on port ${port}`));
  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') console.error(`Port ${port} is already in use. Stop the other API process or configure PORT.`);
    else console.error('API listener failed:', error.message);
    process.exitCode = 1;
  });
}

async function shutdown() {
  if (stopWorkers) stopWorkers();
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
}
process.once('SIGINT', () => { void shutdown().finally(() => process.exit(0)); });
process.once('SIGTERM', () => { void shutdown().finally(() => process.exit(0)); });

start().catch((error) => {
  console.error('Could not start the API:', error.message);
  process.exit(1);
});
