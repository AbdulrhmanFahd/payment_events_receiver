import { createHmac, timingSafeEqual } from 'node:crypto';

// Lowercase hex only, as the provider specifies.
const SIGNATURE_FORMAT = /^[0-9a-f]{64}$/;

/** The X-Signature value for a body: its HMAC-SHA256 keyed with the shared secret, as lowercase hex. */
export function computeSignature(body: Buffer | string, secret: string): string {
  return createHmac('sha256', secret).update(body).digest('hex');
}

/** Checks a received X-Signature value against the raw body, in constant time. */
export function isValidSignature(
  body: Buffer,
  signature: string | undefined,
  secret: string,
): boolean {
  // The format check also guarantees equal lengths, which timingSafeEqual requires.
  if (signature === undefined || !SIGNATURE_FORMAT.test(signature)) {
    return false;
  }
  const expected = createHmac('sha256', secret).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}
