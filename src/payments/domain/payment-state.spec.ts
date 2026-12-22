import { describe, expect, it } from 'vitest';
import type { PaymentEvent } from './payment-event.js';
import { derivePaymentState, type PaymentState } from './payment-state.js';

function event(
  id: string,
  type: string,
  amount: number,
  minute: number,
  currency = 'SAR',
): PaymentEvent {
  return {
    id,
    type,
    paymentId: 'pay_1042',
    amount,
    currency,
    occurredAt: new Date(Date.UTC(2026, 11, 22, 10, minute)),
  };
}

const created = event('evt_01', 'payment.created', 15075, 0);
const paid = event('evt_02', 'payment.paid', 15075, 1);
const failed = event('evt_03', 'payment.failed', 15075, 1);
const refund5000 = event('evt_04', 'payment.refunded', 5000, 2);
const refund10075 = event('evt_05', 'payment.refunded', 10075, 3);
const fullRefund = event('evt_06', 'payment.refunded', 15075, 2);
const overRefund = event('evt_07', 'payment.refunded', 20000, 2);
const disputed = event('evt_08', 'payment.disputed', 15075, 4);
const partialCapture = event('evt_09', 'payment.paid', 10000, 1);
const refund10000 = event('evt_10', 'payment.refunded', 10000, 2);
const refundInUsd = event('evt_11', 'payment.refunded', 5000, 2, 'USD');

function state(
  status: PaymentState['status'],
  amount: number | null,
  refundedAmount: number,
  currency = 'SAR',
  ignoredRefundIds: readonly string[] = [],
): PaymentState {
  return { paymentId: 'pay_1042', status, amount, refundedAmount, currency, ignoredRefundIds };
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) {
    return [[...items]];
  }
  return items.flatMap((item, index) =>
    permutations([...items.slice(0, index), ...items.slice(index + 1)]).map((rest) => [
      item,
      ...rest,
    ]),
  );
}

/** Asserts that every arrival order of the events gives the expected state. */
function expectForEveryOrder(events: readonly PaymentEvent[], expected: PaymentState | null) {
  for (const order of permutations(events)) {
    expect(derivePaymentState(order)).toEqual(expected);
  }
}

