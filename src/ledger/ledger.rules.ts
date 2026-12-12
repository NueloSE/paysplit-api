import { EntryDirection, LedgerAccountType } from '@prisma/client';

export type EntryInput = {
  accountId: string;
  direction: EntryDirection;
  amountKobo: bigint;
};

// Every posting must have at least one debit and one credit, only positive
// amounts, and total debits equal to total credits.
export function assertBalanced(entries: EntryInput[]): void {
  if (entries.length < 2) {
    throw new Error('A ledger transaction needs at least two entries');
  }

  let debits = 0n;
  let credits = 0n;
  for (const entry of entries) {
    if (entry.amountKobo <= 0n) {
      throw new Error('Ledger amounts must be positive');
    }
    if (entry.direction === 'DEBIT') debits += entry.amountKobo;
    else credits += entry.amountKobo;
  }

  if (debits === 0n || credits === 0n) {
    throw new Error('A ledger transaction needs both a debit and a credit');
  }
  if (debits !== credits) {
    throw new Error(
      `Unbalanced ledger transaction: debits ${debits} != credits ${credits}`,
    );
  }
}

// PROVIDER_CASH is money we hold (an asset), so debits increase it.
// The user accounts are money we owe the user (liabilities), so credits increase them.
export function balanceFromTotals(
  type: LedgerAccountType,
  debits: bigint,
  credits: bigint,
): bigint {
  return type === 'PROVIDER_CASH' ? debits - credits : credits - debits;
}

export const accountCodes = {
  providerCash: () => 'platform:provider_cash',
  salary: (userId: string) => `user:${userId}:salary`,
  payoutPending: (userId: string) => `user:${userId}:payout_pending`,
  wallet: (walletId: string) => `wallet:${walletId}`,
};
