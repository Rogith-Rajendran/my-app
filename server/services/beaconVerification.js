import { createPublicKey, verify } from 'node:crypto';

export function verifyBeaconAssertion(publicKeyPem, assertion, nonce, sessionId, studentId) {
  try {
    const ts = Number(assertion.timestamp);
    const rssi = Number(assertion.rssi);
    if (!Number.isFinite(ts) || !Number.isInteger(rssi) || rssi < -120 || rssi > 0 || Math.abs(Date.now() - ts) > 15_000) return false;
    const payload = `attendance-beacon-v1\n${nonce}\n${sessionId}\n${studentId}\n${ts}\n${rssi}`;
    const key = createPublicKey(publicKeyPem);
    return verify(null, Buffer.from(payload), key, Buffer.from(assertion.signature, 'base64url'));
  } catch { return false; }
}
