-- CreateTable: one row per LLM call that reported token usage (feeds the daily token budget)
CREATE TABLE "LlmUsage" (
    "id" SERIAL NOT NULL,
    "day" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "model" TEXT,
    "inputTokens" INTEGER NOT NULL,
    "outputTokens" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LlmUsage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LlmUsage_day_idx" ON "LlmUsage"("day");
