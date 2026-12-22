import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { asc, eq } from 'drizzle-orm';
import type { Database } from '../database/database.module.js';
import { paymentEvents } from '../database/schema.js';
import type { PaymentEvent } from './domain/payment-event.js';
import type { PaymentEventStore } from './payment-event.store.js';

const eventColumns = {
  id: paymentEvents.id,
  type: paymentEvents.type,
  paymentId: paymentEvents.paymentId,
  amount: paymentEvents.amount,
  currency: paymentEvents.currency,
  occurredAt: paymentEvents.occurredAt,
};

@Injectable()
export class DrizzlePaymentEventStore implements PaymentEventStore {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async append(event: PaymentEvent, payload: unknown): Promise<PaymentEvent | null> {
    // One atomic statement: concurrent deliveries of the same event cannot both insert it.
    const inserted = await this.db
      .insert(paymentEvents)
      .values({
        id: event.id,
        paymentId: event.paymentId,
        type: event.type,
        amount: event.amount,
        currency: event.currency,
        occurredAt: event.occurredAt,
        payload,
      })
      .onConflictDoNothing({ target: paymentEvents.id })
      .returning({ id: paymentEvents.id });
    if (inserted.length > 0) {
      return null;
    }

    const [stored] = await this.db
      .select(eventColumns)
      .from(paymentEvents)
      .where(eq(paymentEvents.id, event.id));
    if (!stored) {
      throw new Error(`Event ${event.id} conflicted on insert but cannot be read back`);
    }
    return stored;
  }

  findByPaymentId(paymentId: string): Promise<PaymentEvent[]> {
    return this.db
      .select(eventColumns)
      .from(paymentEvents)
      .where(eq(paymentEvents.paymentId, paymentId))
      .orderBy(asc(paymentEvents.occurredAt), asc(paymentEvents.id));
  }
}
