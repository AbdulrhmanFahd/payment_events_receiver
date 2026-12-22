import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  StandardSchemaValidationPipe,
  UseGuards,
  UsePipes,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { z } from 'zod';
import { PaymentsService } from '../payments/payments.service.js';
import { ParseJsonPipe } from './parse-json.pipe.js';
import {
  paymentEventSchema,
  toPaymentEvent,
  type PaymentEventPayload,
} from './payment-event.schema.js';
import { WebhookSignatureGuard } from './webhook-signature.guard.js';

const webhookAckSchema = z.object({
  received: z.literal(true),
  duplicate: z
    .boolean()
    .describe('True when this event id had already been received; nothing changed.'),
});

type WebhookAck = z.infer<typeof webhookAckSchema>;

@ApiTags('webhooks')
@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly payments: PaymentsService) {}

  // Guards run before pipes: the signature is checked before the body is even parsed.
  @Post('payments')
  @HttpCode(HttpStatus.OK)
  @UseGuards(WebhookSignatureGuard)
  @UsePipes(ParseJsonPipe, StandardSchemaValidationPipe)
  @ApiOperation({ summary: 'Receive one payment event from the payment provider' })
  @ApiHeader({
    name: 'X-Signature',
    required: true,
    description:
      'HMAC-SHA256 of the raw request body, as lowercase hex, keyed with the shared webhook secret.',
  })
  @ApiOkResponse({ standardSchema: webhookAckSchema })
  @ApiBadRequestResponse({ description: 'The body is not a valid event.' })
  @ApiUnauthorizedResponse({ description: 'The signature does not match.' })
  async receive(
    @Body({ schema: paymentEventSchema }) payload: PaymentEventPayload,
  ): Promise<WebhookAck> {
    const { duplicate } = await this.payments.recordEvent(toPaymentEvent(payload), payload);
    return { received: true, duplicate };
  }
}
