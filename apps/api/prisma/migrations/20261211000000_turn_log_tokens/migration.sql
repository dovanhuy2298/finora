-- AlterTable: tokens of one agent turn (diagnostics)
ALTER TABLE "AgentTurnLog" ADD COLUMN "inputTokens" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "outputTokens" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex: retention deletes by age
CREATE INDEX "AgentTurnLog_createdAt_idx" ON "AgentTurnLog"("createdAt");
