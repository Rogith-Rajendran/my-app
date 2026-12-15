import { createHmac, timingSafeEqual } from 'node:crypto';
import { sha256 } from '../security/crypto.js';

export function verifyControllerSignature(rawBody, signature) {
  const secret = process.env.WIFI_CONTROLLER_SECRET;
  if (!secret || !signature) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  let received;
  try { received = Buffer.from(signature, 'hex'); } catch { return false; }
  return expected.length === received.length && timingSafeEqual(expected, received);
}

export async function hasWifiAttestation(pool, nonce, studentId, sessionId) {
  const { rowCount } = await pool.query(
    'SELECT 1 FROM wifi_attestations WHERE challenge_hash=$1 AND student_id=$2 AND session_id=$3 AND attested_at > NOW()-INTERVAL \'45 seconds\'',
    [sha256(nonce), studentId, sessionId],
  );
  return rowCount > 0;
}
