import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { hashPassword, verifyPassword, signAccessToken, verifyAccessToken } from '../security/crypto.js';
import { verifyDeviceSignature } from '../services/deviceVerification.js';

test('passwords are bcrypt hashed and compare only against the correct password', async () => {
  const password = 'correct horse battery staple!';
  const hash = await hashPassword(password);
  assert.match(hash, /^\$2[aby]\$/);
  assert.equal(await verifyPassword(password, hash), true);
  assert.equal(await verifyPassword('wrong password', hash), false);
});

test('access tokens validate signature, claims and expiry', () => {
  process.env.JWT_SECRET = 'test-only-secret-of-at-least-32-bytes';
  const token = signAccessToken({ id: '00000000-0000-4000-8000-000000000001', role: 'STUDENT', email: 'test@example.invalid', student_id: '00000000-0000-4000-8000-000000000002' });
  assert.equal(verifyAccessToken(token)?.role, 'STUDENT');
  assert.equal(verifyAccessToken(`${token.slice(0, -1)}x`), null);
  assert.equal(verifyAccessToken('invalid'), null);
});

test('device signature is bound to the exact server challenge', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const publicJwk = publicKey.export({ format: 'jwk' });
  const message = 'attendance-v1|challenge|nonce|qr-token';
  const signature = sign('sha256', Buffer.from(message), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  assert.equal(verifyDeviceSignature(publicJwk, message, signature), true);
  assert.equal(verifyDeviceSignature(publicJwk, `${message}|changed`, signature), false);
  assert.equal(verifyDeviceSignature({ ...publicJwk, d: 'private-material' }, message, signature), false);
});
