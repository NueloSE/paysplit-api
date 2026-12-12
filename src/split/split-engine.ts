// Pure allocation logic. No database or provider calls here, so it is easy to test.
//
// Rules (from the PRD):
// - Rules run by priority (1 first). Equal priority: the older rule runs first.
// - Percent rules use the ORIGINAL salary as the base, not what's left.
// - A rule is only paid in full. If it doesn't fit in what's left, it is skipped.
// - Percent amounts are rounded down to whole kobo, so we never allocate more than we have.
// - Whatever is left stays in the salary account.

export type RuleInput = {
  id: string;
  priority: number;
  createdAt: Date;
  method: 'FIXED' | 'PERCENT';
  amountKobo?: bigint | null; // for FIXED
  percentBps?: number | null; // for PERCENT, in basis points: 10% = 1000
};

export type AllocationResult = {
  ruleId: string;
  requestedKobo: bigint;
  amountKobo: bigint;
  availableKobo: bigint; // what was left when this rule's turn came
  outcome:
    'ALLOCATE' | 'SKIP_INSUFFICIENT_FUNDS' | 'SKIP_ZERO_AMOUNT' | 'SKIP_LIMIT';
};

// Transfer limits for verified users. Only applied to rules in `ruleIds`
// (payouts to beneficiaries); moving money into your own wallet isn't limited.
export type PayoutLimits = {
  ruleIds: Set<string>;
  perTransferKobo: bigint;
  dailyRemainingKobo: bigint;
};

export type SplitPlan = {
  allocations: AllocationResult[];
  allocatedKobo: bigint;
  remainingKobo: bigint;
};

export function requestedAmount(rule: RuleInput, baseKobo: bigint): bigint {
  if (rule.method === 'FIXED') {
    return rule.amountKobo ?? 0n;
  }
  // BigInt division always rounds down for positive numbers.
  return (baseKobo * BigInt(rule.percentBps ?? 0)) / 10000n;
}

export function sortRules<T extends RuleInput>(rules: T[]): T[] {
  return [...rules].sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.createdAt.getTime() - b.createdAt.getTime();
  });
}

export function planSplit(
  baseKobo: bigint,
  availableKobo: bigint,
  rules: RuleInput[],
  limits?: PayoutLimits,
): SplitPlan {
  let remaining = availableKobo;
  let dailyRemaining = limits?.dailyRemainingKobo ?? 0n;
  const allocations: AllocationResult[] = [];

  for (const rule of sortRules(rules)) {
    const requested = requestedAmount(rule, baseKobo);

    if (requested <= 0n) {
      allocations.push({
        ruleId: rule.id,
        requestedKobo: requested,
        amountKobo: 0n,
        availableKobo: remaining,
        outcome: 'SKIP_ZERO_AMOUNT',
      });
      continue;
    }

    if (requested > remaining) {
      allocations.push({
        ruleId: rule.id,
        requestedKobo: requested,
        amountKobo: 0n,
        availableKobo: remaining,
        outcome: 'SKIP_INSUFFICIENT_FUNDS',
      });
      continue;
    }

    const limited = limits?.ruleIds.has(rule.id);
    if (
      limited &&
      (requested > limits!.perTransferKobo || requested > dailyRemaining)
    ) {
      allocations.push({
        ruleId: rule.id,
        requestedKobo: requested,
        amountKobo: 0n,
        availableKobo: remaining,
        outcome: 'SKIP_LIMIT',
      });
      continue;
    }

    allocations.push({
      ruleId: rule.id,
      requestedKobo: requested,
      amountKobo: requested,
      availableKobo: remaining,
      outcome: 'ALLOCATE',
    });
    remaining -= requested;
    if (limited) dailyRemaining -= requested;
  }

  return {
    allocations,
    allocatedKobo: availableKobo - remaining,
    remainingKobo: remaining,
  };
}

export type ExecutionOutcome =
  'PENDING' | 'SUCCESSFUL' | 'PARTIALLY_COMPLETED' | 'FAILED';

// Overall status of a run, from the status of each allocation.
export function executionStatus(statuses: string[]): ExecutionOutcome {
  if (statuses.length === 0) return 'FAILED';
  if (statuses.includes('PENDING')) return 'PENDING';

  const succeeded = statuses.filter((s) => s === 'SUCCESS').length;
  if (succeeded === statuses.length) return 'SUCCESSFUL';
  if (succeeded > 0) return 'PARTIALLY_COMPLETED';
  return 'FAILED';
}
