-- CreateTable
CREATE TABLE "PriceRecord" (
    "id" SERIAL NOT NULL,
    "asset" TEXT NOT NULL,
    "assetClass" "AssetClass" NOT NULL,
    "price" DECIMAL(20,2) NOT NULL,
    "source" TEXT NOT NULL,
    "manual" BOOLEAN NOT NULL DEFAULT false,
    "asOf" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PriceRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InterestRate" (
    "id" SERIAL NOT NULL,
    "bank" TEXT NOT NULL,
    "termMonths" INTEGER NOT NULL,
    "rate" DECIMAL(10,4) NOT NULL,
    "source" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InterestRate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PriceRecord_asset_asOf_idx" ON "PriceRecord"("asset", "asOf");

-- CreateIndex
CREATE UNIQUE INDEX "PriceRecord_asset_source_asOf_key" ON "PriceRecord"("asset", "source", "asOf");

-- CreateIndex
CREATE INDEX "InterestRate_termMonths_date_idx" ON "InterestRate"("termMonths", "date");
