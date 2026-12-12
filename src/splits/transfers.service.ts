import { Inject, Injectable, Logger } from '@nestjs/common';
import { decrypt } from '../common/crypto';
import { ConfigService } from '@nestjs/config';
import { LedgerService } from '../ledger/ledger.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  PAYMENT_PROVIDER,
  PaymentProvider,
  ProviderError,
  TransferResult,
} from '../payments/payment.provider';
import { PrismaService } from '../prisma/prisma.service';
import { executionStatus } from '../split/split-engine';

const naira = (kobo: bigint) =>
  `NGN ${(Number(kobo) / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}`;

// A transfer only ever moves forward: PENDING/RETRYING -> SUCCESS or FAILED.
// Every status change below is a conditional update on the current status,
// so a late or repeated webhook can never settle or reverse a transfer twice.
@Injectable()
export class TransfersService {
  private readonly logger = new Logger(TransfersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService,
    @Inject(PAYMENT_PROVIDER) private readonly payments: PaymentProvider,
  ) {}

  // Sends the transfer to the provider. Called after the split transaction
  // has committed, so the database already says the money is on its way.
  async dispatch(transferId: string) {
    const transfer = await this.prisma.transfer.findUnique({
      where: { id: transferId },
      include: { beneficiary: true },
    });
    if (
      !transfer ||
      (transfer.status !== 'PENDING' && transfer.status !== 'RETRYING')
    )
      return;

    await this.prisma.transfer.update({
      where: { id: transfer.id },
      data: { attempts: { increment: 1 }, lastCheckedAt: new Date() },
    });

    let result: TransferResult;
    try {
      result = await this.payments.transfer({
        reference: transfer.reference,
        amountKobo: transfer.amountKobo,
        bankCode: transfer.beneficiary.bankCode,
        accountNumber: decrypt(
          transfer.beneficiary.accountNumberEncrypted,
          this.config.get('ENCRYPTION_KEY')!,
        ),
        narration: transfer.beneficiary.narration ?? 'PaySplit salary split',
      });
    } catch (err) {
      const retryable = !(err instanceof ProviderError) || err.retryable;
      const message = (err as Error).message;
      if (retryable) {
        // We don't know if the provider got it. The reconcile job looks the
        // reference up before ever sending it again.
        this.logger.warn(`Transfer ${transfer.id} will be retried: ${message}`);
        await this.prisma.transfer.updateMany({
          where: { id: transfer.id, status: { in: ['PENDING', 'RETRYING'] } },
          data: { status: 'RETRYING', reason: message },
        });
        return;
      }
      await this.fail(transfer.id, message);
      return;
    }

    await this.applyResult(transfer.id, result);
  }

  // Used by the webhook and the reconcile job once we know where a transfer stands.
  async applyResult(transferId: string, result: TransferResult) {
    if (result.status === 'SUCCESS')
      return this.settle(transferId, result.providerId);
    if (result.status === 'FAILED')
      return this.fail(
        transferId,
        result.reason ?? 'Transfer failed at the bank',
      );

    await this.prisma.transfer.updateMany({
      where: { id: transferId, status: { in: ['PENDING', 'RETRYING'] } },
      data: {
        status: 'PENDING',
        providerId: result.providerId ?? undefined,
        lastCheckedAt: new Date(),
      },
    });
  }

