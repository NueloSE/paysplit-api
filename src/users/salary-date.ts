// Next expected salary date for a given day of the month.
// If the month is shorter (e.g. day 31 in February), use the last day of that month.
export function nextExpectedSalaryDate(
  salaryDay: number,
  from = new Date(),
): Date {
  const candidate = (year: number, month: number) => {
    const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    return new Date(Date.UTC(year, month, Math.min(salaryDay, lastDay)));
  };

  const today = new Date(
    Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()),
  );
  const thisMonth = candidate(today.getUTCFullYear(), today.getUTCMonth());
  if (thisMonth >= today) return thisMonth;
  return candidate(today.getUTCFullYear(), today.getUTCMonth() + 1);
}
