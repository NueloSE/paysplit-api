import { INestApplication } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import * as argon2 from 'argon2';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import {
  EMAIL_PROVIDER,
  EmailMessage,
  EmailProvider,
} from '../src/email/email.provider';
import {
  PAYMENT_PROVIDER,
  PaymentProvider,
  ProviderError,
  TransferResult,
  VerifiedPayIn,
} from '../src/payments/payment.provider';
import { PrismaService } from '../src/prisma/prisma.service';
import { configureApp } from '../src/setup';

// Records emails instead of sending them, so tests can read tokens from them.
export class FakeEmailProvider implements EmailProvider {
  sent: EmailMessage[] = [];
  async send(message: EmailMessage) {
    this.sent.push(message);
  }
  lastTo(email: string, subjectContains = '') {
    return [...this.sent]
      .reverse()
      .find((m) => m.to === email && m.subject.includes(subjectContains));
  }
  tokenFrom(message?: EmailMessage) {
    return message?.text.match(/token=([a-f0-9]{64})/)?.[1];
  }
}

// Stands in for Flutterwave in tests. Behaviour can be changed per test.
export class FakePaymentProvider implements PaymentProvider {
  readonly name = 'fake';
  transfers: {
    reference: string;
    amountKobo: bigint;
    accountNumber: string;
  }[] = [];
  nextTransferStatus: TransferResult['status'] = 'PENDING';
  // Set to make transfer() throw, e.g. a timeout before the provider got it.
  transferError: ProviderError | null = null;
  payIns = new Map<string, VerifiedPayIn>();

  async listBanks() {
    return [{ code: '044', name: 'Access Bank' }];
  }
  async resolveAccount(_bank: string, accountNumber: string) {
    if (accountNumber === '0000000000')
      throw new ProviderError('Cannot resolve account', false);
    return { accountName: 'FORREST GREEN' };
  }
  async createVirtualAccount(input: {
    reference: string;
    firstName: string;
    lastName: string;
  }) {
    return {
      providerRef: `VA-${input.reference}`,
      accountNumber: '0067100155',
      accountName: `${input.firstName} ${input.lastName} PaySplit`,
      bankName: 'Mock Bank',
    };
  }
  addPayIn(
    providerRef: string,
    amountKobo: bigint,
    accountRef: string,
    successful = true,
  ) {
    this.payIns.set(providerRef, {
      providerRef,
      amountKobo,
      currency: 'NGN',
      successful,
      accountRef,
      customerEmail: null,
      paidAt: new Date(),
    });
  }
  async verifyPayIn(providerRef: string) {
    const payIn = this.payIns.get(providerRef);
    if (!payIn) throw new ProviderError('Transaction not found', false);
    return payIn;
  }
  async transfer(input: {
    reference: string;
    amountKobo: bigint;
    accountNumber: string;
  }) {
    if (this.transferError) throw this.transferError;
    const existing = this.transfers.find(
      (t) => t.reference === input.reference,
    );
    if (!existing) this.transfers.push(input);
    return {
      providerId: `T-${input.reference}`,
      status: this.nextTransferStatus,
    };
  }
  async getTransfer(providerId: string) {
    return { providerId, status: this.nextTransferStatus };
  }
  async findTransferByReference(reference: string) {
    const t = this.transfers.find((x) => x.reference === reference);
    return t
      ? { providerId: `T-${reference}`, status: this.nextTransferStatus }
      : null;
  }
  testPayIns: { reference: string; amountKobo: bigint }[] = [];
  // Like Flutterwave test mode: the charge completes by itself.
  async createTestPayIn(input: { reference: string; amountKobo: bigint }) {
    this.testPayIns.push(input);
    this.addPayIn(`FLW-${input.reference}`, input.amountKobo, input.reference);
  }
  async findPayInByReference(reference: string) {
    return (
      [...this.payIns.values()].find((p) => p.accountRef === reference) ?? null
    );
  }
  isValidWebhook(headers: Record<string, string | string[] | undefined>) {
    return headers['verif-hash'] === 'test-hash';
  }
}

export async function createTestApp(
  overrides: { provide: unknown; useValue: unknown }[] = [],
  opts: { realPayments?: boolean } = {},
) {
  const email = new FakeEmailProvider();
  const payments = new FakePaymentProvider();
  let builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EMAIL_PROVIDER)
    .useValue(email);
  if (!opts.realPayments)
    builder = builder.overrideProvider(PAYMENT_PROVIDER).useValue(payments);
  for (const o of overrides)
    builder = builder.overrideProvider(o.provide).useValue(o.useValue);

  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({
    logger: false,
    rawBody: true,
  });
  configureApp(app);
  await app.init();
  return { app, email, payments, moduleRef };
}

// Creates a verified user directly in the DB and logs them in.
export async function createUser(
  app: INestApplication,
  opts: { kycApproved?: boolean } = {},
) {
  const prisma = app.get(PrismaService);
  const email = uniqueEmail('user');
  const password = 'Str0ngPass';
  await prisma.user.create({
    data: {
      email,
      firstName: 'Test',
      lastName: 'User',
      passwordHash: await argon2.hash(password),
      emailVerifiedAt: new Date(),
      country: 'NG',
      phone: '+2348012345678',
      kycStatus: opts.kycApproved ? 'APPROVED' : 'NOT_STARTED',
    },
  });
  const res = await request(app.getHttpServer())
    .post('/api/v1/auth/login')
    .send({ email, password });
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  return { user, email, token: res.body.accessToken as string };
}

export async function deleteUser(app: INestApplication, userId: string) {
  const prisma = app.get(PrismaService);
  await prisma.adminPayIn.deleteMany({
    where: { OR: [{ userId }, { adminId: userId }] },
  });
  // Includes the platform-side entries of this user's postings.
  await prisma.ledgerEntry.deleteMany({ where: { transaction: { userId } } });
  await prisma.ledgerTransaction.deleteMany({ where: { userId } });
  await prisma.ledgerAccount.deleteMany({ where: { userId } });
  await prisma.transfer.deleteMany({ where: { userId } });
  await prisma.splitExecution.deleteMany({ where: { userId } });
  await prisma.splitRule.deleteMany({ where: { userId } });
  await prisma.salaryPayment.deleteMany({ where: { userId } });
  await prisma.user.delete({ where: { id: userId } });
}

export const uniqueEmail = (tag: string) =>
  `e2e-${tag}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
