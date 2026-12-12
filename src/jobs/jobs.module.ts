import { Module } from '@nestjs/common';
import { SplitsModule } from '../splits/splits.module';
import { JobsService } from './jobs.service';

@Module({
  imports: [SplitsModule],
  providers: [JobsService],
  exports: [JobsService],
})
export class JobsModule {}
