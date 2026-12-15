import 'dotenv/config';
import pg from 'pg';
import { hashPassword } from './security/crypto.js';
import { runMigrations } from './migrate.js';

const email = process.env.ADMIN_BOOTSTRAP_EMAIL?.trim().toLowerCase();
const password = process.env.ADMIN_BOOTSTRAP_PASSWORD;
const name = process.env.ADMIN_BOOTSTRAP_NAME?.trim() || 'Campus Administrator';
if (!process.env.DATABASE_URL || !email || !password || password.length < 12) {
  process.stderr.write('Set DATABASE_URL, ADMIN_BOOTSTRAP_EMAIL, and ADMIN_BOOTSTRAP_PASSWORD (12+ characters) before bootstrapping.\n');
  process.exit(1);
}
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
  await runMigrations(pool);
  const hash = await hashPassword(password);
  const result = await pool.query(
    `INSERT INTO users(email,name,password_hash,role) VALUES($1,$2,$3,'ADMIN')
     ON CONFLICT (email) DO NOTHING RETURNING id`, [email, name, hash],
  );
  if (result.rowCount) process.stdout.write('Administrator account created.\n');
  else process.stdout.write('An account with that email already exists; no credentials were changed.\n');
} catch (error) {
  process.stderr.write(`Administrator bootstrap failed: ${error.message}\n`);
  process.exitCode = 1;
} finally { await pool.end(); }
