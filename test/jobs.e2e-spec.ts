import { INestApplication } from '@nestjs/common';
import { JobsService, MAX_TRANSFER_ATTEMPTS } from '../src/jobs/jobs.service';
import { ProviderError } from '../src/payments/payment.provider';
import { createTestApp, FakePaymentProvider } from './helpers';
import { moneyHelpers, naira, uniqueRef } from './money-helpers';

// The background jobs that repair half-finished work. Each test calls the
// job directly with "older than 0" instead of waiting for the schedule.
describe('Background jobs (e2e)', () => {
  let app: INestApplication;
  let payments: FakePaymentProvider;
  let jobs: JobsService;
  let h: ReturnType<typeof moneyHelpers>;

  beforeAll(async () => {
    ({ app, payments } = await createTestApp());
    jobs = app.get(JobsService);
    h = moneyHelpers(app, payments);
  });

  afterEach(() => {
    payments.transferError = null;
    payments.nextTransferStatus = 'PENDING';
  });

  afterAll(async () => {
    await h.cleanup();
    await app.close();
  });

  const sentWith = (reference: string) =>
    payments.transfers.filter((t) => t.reference === reference).length;

  it('re-sends a transfer that timed out before the provider got it, exactly once', async () => {
    const { user, token } = await h.newUser();
    await h.addBeneficiaryRule(token, naira(50_000));

    payments.transferError = new ProviderError(
      'Flutterwave unreachable: timeout',
      true,
    );
    await h.paySalary(user.id, naira(200_000));

    const transfer = await h.prisma.transfer.findFirstOrThrow({
      where: { userId: user.id },
    });
    expect(transfer.status).toBe('RETRYING');
    expect(sentWith(transfer.reference)).toBe(0);

    payments.transferError = null;
    payments.nextTransferStatus = 'SUCCESS';
    await jobs.reconcileTransfers(0);
    await jobs.reconcileTransfers(0); // running again changes nothing

    expect(
      (
        await h.prisma.transfer.findUniqueOrThrow({
          where: { id: transfer.id },
        })
      ).status,
    ).toBe('SUCCESS');
    expect(sentWith(transfer.reference)).toBe(1);
    expect(await h.salaryBalance(user.id)).toBe(BigInt(naira(150_000)));
  });

  it('settles a pending transfer from the provider status without sending it again', async () => {
    const { user, token } = await h.newUser();
    await h.addBeneficiaryRule(token, naira(50_000));

    await h.paySalary(user.id, naira(200_000)); // provider answers PENDING
    const transfer = await h.prisma.transfer.findFirstOrThrow({
      where: { userId: user.id },
    });
    expect(transfer.status).toBe('PENDING');

    payments.nextTransferStatus = 'SUCCESS'; // the bank has now paid it, but the webhook never came
    await jobs.reconcileTransfers(0);

    expect(
      (
        await h.prisma.transfer.findUniqueOrThrow({
          where: { id: transfer.id },
        })
      ).status,
    ).toBe('SUCCESS');
    expect(sentWith(transfer.reference)).toBe(1);
  });

  it('gives up after the maximum attempts and returns the money', async () => {
    const { user, token } = await h.newUser();
    await h.addBeneficiaryRule(token, naira(50_000));

    payments.transferError = new ProviderError(
      'Flutterwave unreachable: timeout',
      true,
    );
    await h.paySalary(user.id, naira(200_000));
    const transfer = await h.prisma.transfer.findFirstOrThrow({
      where: { userId: user.id },
    });
    await h.prisma.transfer.update({
      where: { id: transfer.id },
      data: { attempts: MAX_TRANSFER_ATTEMPTS },
    });

    await jobs.reconcileTransfers(0);

    const after = await h.prisma.transfer.findUniqueOrThrow({
      where: { id: transfer.id },
    });
    expect(after.status).toBe('FAILED');
    expect(await h.salaryBalance(user.id)).toBe(BigInt(naira(200_000)));
  });

  it('splits a salary payment that was saved but never split', async () => {
    const { user, token } = await h.newUser();
    const walletId = await h.addWalletRule(
      token,
      'Savings',
      { method: 'FIXED', amountKobo: naira(30_000) },
      1,
    );

    // As if the server stopped right after saving the payment.
    const account = await h.prisma.salaryAccount.findUniqueOrThrow({
      where: { userId: user.id },
    });
    const payment = await h.prisma.salaryPayment.create({
      data: {
        userId: user.id,
        salaryAccountId: account.id,
        provider: 'fake',
        providerRef: uniqueRef(),
        amountKobo: BigInt(naira(100_000)),
        receivedAt: new Date(),
      },
    });
    await h.ledger.recordSalaryReceived(h.prisma, {
      userId: user.id,
      amountKobo: payment.amountKobo,
      salaryPaymentId: payment.id,
    });

    await jobs.catchUpSalarySplits(0);
    await jobs.catchUpSalarySplits(0);

    expect(
      await h.prisma.splitExecution.count({ where: { userId: user.id } }),
    ).toBe(1);
    expect(await h.walletBalance(user.id, walletId)).toBe(
      BigInt(naira(30_000)),
    );
    const checked = await h.prisma.salaryPayment.findUniqueOrThrow({
      where: { id: payment.id },
    });
    expect(checked.autoSplitCheckedAt).not.toBeNull();
  });

  it('retries a webhook that failed the first time', async () => {
    const { user } = await h.newUser();
    const ref = uniqueRef();

    // Flutterwave can't find the transaction yet, so processing fails.
    await h
      .sendWebhook({
        event: 'charge.completed',
        data: { id: ref, status: 'successful' },
      })
      .expect(200);
    const event = await h.prisma.webhookEvent.findUniqueOrThrow({
      where: {
        provider_eventKey: {
          provider: 'flutterwave',
          eventKey: `charge:${ref}`,
        },
      },
    });
    expect(event.processedAt).toBeNull();
    expect(event.error).toBeTruthy();

    payments.addPayIn(ref, BigInt(naira(80_000)), `va-${user.id}`);
    await jobs.retryWebhooks(0);

    const after = await h.prisma.webhookEvent.findUniqueOrThrow({
      where: { id: event.id },
    });
    expect(after.processedAt).not.toBeNull();
    expect(await h.salaryBalance(user.id)).toBe(BigInt(naira(80_000)));
    await h.prisma.webhookEvent.delete({ where: { id: event.id } });
  });

  it('reminds users the day before their salary day, once', async () => {
    const { user } = await h.newUser();
    await h.prisma.user.update({
      where: { id: user.id },
      data: { salaryDay: 31 },
    });

    // 29 April 2027, 10:00 Lagos. Tomorrow is the 30th, the last day of
    // April, so salary day 31 is paid tomorrow.
    const now = new Date('2027-04-29T09:00:00Z');
    await jobs.sendSalaryReminders(now);
    await jobs.sendSalaryReminders(now);

    const reminders = await h.prisma.notification.findMany({
      where: { userId: user.id, type: 'salary.reminder' },
    });
    expect(reminders).toHaveLength(1);
    expect(reminders[0].body).toContain('no active split rules');
  });
});
