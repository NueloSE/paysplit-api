import { Module } from '@nestjs/common';
import { TransactionsModule } from '../transactions/transactions.module';
import { WalletsModule } from '../wallets/wallets.module';
import { DashboardController } from './dashboard.controller';

@Module({
  imports: [WalletsModule, TransactionsModule],
  controllers: [DashboardController],
})
export class DashboardModule {}
