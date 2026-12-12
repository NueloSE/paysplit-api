/*
  Warnings:

  - Added the required column `idHash` to the `KycCheck` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "KycCheck" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "idHash" TEXT NOT NULL;
