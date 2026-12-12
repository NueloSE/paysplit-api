import { Global, Module } from '@nestjs/common';
import { FlutterwaveProvider } from './flutterwave.provider';
import { PAYMENT_PROVIDER } from './payment.provider';

// To switch providers, bind PAYMENT_PROVIDER to a different adapter here.
@Global()
@Module({
  providers: [{ provide: PAYMENT_PROVIDER, useClass: FlutterwaveProvider }],
  exports: [PAYMENT_PROVIDER],
})
export class PaymentsModule {}
