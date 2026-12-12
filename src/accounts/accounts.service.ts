import {
  BadGatewayException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  PAYMENT_PROVIDER,
  PaymentProvider,
} from '../payments/payment.provider';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AccountsService {
  private readonly logger = new Logger(AccountsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService,
    @Inject(PAYMENT_PROVIDER) private readonly payments: PaymentProvider,
  ) {}

  get(userId: string) {
    return this.prisma.salaryAccount.findUnique({ where: { userId } });
  }

  // Safe to call more than once: a user only ever gets one salary account.
  // Flutterwave needs a BVN for permanent accounts. If the user verified with
  // NIN we have no BVN, so outside production we use the sandbox test BVN.
  async provision(userId: string, bvn?: string) {
    const existing = await this.get(userId);
    if (existing) return existing;

    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
    });
    const bvnToUse =
      bvn ??
      (this.config.get('NODE_ENV') !== 'production'
        ? '12345678901'
        : undefined);

    let account;
    try {
      account = await this.payments.createVirtualAccount({
        reference: `va-${user.id}`,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        phone: user.phone,
        bvn: bvnToUse,
      });
    } catch (err) {
      this.logger.error(
        `Salary account provisioning failed for ${userId}: ${(err as Error).message}`,
      );
      throw new BadGatewayException(
        'We could not create your salary account right now. Please try again shortly.',
      );
    }

    const saved = await this.prisma.salaryAccount.upsert({
      where: { userId },
      update: {},
      create: {
        userId,
        provider: this.payments.name,
        providerRef: account.providerRef,
        accountNumber: account.accountNumber,
        accountName: account.accountName,
        bankName: account.bankName,
      },
    });
    await this.audit.log({
      action: 'salary_account.provisioned',
      actorId: userId,
      entityType: 'SalaryAccount',
      entityId: saved.id,
    });
    await this.notifications.notify({
      userId,
      type: 'salary_account.ready',
      title: 'Your salary account is ready',
      body: `Share these details with your employer: ${saved.accountNumber} (${saved.bankName}, ${saved.accountName}).`,
      dedupeKey: `salary-account:${userId}`,
    });
    return saved;
  }
}
