import { isKnownEventType, type KnownEventType, type PaymentEvent } from './payment-event.js';

export const PAYMENT_STATUSES = [
  'created',
  'paid',
  'failed',
  'partially_refunded',
  'refunded',
] as const;

export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export interface PaymentState {
  readonly paymentId: string;
  readonly status: PaymentStatus;
  /** Null while only refunds are known: a refund event carries the refund's amount, not the payment's. */
  readonly amount: number | null;
  readonly refundedAmount: number;
  readonly currency: string;
  /** Refunds left out of refundedAmount because their currency is not the payment's. */
  readonly ignoredRefundIds: readonly string[];
}

type KnownEvent = PaymentEvent & { readonly type: KnownEventType };

/**
 * Derives a payment's current state from the events received for it.
 *
 * The result depends only on which events exist, never on the order they arrived in or on how
 * often each was delivered, so redelivered, late and out-of-order webhooks cannot produce a
 * wrong state. Returns null when none of the events is of a known type.
 */
export function derivePaymentState(events: readonly PaymentEvent[]): PaymentState | null {
  const known = earliestPerId(events.filter(isKnown).toSorted(byOccurrence));
  const [first] = known;
  if (!first) {
    return null;
  }

  const firstOf = (type: KnownEventType) => known.find((event) => event.type === type);
  const paid = firstOf('payment.paid');
  const failed = firstOf('payment.failed');
  // The paid amount is what was captured, so it is what refunds are measured against.
  const origin = paid ?? firstOf('payment.created') ?? failed;
  const amount = origin?.amount ?? null;
  const currency = (origin ?? first).currency;

  // A refund in another currency cannot be added to this payment's amount, so it is not counted;
  // it is reported instead, so the caller can raise it rather than lose it silently.
  const refunds = known.filter((event) => event.type === 'payment.refunded');
  const refundedAmount = refunds
    .filter((refund) => refund.currency === currency)
    .reduce((sum, refund) => sum + refund.amount, 0);
  // A refund of zero carries no information, whatever its currency.
  const ignoredRefundIds = refunds
    .filter((refund) => refund.currency !== currency && refund.amount > 0)
    .map((refund) => refund.id);
  if (!Number.isSafeInteger(refundedAmount)) {
    throw new RangeError(`The refunds of ${first.paymentId} add up beyond exact JSON numbers`);
  }

  return {
    paymentId: first.paymentId,
    status: deriveStatus(amount, refundedAmount, paid !== undefined, failed !== undefined),
    amount,
    refundedAmount,
    currency,
    ignoredRefundIds,
  };
}

function deriveStatus(
  amount: number | null,
  refundedAmount: number,
  hasPaid: boolean,
  hasFailed: boolean,
): PaymentStatus {
  // A refund proves the payment was paid, even before the paid event arrives.
  if (refundedAmount > 0) {
    return amount !== null && refundedAmount >= amount ? 'refunded' : 'partially_refunded';
  }
  // Checked before failed: the lifecycle never has both, and if the provider reports both,
  // paid is the outcome in which money moved.
  if (hasPaid) {
    return 'paid';
  }
  return hasFailed ? 'failed' : 'created';
}

function isKnown(event: PaymentEvent): event is KnownEvent {
  return isKnownEventType(event.type);
}

/** The store keeps one event per id already; this makes the derivation hold for any input. */
function earliestPerId(sorted: readonly KnownEvent[]): KnownEvent[] {
  const seen = new Set<string>();
  return sorted.filter((event) => {
    if (seen.has(event.id)) {
      return false;
    }
    seen.add(event.id);
    return true;
  });
}

/** Orders by when events happened at the provider; the id breaks ties so the order is total. */
function byOccurrence(a: PaymentEvent, b: PaymentEvent): number {
  const byTime = a.occurredAt.getTime() - b.occurredAt.getTime();
  if (byTime !== 0) {
    return byTime;
  }
  if (a.id === b.id) {
    return 0;
  }
  return a.id < b.id ? -1 : 1;
}
