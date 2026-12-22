import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PaymentEvent } from './domain/payment-event.js';
import { PaymentEventStore } from './payment-event.store.js';
import { PaymentsService } from './payments.service.js';

class InMemoryPaymentEventStore extends PaymentEventStore {
  private readonly events = new Map<string, PaymentEvent>();

  append(event: PaymentEvent): Promise<PaymentEvent | null> {
    const stored = this.events.get(event.id);
    if (stored) {
      return Promise.resolve(stored);
    }
    this.events.set(event.id, event);
    return Promise.resolve(null);
  }

  findByPaymentId(paymentId: string): Promise<PaymentEvent[]> {
    return Promise.resolve([...this.events.values()].filter((e) => e.paymentId === paymentId));
  }
}

function paymentEvent(id: string, type: string, amount: number): PaymentEvent {
  return {
    id,
    type,
    paymentId: 'pay_1042',
    amount,
    currency: 'SAR',
    occurredAt: new Date('2026-12-22T10:15:30.000Z'),
  };
}

describe('PaymentsService', () => {
  let service: PaymentsService;

  beforeEach(() => {
    service = new PaymentsService(new InMemoryPaymentEventStore());
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reports a redelivered event as a duplicate', async () => {
    const created = paymentEvent('evt_0001', 'payment.created', 15075);

    expect(await service.recordEvent(created, {})).toEqual({ duplicate: false });
    expect(await service.recordEvent(created, {})).toEqual({ duplicate: true });
  });

  it('keeps the first event when an id is reused for a different event, and logs an error', async () => {
    const logError = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    await service.recordEvent(paymentEvent('evt_0001', 'payment.created', 15075), {});

    const reused = await service.recordEvent(paymentEvent('evt_0001', 'payment.created', 99), {});

    expect(reused).toEqual({ duplicate: true });
    expect(logError).toHaveBeenCalledOnce();
    expect((await service.getPayment('pay_1042'))?.amount).toBe(15075);
  });

  it('logs no error for a plain redelivery', async () => {
    const logError = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const created = paymentEvent('evt_0001', 'payment.created', 15075);

    await service.recordEvent(created, {});
    await service.recordEvent({ ...created }, {});

    expect(logError).not.toHaveBeenCalled();
  });

  it('returns null for a payment it has never heard of', async () => {
    expect(await service.getPayment('pay_unknown')).toBeNull();
  });

  it('derives the state from the stored events', async () => {
    await service.recordEvent(paymentEvent('evt_0001', 'payment.created', 15075), {});
    await service.recordEvent(paymentEvent('evt_0002', 'payment.paid', 15075), {});
    await service.recordEvent(paymentEvent('evt_0003', 'payment.refunded', 5000), {});

    expect(await service.getPayment('pay_1042')).toEqual({
      paymentId: 'pay_1042',
      status: 'partially_refunded',
      amount: 15075,
      refundedAmount: 5000,
      currency: 'SAR',
      ignoredRefundIds: [],
    });
  });

  it('warns, naming the payment and each refund left out because of its currency', async () => {
    const logWarn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    await service.recordEvent(paymentEvent('evt_0001', 'payment.paid', 15075), {});
    await service.recordEvent(
      { ...paymentEvent('evt_0002', 'payment.refunded', 5000), currency: 'USD' },
      {},
    );

    const state = await service.getPayment('pay_1042');

    expect(state).toMatchObject({ status: 'paid', refundedAmount: 0 });
    expect(logWarn).toHaveBeenCalledOnce();
    expect(logWarn.mock.calls[0]?.[0]).toContain('pay_1042');
    expect(logWarn.mock.calls[0]?.[0]).toContain('evt_0002');
  });

  it('does not warn when every refund is in the payment currency', async () => {
    const logWarn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    await service.recordEvent(paymentEvent('evt_0001', 'payment.paid', 15075), {});
    await service.recordEvent(paymentEvent('evt_0002', 'payment.refunded', 5000), {});
    await service.recordEvent(
      { ...paymentEvent('evt_0003', 'payment.refunded', 0), currency: 'USD' },
      {},
    );

    await service.getPayment('pay_1042');

    expect(logWarn).not.toHaveBeenCalled();
  });
});
