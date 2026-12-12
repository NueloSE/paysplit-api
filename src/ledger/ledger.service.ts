import { Injectable } from '@nestjs/common';
import {
  LedgerAccount,
  LedgerAccountType,
  LedgerTxnType,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  accountCodes,
  assertBalanced,
  balanceFromTotals,
  EntryInput,
} from './ledger.rules';

type Db = Prisma.TransactionClient | PrismaService;

export type PostingInput = {
  reference: string; // unique: posting the same reference twice is a no-op
  type: LedgerTxnType;
  description: string;
  userId?: string;
  executionId?: string;
  transferId?: string;
  entries: EntryInput[];
};

@Injectable()
export class LedgerService {
  constructor(private readonly prisma: PrismaService) {}

  // Call this inside the caller's DB transaction so the posting and the
  // business change it belongs to are saved together or not at all.
  async post(db: Db, input: PostingInput) {
    assertBalanced(input.entries);

    const existing = await db.ledgerTransaction.findUnique({
      where: { reference: input.reference },
    });
    if (existing) return existing;

    return db.ledgerTransaction.create({
      data: {
        reference: input.reference,
        type: input.type,
        description: input.description,
        userId: input.userId,
        executionId: input.executionId,
        transferId: input.transferId,
        entries: {
          create: input.entries.map((e) => ({
            accountId: e.accountId,
            direction: e.direction,
            amountKobo: e.amountKobo,
          })),
        },
      },
    });
  }

  // Balance from the entries. With `before`, the balance at that moment
  // (used for the opening balance of a statement).
  async balance(
    db: Db,
    account: LedgerAccount,
    opts: { before?: Date } = {},
  ): Promise<bigint> {
    const totals = await db.ledgerEntry.groupBy({
      by: ['direction'],
      where: {
        accountId: account.id,
        createdAt: opts.before ? { lt: opts.before } : undefined,
      },
      _sum: { amountKobo: true },
    });
    const debits =
      totals.find((t) => t.direction === 'DEBIT')?._sum.amountKobo ?? 0n;
    const credits =
      totals.find((t) => t.direction === 'CREDIT')?._sum.amountKobo ?? 0n;
    return balanceFromTotals(account.type, debits, credits);
  }

  // Ledger accounts are created the first time they are needed.
  providerCash(db: Db) {
    return this.getOrCreate(db, accountCodes.providerCash(), 'PROVIDER_CASH');
  }

  salary(db: Db, userId: string) {
    return this.getOrCreate(db, accountCodes.salary(userId), 'SALARY', userId);
  }

  payoutPending(db: Db, userId: string) {
    return this.getOrCreate(
      db,
      accountCodes.payoutPending(userId),
      'PAYOUT_PENDING',
      userId,
    );
  }

  wallet(db: Db, userId: string, walletId: string) {
    return this.getOrCreate(
      db,
      accountCodes.wallet(walletId),
      'WALLET',
      userId,
      walletId,
    );
  }

  private getOrCreate(
    db: Db,
    code: string,
    type: LedgerAccountType,
    userId?: string,
    walletId?: string,
  ) {
    return db.ledgerAccount.upsert({
      where: { code },
      update: {},
      create: { code, type, userId, walletId },
    });
  }

  // ----- The postings PaySplit uses -----

  async recordSalaryReceived(
    db: Db,
    p: { userId: string; amountKobo: bigint; salaryPaymentId: string },
  ) {
    const cash = await this.providerCash(db);
    const salary = await this.salary(db, p.userId);
    return this.post(db, {
      reference: `salary:${p.salaryPaymentId}`,
      type: 'SALARY_RECEIVED',
      description: 'Salary received',
      userId: p.userId,
      entries: [
        { accountId: cash.id, direction: 'DEBIT', amountKobo: p.amountKobo },
        { accountId: salary.id, direction: 'CREDIT', amountKobo: p.amountKobo },
      ],
    });
  }

