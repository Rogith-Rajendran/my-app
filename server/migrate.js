import 'dotenv/config';
import pg from 'pg';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const { Pool } = pg;
const migrationsDir = fileURLToPath(new URL('./migrations/', import.meta.url));
const schemaPath = fileURLToPath(new URL('./schema.sql', import.meta.url));

export async function runMigrations(pool) {
  const lockClient = await pool.connect();
  try {
    await lockClient.query("SELECT pg_advisory_lock(hashtext('student-attendance-schema-migrations'))");
    // Preserve legacy behavior: ensure the existing student table before migrations.
    await lockClient.query(await readFile(schemaPath, 'utf8'));
    await lockClient.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    const files = (await readdir(migrationsDir)).filter((name) => name.endsWith('.sql')).sort();
    for (const name of files) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const prior = await client.query('SELECT 1 FROM schema_migrations WHERE name = $1', [name]);
        if (prior.rowCount) {
          await client.query('ROLLBACK');
          continue;
        }
        await client.query(await readFile(new URL(`./migrations/${name}`, import.meta.url), 'utf8'));
        await client.query('INSERT INTO schema_migrations(name) VALUES ($1)', [name]);
        await client.query('COMMIT');
        process.stdout.write(`Applied migration ${name}\n`);
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    }
  } finally {
    try { await lockClient.query("SELECT pg_advisory_unlock(hashtext('student-attendance-schema-migrations'))"); }
    catch (error) { console.error('Could not release migration advisory lock:', error.message); }
    lockClient.release();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try { await runMigrations(pool); }
  catch (error) { process.stderr.write(`Migration failed: ${error.message}\n`); process.exitCode = 1; }
  finally { await pool.end(); }
}
