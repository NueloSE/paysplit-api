import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { NotificationsService } from '../notifications/notifications.service';
import {
  PAYMENT_PROVIDER,
  PaymentProvider,
} from '../payments/payment.provider';
import { PrismaService } from '../prisma/prisma.service';
import { ExecutionsService } from '../splits/executions.service';
import { SalaryService } from '../splits/salary.service';
import { TransfersService } from '../splits/transfers.service';
import {
  MAX_WEBHOOK_ATTEMPTS,
  WebhooksService,
} from '../splits/webhooks.service';

// After this many sends that the provider has no record of, we give up and
// return the money. (If the provider HAS a record we always follow it.)
export const MAX_TRANSFER_ATTEMPTS = 5;

const MINUTE = 60_000;

// Background jobs that repair anything a crash, timeout or lost webhook left
// half-done. Every job only calls code that is already safe to repeat, so a
// job running twice (or overlapping a webhook) can't move money twice.
@Injectable()
export class JobsService {
  private readonly logger = new Logger(JobsService.name);
  private readonly running = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly executions: ExecutionsService,
    private readonly transfers: TransfersService,
    private readonly webhooks: WebhooksService,
    private readonly salary: SalaryService,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService,
    @Inject(PAYMENT_PROVIDER) private readonly payments: PaymentProvider,
  ) {}

  // ----- schedules -----

  @Cron(CronExpression.EVERY_MINUTE)
  reconcileTick() {
    return this.once('reconcile', async () => {
      await this.reconcileTransfers();
      await this.confirmTestPayIns();
    });
  }

  @Cron(CronExpression.EVERY_5_MINUTES)
  catchUpTick() {
    return this.once('catch-up', async () => {
      await this.retryWebhooks();
      await this.catchUpSalarySplits();
    });
  }

  @Cron('0 9 * * *', { timeZone: 'Africa/Lagos' })
  reminderTick() {
    return this.once('reminders', () => this.sendSalaryReminders());
  }

  // ----- jobs (public so tests and admins can run them directly) -----

  // Backup for admin test pay-ins in case the webhook doesn't arrive (for
  // example before the webhook URL is registered). Looks the charge up by
  // our reference and records it through the normal pay-in code.
  async confirmTestPayIns(olderThanMs = 20_000) {
    const due = await this.prisma.adminPayIn.findMany({
      where: {
        status: 'REQUESTED',
        createdAt: { lt: new Date(Date.now() - olderThanMs) },
      },
      orderBy: { createdAt: 'asc' },
      take: 20,
    });

    for (const payIn of due) {
      try {
        const found = await this.payments.findPayInByReference(
          `adminpay-${payIn.id}`,
        );
        if (found?.successful) {
          await this.salary.recordPayIn(found);
        } else if (Date.now() - payIn.createdAt.getTime() > 60 * MINUTE) {
          await this.prisma.adminPayIn.updateMany({
            where: { id: payIn.id, status: 'REQUESTED' },
            data: {
              status: 'FAILED',
              reason: 'The provider did not confirm the payment within an hour',
            },
          });
        }
      } catch (err) {
        this.logger.warn(
          `Confirming test pay-in ${payIn.id} failed: ${(err as Error).message}`,
        );
      }
    }
    return due.length;
  }

  // Transfers still PENDING or RETRYING after a couple of minutes.
  // We always ask the provider about the reference first and only send
  // again if they have never seen it.
  async reconcileTransfers(olderThanMs = 2 * MINUTE) {
    const due = await this.prisma.transfer.findMany({
      where: {
        status: { in: ['PENDING', 'RETRYING'] },
        updatedAt: { lt: new Date(Date.now() - olderThanMs) },
      },
      orderBy: { updatedAt: 'asc' },
      take: 50,
    });

    for (const transfer of due) {
      try {
        const found = await this.payments.findTransferByReference(
          transfer.reference,
        );
        if (found) {
          await this.transfers.applyResult(transfer.id, found);
        } else if (transfer.attempts >= MAX_TRANSFER_ATTEMPTS) {
          await this.transfers.fail(
            transfer.id,
            `Could not be sent after ${transfer.attempts} attempts`,
          );
        } else {
          await this.transfers.dispatch(transfer.id);
        }
      } catch (err) {
        this.logger.warn(
          `Reconcile of transfer ${transfer.id} failed: ${(err as Error).message}`,
        );
      }
    }
    return due.length;
  }

  // Salary payments that were recorded but never split (e.g. the server
  // stopped right after saving the payment). Only the last 7 days.
  async catchUpSalarySplits(olderThanMs = 2 * MINUTE) {
    const now = Date.now();
    const due = await this.prisma.salaryPayment.findMany({
      where: {
        autoSplitCheckedAt: null,
        createdAt: {
          lt: new Date(now - olderThanMs),
          gt: new Date(now - 7 * 24 * 60 * MINUTE),
        },
        user: { kycStatus: 'APPROVED' },
      },
      orderBy: { createdAt: 'asc' },
      take: 20,
    });

    for (const payment of due) {
      try {
        await this.executions.runAuto(payment.id);
      } catch (err) {
        this.logger.warn(
          `Catch-up split for payment ${payment.id} failed: ${(err as Error).message}`,
        );
      }
    }
    return due.length;
  }

  // Webhook events that were saved but failed to process.
  async retryWebhooks(olderThanMs = MINUTE) {
    const due = await this.prisma.webhookEvent.findMany({
      where: {
        processedAt: null,
        attempts: { lt: MAX_WEBHOOK_ATTEMPTS },
        createdAt: { lt: new Date(Date.now() - olderThanMs) },
      },
      orderBy: { createdAt: 'asc' },
      take: 50,
    });
    for (const event of due) {
      await this.webhooks.process(event);
    }
    return due.length;
  }

  // The day before a user's salary day, remind them what will happen.
  async sendSalaryReminders(now = new Date()) {
    // Tomorrow's date in Lagos (UTC+1, no daylight saving).
    const tomorrow = new Date(now.getTime() + 60 * MINUTE + 24 * 60 * MINUTE);
    const day = tomorrow.getUTCDate();
    const lastDayOfMonth = new Date(
      Date.UTC(tomorrow.getUTCFullYear(), tomorrow.getUTCMonth() + 1, 0),
    ).getUTCDate();
    const dateKey = tomorrow.toISOString().slice(0, 10);

    // Salary day 31 is paid on the 30th in a 30-day month, so on the last
    // day of a month every salaryDay from that day up matches.
    const users = await this.prisma.user.findMany({
      where: {
        kycStatus: 'APPROVED',
        salaryDay: day === lastDayOfMonth ? { gte: day } : day,
      },
      include: { rules: { where: { status: 'ACTIVE' }, select: { id: true } } },
    });

    for (const user of users) {
      const count = user.rules.length;
      await this.notifications.notify({
        userId: user.id,
        type: 'salary.reminder',
        title: 'Salary expected tomorrow',
        body:
          count > 0
            ? `Your salary is expected tomorrow. ${count} active split rule${count === 1 ? '' : 's'} will run as soon as it arrives.`
            : 'Your salary is expected tomorrow. You have no active split rules, so it will stay in your salary account.',
        dedupeKey: `salary-reminder:${user.id}:${dateKey}`,
      });
    }
    return users.length;
  }

  // Skips a tick if the previous one is still running, and never runs
  // the schedules during automated tests (tests call the jobs directly).
  private async once(name: string, job: () => Promise<unknown>) {
    if (this.config.get('NODE_ENV') === 'test' || this.running.has(name))
      return;
    this.running.add(name);
    try {
      await job();
    } catch (err) {
      this.logger.error(`Job ${name} failed: ${(err as Error).message}`);
    } finally {
      this.running.delete(name);
    }
  }
}
