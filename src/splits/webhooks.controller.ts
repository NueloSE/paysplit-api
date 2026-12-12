import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Inject,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../common/auth.decorators';
import {
  PAYMENT_PROVIDER,
  PaymentProvider,
} from '../payments/payment.provider';
import { FlutterwaveEvent, WebhooksService } from './webhooks.service';

@ApiExcludeController()
@Public()
@SkipThrottle()
@Controller('webhooks')
export class WebhooksController {
  constructor(
    private readonly webhooks: WebhooksService,
    @Inject(PAYMENT_PROVIDER) private readonly payments: PaymentProvider,
  ) {}

  // 1. Check the secret hash. 2. Save the event (once per key). 3. Process it.
  // We answer 200 even if processing fails, because the event is saved and
  // the retry job picks it up; a non-200 would only make Flutterwave resend it.
  @Post('flutterwave')
  @HttpCode(200)
  flutterwave(
    @Headers() headers: Record<string, string>,
    @Body() body: FlutterwaveEvent,
  ) {
    if (!this.payments.isValidWebhook(headers)) {
      throw new UnauthorizedException('Invalid webhook signature');
    }
    return this.webhooks.receive(body);
  }
}
