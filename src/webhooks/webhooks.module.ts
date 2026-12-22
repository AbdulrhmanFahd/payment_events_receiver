import { Module, type MiddlewareConsumer, type NestModule } from '@nestjs/common';
import express from 'express';
import { PaymentsModule } from '../payments/payments.module.js';
import { WebhooksController } from './webhooks.controller.js';

@Module({
  imports: [PaymentsModule],
  controllers: [WebhooksController],
})
export class WebhooksModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // The signature covers the bytes as received, whatever the Content-Type, so the body is kept
    // raw here, not even decompressed, and parsed as JSON only after the signature check (ADR 0002).
    consumer
      .apply(express.raw({ type: () => true, limit: '100kb', inflate: false }))
      .forRoutes(WebhooksController);
  }
}
