import { executionStatus, planSplit, RuleInput } from './split-engine';

const naira = (n: number) => BigInt(Math.round(n * 100));

function rule(
  id: string,
  priority: number,
  method: 'FIXED' | 'PERCENT',
  value: number,
  createdAt = new Date('2026-01-01'),
): RuleInput {
  return method === 'FIXED'
    ? { id, priority, createdAt, method, amountKobo: naira(value) }
    : { id, priority, createdAt, method, percentBps: value * 100 };
}

describe('planSplit', () => {
  it('splits the example from the brief', () => {
    const salary = naira(600_000);
    const plan = planSplit(salary, salary, [
      rule('tithe', 1, 'PERCENT', 10),
      rule('mum', 2, 'FIXED', 100_000),
      rule('brother', 3, 'FIXED', 50_000),
      rule('savings', 4, 'FIXED', 200_000),
    ]);

    expect(plan.allocations.map((a) => a.amountKobo)).toEqual([
      naira(60_000),
      naira(100_000),
      naira(50_000),
      naira(200_000),
    ]);
    expect(plan.allocatedKobo).toBe(naira(410_000));
    expect(plan.remainingKobo).toBe(naira(190_000));
  });

  it('uses the original salary as the base for every percent rule', () => {
    const salary = naira(100_000);
    const plan = planSplit(salary, salary, [
      rule('a', 1, 'PERCENT', 50),
      rule('b', 2, 'PERCENT', 20),
    ]);

    // 20% of 100k, not 20% of the 50k that was left
    expect(plan.allocations[1].amountKobo).toBe(naira(20_000));
  });

  it('skips a fixed rule that does not fit instead of paying part of it', () => {
    const salary = naira(100_000);
    const plan = planSplit(salary, salary, [
      rule('rent', 1, 'FIXED', 80_000),
      rule('mum', 2, 'FIXED', 50_000),
      rule('data', 3, 'FIXED', 10_000),
    ]);

    expect(plan.allocations[1]).toMatchObject({
      outcome: 'SKIP_INSUFFICIENT_FUNDS',
      requestedKobo: naira(50_000),
      availableKobo: naira(20_000),
      amountKobo: 0n,
    });
    // later rules still get their turn
    expect(plan.allocations[2].outcome).toBe('ALLOCATE');
    expect(plan.remainingKobo).toBe(naira(10_000));
  });

  it('runs equal priorities oldest first', () => {
    const salary = naira(1_000);
    const plan = planSplit(salary, salary, [
      rule('newer', 1, 'FIXED', 800, new Date('2026-02-01')),
      rule('older', 1, 'FIXED', 800, new Date('2026-01-01')),
    ]);

    expect(plan.allocations[0]).toMatchObject({
      ruleId: 'older',
      outcome: 'ALLOCATE',
    });
    expect(plan.allocations[1]).toMatchObject({
      ruleId: 'newer',
      outcome: 'SKIP_INSUFFICIENT_FUNDS',
    });
  });

  it('rounds percent amounts down to whole kobo', () => {
    // 33.33% of 1,000.01 naira = 33,330.3333 kobo -> 33,330 kobo
    const salary = 100_001n;
    const plan = planSplit(salary, salary, [
      {
        id: 'a',
        priority: 1,
        createdAt: new Date(),
        method: 'PERCENT',
        percentBps: 3333,
      },
    ]);
    expect(plan.allocations[0].amountKobo).toBe(33_330n);
  });

  it('can only spend what is available, even when the base is larger', () => {
    // Run Now: base is the original salary, but only 50k is still unallocated
    const plan = planSplit(naira(600_000), naira(50_000), [
      rule('tithe', 1, 'PERCENT', 10), // asks for 60k
      rule('small', 2, 'FIXED', 20_000),
    ]);
    expect(plan.allocations[0].outcome).toBe('SKIP_INSUFFICIENT_FUNDS');
    expect(plan.allocations[1].outcome).toBe('ALLOCATE');
    expect(plan.remainingKobo).toBe(naira(30_000));
  });

  it('skips a percent rule that rounds to zero', () => {
    const plan = planSplit(50n, 50n, [
      {
        id: 'tiny',
        priority: 1,
        createdAt: new Date(),
        method: 'PERCENT',
        percentBps: 1,
      },
    ]);
    expect(plan.allocations[0].outcome).toBe('SKIP_ZERO_AMOUNT');
    expect(plan.remainingKobo).toBe(50n);
  });

  it('never allocates more than is available (random rule sets)', () => {
    for (let i = 0; i < 500; i++) {
      const salary = BigInt(Math.floor(Math.random() * 100_000_000));
      const rules: RuleInput[] = Array.from({ length: 6 }, (_, j) =>
        Math.random() < 0.5
          ? {
              id: `f${j}`,
              priority: 1 + (j % 3),
              createdAt: new Date(j),
              method: 'FIXED',
              amountKobo: BigInt(Math.floor(Math.random() * 40_000_000)),
            }
          : {
              id: `p${j}`,
              priority: 1 + (j % 3),
              createdAt: new Date(j),
              method: 'PERCENT',
              percentBps: Math.floor(Math.random() * 10_000),
            },
      );
      const plan = planSplit(salary, salary, rules);
      const sum = plan.allocations.reduce((s, a) => s + a.amountKobo, 0n);

      expect(sum).toBe(plan.allocatedKobo);
      expect(plan.allocatedKobo + plan.remainingKobo).toBe(salary);
      expect(plan.remainingKobo >= 0n).toBe(true);
    }
  });
});

