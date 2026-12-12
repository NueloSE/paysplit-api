import { assertBalanced, balanceFromTotals } from './ledger.rules';

describe('assertBalanced', () => {
  it('accepts a balanced posting', () => {
    expect(() =>
      assertBalanced([
        { accountId: 'a', direction: 'DEBIT', amountKobo: 500n },
        { accountId: 'b', direction: 'CREDIT', amountKobo: 300n },
        { accountId: 'c', direction: 'CREDIT', amountKobo: 200n },
      ]),
    ).not.toThrow();
  });

  it('rejects debits that do not equal credits', () => {
    expect(() =>
      assertBalanced([
        { accountId: 'a', direction: 'DEBIT', amountKobo: 500n },
        { accountId: 'b', direction: 'CREDIT', amountKobo: 499n },
      ]),
    ).toThrow(/Unbalanced/);
  });

  it('rejects zero or negative amounts', () => {
    expect(() =>
      assertBalanced([
        { accountId: 'a', direction: 'DEBIT', amountKobo: 0n },
        { accountId: 'b', direction: 'CREDIT', amountKobo: 0n },
      ]),
    ).toThrow(/positive/);
  });

  it('rejects a single entry or one-sided postings', () => {
    expect(() =>
      assertBalanced([{ accountId: 'a', direction: 'DEBIT', amountKobo: 1n }]),
    ).toThrow();
    expect(() =>
      assertBalanced([
        { accountId: 'a', direction: 'DEBIT', amountKobo: 1n },
        { accountId: 'b', direction: 'DEBIT', amountKobo: 1n },
      ]),
    ).toThrow(/both a debit and a credit/);
  });
});

describe('balanceFromTotals', () => {
  it('treats provider cash as an asset (debits increase it)', () => {
    expect(balanceFromTotals('PROVIDER_CASH', 1000n, 400n)).toBe(600n);
  });

  it('treats user accounts as liabilities (credits increase them)', () => {
    expect(balanceFromTotals('SALARY', 400n, 1000n)).toBe(600n);
    expect(balanceFromTotals('WALLET', 0n, 250n)).toBe(250n);
  });
});
