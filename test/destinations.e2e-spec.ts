import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp, createUser, deleteUser } from './helpers';

describe('Wallets, beneficiaries and rules (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let owner: Awaited<ReturnType<typeof createUser>>;
  let stranger: Awaited<ReturnType<typeof createUser>>;

  beforeAll(async () => {
    ({ app } = await createTestApp());
    prisma = app.get(PrismaService);
    owner = await createUser(app);
    stranger = await createUser(app);
  });

  afterAll(async () => {
    await deleteUser(app, owner.user.id);
    await deleteUser(app, stranger.user.id);
    await app.close();
  });

  const as = (token: string) => ({
    get: (url: string) =>
      request(app.getHttpServer()).get(url).auth(token, { type: 'bearer' }),
    post: (url: string, body?: object) =>
      request(app.getHttpServer())
        .post(url)
        .auth(token, { type: 'bearer' })
        .send(body),
    patch: (url: string, body: object) =>
      request(app.getHttpServer())
        .patch(url)
        .auth(token, { type: 'bearer' })
        .send(body),
    delete: (url: string) =>
      request(app.getHttpServer()).delete(url).auth(token, { type: 'bearer' }),
  });

  let walletId: string;
  let beneficiaryId: string;
  let walletRuleId: string;

  it('creates a wallet with a target and shows zero balance', async () => {
    const res = await as(owner.token)
      .post('/api/v1/wallets', {
        name: 'Savings',
        category: 'SAVINGS',
        targetKobo: 50_000_000,
      })
      .expect(201);
    walletId = res.body.id;
    expect(res.body.balanceKobo).toBe(0);
    expect(res.body.targetProgressPercent).toBe(0);
  });

  it("does not let another user see someone else's wallet", async () => {
    await as(stranger.token).get(`/api/v1/wallets/${walletId}`).expect(404);
  });

  it('creates a beneficiary after verifying the account and masks the number', async () => {
    await as(owner.token)
      .post('/api/v1/beneficiaries', {
        name: 'Mum',
        category: 'FAMILY',
        bankCode: '044',
        accountNumber: '0000000000',
      })
      .expect(400);

    const res = await as(owner.token)
      .post('/api/v1/beneficiaries', {
        name: 'Mum',
        category: 'FAMILY',
        bankCode: '044',
        accountNumber: '0690000031',
      })
      .expect(201);
    beneficiaryId = res.body.id;
    expect(res.body.accountName).toBe('FORREST GREEN');
    expect(res.body.accountNumberMasked).toBe('******0031');
    expect(JSON.stringify(res.body)).not.toContain('0690000031');

    const stored = await prisma.beneficiary.findUniqueOrThrow({
      where: { id: beneficiaryId },
    });
    expect(stored.accountNumberEncrypted).not.toContain('0690000031');
  });

  it('creates draft rules and allows only one rule per destination', async () => {
    const rule = await as(owner.token)
      .post('/api/v1/rules', {
        name: 'Save',
        destinationType: 'WALLET',
        destinationId: walletId,
        method: 'PERCENT',
        percentage: 10,
        priority: 1,
      })
      .expect(201);
    walletRuleId = rule.body.id;
    expect(rule.body.status).toBe('DRAFT');

    const dup = await as(owner.token)
      .post('/api/v1/rules', {
        name: 'Again',
        destinationType: 'WALLET',
        destinationId: walletId,
        method: 'FIXED',
        amountKobo: 1000,
        priority: 2,
      })
      .expect(409);
    expect(dup.body.ruleId).toBe(walletRuleId);
  });

  it('rejects a rule pointing at another user’s wallet', async () => {
    await as(stranger.token)
      .post('/api/v1/rules', {
        name: 'Steal',
        destinationType: 'WALLET',
        destinationId: walletId,
        method: 'FIXED',
        amountKobo: 1000,
        priority: 1,
      })
      .expect(404);
  });

  it('blocks activation until KYC is approved', async () => {
    const res = await as(owner.token)
      .post(`/api/v1/rules/${walletRuleId}/activate`)
      .expect(403);
    expect(res.body.code).toBe('KYC_REQUIRED');

    await prisma.user.update({
      where: { id: owner.user.id },
      data: { kycStatus: 'APPROVED' },
    });
    const ok = await as(owner.token)
      .post(`/api/v1/rules/${walletRuleId}/activate`)
      .expect(200);
    expect(ok.body.status).toBe('ACTIVE');
  });

  it('rejects active percentage rules that add up to more than 100%', async () => {
    const rule = await as(owner.token)
      .post('/api/v1/rules', {
        name: 'Mum',
        destinationType: 'BENEFICIARY',
        destinationId: beneficiaryId,
        method: 'PERCENT',
        percentage: 95,
        priority: 2,
      })
      .expect(201);

    const res = await as(owner.token)
      .post(`/api/v1/rules/${rule.body.id}/activate`)
      .expect(400);
    expect(res.body.code).toBe('OVER_ALLOCATED');

    const stillDraft = await as(owner.token)
      .get(`/api/v1/rules/${rule.body.id}`)
      .expect(200);
    expect(stillDraft.body.status).toBe('DRAFT');
  });

  it('lists rules in priority order', async () => {
    const res = await as(owner.token).get('/api/v1/rules').expect(200);
    expect(res.body.map((r: { priority: number }) => r.priority)).toEqual([
      1, 2,
    ]);
  });

  it('deleting a wallet also removes its rule', async () => {
    await as(owner.token).delete(`/api/v1/wallets/${walletId}`).expect(204);
    await as(owner.token).get(`/api/v1/rules/${walletRuleId}`).expect(404);
  });
});
