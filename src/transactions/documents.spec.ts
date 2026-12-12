import { csvCell, statementCsv } from './documents';

describe('statement CSV', () => {
  it('quotes cells and escapes quotes', () => {
    expect(csvCell('Rent, "main"')).toBe('"Rent, ""main"""');
  });

  it('stops a wallet name from running as a spreadsheet formula', () => {
    expect(csvCell('=HYPERLINK("http://evil")')).toBe(
      '"\'=HYPERLINK(""http://evil"")"',
    );
    expect(csvCell('@SUM(A1)')).toBe('"\'@SUM(A1)"');
    expect(csvCell('-1500.00')).toBe('"-1500.00"'); // negative numbers stay numbers
  });

  it('writes totals that match the lines', () => {
    const csv = statementCsv({
      accountName: 'Salary account',
      from: new Date('2026-12-01T00:00:00Z'),
      to: new Date('2026-12-31T00:00:00Z'),
      openingBalanceKobo: 0n,
      totalInKobo: 60_000_000n,
      totalOutKobo: 10_000_000n,
      closingBalanceKobo: 50_000_000n,
      lines: [
        {
          date: new Date('2026-12-05T00:00:00Z'),
          reference: 'salary:1',
          description: 'Salary received',
          type: 'SALARY_RECEIVED',
          moneyInKobo: 60_000_000n,
          moneyOutKobo: 0n,
          balanceKobo: 60_000_000n,
        },
        {
          date: new Date('2026-12-05T00:00:01Z'),
          reference: 'allocation:1',
          description: 'Allocation to wallet "Rent"',
          type: 'WALLET_ALLOCATION',
          moneyInKobo: 0n,
          moneyOutKobo: 10_000_000n,
          balanceKobo: 50_000_000n,
        },
      ],
    });
    expect(csv).toContain('"Closing balance (NGN)","500000.00"');
    expect(csv).toContain(
      '"Allocation to wallet ""Rent""","WALLET_ALLOCATION","","100000.00","500000.00"',
    );
  });
});
