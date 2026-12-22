import type { PaymentEvent } from './domain/payment-event.js';

/** Where payment events are kept. An abstract class, so that it is also the injection token. */
export abstract class PaymentEventStore {
  /**
   * Stores the event unless its id is already stored. Returns null when the event was stored, or
   * the event already stored under that id: a redelivery, or a different event reusing the id.
   */
  abstract append(event: PaymentEvent, payload: unknown): Promise<PaymentEvent | null>;

  /** Every stored event of the payment, in the order they happened at the provider. */
  abstract findByPaymentId(paymentId: string): Promise<PaymentEvent[]>;
}
