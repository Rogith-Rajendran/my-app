import 'dotenv/config';
import express from 'express';
import pg from 'pg';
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

const { Pool } = pg;
const app = express();
const port = Number(process.env.PORT || 3001);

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

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000 });
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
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

app.use('/api/auth/login', rateLimit({ keyPrefix: 'login', windowMs: 15 * 60_000, max: 8 }));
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
  res.status(500).json({ error: 'Something went wrong while accessing attendance data.' });
});

let server;
async function start() {
  await runMigrations(pool);
  startBackgroundWorkers(pool);
  server = app.listen(port, '0.0.0.0', () => console.log(`Attendance API listening on port ${port}`));
  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') console.error(`Port ${port} is already in use. Stop the other API process or configure PORT.`);
    else console.error('API listener failed:', error.message);
    process.exitCode = 1;
  });
}

async function shutdown() {
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
}
process.once('SIGINT', () => { void shutdown().finally(() => process.exit(0)); });
process.once('SIGTERM', () => { void shutdown().finally(() => process.exit(0)); });

start().catch((error) => {
  console.error('Could not start the API:', error.message);
  process.exit(1);
});
