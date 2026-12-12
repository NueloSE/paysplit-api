import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { formatNaira } from '../common/money';
import { LedgerService } from '../ledger/ledger.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  PAYMENT_PROVIDER,
  PaymentProvider,
  VerifiedPayIn,
} from '../payments/payment.provider';
import { PrismaService } from '../prisma/prisma.service';
import { ExecutionsService } from './executions.service';

@Injectable()
export class SalaryService {
  private readonly logger = new Logger(SalaryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly executions: ExecutionsService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    @Inject(PAYMENT_PROVIDER) private readonly payments: PaymentProvider,
  ) {}

  // Called from the webhook with the provider's transaction id. We look the
  // transaction up ourselves instead of trusting what the webhook body says.
  async handlePayIn(providerRef: string) {
    const verified = await this.payments.verifyPayIn(providerRef);
    return this.recordPayIn(verified);
  }

  // Records the salary once and starts the automatic split.
  // Recording the same provider transaction again returns the first record.
  async recordPayIn(verified: VerifiedPayIn) {
    if (
      !verified.successful ||
      verified.currency !== 'NGN' ||
      verified.amountKobo <= 0n
    ) {
      this.logger.warn(
        `Ignoring pay-in ${verified.providerRef}: not a successful NGN payment`,
      );
      return null;
    }

    // A sandbox pay-in started by an admin carries our "adminpay-<id>" reference.
    const adminPayIn = verified.accountRef?.startsWith('adminpay-')
      ? await this.prisma.adminPayIn.findUnique({
          where: { id: verified.accountRef.slice('adminpay-'.length) },
        })
      : null;

    const account = adminPayIn
      ? await this.prisma.salaryAccount.findUnique({
          where: { userId: adminPayIn.userId },
        })
      : await this.findSalaryAccount(verified);
    if (!account) {
      // Thrown so the webhook event stays unprocessed and can be looked at.
      throw new Error(
        `No salary account matches pay-in ${verified.providerRef}`,
      );
    }

    let payment;
    let isNew = true;
    try {
      payment = await this.prisma.$transaction(async (tx) => {
        const created = await tx.salaryPayment.create({
          data: {
            userId: account.userId,
            salaryAccountId: account.id,
            provider: this.payments.name,
            providerRef: verified.providerRef,
            amountKobo: verified.amountKobo,
            isTest: !!adminPayIn,
            initiatedById: adminPayIn?.adminId,
            receivedAt: verified.paidAt,
          },
        });
        if (adminPayIn) {
          await tx.adminPayIn.update({
            where: { id: adminPayIn.id },
            data: {
              status: 'CONFIRMED',
              salaryPaymentId: created.id,
              providerRef: verified.providerRef,
              confirmedAt: new Date(),
            },
          });
        }
        await this.ledger.recordSalaryReceived(tx, {
          userId: account.userId,
          amountKobo: verified.amountKobo,
          salaryPaymentId: created.id,
        });
        return created;
      });
    } catch (err) {
      if (!(
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ))
        throw err;
      isNew = false;
      payment = await this.prisma.salaryPayment.findUniqueOrThrow({
        where: {
          provider_providerRef: {
            provider: this.payments.name,
            providerRef: verified.providerRef,
          },
        },
      });
    }

    if (isNew) {
      await this.audit.log({
        action: adminPayIn ? 'salary.test_payin_confirmed' : 'salary.received',
        actorId: adminPayIn?.adminId ?? account.userId,
        entityType: 'SalaryPayment',
        entityId: payment.id,
      });
      await this.notifications.notify({
        userId: account.userId,
        type: 'salary.received',
        title: 'Salary received',
        body: `${formatNaira(payment.amountKobo)} arrived in your salary account.`,
        dedupeKey: `salary:${payment.id}`,
      });
    }

    // Also runs for a repeated pay-in: if the first attempt crashed before
    // splitting, this finishes the job. runAuto never splits a payment twice.
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: account.userId },
    });
    if (user.kycStatus === 'APPROVED') {
      await this.executions.runAuto(payment.id);
    }
    return payment;
  }

  // Flutterwave's test virtual accounts can share an account number, so we
  // match on the reference we created the account with, then on email.
  private async findSalaryAccount(payIn: VerifiedPayIn) {
    if (payIn.accountRef?.startsWith('va-')) {
      const byUser = await this.prisma.salaryAccount.findUnique({
        where: { userId: payIn.accountRef.slice(3) },
      });
      if (byUser) return byUser;
    }
    if (payIn.accountRef) {
      const byRef = await this.prisma.salaryAccount.findUnique({
        where: { providerRef: payIn.accountRef },
      });
      if (byRef) return byRef;
    }
    if (payIn.customerEmail) {
      const user = await this.prisma.user.findUnique({
        where: { email: payIn.customerEmail.toLowerCase() },
        include: { salaryAccount: true },
      });
      if (user?.salaryAccount) return user.salaryAccount;
    }
    return null;
  }
}
