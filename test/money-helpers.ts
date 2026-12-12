import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { LedgerService } from '../src/ledger/ledger.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createUser, deleteUser, FakePaymentProvider } from './helpers';

export const naira = (n: number) => n * 100;
export const uniqueRef = () =>
  `${Date.now()}${Math.floor(Math.random() * 1e6)}`;

// Shared steps for the tests that move money: users with a salary account,
// rules, pay-ins through the webhook and ledger balances.
export function moneyHelpers(
  app: INestApplication,
  payments: FakePaymentProvider,
) {
  const prisma = app.get(PrismaService);
  const ledger = app.get(LedgerService);
  const userIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const as = (token: string) => ({
    get: (url: string) => http().get(url).auth(token, { type: 'bearer' }),
    post: (url: string, body?: object) =>
      http().post(url).auth(token, { type: 'bearer' }).send(body),
  });

  // A KYC-approved user with a salary account.
  async function newUser() {
    const u = await createUser(app, { kycApproved: true });
    userIds.push(u.user.id);
    await prisma.salaryAccount.create({
      data: {
        userId: u.user.id,
        provider: 'fake',
        providerRef: `VA-va-${u.user.id}`,
        accountNumber: '0067100155',
        accountName: 'Test User PaySplit',
        bankName: 'Mock Bank',
      },
    });
    return u;
  }

  async function addWalletRule(
    token: string,
    name: string,
    rule: object,
    priority: number,
  ) {
    const wallet = await as(token)
      .post('/api/v1/wallets', { name, category: 'SAVINGS' })
      .expect(201);
    const created = await as(token)
      .post('/api/v1/rules', {
        name,
        destinationType: 'WALLET',
        destinationId: wallet.body.id,
        priority,
        ...rule,
      })
      .expect(201);
    await as(token)
      .post(`/api/v1/rules/${created.body.id}/activate`)
      .expect(200);
    return wallet.body.id as string;
  }

  async function addBeneficiaryRule(token: string, amountKobo: number) {
    const ben = await as(token)
      .post('/api/v1/beneficiaries', {
        name: 'Mum',
        category: 'FAMILY',
        bankCode: '044',
        accountNumber: '0690000031',
      })
      .expect(201);
    const created = await as(token)
      .post('/api/v1/rules', {
        name: 'Mum',
        destinationType: 'BENEFICIARY',
        destinationId: ben.body.id,
        method: 'FIXED',
        amountKobo,
        priority: 1,
      })
      .expect(201);
    await as(token)
      .post(`/api/v1/rules/${created.body.id}/activate`)
      .expect(200);
  }

  function sendWebhook(body: object, hash = 'test-hash') {
    return http()
      .post('/api/v1/webhooks/flutterwave')
      .set('verif-hash', hash)
      .send(body);
  }

  async function paySalary(userId: string, amountKobo: number) {
    const ref = uniqueRef();
    payments.addPayIn(ref, BigInt(amountKobo), `va-${userId}`);
    await sendWebhook({
      event: 'charge.completed',
      data: { id: ref, status: 'successful' },
    }).expect(200);
    return ref;
  }

  const salaryBalance = async (userId: string) =>
    ledger.balance(prisma, await ledger.salary(prisma, userId));
  const walletBalance = async (userId: string, walletId: string) =>
    ledger.balance(prisma, await ledger.wallet(prisma, userId, walletId));

  // Adds a user created elsewhere to the cleanup list.
  const track = (userId: string) => userIds.push(userId);

  async function cleanup() {
    for (const id of userIds) await deleteUser(app, id);
  }

  return {
    prisma,
    ledger,
    as,
    newUser,
    addWalletRule,
    addBeneficiaryRule,
    sendWebhook,
    paySalary,
    salaryBalance,
    walletBalance,
    track,
    cleanup,
  };
}