describe('planSplit with payout limits', () => {
  it('skips a payout over the per-transfer limit and lets later rules use the money', () => {
    const salary = naira(2_000_000);
    const plan = planSplit(
      salary,
      salary,
      [
        rule('landlord', 1, 'FIXED', 1_500_000),
        rule('mum', 2, 'FIXED', 400_000),
      ],
      {
        ruleIds: new Set(['landlord', 'mum']),
        perTransferKobo: naira(1_000_000),
        dailyRemainingKobo: naira(5_000_000),
      },
    );
    expect(plan.allocations[0].outcome).toBe('SKIP_LIMIT');
    expect(plan.allocations[1].outcome).toBe('ALLOCATE');
    expect(plan.remainingKobo).toBe(naira(1_600_000));
  });

  it('stops payouts once the daily limit is used up, but not wallet moves', () => {
    const salary = naira(1_000_000);
    const plan = planSplit(
      salary,
      salary,
      [
        rule('a', 1, 'FIXED', 300_000),
        rule('b', 2, 'FIXED', 300_000),
        rule('wallet', 3, 'FIXED', 300_000),
      ],
      {
        ruleIds: new Set(['a', 'b']),
        perTransferKobo: naira(1_000_000),
        dailyRemainingKobo: naira(500_000),
      },
    );
    expect(plan.allocations.map((a) => a.outcome)).toEqual([
      'ALLOCATE',
      'SKIP_LIMIT',
      'ALLOCATE',
    ]);
  });
});

describe('executionStatus', () => {
  it('is successful when everything succeeded', () => {
    expect(executionStatus(['SUCCESS', 'SUCCESS'])).toBe('SUCCESSFUL');
  });
  it('is partial when some succeeded and some were skipped or failed', () => {
    expect(executionStatus(['SUCCESS', 'SKIPPED_INSUFFICIENT_FUNDS'])).toBe(
      'PARTIALLY_COMPLETED',
    );
    expect(executionStatus(['SUCCESS', 'FAILED'])).toBe('PARTIALLY_COMPLETED');
  });
  it('is pending while any transfer is still pending', () => {
    expect(executionStatus(['SUCCESS', 'PENDING'])).toBe('PENDING');
  });
  it('is failed when nothing succeeded', () => {
    expect(executionStatus(['FAILED', 'SKIPPED_INSUFFICIENT_FUNDS'])).toBe(
      'FAILED',
    );
  });
});
