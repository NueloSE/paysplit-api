import { formatNaira, koboToNairaString } from './money';

describe('money formatting', () => {
  it('formats kobo as naira without rounding errors', () => {
    expect(koboToNairaString(0n)).toBe('0.00');
    expect(koboToNairaString(5n)).toBe('0.05');
    expect(koboToNairaString(60_000_000n)).toBe('600000.00');
    expect(koboToNairaString(-150n)).toBe('-1.50');
    expect(koboToNairaString(900_719_925_474_099_312n)).toBe(
      '9007199254740993.12',
    );
  });

  it('adds thousands separators', () => {
    expect(formatNaira(60_000_050n)).toBe('NGN 600,000.50');
    expect(formatNaira(99n)).toBe('NGN 0.99');
    expect(formatNaira(-123_456_789n)).toBe('NGN -1,234,567.89');
  });
});