  async settle(transferId: string, providerId: string | null = null) {
    const transfer = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.transfer.updateMany({
        where: { id: transferId, status: { in: ['PENDING', 'RETRYING'] } },
        data: {
          status: 'SUCCESS',
          providerId: providerId ?? undefined,
          reason: null,
          completedAt: new Date(),
        },
      });
      if (changed.count === 0) return null; // already final

      const t = await tx.transfer.findUniqueOrThrow({
        where: { id: transferId },
        include: { beneficiary: true },
      });
      await this.ledger.recordPayoutSettled(tx, {
        userId: t.userId,
        amountKobo: t.amountKobo,
        transferId: t.id,
        beneficiaryName: t.beneficiary.name,
      });
      if (t.allocationId) {
        await tx.allocation.update({
          where: { id: t.allocationId },
          data: { status: 'SUCCESS', reason: null },
        });
      }
      return t;
    });
    if (!transfer) return;

    await this.notifications.notify({
      userId: transfer.userId,
      type: 'transfer.successful',
      title: 'Transfer completed',
      body: `${naira(transfer.amountKobo)} was sent to ${transfer.beneficiary.name} (${transfer.beneficiary.bankName}, ****${transfer.beneficiary.accountNumberLast4}). Reference: ${transfer.reference}.`,
      dedupeKey: `transfer:${transfer.id}:success`,
    });
    await this.refreshExecution(transfer.allocationId);
  }

  // The money goes back to the salary account with a reversing ledger posting.
  async fail(transferId: string, reason: string) {
    const transfer = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.transfer.updateMany({
        where: { id: transferId, status: { in: ['PENDING', 'RETRYING'] } },
        data: { status: 'FAILED', reason, completedAt: new Date() },
      });
      if (changed.count === 0) return null;

      const t = await tx.transfer.findUniqueOrThrow({
        where: { id: transferId },
        include: { beneficiary: true },
      });
      await this.ledger.recordPayoutReversed(tx, {
        userId: t.userId,
        amountKobo: t.amountKobo,
        transferId: t.id,
        beneficiaryName: t.beneficiary.name,
      });
      if (t.allocationId) {
        await tx.allocation.update({
          where: { id: t.allocationId },
          data: { status: 'FAILED', reason },
        });
      }
      return t;
    });
    if (!transfer) return;

    await this.notifications.notify({
      userId: transfer.userId,
      type: 'transfer.failed',
      title: 'Transfer failed',
      body: `Your transfer of ${naira(transfer.amountKobo)} to ${transfer.beneficiary.name} failed (${reason}). The money is back in your salary account.`,
      dedupeKey: `transfer:${transfer.id}:failed`,
    });
    await this.refreshExecution(transfer.allocationId);
  }

  // Once no allocation in a run is pending, the run gets its final status.
  async refreshExecution(allocationId: string | null) {
    if (!allocationId) return;
    const allocation = await this.prisma.allocation.findUnique({
      where: { id: allocationId },
    });
    if (!allocation) return;

    const allocations = await this.prisma.allocation.findMany({
      where: { executionId: allocation.executionId },
    });
    const status = executionStatus(allocations.map((a) => a.status));
    if (status === 'PENDING') return;

    const changed = await this.prisma.splitExecution.updateMany({
      where: { id: allocation.executionId, status: 'PENDING' },
      data: { status, completedAt: new Date() },
    });
    if (changed.count === 1) {
      const execution = await this.prisma.splitExecution.findUniqueOrThrow({
        where: { id: allocation.executionId },
      });
      await this.notifyExecutionFinished(execution);
    }
  }

  async notifyExecutionFinished(execution: {
    id: string;
    userId: string;
    status: string;
    allocatedKobo: bigint;
    remainingKobo: bigint;
  }) {
    const titles: Record<string, string> = {
      SUCCESSFUL: 'Salary split completed',
      PARTIALLY_COMPLETED: 'Salary split partly completed',
      FAILED: 'Salary split failed',
    };
    await this.notifications.notify({
      userId: execution.userId,
      type: 'split.finished',
      title: titles[execution.status] ?? 'Salary split finished',
      body:
        execution.status === 'FAILED'
          ? 'None of your split rules could be completed. Check the run details in the app.'
          : `Your salary split finished. ${naira(execution.remainingKobo)} was left in your salary account. Open the run in the app to see each allocation.`,
      dedupeKey: `split:${execution.id}:final`,
    });
  }
}
