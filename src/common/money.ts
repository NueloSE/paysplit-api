// Kobo -> "1234.50". BigInt maths only, so large amounts never lose precision.
export function koboToNairaString(kobo: bigint): string {
  const sign = kobo < 0n ? '-' : '';
  const abs = kobo < 0n ? -kobo : kobo;
  return `${sign}${abs / 100n}.${(abs % 100n).toString().padStart(2, '0')}`;
}

// Kobo -> "NGN 1,234.50" for emails, receipts and statements.
export function formatNaira(kobo: bigint): string {
  const [whole, fraction] = koboToNairaString(kobo).split('.');
  return `NGN ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${fraction}`;
}
