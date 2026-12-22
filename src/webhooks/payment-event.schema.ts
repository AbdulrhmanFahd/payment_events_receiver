import { z } from 'zod';
import type { PaymentEvent } from '../payments/domain/payment-event.js';

// looseObject keeps properties the schema does not declare: providers add fields over time,
// and the event is stored exactly as received.
export const paymentEventSchema = z.looseObject({
  id: z.string().min(1).max(255),
  // Any payment.* type is valid; types this version does not know are stored and ignored (ADR 0005).
  type: z
    .string()
    .regex(/^payment\.[a-z_]+$/, 'must be a payment event type, such as payment.paid'),
  created_at: z.iso.datetime({ offset: true }).refine((timestamp) => {
    // Outside these years PostgreSQL cannot store the instant, and the event would fail forever.
    const year = new Date(timestamp).getUTCFullYear();
    return year >= 1970 && year <= 9999;
  }, 'must be between the years 1970 and 9999'),
  data: z.looseObject({
    payment_id: z.string().min(1).max(255),
    // z.int() only accepts safe integers, so amounts stay exact as JSON numbers.
    amount: z.int().nonnegative().describe('In halalas: 15075 is 150.75 SAR.'),
    currency: z.string().regex(/^[A-Z]{3}$/, 'must be an ISO 4217 code, such as SAR'),
  }),
});

export type PaymentEventPayload = z.infer<typeof paymentEventSchema>;

export function toPaymentEvent(payload: PaymentEventPayload): PaymentEvent {
  return {
    id: payload.id,
    type: payload.type,
    paymentId: payload.data.payment_id,
    amount: payload.data.amount,
    currency: payload.data.currency,
    occurredAt: new Date(payload.created_at),
  };
}
