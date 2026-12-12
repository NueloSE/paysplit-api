import { Module } from '@nestjs/common';
import { ExecutionsService } from './executions.service';
import { SalaryService } from './salary.service';
import { SplitsController } from './splits.controller';
import { TransfersService } from './transfers.service';
import { WebhooksController } from './webhooks.controller';
import { WebhooksService } from './webhooks.service';

@Module({
  controllers: [SplitsController, WebhooksController],
  providers: [
    ExecutionsService,
    SalaryService,
    TransfersService,
    WebhooksService,
  ],
  exports: [
    ExecutionsService,
    SalaryService,
    TransfersService,
    WebhooksService,
  ],
})
export class SplitsModule {}
