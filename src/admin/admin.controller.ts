import {
  Body,
  Controller,
  Get,
  Headers,
  Ip,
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
import { AuthUser, CurrentUser, Roles } from '../common/auth.decorators';
import { requireIdempotencyKey } from '../common/idempotency';
import {
  AdminSalaryPaymentsQuery,
  AdminUsersQuery,
  CreatePayInDto,
} from './admin.dto';
import { AdminService } from './admin.service';

// Admins sign in through the normal /auth endpoints; every route here also
// needs the ADMIN role. Customers get 403.
@ApiTags('Admin')
@ApiBearerAuth()
@Roles('ADMIN')
@Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('stats')
  @ApiOperation({ summary: 'Users, verification and total salary paid' })
  stats() {
    return this.admin.stats();
  }

  @Get('users')
  @ApiOperation({
    summary: 'Search users; shows who can receive a test pay-in and why not',
  })
  users(@Query() query: AdminUsersQuery) {
    return this.admin.users(query);
  }

  @Get('users/:id')
  @ApiOperation({
    summary:
      'User profile, salary account, wallets, beneficiaries, rules and split history',
  })
  user(@Param('id', ParseUUIDPipe) id: string) {
    return this.admin.user(id);
  }

  @Get('salary-payments')
  @ApiOperation({
    summary: 'All salary payments, filter by user, date or test/real',
  })
  salaryPayments(@Query() query: AdminSalaryPaymentsQuery) {
    return this.admin.salaryPayments(query);
  }

  @Get('salary-payments/:id')
  salaryPayment(@Param('id', ParseUUIDPipe) id: string) {
    return this.admin.salaryPayment(id);
  }

  @Post('users/:id/pay-ins')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({
    summary:
      'Start a sandbox salary pay-in for a verified user (runs the real webhook flow)',
  })
  createPayIn(
    @CurrentUser() admin: AuthUser,
    @Param('id', ParseUUIDPipe) userId: string,
    @Body() dto: CreatePayInDto,
    @Headers('idempotency-key') key: string | undefined,
    @Ip() ip: string,
  ) {
    return this.admin.createPayIn(
      admin.id,
      userId,
      dto.amountKobo,
      requireIdempotencyKey(key),
      ip,
    );
  }

  @Get('pay-ins')
  @ApiQuery({ name: 'cursor', required: false })
  payIns(@Query('cursor') cursor?: string) {
    return this.admin.payIns(cursor);
  }

  @Get('pay-ins/:id')
  @ApiOperation({ summary: 'A test pay-in and the split it triggered' })
  payIn(@Param('id', ParseUUIDPipe) id: string) {
    return this.admin.payIn(id);
  }
}
