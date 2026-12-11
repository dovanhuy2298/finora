-- AlterTable: rows an Import dropped as abnormal (amount, date or row cap), shown in the preview
ALTER TABLE "Import" ADD COLUMN "droppedRows" INTEGER NOT NULL DEFAULT 0;
