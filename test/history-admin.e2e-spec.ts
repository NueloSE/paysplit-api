import { INestApplication } from '@nestjs/common';
import { JobsService } from '../src/jobs/jobs.service';
import { createTestApp, createUser, FakePaymentProvider } from './helpers';
import { moneyHelpers, naira, uniqueRef } from './money-helpers';

describe('History, statements, dashboard and admin (e2e)', () => {
  let app: INestApplication;
  let payments: FakePaymentProvider;
  let h: ReturnType<typeof moneyHelpers>;

  // One user with a salary, a wallet allocation, a wallet move and a failed transfer.
  let user: Awaited<ReturnType<typeof h.newUser>>;
  let walletId: string;

  beforeAll(async () => {
    ({ app, payments } = await createTestApp());
    h = moneyHelpers(app, payments);

    user = await h.newUser();
    walletId = await h.addWalletRule(
      user.token,
      'Rent',
      { method: 'FIXED', amountKobo: naira(100_000) },
      1,
    );
    await h.addBeneficiaryRule(user.token, naira(50_000));
    payments.nextTransferStatus = 'FAILED';
    await h.paySalary(user.user.id, naira(600_000));
    payments.nextTransferStatus = 'PENDING';
  });

  afterAll(async () => {
    await h.cleanup();
    await app.close();
  });

  const get = (url: string, token = user.token) => h.as(token).get(url);

  describe('Move to Salary Account', () => {
    const move = (amountKobo: number, key?: string) => {
      const req = h
        .as(user.token)
        .post(`/api/v1/wallets/${walletId}/move-to-salary`, { amountKobo });
      return key ? req.set('Idempotency-Key', key) : req;
    };

    it('moves money once per Idempotency-Key and rejects more than the balance', async () => {
      const key = `move-${uniqueRef()}`;
      const first = await move(naira(30_000), key).expect(200);
      const again = await move(naira(30_000), key).expect(200);

      expect(again.body.transactionId).toBe(first.body.transactionId);
      expect(first.body.walletBalanceKobo).toBe(naira(70_000));
      expect(await h.walletBalance(user.user.id, walletId)).toBe(
        BigInt(naira(70_000)),
      );
      // 600k - 100k (wallet) + 30k (moved back); the failed 50k transfer was returned
      expect(await h.salaryBalance(user.user.id)).toBe(BigInt(naira(530_000)));

      const tooMuch = await move(naira(80_000), `move-${uniqueRef()}`).expect(
        400,
      );
      expect(tooMuch.body.code).toBe('INSUFFICIENT_WALLET_BALANCE');
      await move(naira(1_000)).expect(400); // key required

      const wallet = await get(`/api/v1/wallets/${walletId}`).expect(200);
      expect(wallet.body.totalMovedToSalaryKobo).toBe(naira(30_000));
    });
  });

  describe('Transaction history', () => {
    it('lists every kind of movement, newest first', async () => {
      const res = await get('/api/v1/transactions').expect(200);
      const types = res.body.items.map((t: { type: string }) => t.type);
      expect(types).toEqual(
        expect.arrayContaining([
          'SALARY_RECEIVED',
          'WALLET_ALLOCATION',
          'BENEFICIARY_TRANSFER',
          'REVERSAL',
          'WALLET_TO_SALARY',
        ]),
      );
      // Settlement postings are folded into the transfer row, never listed twice.
      expect(
        res.body.items.filter(
          (t: { type: string }) => t.type === 'BENEFICIARY_TRANSFER',
        ),
      ).toHaveLength(1);
    });

    it('filters by type, status, wallet and search text', async () => {
      const failed = await get('/api/v1/transactions?status=FAILED').expect(
        200,
      );
      expect(failed.body.items).toHaveLength(1);
      expect(failed.body.items[0].type).toBe('BENEFICIARY_TRANSFER');
      expect(failed.body.items[0].statusNote).toContain(
        'returned to your salary account',
      );

      const salary = await get(
        '/api/v1/transactions?type=SALARY_RECEIVED',
      ).expect(200);
      expect(salary.body.items).toHaveLength(1);
      expect(salary.body.items[0].amountKobo).toBe(naira(600_000));

      const wallet = await get(
        `/api/v1/transactions?walletId=${walletId}`,
      ).expect(200);
      expect(
        wallet.body.items.map((t: { type: string }) => t.type).sort(),
      ).toEqual(['WALLET_ALLOCATION', 'WALLET_TO_SALARY']);

      const search = await get('/api/v1/transactions?q=rent').expect(200);
      expect(search.body.items.length).toBeGreaterThanOrEqual(2);

      await get('/api/v1/transactions?type=NOPE').expect(400);
    });

    it('pages with a cursor', async () => {
      const page1 = await get('/api/v1/transactions?limit=2').expect(200);
      expect(page1.body.items).toHaveLength(2);
      const page2 = await get(
        `/api/v1/transactions?limit=2&cursor=${page1.body.nextCursor}`,
      ).expect(200);
      expect(page2.body.items[0].id).not.toBe(page1.body.items[1].id);
    });

    it('shows details and gives receipts only for completed transactions', async () => {
      const salary = (await get('/api/v1/transactions?type=SALARY_RECEIVED'))
        .body.items[0];
      const detail = await get(`/api/v1/transactions/${salary.id}`).expect(200);
      expect(detail.body.providerReference).toBeTruthy();
      expect(detail.body.receiptAvailable).toBe(true);

      const json = await get(
        `/api/v1/transactions/${salary.id}/receipt?format=json`,
      ).expect(200);
      expect(json.body.amountKobo).toBe(naira(600_000));
      expect(json.body.destination).toBe('Salary account');

      const pdf = await get(`/api/v1/transactions/${salary.id}/receipt`)
        .buffer(true)
        .expect(200);
      expect(pdf.headers['content-type']).toBe('application/pdf');
      expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');

      const failed = (await get('/api/v1/transactions?status=FAILED')).body
        .items[0];
      const refused = await get(
        `/api/v1/transactions/${failed.id}/receipt`,
      ).expect(409);
      expect(refused.body.code).toBe('RECEIPT_NOT_AVAILABLE');
    });

    it("does not show another user's transaction", async () => {
      const salary = (await get('/api/v1/transactions?type=SALARY_RECEIVED'))
        .body.items[0];
      const stranger = await h.newUser();
      await get(`/api/v1/transactions/${salary.id}`, stranger.token).expect(
        404,
      );
    });
  });

  describe('Statements', () => {
    const monthAgo = new Date(
      Date.now() - 30 * 24 * 60 * 60 * 1000,
    ).toISOString();

    it('reconciles: opening + money in - money out = closing = live balance', async () => {
      const res = await get(
        `/api/v1/statements?format=json&from=${monthAgo}`,
      ).expect(200);
      const s = res.body;
      expect(s.openingBalanceKobo).toBe(0);
      expect(s.openingBalanceKobo + s.totalInKobo - s.totalOutKobo).toBe(
        s.closingBalanceKobo,
      );
      expect(BigInt(s.closingBalanceKobo)).toBe(
        await h.salaryBalance(user.user.id),
      );
      expect(s.lines[s.lines.length - 1].balanceKobo).toBe(
        s.closingBalanceKobo,
      );
    });

    it('uses the balance before the period as the opening balance', async () => {
      const from = new Date(Date.now() + 1000).toISOString();
      const to = new Date(Date.now() + 2000).toISOString();
      const res = await get(
        `/api/v1/statements?format=json&from=${from}&to=${to}`,
      ).expect(200);
      expect(BigInt(res.body.openingBalanceKobo)).toBe(
        await h.salaryBalance(user.user.id),
      );
      expect(res.body.lines).toHaveLength(0);
    });

    it('downloads CSV and PDF, and does wallet statements', async () => {
      const csv = await get(`/api/v1/statements?from=${monthAgo}`).expect(200);
      expect(csv.headers['content-type']).toContain('text/csv');
      expect(csv.headers['content-disposition']).toContain('.csv');
      expect(csv.text).toContain('"Opening balance (NGN)"');

      const pdf = await get('/api/v1/statements?format=pdf')
        .buffer(true)
        .expect(200);
      expect(pdf.headers['content-type']).toBe('application/pdf');

      const wallet = await get(
        `/api/v1/statements?format=json&from=${monthAgo}&walletId=${walletId}`,
      ).expect(200);
      expect(wallet.body.accountName).toBe('Wallet: Rent');
      expect(wallet.body.closingBalanceKobo).toBe(naira(70_000));

      await get('/api/v1/statements?from=2026-12-10&to=2026-12-01').expect(400);
      await get('/api/v1/statements?from=2020-01-01').expect(400); // more than a year
    });
  });

  describe('Dashboard', () => {
    it('summarises the month from the ledger without double counting', async () => {
      const res = await get('/api/v1/dashboard').expect(200);
      const d = res.body;
      expect(d.salaryReceivedKobo).toBe(naira(600_000));
      expect(d.allocatedToWalletsKobo).toBe(naira(100_000)); // the wallet move isn't new income or allocation
      expect(d.sentToBeneficiariesKobo).toBe(0); // the transfer failed
      expect(d.totalWalletBalanceKobo).toBe(naira(70_000));
      expect(d.salaryAccountBalanceKobo).toBe(naira(530_000));
      expect(d.canRunNow).toBe(true);
      expect(d.prompts.map((p: { code: string }) => p.code)).toContain(
        'SET_SALARY_DAY',
      );
      expect(d.salaryAccount.accountNumber).toBe('0067100155');
      expect(d.recentTransactions.length).toBeGreaterThan(0);
    });
  });

  describe('Admin', () => {
    let adminToken: string;
    let jobs: JobsService;

    beforeAll(async () => {
      const admin = await createUser(app);
      await h.prisma.user.update({
        where: { id: admin.user.id },
        data: { role: 'ADMIN' },
      });
      h.track(admin.user.id);
      adminToken = admin.token;
      jobs = app.get(JobsService);
    });

    const startPayIn = (
      userId: string,
      amountKobo: number,
      key = `payin-${uniqueRef()}`,
    ) =>
      h
        .as(adminToken)
        .post(`/api/v1/admin/users/${userId}/pay-ins`, { amountKobo })
        .set('Idempotency-Key', key);

    it('is closed to customers', async () => {
      await get('/api/v1/admin/stats').expect(403);
      await h
        .as(user.token)
        .post(`/api/v1/admin/users/${user.user.id}/pay-ins`, {
          amountKobo: 10_000,
        })
        .expect(403);
    });

    it('shows stats and which users can receive a test pay-in', async () => {
      const stats = await get('/api/v1/admin/stats', adminToken).expect(200);
      expect(stats.body.totalUsers).toBe(
        stats.body.verifiedUsers + stats.body.unverifiedUsers,
      );

      const list = await get(
        `/api/v1/admin/users?q=${encodeURIComponent(user.email)}`,
        adminToken,
      ).expect(200);
      expect(list.body.items[0].payIn.eligible).toBe(true);

      const detail = await get(
        `/api/v1/admin/users/${user.user.id}`,
        adminToken,
      ).expect(200);
      expect(detail.body.payIn.activeRules).toHaveLength(2);
      expect(detail.body.beneficiaries[0].accountNumberMasked).toBe(
        '******0031',
      );
      expect(JSON.stringify(detail.body)).not.toContain(
        'accountNumberEncrypted',
      );
    });

    it('refuses a pay-in for a user who is not verified', async () => {
      const unverified = await createUser(app);
      h.track(unverified.user.id);
      const res = await startPayIn(unverified.user.id, naira(1_000)).expect(
        400,
      );
      expect(res.body.code).toBe('NOT_ELIGIBLE_FOR_PAY_IN');
    });

    it('starts a test pay-in that is confirmed by the provider webhook and then split', async () => {
      const target = await h.newUser();
      await h.addWalletRule(
        target.token,
        'Savings',
        { method: 'PERCENT', percentage: 10 },
        1,
      );

      const key = `payin-${uniqueRef()}`;
      const started = await startPayIn(
        target.user.id,
        naira(600_000),
        key,
      ).expect(201);
      expect(started.body.status).toBe('REQUESTED'); // not shown as received yet
      expect(started.body.split).toBeNull();

      const again = await startPayIn(
        target.user.id,
        naira(600_000),
        key,
      ).expect(201);
      expect(again.body.id).toBe(started.body.id);
      expect(
        payments.testPayIns.filter(
          (p) => p.reference === `adminpay-${started.body.id}`,
        ),
      ).toHaveLength(1);

      // Flutterwave confirms the charge.
      await h
        .sendWebhook({
          event: 'charge.completed',
          data: { id: `FLW-adminpay-${started.body.id}`, status: 'successful' },
        })
        .expect(200);

      const done = await get(
        `/api/v1/admin/pay-ins/${started.body.id}`,
        adminToken,
      ).expect(200);
      expect(done.body.status).toBe('CONFIRMED');
      expect(done.body.amountConfirmedKobo).toBe(naira(600_000));
      expect(done.body.initiatedBy.id).toBeDefined();
      expect(done.body.split.status).toBe('SUCCESSFUL');
      expect(done.body.split.allocations[0].amountKobo).toBe(naira(60_000));
      expect(done.body.split.remainingKobo).toBe(naira(540_000));

      const payment = await h.prisma.salaryPayment.findFirstOrThrow({
        where: { userId: target.user.id },
      });
      expect(payment.isTest).toBe(true);

      // A test pay-in isn't counted as real salary on the user's dashboard.
      const dash = await get('/api/v1/dashboard', target.token).expect(200);
      expect(dash.body.salaryReceivedKobo).toBe(0);
      expect(dash.body.testPayInsReceivedKobo).toBe(naira(600_000));
    });

    it('confirms a test pay-in by polling when no webhook arrives', async () => {
      const target = await h.newUser();
      const started = await startPayIn(target.user.id, naira(5_000)).expect(
        201,
      );

      await jobs.confirmTestPayIns(0);

      const done = await get(
        `/api/v1/admin/pay-ins/${started.body.id}`,
        adminToken,
      ).expect(200);
      expect(done.body.status).toBe('CONFIRMED');
      expect(await h.salaryBalance(target.user.id)).toBe(BigInt(naira(5_000)));

      const list = await get(
        `/api/v1/admin/salary-payments?userId=${target.user.id}&isTest=true`,
        adminToken,
      ).expect(200);
      expect(list.body.items).toHaveLength(1);
    });
  });
});
