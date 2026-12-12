import { Global, Module } from '@nestjs/common';
import { EMAIL_PROVIDER } from './email.provider';
import { ResendEmailProvider } from './resend.provider';

@Global()
@Module({
  providers: [{ provide: EMAIL_PROVIDER, useClass: ResendEmailProvider }],
  exports: [EMAIL_PROVIDER],
})
export class EmailModule {}
