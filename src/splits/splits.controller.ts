import {
  BadRequestException,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthUser, CurrentUser } from '../common/auth.decorators';
import { assertKycApproved } from '../common/eligibility';
import { ExecutionsService } from './executions.service';

@ApiTags('Splits')
@ApiBearerAuth()
@Controller('splits')
export class SplitsController {
  constructor(private readonly executions: ExecutionsService) {}

  @Post('preview')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Show what a split would do right now. Nothing is saved or sent.',
  })
  preview(@CurrentUser() user: AuthUser) {
    return this.executions.preview(user.id);
  }

  @Post('run')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description:
      'Any unique string (e.g. a UUID). Retrying with the same key returns the first run.',
  })
  @ApiOperation({
    summary: 'Run the split now on the money in the salary account',
  })
  run(@CurrentUser() user: AuthUser, @Headers('idempotency-key') key?: string) {
    assertKycApproved(user);
    if (!key || key.length < 8 || key.length > 100) {
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'Send an Idempotency-Key header (8-100 characters).',
      });
    }
    return this.executions.runManual(user.id, key);
  }

  @Get('executions')
  @ApiQuery({
    name: 'cursor',
    required: false,
    description: 'id of the last item from the previous page',
  })
  list(@CurrentUser() user: AuthUser, @Query('cursor') cursor?: string) {
    return this.executions.list(user.id, 20, cursor);
  }

  @Get('executions/:id')
  @ApiOperation({
    summary: 'One split run with every allocation and its transfer status',
  })
  detail(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.executions.detail(user.id, id);
  }
}
