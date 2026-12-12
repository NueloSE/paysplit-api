import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { LedgerTxnType, Prisma } from '@prisma/client';
import { LedgerService } from '../ledger/ledger.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  ListTransactionsQuery,
  StatementQuery,
  TransactionType,
} from './transactions.dto';

// History is built from the ledger, so it always agrees with the balances.
// One row per money movement the user cares about. PAYOUT_SETTLED is left
// out: it only completes a transfer that is already listed, and its status
// shows on that row.
const ledgerTypeFor: Record<TransactionType, LedgerTxnType> = {
  SALARY_RECEIVED: 'SALARY_RECEIVED',
  WALLET_ALLOCATION: 'WALLET_ALLOCATION',
  BENEFICIARY_TRANSFER: 'PAYOUT_INITIATED',
  REVERSAL: 'PAYOUT_REVERSED',
  WALLET_TO_SALARY: 'WALLET_TO_SALARY',
};
const publicTypeFor = Object.fromEntries(
  Object.entries(ledgerTypeFor).map(([pub, ledger]) => [ledger, pub]),
) as Record<LedgerTxnType, TransactionType>;
const visibleTypes = Object.values(ledgerTypeFor);

const include = {
  entries: { include: { account: { include: { wallet: true } } } },
  transfer: { include: { beneficiary: true } },
} satisfies Prisma.LedgerTransactionInclude;

type Row = Prisma.LedgerTransactionGetPayload<{ include: typeof include }>;

