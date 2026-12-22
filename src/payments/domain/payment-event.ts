/** The event types this version understands. Other `payment.*` types are stored but do not change the state. */
export const KNOWN_EVENT_TYPES = [
  'payment.created',
  'payment.paid',
  'payment.failed',
  'payment.refunded',
] as const;

export type KnownEventType = (typeof KNOWN_EVENT_TYPES)[number];

/** One event received from the provider. Amounts are integers in minor units (halalas). */
export interface PaymentEvent {
  readonly id: string;
  readonly type: string;
  readonly paymentId: string;
  readonly amount: number;
  readonly currency: string;
  readonly occurredAt: Date;
}

export function isKnownEventType(type: string): type is KnownEventType {
  return (KNOWN_EVENT_TYPES as readonly string[]).includes(type);
}

/** Whether two events say the same thing, as a redelivery of an event does. */
export function describesSameEvent(a: PaymentEvent, b: PaymentEvent): boolean {
  return (
    a.id === b.id &&
    a.paymentId === b.paymentId &&
    a.type === b.type &&
    a.amount === b.amount &&
    a.currency === b.currency &&
    a.occurredAt.getTime() === b.occurredAt.getTime()
  );
}
