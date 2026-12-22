import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  paymentResponseSchema,
  toPaymentResponse,
  type PaymentResponse,
} from './payment.response.js';
import { PaymentsService } from './payments.service.js';

@ApiTags('payments')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get(':payment_id')
  @ApiOperation({ summary: 'The current state of a payment' })
  @ApiOkResponse({ standardSchema: paymentResponseSchema })
  @ApiNotFoundResponse({ description: 'No event has been received for this payment.' })
  async findOne(@Param('payment_id') paymentId: string): Promise<PaymentResponse> {
    const state = await this.payments.getPayment(paymentId);
    if (!state) {
      throw new NotFoundException(`Payment ${paymentId} not found`);
    }
    return toPaymentResponse(state);
  }
}
