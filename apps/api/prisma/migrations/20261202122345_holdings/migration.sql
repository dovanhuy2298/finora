-- CreateEnum
CREATE TYPE "AssetClass" AS ENUM ('STOCK', 'GOLD', 'FOREIGN_CURRENCY', 'SAVINGS');

-- CreateEnum
CREATE TYPE "HoldingChangeType" AS ENUM ('BUY', 'SELL');

-- AlterTable
ALTER TABLE "Transaction" ADD COLUMN     "sourceAccountId" INTEGER,
ADD COLUMN     "sourceAsset" TEXT;

-- CreateTable
CREATE TABLE "HoldingChange" (
    "id" SERIAL NOT NULL,
    "accountId" INTEGER NOT NULL,
    "cashAccountId" INTEGER NOT NULL,
    "asset" TEXT NOT NULL,
    "assetClass" "AssetClass" NOT NULL,
    "type" "HoldingChangeType" NOT NULL,
    "date" DATE NOT NULL,
    "quantity" DECIMAL(24,8) NOT NULL,
    "price" DECIMAL(20,0) NOT NULL,
    "fee" DECIMAL(20,0) NOT NULL DEFAULT 0,
    "tax" DECIMAL(20,0) NOT NULL DEFAULT 0,
    "annualRate" DECIMAL(10,4),
    "interest" DECIMAL(20,0),
    "cashAmount" DECIMAL(20,0) NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HoldingChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "HoldingChange_accountId_asset_idx" ON "HoldingChange"("accountId", "asset");

-- CreateIndex
CREATE INDEX "HoldingChange_cashAccountId_idx" ON "HoldingChange"("cashAccountId");

-- AddForeignKey
ALTER TABLE "HoldingChange" ADD CONSTRAINT "HoldingChange_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HoldingChange" ADD CONSTRAINT "HoldingChange_cashAccountId_fkey" FOREIGN KEY ("cashAccountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
