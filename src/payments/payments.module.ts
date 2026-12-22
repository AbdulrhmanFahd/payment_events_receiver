import { Module } from '@nestjs/common';
import { DrizzlePaymentEventStore } from './drizzle-payment-event.store.js';
import { PaymentEventStore } from './payment-event.store.js';
import { PaymentsController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';

@Module({
  controllers: [PaymentsController],
  providers: [PaymentsService, { provide: PaymentEventStore, useClass: DrizzlePaymentEventStore }],
  exports: [PaymentsService],
})
export class PaymentsModule {}
