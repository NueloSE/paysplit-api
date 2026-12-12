import { nextExpectedSalaryDate } from './salary-date';

const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe('nextExpectedSalaryDate', () => {
  it('returns this month when the day has not passed', () => {
    expect(nextExpectedSalaryDate(25, d('2026-03-10'))).toEqual(
      d('2026-03-25'),
    );
  });

  it('returns today when today is the salary day', () => {
    expect(nextExpectedSalaryDate(25, d('2026-03-25'))).toEqual(
      d('2026-03-25'),
    );
  });

  it('moves to next month when the day has passed', () => {
    expect(nextExpectedSalaryDate(5, d('2026-03-10'))).toEqual(d('2026-04-05'));
  });

  it('uses the last day of a short month', () => {
    expect(nextExpectedSalaryDate(31, d('2026-02-10'))).toEqual(
      d('2026-02-28'),
    );
    expect(nextExpectedSalaryDate(31, d('2026-04-01'))).toEqual(
      d('2026-04-30'),
    );
  });

  it('rolls over the year', () => {
    expect(nextExpectedSalaryDate(5, d('2026-12-20'))).toEqual(d('2027-01-05'));
  });
});
