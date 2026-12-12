import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module';
import { DojahProvider } from './dojah.provider';
import { KycController } from './kyc.controller';
import { KycService } from './kyc.service';
import { KycRegionRouter } from './region-router';

@Module({
  imports: [AccountsModule],
  controllers: [KycController],
  providers: [KycService, KycRegionRouter, DojahProvider],
})
export class KycModule {}
