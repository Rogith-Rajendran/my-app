import { createPublicKey, verify } from 'node:crypto';

export function verifyDeviceSignature(jwk, message, signatureText) {
  try {
    if (!jwk || jwk.kty !== 'EC' || jwk.crv !== 'P-256' || jwk.d) return false;
    const key = createPublicKey({ key: jwk, format: 'jwk' });
    const signature = Buffer.from(signatureText, 'base64url');
    return verify('sha256', Buffer.from(message), { key, dsaEncoding: 'ieee-p1363' }, signature);
  } catch { return false; }
}
