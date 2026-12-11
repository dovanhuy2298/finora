-- AlterTable: a Digest generation is logged as an agent turn without a Conversation
ALTER TABLE "AgentTurnLog" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'chat';
ALTER TABLE "AgentTurnLog" ALTER COLUMN "conversationId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "Digest" (
    "id" SERIAL NOT NULL,
    "kind" TEXT NOT NULL,
    "periodStart" TEXT NOT NULL,
    "periodEnd" TEXT NOT NULL,
    "numbers" JSONB NOT NULL,
    "narrative" TEXT,
    "narrativeStatus" TEXT NOT NULL,
    "news" JSONB NOT NULL,
    "model" TEXT,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Digest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Digest_kind_periodStart_key" ON "Digest"("kind", "periodStart");
