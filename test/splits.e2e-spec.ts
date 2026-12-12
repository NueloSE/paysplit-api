import { INestApplication } from '@nestjs/common';
import { createTestApp, FakePaymentProvider } from './helpers';
import { moneyHelpers, naira, uniqueRef } from './money-helpers';

// The money-safety scenarios: duplicate webhooks, percent base, skipping,
// concurrent runs, failed transfers and replayed transfer webhooks.
describe('Salary split (e2e)', () => {
  let app: INestApplication;
  let payments: FakePaymentProvider;
  let h: ReturnType<typeof moneyHelpers>;

  beforeAll(async () => {
    ({ app, payments } = await createTestApp());
    h = moneyHelpers(app, payments);
  });

  afterAll(async () => {
    await h.cleanup();
    await app.close();
  });

  it('rejects a webhook with the wrong secret hash', async () => {
    await h
      .sendWebhook(
        { event: 'charge.completed', data: { id: uniqueRef() } },
        'wrong',
      )
      .expect(401);
  });

  it('records a duplicate pay-in webhook once and splits it once', async () => {
    const { user, token } = await h.newUser();
    const walletId = await h.addWalletRule(
      token,
      'Savings',
      { method: 'FIXED', amountKobo: naira(100_000) },
      1,
    );

    const ref = await h.paySalary(user.id, naira(600_000));
    const again = await h
      .sendWebhook({
        event: 'charge.completed',
        data: { id: ref, status: 'successful' },
      })
      .expect(200);
    expect(again.body.duplicate).toBe(true);

    expect(
      await h.prisma.salaryPayment.count({ where: { userId: user.id } }),
    ).toBe(1);
    expect(
      await h.prisma.splitExecution.count({ where: { userId: user.id } }),
    ).toBe(1);
    expect(await h.walletBalance(user.id, walletId)).toBe(
      BigInt(naira(100_000)),
    );
    expect(await h.salaryBalance(user.id)).toBe(BigInt(naira(500_000)));
  });

  it('works out percent rules on the original salary, not on what is left', async () => {
    const { user, token } = await h.newUser();
    await h.addWalletRule(
      token,
      'Rent',
      { method: 'FIXED', amountKobo: naira(100_000) },
      1,
    );
    const savingsId = await h.addWalletRule(
      token,
      'Savings',
      { method: 'PERCENT', percentage: 10 },
      2,
    );

    await h.paySalary(user.id, naira(600_000));

    expect(await h.walletBalance(user.id, savingsId)).toBe(
      BigInt(naira(60_000)),
    ); // 10% of 600k, not of 500k
    expect(await h.salaryBalance(user.id)).toBe(BigInt(naira(440_000)));
  });

  it('skips a rule that does not fit and still runs later rules that do', async () => {
    const { user, token } = await h.newUser();
    await h.addWalletRule(
      token,
      'Big',
      { method: 'FIXED', amountKobo: naira(500_000) },
      1,
    );
    const tooBigId = await h.addWalletRule(
      token,
      'Too big',
      { method: 'FIXED', amountKobo: naira(200_000) },
      2,
    );
    const smallId = await h.addWalletRule(
      token,
      'Small',
      { method: 'FIXED', amountKobo: naira(50_000) },
      3,
    );

    await h.paySalary(user.id, naira(600_000));

    const execution = await h.prisma.splitExecution.findFirstOrThrow({
      where: { userId: user.id },
      include: { allocations: true },
    });
    const statusOf = (name: string) =>
      execution.allocations.find((a) => a.ruleName === name)?.status;
    expect(statusOf('Big')).toBe('SUCCESS');
    expect(statusOf('Too big')).toBe('SKIPPED_INSUFFICIENT_FUNDS');
    expect(statusOf('Small')).toBe('SUCCESS');
    expect(execution.status).toBe('PARTIALLY_COMPLETED');

    // Never more out than came in.
    expect(execution.allocatedKobo + execution.remainingKobo).toBe(
      execution.availableKobo,
    );
    expect(await h.walletBalance(user.id, tooBigId)).toBe(0n);
    expect(await h.walletBalance(user.id, smallId)).toBe(BigInt(naira(50_000)));
    expect(await h.salaryBalance(user.id)).toBe(BigInt(naira(50_000)));
  });

  it('never spends the same money twice when several runs start at once', async () => {
    const { user, token } = await h.newUser();
    await h.paySalary(user.id, naira(600_000)); // no active rules yet, so it stays in the account
    const walletId = await h.addWalletRule(
      token,
      'Savings',
      { method: 'FIXED', amountKobo: naira(400_000) },
      1,
    );

    const results = await Promise.all(
      [1, 2, 3, 4, 5].map((i) =>
        h
          .as(token)
          .post('/api/v1/splits/run')
          .set('Idempotency-Key', `concurrent-${uniqueRef()}-${i}`),
      ),
    );
    results.forEach((r) => expect(r.status).toBe(200));

    const allocated = results.filter(
      (r) => r.body.allocations[0].status === 'SUCCESS',
    );
    expect(allocated).toHaveLength(1);
    expect(await h.walletBalance(user.id, walletId)).toBe(
      BigInt(naira(400_000)),
    );
    expect(await h.salaryBalance(user.id)).toBe(BigInt(naira(200_000)));
  }, 120_000); // the five runs wait for each other on purpose

  it('returns the first run when the same Idempotency-Key is sent again', async () => {
    const { user, token } = await h.newUser();
    await h.paySalary(user.id, naira(100_000));
    await h.addWalletRule(
      token,
      'Savings',
      { method: 'FIXED', amountKobo: naira(10_000) },
      1,
    );

    const key = `same-key-${uniqueRef()}`;
    const first = await h
      .as(token)
      .post('/api/v1/splits/run')
      .set('Idempotency-Key', key)
      .expect(200);
    const second = await h
      .as(token)
      .post('/api/v1/splits/run')
      .set('Idempotency-Key', key)
      .expect(200);

    expect(second.body.id).toBe(first.body.id);
    expect(
      await h.prisma.splitExecution.count({ where: { userId: user.id } }),
    ).toBe(1);
    expect(await h.salaryBalance(user.id)).toBe(BigInt(naira(90_000)));

    await h.as(token).post('/api/v1/splits/run').expect(400); // key is required
  });

  it('returns the money when a transfer fails, once, even if the webhook is replayed', async () => {
    const { user, token } = await h.newUser();
    await h.addBeneficiaryRule(token, naira(50_000));

    payments.nextTransferStatus = 'PENDING';
    await h.paySalary(user.id, naira(200_000));

    const transfer = await h.prisma.transfer.findFirstOrThrow({
      where: { userId: user.id },
    });
    expect(transfer.status).toBe('PENDING');
    expect(
      payments.transfers.filter((t) => t.reference === transfer.reference),
    ).toHaveLength(1);
    expect(await h.salaryBalance(user.id)).toBe(BigInt(naira(150_000))); // held while in flight

    // The bank rejects it.
    payments.nextTransferStatus = 'FAILED';
    const failed = {
      event: 'transfer.completed',
      data: {
        id: `T-${transfer.reference}`,
        status: 'FAILED',
        reference: transfer.reference,
      },
    };
    await h.sendWebhook(failed).expect(200);
    await h.sendWebhook(failed).expect(200); // replay

    const after = await h.prisma.transfer.findUniqueOrThrow({
      where: { id: transfer.id },
      include: { allocation: true },
    });
    expect(after.status).toBe('FAILED');
    expect(after.allocation?.status).toBe('FAILED');
    expect(await h.salaryBalance(user.id)).toBe(BigInt(naira(200_000)));
    expect(
      await h.prisma.ledgerTransaction.count({
        where: { transferId: transfer.id, type: 'PAYOUT_REVERSED' },
      }),
    ).toBe(1);

    // A late "successful" event can't bring a failed transfer back.
    payments.nextTransferStatus = 'SUCCESS';
    await h
      .sendWebhook({
        ...failed,
        data: { ...failed.data, status: 'SUCCESSFUL' },
      })
      .expect(200);
    expect(
      (
        await h.prisma.transfer.findUniqueOrThrow({
          where: { id: transfer.id },
        })
      ).status,
    ).toBe('FAILED');
    expect(
      await h.prisma.ledgerTransaction.count({
        where: { transferId: transfer.id, type: 'PAYOUT_SETTLED' },
      }),
    ).toBe(0);

    const execution = await h.prisma.splitExecution.findFirstOrThrow({
      where: { userId: user.id },
    });
    expect(execution.status).toBe('FAILED');
  });

  it('settles a successful transfer and completes the run', async () => {
    const { user, token } = await h.newUser();
    await h.addBeneficiaryRule(token, naira(50_000));

    payments.nextTransferStatus = 'SUCCESS';
    await h.paySalary(user.id, naira(200_000));

    const transfer = await h.prisma.transfer.findFirstOrThrow({
      where: { userId: user.id },
    });
    expect(transfer.status).toBe('SUCCESS');
    expect(await h.salaryBalance(user.id)).toBe(BigInt(naira(150_000)));
    expect(
      await h.ledger.balance(
        h.prisma,
        await h.ledger.payoutPending(h.prisma, user.id),
      ),
    ).toBe(0n);

    const run = await h.as(token).get('/api/v1/splits/executions').expect(200);
    expect(run.body[0].status).toBe('SUCCESSFUL');
    const detail = await h
      .as(token)
      .get(`/api/v1/splits/executions/${run.body[0].id}`)
      .expect(200);
    expect(detail.body.allocations[0].transfer.status).toBe('SUCCESS');
  });

  it('previews a split without saving anything', async () => {
    const { user, token } = await h.newUser();
    await h.paySalary(user.id, naira(100_000));
    await h.addWalletRule(
      token,
      'Savings',
      { method: 'PERCENT', percentage: 25 },
      1,
    );

    const res = await h.as(token).post('/api/v1/splits/preview').expect(200);
    expect(res.body.allocations[0].amountKobo).toBe(naira(25_000));
    expect(
      await h.prisma.splitExecution.count({ where: { userId: user.id } }),
    ).toBe(0);
  });
});