@Injectable()
export class TransactionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
  ) {}

  async list(userId: string, query: ListTransactionsQuery) {
    const rows = await this.prisma.ledgerTransaction.findMany({
      where: this.filters(userId, query),
      include,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit ?? 20,
      ...(query.cursor ? { skip: 1, cursor: { id: query.cursor } } : {}),
    });
    const items = rows.map((r) => this.present(r));
    return {
      items,
      nextCursor:
        items.length === (query.limit ?? 20)
          ? items[items.length - 1].id
          : null,
    };
  }

  async detail(userId: string, id: string) {
    const row = await this.prisma.ledgerTransaction.findFirst({
      where: { id, userId, type: { in: visibleTypes } },
      include,
    });
    if (!row) throw new NotFoundException('Transaction not found');

    const base = this.present(row);
    const allocationId =
      row.transfer?.allocationId ?? refId(row.reference, 'allocation');
    const allocation = allocationId
      ? await this.prisma.allocation.findUnique({ where: { id: allocationId } })
      : null;
    const salaryPaymentId = refId(row.reference, 'salary');
    const salaryPayment = salaryPaymentId
      ? await this.prisma.salaryPayment.findUnique({
          where: { id: salaryPaymentId },
        })
      : null;

    return {
      ...base,
      providerReference:
        row.transfer?.providerId ?? salaryPayment?.providerRef ?? null,
      isTestPayment: salaryPayment?.isTest ?? false,
      feeKobo: 0n, // PaySplit charges no fees in this version
      splitRule: allocation
        ? { id: allocation.ruleId, name: allocation.ruleName }
        : null,
      executionId: row.executionId ?? allocation?.executionId ?? null,
      receiptAvailable: base.status === 'SUCCESS',
    };
  }

  // Only completed transactions get a receipt. A pending transfer might
  // still fail, so a receipt for it would be misleading.
  async receipt(userId: string, id: string) {
    const t = await this.detail(userId, id);
    if (!t.receiptAvailable) {
      throw new ConflictException({
        code: 'RECEIPT_NOT_AVAILABLE',
        message: 'A receipt is available once the transaction has completed.',
      });
    }
    return {
      receiptNumber: `PS-${t.id.slice(0, 8).toUpperCase()}`,
      reference: t.reference,
      providerReference: t.providerReference,
      type: t.type,
      description: t.description,
      amountKobo: t.amountKobo,
      feeKobo: t.feeKobo,
      source: t.source,
      destination: t.destination,
      status: t.status,
      date: t.createdAt,
      isTestPayment: t.isTestPayment,
    };
  }

  // A statement for the salary account or one wallet. Opening balance +
  // money in - money out = closing balance, line by line.
  async statement(userId: string, query: StatementQuery) {
    const to = query.to ? new Date(query.to) : new Date();
    const from = query.from ? new Date(query.from) : startOfMonth(to);
    if (from > to) throw new BadRequestException('"from" must be before "to"');
    if (to.getTime() - from.getTime() > 366 * 24 * 60 * 60 * 1000) {
      throw new BadRequestException('A statement can cover at most one year');
    }

    let accountName = 'Salary account';
    let account;
    if (query.walletId) {
      const wallet = await this.prisma.wallet.findFirst({
        where: { id: query.walletId, userId },
      });
      if (!wallet) throw new NotFoundException('Wallet not found');
      accountName = `Wallet: ${wallet.name}`;
      account = await this.ledger.wallet(this.prisma, userId, wallet.id);
    } else {
      account = await this.ledger.salary(this.prisma, userId);
    }

    const opening = await this.ledger.balance(this.prisma, account, {
      before: from,
    });
    const entries = await this.prisma.ledgerEntry.findMany({
      where: { accountId: account.id, createdAt: { gte: from, lte: to } },
      include: { transaction: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });

    // Salary and wallet accounts are liabilities: a credit is money in.
    let running = opening;
    let totalIn = 0n;
    let totalOut = 0n;
    const lines = entries.map((e) => {
      const moneyIn = e.direction === 'CREDIT' ? e.amountKobo : 0n;
      const moneyOut = e.direction === 'DEBIT' ? e.amountKobo : 0n;
      running += moneyIn - moneyOut;
      totalIn += moneyIn;
      totalOut += moneyOut;
      return {
        date: e.createdAt,
        reference: e.transaction.reference,
        description: e.transaction.description,
        type: e.transaction.type,
        moneyInKobo: moneyIn,
        moneyOutKobo: moneyOut,
        balanceKobo: running,
      };
    });

    return {
      accountName,
      from,
      to,
      openingBalanceKobo: opening,
      totalInKobo: totalIn,
      totalOutKobo: totalOut,
      closingBalanceKobo: running,
      lines,
    };
  }

  private filters(
    userId: string,
    q: ListTransactionsQuery,
  ): Prisma.LedgerTransactionWhereInput {
    const and: Prisma.LedgerTransactionWhereInput[] = [];

    if (q.status === 'SUCCESS') {
      and.push({
        OR: [
          { type: { not: 'PAYOUT_INITIATED' } },
          { transfer: { status: 'SUCCESS' } },
        ],
      });
    } else if (q.status === 'PENDING') {
      and.push({
        type: 'PAYOUT_INITIATED',
        transfer: { status: { in: ['PENDING', 'RETRYING'] } },
      });
    } else if (q.status === 'FAILED') {
      and.push({ type: 'PAYOUT_INITIATED', transfer: { status: 'FAILED' } });
    }
    if (q.walletId)
      and.push({ entries: { some: { account: { walletId: q.walletId } } } });
    if (q.beneficiaryId)
      and.push({ transfer: { beneficiaryId: q.beneficiaryId } });
    if (q.from || q.to) {
      and.push({
        createdAt: {
          gte: q.from ? new Date(q.from) : undefined,
          lte: q.to ? new Date(q.to) : undefined,
        },
      });
    }
    if (q.q) {
      and.push({
        OR: [
          { description: { contains: q.q, mode: 'insensitive' } },
          { reference: { contains: q.q, mode: 'insensitive' } },
          { transfer: { reference: { contains: q.q, mode: 'insensitive' } } },
        ],
      });
    }

    return {
      userId,
      type: q.type ? ledgerTypeFor[q.type] : { in: visibleTypes },
      AND: and,
    };
  }

  private present(row: Row) {
    const type = publicTypeFor[row.type];
    const wallet =
      row.entries.find((e) => e.account.wallet)?.account.wallet ?? null;
    const transfer = row.transfer;
    const ben = transfer?.beneficiary ?? null;
    const benLabel = ben
      ? `${ben.name} (${ben.bankName}, ****${ben.accountNumberLast4})`
      : 'Beneficiary';

    const fromTo: Record<TransactionType, [string, string]> = {
      SALARY_RECEIVED: ['Incoming bank transfer', 'Salary account'],
      WALLET_ALLOCATION: ['Salary account', `Wallet: ${wallet?.name}`],
      BENEFICIARY_TRANSFER: ['Salary account', benLabel],
      REVERSAL: [
        `Failed transfer to ${ben?.name ?? 'beneficiary'}`,
        'Salary account',
      ],
      WALLET_TO_SALARY: [`Wallet: ${wallet?.name}`, 'Salary account'],
    };

    // Only an outgoing transfer can be pending or failed; every other row is
    // an internal ledger posting that is complete when it is written.
    const status =
      type === 'BENEFICIARY_TRANSFER' ? transfer!.status : 'SUCCESS';
    const statusNote =
      status === 'FAILED'
        ? `${transfer?.reason ?? 'The transfer failed'}. The money was returned to your salary account.`
        : status === 'PENDING' || status === 'RETRYING'
          ? 'Waiting for the bank to confirm. Not a failure.'
          : null;

    return {
      id: row.id,
      reference:
        transfer && type === 'BENEFICIARY_TRANSFER'
          ? transfer.reference
          : row.reference,
      type,
      description: row.description,
      status,
      statusNote,
      amountKobo: row.entries[0]?.amountKobo ?? 0n,
      source: fromTo[type][0],
      destination: fromTo[type][1],
      category: wallet?.category ?? ben?.category ?? null,
      walletId: wallet?.id ?? null,
      beneficiaryId: ben?.id ?? null,
      createdAt: row.createdAt,
    };
  }
}

// "allocation:<id>" -> "<id>" when the reference has that prefix.
function refId(reference: string, prefix: string) {
  return reference.startsWith(`${prefix}:`) ? reference.split(':')[1] : null;
}

// Start of the month in Lagos (UTC+1).
function startOfMonth(d: Date) {
  const lagos = new Date(d.getTime() + 60 * 60 * 1000);
  return new Date(
    Date.UTC(lagos.getUTCFullYear(), lagos.getUTCMonth(), 1) - 60 * 60 * 1000,
  );
}
