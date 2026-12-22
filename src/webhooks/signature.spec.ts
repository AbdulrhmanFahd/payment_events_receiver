import { describe, expect, it } from 'vitest';
import { computeSignature, isValidSignature } from './signature.js';

// The example from the brief, byte for byte.
const SECRET = 'whsec_wathba_task';
const BODY =
  '{"id":"evt_0001","type":"payment.created","created_at":"2026-12-22T10:15:30.000Z","data":{"payment_id":"pay_1042","amount":15075,"currency":"SAR"}}';
const SIGNATURE = '0142d8b8810ca47918050fe4f98fcac7c5bf19ba7722431408350aa0f80f19c2';

describe('computeSignature', () => {
  it("reproduces the brief's example signature", () => {
    expect(BODY).toHaveLength(147);
    expect(computeSignature(BODY, SECRET)).toBe(SIGNATURE);
  });

  it('gives the same signature for the body as a string and as bytes', () => {
    expect(computeSignature(Buffer.from(BODY), SECRET)).toBe(SIGNATURE);
  });
});

describe('isValidSignature', () => {
  const body = Buffer.from(BODY);

  it("accepts the brief's example", () => {
    expect(isValidSignature(body, SIGNATURE, SECRET)).toBe(true);
  });

  it('refuses a missing signature', () => {
    expect(isValidSignature(body, undefined, SECRET)).toBe(false);
  });

  it('refuses a body changed after signing, even by one space', () => {
    const reformatted = Buffer.from(JSON.stringify(JSON.parse(BODY), null, 1));
    const oneSpace = Buffer.from(BODY.replace('"amount":15075', '"amount": 15075'));

    expect(isValidSignature(reformatted, SIGNATURE, SECRET)).toBe(false);
    expect(isValidSignature(oneSpace, SIGNATURE, SECRET)).toBe(false);
  });

  it('refuses a signature made with another secret', () => {
    expect(isValidSignature(body, computeSignature(BODY, 'another_secret'), SECRET)).toBe(false);
  });

  it.each([
    ['empty', ''],
    ['too short', SIGNATURE.slice(0, 63)],
    ['too long', `${SIGNATURE}0`],
    ['not hexadecimal', `${SIGNATURE.slice(0, 63)}g`],
    ['in upper case, which the provider never sends', SIGNATURE.toUpperCase()],
    ['prefixed', `sha256=${SIGNATURE}`],
    ['two values', `${SIGNATURE}, ${SIGNATURE}`],
    ['surrounded by spaces', ` ${SIGNATURE} `],
  ])('refuses a malformed signature: %s', (_name, signature) => {
    expect(isValidSignature(body, signature, SECRET)).toBe(false);
  });
});
