import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../common/auth.decorators';
import { LedgerService } from '../ledger/ledger.service';
import { PrismaService } from '../prisma/prisma.service';
import { TransactionsService } from '../transactions/transactions.service';
import { nextExpectedSalaryDate } from '../users/salary-date';
import { WalletsService } from '../wallets/wallets.service';

@ApiTags('Dashboard')
@ApiBearerAuth()
@Controller('dashboard')
export class DashboardController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly wallets: WalletsService,
    private readonly transactions: TransactionsService,
  ) {}

  // Every number comes from the ledger or from completed records, so the
  // dashboard always agrees with history and statements. Money moved into a
  // wallet is not counted as income, and pending transfers are shown
  // separately, never as completed.
  @Get()
  @ApiOperation({ summary: 'Summary for the home screen' })
  async get(@CurrentUser() current: AuthUser) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: current.id },
      include: { salaryAccount: true },
    });
    const { from, to } = thisMonth();

    const salaryLedger = await this.ledger.salary(this.prisma, user.id);
    const available = await this.ledger.balance(this.prisma, salaryLedger);

    const [
      salary,
      testSalary,
      toWallets,
      sent,
      pending,
      activeRules,
      lastPayment,
    ] = await Promise.all([
      this.prisma.salaryPayment.aggregate({
        where: {
          userId: user.id,
          isTest: false,
          receivedAt: { gte: from, lte: to },
        },
        _sum: { amountKobo: true },
      }),
      this.prisma.salaryPayment.aggregate({
        where: {
          userId: user.id,
          isTest: true,
          receivedAt: { gte: from, lte: to },
        },
        _sum: { amountKobo: true },
      }),
      this.prisma.ledgerEntry.aggregate({
        where: {
          direction: 'CREDIT',
          createdAt: { gte: from, lte: to },
          transaction: { userId: user.id, type: 'WALLET_ALLOCATION' },
        },
        _sum: { amountKobo: true },
      }),
      this.prisma.transfer.aggregate({
        where: {
          userId: user.id,
          status: 'SUCCESS',
          completedAt: { gte: from, lte: to },
        },
        _sum: { amountKobo: true },
      }),
      this.prisma.transfer.aggregate({
        where: { userId: user.id, status: { in: ['PENDING', 'RETRYING'] } },
        _sum: { amountKobo: true },
        _count: true,
      }),
      this.prisma.splitRule.count({
        where: { userId: user.id, status: 'ACTIVE' },
      }),
      this.prisma.salaryPayment.findFirst({
        where: { userId: user.id },
        orderBy: { receivedAt: 'desc' },
      }),
    ]);

    const wallets = await this.wallets.list(user.id);
    const allocatedToWallets = toWallets._sum.amountKobo ?? 0n;
    const sentToBeneficiaries = sent._sum.amountKobo ?? 0n;

    return {
      salaryAccount: user.salaryAccount
        ? {
            accountNumber: user.salaryAccount.accountNumber,
            accountName: user.salaryAccount.accountName,
            bankName: user.salaryAccount.bankName,
            shareText: `${user.salaryAccount.accountName}, ${user.salaryAccount.bankName}, ${user.salaryAccount.accountNumber}`,
          }
        : null,
      period: { label: 'This month', from, to },
      salaryReceivedKobo: salary._sum.amountKobo ?? 0n,
      testPayInsReceivedKobo: testSalary._sum.amountKobo ?? 0n,
      allocatedToWalletsKobo: allocatedToWallets,
      sentToBeneficiariesKobo: sentToBeneficiaries,
      totalAllocatedKobo: allocatedToWallets + sentToBeneficiaries,
      pendingTransfers: {
        count: pending._count,
        amountKobo: pending._sum.amountKobo ?? 0n,
      },
      totalWalletBalanceKobo: wallets.reduce(
        (sum, w) => sum + w.balanceKobo,
        0n,
      ),
      salaryAccountBalanceKobo: available,
      nextExpectedSalaryDate: user.salaryDay
        ? nextExpectedSalaryDate(user.salaryDay)
        : null,
      salaryDateNote:
        'Expected date only, based on your salary day. Splits run automatically when the salary arrives.',
      canRunNow:
        user.kycStatus === 'APPROVED' &&
        available > 0n &&
        activeRules > 0 &&
        !!lastPayment,
      prompts: this.prompts(user, activeRules),
      wallets,
      recentSplits: await this.prisma.splitExecution.findMany({
        where: { userId: user.id },
        orderBy: { createdAt: 'desc' },
        take: 5,
      }),
      recentTransactions: (await this.transactions.list(user.id, { limit: 5 }))
        .items,
    };
  }

  private prompts(
    user: {
      country: string | null;
      phone: string | null;
      kycStatus: string;
      salaryDay: number | null;
      salaryAccount: unknown;
    },
    activeRules: number,
  ) {
    const prompts: { code: string; message: string }[] = [];
    if (!user.country || !user.phone) {
      prompts.push({
        code: 'COMPLETE_PROFILE',
        message: 'Add your country and phone number.',
      });
    }
    if (user.kycStatus !== 'APPROVED') {
      prompts.push({
        code: 'VERIFY_IDENTITY',
        message:
          'Verify your identity to get a salary account and turn on splits.',
      });
    } else if (!user.salaryAccount) {
      prompts.push({
        code: 'SALARY_ACCOUNT_PENDING',
        message: 'Your salary account is not ready yet. Try creating it again.',
      });
    }
    if (!user.salaryDay) {
      prompts.push({
        code: 'SET_SALARY_DAY',
        message: 'Tell us which day of the month you are paid.',
      });
    }
    if (activeRules === 0) {
      prompts.push({
        code: 'ACTIVATE_RULES',
        message:
          'Create and activate split rules so your salary is shared out automatically.',
      });
    }
    return prompts;
  }
}

// The current calendar month in Lagos time (UTC+1).
function thisMonth(now = new Date()) {
  const lagos = new Date(now.getTime() + 60 * 60 * 1000);
  const from = new Date(
    Date.UTC(lagos.getUTCFullYear(), lagos.getUTCMonth(), 1) - 60 * 60 * 1000,
  );
  return { from, to: now };
}
