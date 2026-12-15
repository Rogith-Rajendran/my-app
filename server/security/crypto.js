import { createHash, createHmac, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import bcrypt from 'bcryptjs';

const scrypt = promisify(scryptCallback);
const JWT_TTL_SECONDS = 60 * 60 * 8;

export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const sha256 = (value) => createHash('sha256').update(value).digest('hex');

export async function hashPassword(password) {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(password, stored) {
  if (String(stored).startsWith('$2')) return bcrypt.compare(password, stored);
  const [algorithm, n, r, p, saltText, hashText] = String(stored).split('$');
  if (algorithm !== 'scrypt' || !saltText || !hashText) return false;
  const expected = Buffer.from(hashText, 'base64url');
  const actual = await scrypt(password, Buffer.from(saltText, 'base64url'), expected.length, {
    N: Number(n), r: Number(r), p: Number(p),
  });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function jwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) throw new Error('JWT_SECRET must contain at least 32 bytes.');
  return secret;
}

export function signAccessToken(user) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    sub: user.id, role: user.role, email: user.email, studentId: user.student_id ?? null,
    iat: now, exp: now + JWT_TTL_SECONDS, iss: 'student-attendance', aud: 'attendance-web',
  })).toString('base64url');
  const input = `${header}.${payload}`;
  const signature = createHmac('sha256', jwtSecret()).update(input).digest('base64url');
  return `${input}.${signature}`;
}

export function verifyAccessToken(token) {
  const [headerText, payloadText, signature] = String(token ?? '').split('.');
  if (!headerText || !payloadText || !signature) return null;
  const input = `${headerText}.${payloadText}`;
  const expected = createHmac('sha256', jwtSecret()).update(input).digest();
  let actual;
  try { actual = Buffer.from(signature, 'base64url'); } catch { return null; }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  try {
    const header = JSON.parse(Buffer.from(headerText, 'base64url').toString());
    const payload = JSON.parse(Buffer.from(payloadText, 'base64url').toString());
    const now = Math.floor(Date.now() / 1000);
    if (header.alg !== 'HS256' || payload.iss !== 'student-attendance' || payload.aud !== 'attendance-web' || payload.exp <= now) return null;
    return payload;
  } catch { return null; }
}
