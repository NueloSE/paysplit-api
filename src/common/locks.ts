import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

// Every operation that spends a user's money (split runs, wallet moves)
// locks the user's salary account row first. Two such operations for the
// same user then run one after the other and never read the same balance.
// Must be called inside a transaction; the lock is released on commit.
export async function lockSalaryAccount(
  tx: Prisma.TransactionClient,
  userId: string,
) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "SalaryAccount" WHERE "userId" = ${userId} FOR UPDATE`;
  if (rows.length === 0) {
    throw new NotFoundException({
      code: 'SALARY_ACCOUNT_PENDING',
      message: 'You do not have a salary account yet.',
    });
  }
}
