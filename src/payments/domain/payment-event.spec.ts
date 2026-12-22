import { describe, expect, it } from 'vitest';
import { describesSameEvent, isKnownEventType, type PaymentEvent } from './payment-event.js';

const refund: PaymentEvent = {
  id: 'evt_0007',
  type: 'payment.refunded',
  paymentId: 'pay_1042',
  amount: 5000,
  currency: 'SAR',
  occurredAt: new Date('2026-12-22T10:15:30.000Z'),
};

describe('isKnownEventType', () => {
  it.each(['payment.created', 'payment.paid', 'payment.failed', 'payment.refunded'])(
    'knows %s',
    (type) => {
      expect(isKnownEventType(type)).toBe(true);
    },
  );

  it.each(['payment.disputed', 'payment', ''])('does not know %j', (type) => {
    expect(isKnownEventType(type)).toBe(false);
  });
});

describe('describesSameEvent', () => {
  it('matches a redelivery, even with a different Date object for the same instant', () => {
    const redelivery = { ...refund, occurredAt: new Date('2026-12-22T13:15:30.000+03:00') };
    expect(describesSameEvent(refund, redelivery)).toBe(true);
  });

  it.each<[string, Partial<PaymentEvent>]>([
    ['id', { id: 'evt_0008' }],
    ['payment', { paymentId: 'pay_2000' }],
    ['type', { type: 'payment.paid' }],
    ['amount', { amount: 5001 }],
    ['currency', { currency: 'USD' }],
    ['time', { occurredAt: new Date('2026-12-22T10:15:31.000Z') }],
  ])('tells events apart by %s', (_field, change) => {
    expect(describesSameEvent(refund, { ...refund, ...change })).toBe(false);
  });
});
