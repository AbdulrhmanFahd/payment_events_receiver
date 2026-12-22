import { Injectable, Logger } from '@nestjs/common';
import { describesSameEvent, type PaymentEvent } from './domain/payment-event.js';
import { derivePaymentState, type PaymentState } from './domain/payment-state.js';
import { PaymentEventStore } from './payment-event.store.js';

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(private readonly store: PaymentEventStore) {}

  /** Records one provider event. Safe to call any number of times with the same event. */
  async recordEvent(event: PaymentEvent, payload: unknown): Promise<{ duplicate: boolean }> {
    const existing = await this.store.append(event, payload);
    if (existing === null) {
      this.logger.log(`Stored ${event.type} ${event.id} for ${event.paymentId}`);
      return { duplicate: false };
    }

    if (describesSameEvent(existing, event)) {
      this.logger.log(`Ignored a redelivery of ${event.id}`);
    } else {
      // The first event stands. Acknowledging stops retries that cannot succeed: the id is taken.
      // The received payload is logged whole, since it is stored nowhere else.
      this.logger.error(
        `Event id ${event.id} was reused for a different event; the stored one was kept. ` +
          `Stored: ${JSON.stringify(existing)}. Received: ${JSON.stringify(payload)}`,
      );
    }
    return { duplicate: true };
  }

  /** The payment's current state, or null if no event of a known type has been received for it. */
  async getPayment(paymentId: string): Promise<PaymentState | null> {
    const state = derivePaymentState(await this.store.findByPaymentId(paymentId));
    // Logged when the state is served, so the webhook path stays one insert. A warning, not an
    // error: it repeats on every read of the payment, and must not keep an error alert firing.
    if (state && state.ignoredRefundIds.length > 0) {
      this.logger.warn(
        `Payment ${paymentId} is in ${state.currency}, so refunds in another currency are not ` +
          `counted in refunded_amount: ${state.ignoredRefundIds.join(', ')}`,
      );
    }
    return state;
  }
}