describe('derivePaymentState', () => {
  it('returns null when no event is known', () => {
    expect(derivePaymentState([])).toBeNull();
  });

  it('returns null when the only events are of types it does not know', () => {
    expect(derivePaymentState([disputed])).toBeNull();
  });

  // The worked examples of docs/payment-state.md, in arrival order.
  it.each<[string, PaymentEvent[], PaymentState]>([
    ['created', [created], state('created', 15075, 0)],
    ['created, paid', [created, paid], state('paid', 15075, 0)],
    ['paid, created', [paid, created], state('paid', 15075, 0)],
    ['created, failed', [created, failed], state('failed', 15075, 0)],
    [
      'created, paid, refund 5000',
      [created, paid, refund5000],
      state('partially_refunded', 15075, 5000),
    ],
    [
      'refund 5000, paid, created',
      [refund5000, paid, created],
      state('partially_refunded', 15075, 5000),
    ],
    ['refund 5000 only', [refund5000], state('partially_refunded', null, 5000)],
    [
      'created, paid, refund 5000, refund 10075',
      [created, paid, refund5000, refund10075],
      state('refunded', 15075, 15075),
    ],
    [
      'created, paid, refund 5000, the same refund again',
      [created, paid, refund5000, refund5000],
      state('partially_refunded', 15075, 5000),
    ],
    ['created, paid, refund 15075', [created, paid, fullRefund], state('refunded', 15075, 15075)],
    ['created, paid, refund 20000', [created, paid, overRefund], state('refunded', 15075, 20000)],
    [
      'created 15075, paid 10000, refund 10000',
      [created, partialCapture, refund10000],
      state('refunded', 10000, 10000),
    ],
    [
      'created, failed, refund 5000',
      [created, failed, refund5000],
      state('partially_refunded', 15075, 5000),
    ],
    [
      'created, paid, refund 5000 in USD',
      [created, paid, refundInUsd],
      state('paid', 15075, 0, 'SAR', ['evt_11']),
    ],
    ['created, paid, an unknown type', [created, paid, disputed], state('paid', 15075, 0)],
  ])('%s', (_name, events, expected) => {
    expect(derivePaymentState(events)).toEqual(expected);
  });

  describe('gives the same state for every arrival order', () => {
    it('of a whole lifecycle with a redelivered refund and an unknown type', () => {
      expectForEveryOrder(
        [created, paid, refund5000, refund5000, refund10075, disputed],
        state('refunded', 15075, 15075),
      );
    });

    it('of two created events with different amounts, at different times', () => {
      const later = event('evt_00', 'payment.created', 100, 5);
      expectForEveryOrder([later, created, failed], state('failed', 15075, 0));
    });

    it('of two created events with different amounts, at the same time', () => {
      const sameTime = event('evt_99', 'payment.created', 200, 0);
      expectForEveryOrder([sameTime, created], state('created', 15075, 0));
    });

    it('of refunds only, in two currencies', () => {
      const firstInUsd = event('evt_20', 'payment.refunded', 300, 1, 'USD');
      const secondInUsd = event('evt_21', 'payment.refunded', 200, 3, 'USD');
      expectForEveryOrder(
        [refund5000, firstInUsd, secondInUsd],
        state('partially_refunded', null, 500, 'USD', ['evt_04']),
      );
    });

    it('of paid and failed for the same payment', () => {
      expectForEveryOrder([created, failed, paid], state('paid', 15075, 0));
    });
  });

  describe('amount and currency', () => {
    it('takes the amount from paid, then created, then failed', () => {
      const failedOther = event('evt_12', 'payment.failed', 14000, 1);

      expect(derivePaymentState([created, partialCapture])?.amount).toBe(10000);
      expect(derivePaymentState([failedOther, created])?.amount).toBe(15075);
      expect(derivePaymentState([failedOther])?.amount).toBe(14000);
    });

    it("takes the currency from the payment's own events before any refund", () => {
      const paidInSar = event('evt_13', 'payment.paid', 15075, 1);
      const earlierRefundInUsd = event('evt_14', 'payment.refunded', 300, 0, 'USD');

      expect(derivePaymentState([earlierRefundInUsd, paidInSar])).toEqual(
        state('paid', 15075, 0, 'SAR', ['evt_14']),
      );
    });
  });

  describe('refunds', () => {
    it('treats a refund as proof that the payment was paid', () => {
      expect(derivePaymentState([created, refund5000])).toEqual(
        state('partially_refunded', 15075, 5000),
      );
    });

    it('ignores a refund of zero, which carries no information', () => {
      const zeroRefund = event('evt_15', 'payment.refunded', 0, 2);

      expect(derivePaymentState([created, zeroRefund])).toEqual(state('created', 15075, 0));
      expect(derivePaymentState([created, failed, zeroRefund])).toEqual(state('failed', 15075, 0));
    });

    it('becomes refunded once a late payment amount shows the refunds cover it', () => {
      expect(derivePaymentState([fullRefund])).toEqual(state('partially_refunded', null, 15075));
      expect(derivePaymentState([fullRefund, created])).toEqual(state('refunded', 15075, 15075));
    });

    it('refuses to report refunds that add up beyond exact JSON numbers', () => {
      const huge = event('evt_16', 'payment.refunded', Number.MAX_SAFE_INTEGER, 2);
      const small = event('evt_17', 'payment.refunded', 2, 3);

      expect(() => derivePaymentState([huge, small])).toThrow(RangeError);
    });
  });

  it('does not modify the events it is given', () => {
    const events = Object.freeze([refund5000, paid, created].map((e) => Object.freeze({ ...e })));

    expect(derivePaymentState(events)).toEqual(state('partially_refunded', 15075, 5000));
    expect(events.map((e) => e.id)).toEqual(['evt_04', 'evt_02', 'evt_01']);
  });
});
