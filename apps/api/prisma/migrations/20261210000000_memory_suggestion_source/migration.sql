-- AlterTable: where a memory suggestion came from (the user message of the turn) and whether the turn read user-entered text
ALTER TABLE "AgentMemorySuggestion" ADD COLUMN "messageId" INTEGER,
ADD COLUMN "usedExternal" BOOLEAN NOT NULL DEFAULT false;