  async recordWalletAllocation(
    db: Db,
    p: {
      userId: string;
      walletId: string;
      amountKobo: bigint;
      allocationId: string;
      executionId: string;
      walletName: string;
    },
  ) {
    const salary = await this.salary(db, p.userId);
    const wallet = await this.wallet(db, p.userId, p.walletId);
    return this.post(db, {
      reference: `allocation:${p.allocationId}`,
      type: 'WALLET_ALLOCATION',
      description: `Allocation to wallet "${p.walletName}"`,
      userId: p.userId,
      executionId: p.executionId,
      entries: [
        { accountId: salary.id, direction: 'DEBIT', amountKobo: p.amountKobo },
        { accountId: wallet.id, direction: 'CREDIT', amountKobo: p.amountKobo },
      ],
    });
  }

  // Money leaves the available salary balance as soon as a payout starts,
  // so it can't be allocated again while the transfer is in flight.
  async recordPayoutInitiated(
    db: Db,
    p: {
      userId: string;
      amountKobo: bigint;
      transferId: string;
      executionId?: string;
      beneficiaryName: string;
    },
  ) {
    const salary = await this.salary(db, p.userId);
    const pending = await this.payoutPending(db, p.userId);
    return this.post(db, {
      reference: `payout:${p.transferId}:initiated`,
      type: 'PAYOUT_INITIATED',
      description: `Transfer to ${p.beneficiaryName} started`,
      userId: p.userId,
      executionId: p.executionId,
      transferId: p.transferId,
      entries: [
        { accountId: salary.id, direction: 'DEBIT', amountKobo: p.amountKobo },
        {
          accountId: pending.id,
          direction: 'CREDIT',
          amountKobo: p.amountKobo,
        },
      ],
    });
  }

  async recordPayoutSettled(
    db: Db,
    p: {
      userId: string;
      amountKobo: bigint;
      transferId: string;
      beneficiaryName: string;
    },
  ) {
    const pending = await this.payoutPending(db, p.userId);
    const cash = await this.providerCash(db);
    return this.post(db, {
      reference: `payout:${p.transferId}:settled`,
      type: 'PAYOUT_SETTLED',
      description: `Transfer to ${p.beneficiaryName} completed`,
      userId: p.userId,
      transferId: p.transferId,
      entries: [
        { accountId: pending.id, direction: 'DEBIT', amountKobo: p.amountKobo },
        { accountId: cash.id, direction: 'CREDIT', amountKobo: p.amountKobo },
      ],
    });
  }

  // A failed payout is reversed with a new posting; the original is never edited.
  async recordPayoutReversed(
    db: Db,
    p: {
      userId: string;
      amountKobo: bigint;
      transferId: string;
      beneficiaryName: string;
    },
  ) {
    const pending = await this.payoutPending(db, p.userId);
    const salary = await this.salary(db, p.userId);
    return this.post(db, {
      reference: `payout:${p.transferId}:reversed`,
      type: 'PAYOUT_REVERSED',
      description: `Transfer to ${p.beneficiaryName} failed, funds returned`,
      userId: p.userId,
      transferId: p.transferId,
      entries: [
        { accountId: pending.id, direction: 'DEBIT', amountKobo: p.amountKobo },
        { accountId: salary.id, direction: 'CREDIT', amountKobo: p.amountKobo },
      ],
    });
  }
  // Internal move: the money never leaves the provider account, so this is
  // only a ledger posting. The reference makes a repeated request a no-op.
  async recordWalletToSalary(
    db: Db,
    p: {
      userId: string;
      walletId: string;
      walletName: string;
      amountKobo: bigint;
      reference: string;
    },
  ) {
    const wallet = await this.wallet(db, p.userId, p.walletId);
    const salary = await this.salary(db, p.userId);
    return this.post(db, {
      reference: p.reference,
      type: 'WALLET_TO_SALARY',
      description: `Moved from wallet "${p.walletName}" to salary account`,
      userId: p.userId,
      entries: [
        { accountId: wallet.id, direction: 'DEBIT', amountKobo: p.amountKobo },
        { accountId: salary.id, direction: 'CREDIT', amountKobo: p.amountKobo },
      ],
    });
  }
}
