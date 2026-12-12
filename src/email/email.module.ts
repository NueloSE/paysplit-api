import { Global, Module } from '@nestjs/common';
import { EMAIL_PROVIDER } from './email.provider';
import { BrevoEmailProvider } from './brevo.provider';

@Global()
@Module({
  providers: [{ provide: EMAIL_PROVIDER, useClass: BrevoEmailProvider }],
  exports: [EMAIL_PROVIDER],
})
export class EmailModule {}
