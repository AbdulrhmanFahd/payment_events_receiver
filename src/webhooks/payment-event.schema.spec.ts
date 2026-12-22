import { describe, expect, it } from 'vitest';
import { paymentEventSchema, toPaymentEvent } from './payment-event.schema.js';

const valid = {
  id: 'evt_0001',
  type: 'payment.created',
  created_at: '2026-12-22T10:15:30.000Z',
  data: { payment_id: 'pay_1042', amount: 15075, currency: 'SAR' },
};

function withData(data: Record<string, unknown>) {
  return { ...valid, data: { ...valid.data, ...data } };
}

describe('paymentEventSchema', () => {
  it("accepts the brief's example event", () => {
    expect(paymentEventSchema.parse(valid)).toEqual(valid);
  });

  it.each(['payment.paid', 'payment.failed', 'payment.refunded'])('accepts %s', (type) => {
    expect(paymentEventSchema.safeParse({ ...valid, type }).success).toBe(true);
  });

  it('accepts a payment event type this version does not know yet', () => {
    expect(paymentEventSchema.safeParse({ ...valid, type: 'payment.disputed' }).success).toBe(true);
  });

  it('keeps properties it does not declare', () => {
    const extended = { ...valid, livemode: false, data: { ...valid.data, method: 'mada' } };
    expect(paymentEventSchema.parse(extended)).toEqual(extended);
  });

  it.each([
    '2026-12-22T10:15:30Z',
    '2026-12-22T13:15:30.000+03:00',
    '2026-12-22T10:15:30.123456Z',
    '2024-02-29T00:00:00Z',
    '1970-01-01T00:00:00Z',
  ])('accepts the timestamp %s', (created_at) => {
    expect(paymentEventSchema.safeParse({ ...valid, created_at }).success).toBe(true);
  });

  it.each<[string, unknown]>([
    ['not an object', 'payment.created'],
    ['an array', [valid]],
    ['no id', { ...valid, id: undefined }],
    ['an empty id', { ...valid, id: '' }],
    ['an id longer than 255 characters', { ...valid, id: 'e'.repeat(256) }],
    ['a numeric id', { ...valid, id: 1 }],
    ['no type', { ...valid, type: undefined }],
    ['a type outside payment.*', { ...valid, type: 'order.created' }],
    ['a type with no name', { ...valid, type: 'payment.' }],
    ['a type in another case', { ...valid, type: 'Payment.Paid' }],
    ['no created_at', { ...valid, created_at: undefined }],
    ['a timestamp without a time zone', { ...valid, created_at: '2026-12-22T10:15:30' }],
    ['a date that does not exist', { ...valid, created_at: '2026-02-30T10:15:30Z' }],
    ['a date only', { ...valid, created_at: '2026-12-22' }],
    ['the year 0, which PostgreSQL cannot store', { ...valid, created_at: '0000-01-01T00:00:00Z' }],
    ['a time before 1970', { ...valid, created_at: '1969-12-31T23:59:59Z' }],
    [
      'an offset that moves the instant past the year 9999',
      { ...valid, created_at: '9999-12-31T23:00:00-03:00' },
    ],
    ['epoch milliseconds', { ...valid, created_at: 1_798_020_930_000 }],
    ['no data', { ...valid, data: undefined }],
    ['data as an array', { ...valid, data: [valid.data] }],
    ['no payment_id', withData({ payment_id: undefined })],
    ['an empty payment_id', withData({ payment_id: '' })],
    ['no amount', withData({ amount: undefined })],
    ['an amount in riyals with decimals', withData({ amount: 150.75 })],
    ['an amount as a string', withData({ amount: '15075' })],
    ['a negative amount', withData({ amount: -1 })],
    ['an amount beyond exact JSON numbers', withData({ amount: 2 ** 53 })],
    ['no currency', withData({ currency: undefined })],
    ['a lower-case currency', withData({ currency: 'sar' })],
    ['a currency that is not three letters', withData({ currency: 'SA' })],
  ])('refuses an event with %s', (_name, event) => {
    expect(paymentEventSchema.safeParse(event).success).toBe(false);
  });
});

describe('toPaymentEvent', () => {
  it('maps the wire format to the domain event', () => {
    expect(toPaymentEvent(paymentEventSchema.parse(valid))).toEqual({
      id: 'evt_0001',
      type: 'payment.created',
      paymentId: 'pay_1042',
      amount: 15075,
      currency: 'SAR',
      occurredAt: new Date('2026-12-22T10:15:30.000Z'),
    });
  });

  it('converts a time zone offset to the same instant', () => {
    const event = toPaymentEvent(
      paymentEventSchema.parse({ ...valid, created_at: '2026-12-22T13:15:30.000+03:00' }),
    );
    expect(event.occurredAt.toISOString()).toBe('2026-12-22T10:15:30.000Z');
  });
});
