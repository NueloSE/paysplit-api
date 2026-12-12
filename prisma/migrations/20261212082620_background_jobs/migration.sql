-- AlterTable
ALTER TABLE "SalaryPayment" ADD COLUMN     "autoSplitCheckedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "WebhookEvent" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "SalaryPayment_autoSplitCheckedAt_createdAt_idx" ON "SalaryPayment"("autoSplitCheckedAt", "createdAt");

-- CreateIndex
CREATE INDEX "WebhookEvent_processedAt_createdAt_idx" ON "WebhookEvent"("processedAt", "createdAt");
