// Amounts are BigInt kobo in the database. JSON has no BigInt, so we send them
// as plain integers. Safe up to ~NGN 90 trillion (Number.MAX_SAFE_INTEGER kobo).
(BigInt.prototype as unknown as { toJSON: () => number }).toJSON = function () {
  return Number(this);
};

export {};
