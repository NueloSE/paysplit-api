import {
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../common/auth.decorators';
import { assertKycApproved } from '../common/eligibility';
import { LedgerService } from '../ledger/ledger.service';
import { PrismaService } from '../prisma/prisma.service';
import { AccountsService } from './accounts.service';

@ApiTags('Salary account')
@ApiBearerAuth()
@Controller('salary-account')
export class AccountsController {
  constructor(
    private readonly accounts: AccountsService,
    private readonly ledger: LedgerService,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Salary account details and available balance' })
  async get(@CurrentUser() user: AuthUser) {
    const account = await this.accounts.get(user.id);
    if (!account) {
      throw new NotFoundException({
        code:
          user.kycStatus === 'APPROVED'
            ? 'SALARY_ACCOUNT_PENDING'
            : 'KYC_REQUIRED',
        message:
          user.kycStatus === 'APPROVED'
            ? 'Your salary account is not ready yet. Call POST /salary-account to retry.'
            : 'Complete identity verification to get a salary account.',
      });
    }
    const salaryLedger = await this.ledger.salary(this.prisma, user.id);
    return {
      accountNumber: account.accountNumber,
      accountName: account.accountName,
      bankName: account.bankName,
      availableBalanceKobo: await this.ledger.balance(
        this.prisma,
        salaryLedger,
      ),
      createdAt: account.createdAt,
    };
  }

  @Post()
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Create the salary account (or retry if it failed). Requires approved KYC.',
  })
  async provision(@CurrentUser() user: AuthUser) {
    assertKycApproved(user);
    await this.accounts.provision(user.id);
    return this.get(user);
  }
}
