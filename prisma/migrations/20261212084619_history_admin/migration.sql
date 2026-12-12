-- CreateEnum
CREATE TYPE "AdminPayInStatus" AS ENUM ('REQUESTED', 'CONFIRMED', 'FAILED');

-- AlterEnum
ALTER TYPE "LedgerTxnType" ADD VALUE 'WALLET_TO_SALARY';

-- CreateTable
CREATE TABLE "AdminPayIn" (
    "id" TEXT NOT NULL,
    "adminId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "amountKobo" BIGINT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "status" "AdminPayInStatus" NOT NULL DEFAULT 'REQUESTED',
    "providerRef" TEXT,
    "salaryPaymentId" TEXT,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedAt" TIMESTAMP(3),

    CONSTRAINT "AdminPayIn_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AdminPayIn_idempotencyKey_key" ON "AdminPayIn"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "AdminPayIn_salaryPaymentId_key" ON "AdminPayIn"("salaryPaymentId");

-- CreateIndex
CREATE INDEX "AdminPayIn_status_createdAt_idx" ON "AdminPayIn"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "LedgerAccount" ADD CONSTRAINT "LedgerAccount_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES "Wallet"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerTransaction" ADD CONSTRAINT "LedgerTransaction_transferId_fkey" FOREIGN KEY ("transferId") REFERENCES "Transfer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdminPayIn" ADD CONSTRAINT "AdminPayIn_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdminPayIn" ADD CONSTRAINT "AdminPayIn_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdminPayIn" ADD CONSTRAINT "AdminPayIn_salaryPaymentId_fkey" FOREIGN KEY ("salaryPaymentId") REFERENCES "SalaryPayment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
