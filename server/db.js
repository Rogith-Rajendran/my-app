import pg from 'pg';

const { Pool } = pg;

export function getPoolConfig() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is missing.');

  let hostname = '';
  let sslMode = '';
  try {
    const parsed = new URL(connectionString);
    hostname = parsed.hostname;
    sslMode = parsed.searchParams.get('sslmode') || '';
  } catch {
    // Fall back to explicit env flags when URL cannot be parsed.
  }

  const isLocal = hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1';
  const explicitDisable = String(process.env.DATABASE_SSL || '').toLowerCase() === 'false' || sslMode === 'disable';
  const explicitEnable = String(process.env.DATABASE_SSL || '').toLowerCase() === 'true'
    || sslMode === 'require'
    || sslMode === 'verify-full'
    || hostname.endsWith('.render.com');

  const config = {
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  };

  if (!isLocal && !explicitDisable && (explicitEnable || process.env.NODE_ENV === 'production')) {
    config.ssl = { rejectUnauthorized: String(process.env.DATABASE_SSL_REJECT_UNAUTHORIZED || '').toLowerCase() === 'true' };
  } else if (isLocal || explicitDisable) {
    config.ssl = false;
  }

  return config;
}

export function createPool() {
  return new Pool(getPoolConfig());
}
