import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Wallet } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.decorators';
import { assertKycApproved } from '../common/eligibility';
import { lockSalaryAccount } from '../common/locks';
import { LedgerService } from '../ledger/ledger.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateWalletDto, UpdateWalletDto } from './wallets.dto';

@Injectable()
export class WalletsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
  ) {}

  async create(userId: string, dto: CreateWalletDto) {
    const wallet = await this.prisma.wallet.create({
      data: {
        userId,
        name: dto.name.trim(),
        category: dto.category,
        targetKobo: dto.targetKobo != null ? BigInt(dto.targetKobo) : null,
        description: dto.description,
      },
    });
    await this.audit.log({
      action: 'wallet.created',
      actorId: userId,
      entityType: 'Wallet',
      entityId: wallet.id,
    });
    return this.present(wallet, 0n);
  }

  async list(userId: string) {
    const wallets = await this.prisma.wallet.findMany({
      where: { userId, deletedAt: null },
      orderBy: { createdAt: 'asc' },
      include: { rule: true },
    });
    return Promise.all(
      wallets.map(async (w) => ({
        ...this.present(w, await this.balanceOf(userId, w.id)),
        rule: w.rule,
      })),
    );
  }

  async detail(userId: string, id: string) {
    const wallet = await this.findOwned(userId, id, { rule: true });
    const account = await this.ledger.wallet(this.prisma, userId, wallet.id);
    const balance = await this.ledger.balance(this.prisma, account);

    const entries = await this.prisma.ledgerEntry.findMany({
      where: { accountId: account.id },
      orderBy: { createdAt: 'desc' },
      take: 20,
      include: { transaction: true },
    });
    const allocated = await this.prisma.ledgerEntry.aggregate({
      where: {
        accountId: account.id,
        direction: 'CREDIT',
        transaction: { type: 'WALLET_ALLOCATION' },
      },
      _sum: { amountKobo: true },
    });
    const totalAllocated = allocated._sum.amountKobo ?? 0n;
    const movedBack = await this.prisma.ledgerEntry.aggregate({
      where: {
        accountId: account.id,
        direction: 'DEBIT',
        transaction: { type: 'WALLET_TO_SALARY' },
      },
      _sum: { amountKobo: true },
    });

    return {
      ...this.present(wallet, balance),
      totalAllocatedKobo: totalAllocated,
      totalMovedToSalaryKobo: movedBack._sum.amountKobo ?? 0n,
      rule: (wallet as Wallet & { rule: unknown }).rule,
      recentActivity: entries.map((e) => ({
        id: e.transaction.id,
        reference: e.transaction.reference,
        type: e.transaction.type,
        description: e.transaction.description,
        direction: e.direction === 'CREDIT' ? 'IN' : 'OUT',
        amountKobo: e.amountKobo,
        createdAt: e.createdAt,
      })),
    };
  }

  async update(userId: string, id: string, dto: UpdateWalletDto) {
    await this.findOwned(userId, id);
    const wallet = await this.prisma.wallet.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        category: dto.category,
        description: dto.description,
        targetKobo:
          dto.targetKobo === null
            ? null
            : dto.targetKobo != null
              ? BigInt(dto.targetKobo)
              : undefined,
      },
    });
    await this.audit.log({
      action: 'wallet.updated',
      actorId: userId,
      entityType: 'Wallet',
      entityId: id,
    });
    return this.present(wallet, await this.balanceOf(userId, id));
  }

  // A wallet with money in it can't be deleted. Deleting removes its rule so
  // salary is never silently sent elsewhere; history stays in the ledger.
  async remove(userId: string, id: string) {
    await this.findOwned(userId, id);
    const balance = await this.balanceOf(userId, id);
    if (balance !== 0n) {
      throw new ConflictException(
        'This wallet still holds money. Move it out before deleting the wallet.',
      );
    }
    await this.prisma.$transaction([
      this.prisma.splitRule.deleteMany({ where: { walletId: id } }),
      this.prisma.wallet.update({
        where: { id },
        data: { deletedAt: new Date() },
      }),
    ]);
    await this.audit.log({
      action: 'wallet.deleted',
      actorId: userId,
      entityType: 'Wallet',
      entityId: id,
    });
  }

  // "Move to Salary Account". Same lock as split runs, so two moves (or a
  // move and a split) can't both spend the same wallet balance.
  async moveToSalary(
    user: AuthUser,
    id: string,
    amountKobo: number,
    idempotencyKey: string,
  ) {
    assertKycApproved(user);
    const wallet = await this.findOwned(user.id, id);
    const reference = `wallet-move:${user.id}:${idempotencyKey}`;
    const amount = BigInt(amountKobo);

    const posting = await this.prisma.$transaction(async (tx) => {
      await lockSalaryAccount(tx, user.id);

      const existing = await tx.ledgerTransaction.findUnique({
        where: { reference },
      });
      if (existing) return existing; // same key: return the first move

      const account = await this.ledger.wallet(tx, user.id, wallet.id);
      const balance = await this.ledger.balance(tx, account);
      if (amount > balance) {
        throw new BadRequestException({
          code: 'INSUFFICIENT_WALLET_BALANCE',
          message: 'The amount is more than the wallet balance.',
        });
      }
      return this.ledger.recordWalletToSalary(tx, {
        userId: user.id,
        walletId: wallet.id,
        walletName: wallet.name,
        amountKobo: amount,
        reference,
      });
    });

    await this.audit.log({
      action: 'wallet.moved_to_salary',
      actorId: user.id,
      entityType: 'Wallet',
      entityId: wallet.id,
      metadata: { amountKobo, transactionId: posting.id },
    });
    const salary = await this.ledger.salary(this.prisma, user.id);
    return {
      transactionId: posting.id,
      reference: posting.reference,
      walletBalanceKobo: await this.balanceOf(user.id, wallet.id),
      salaryBalanceKobo: await this.ledger.balance(this.prisma, salary),
    };
  }

  private async balanceOf(userId: string, walletId: string) {
    const account = await this.ledger.wallet(this.prisma, userId, walletId);
    return this.ledger.balance(this.prisma, account);
  }

  // Scoping every lookup by userId means one user can never read another's wallet.
  private async findOwned(
    userId: string,
    id: string,
    include?: { rule: true },
  ) {
    const wallet = await this.prisma.wallet.findFirst({
      where: { id, userId, deletedAt: null },
      include,
    });
    if (!wallet) throw new NotFoundException('Wallet not found');
    return wallet;
  }

  private present(wallet: Wallet, balanceKobo: bigint) {
    const target = wallet.targetKobo;
    return {
      id: wallet.id,
      name: wallet.name,
      category: wallet.category,
      description: wallet.description,
      balanceKobo,
      targetKobo: target,
      // Progress toward the target, capped at 100. Informational only.
      targetProgressPercent:
        target && target > 0n
          ? Math.min(100, Number((balanceKobo * 10000n) / target) / 100)
          : null,
      createdAt: wallet.createdAt,
    };
  }
}
