import { z } from 'zod';
import { PAYMENT_STATUSES, type PaymentState } from './domain/payment-state.js';

export const paymentResponseSchema = z.object({
  payment_id: z.string(),
  status: z.enum(PAYMENT_STATUSES),
  amount: z
    .int()
    .nullable()
    .describe('In halalas. Null while only refunds are known for this payment.'),
  refunded_amount: z.int().describe('In halalas: the sum of all refunds.'),
  currency: z.string(),
});

export type PaymentResponse = z.infer<typeof paymentResponseSchema>;

export function toPaymentResponse(state: PaymentState): PaymentResponse {
  return {
    payment_id: state.paymentId,
    status: state.status,
    amount: state.amount,
    refunded_amount: state.refundedAmount,
    currency: state.currency,
  };
}
