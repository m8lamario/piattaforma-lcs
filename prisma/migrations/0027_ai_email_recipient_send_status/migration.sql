-- CreateEnum
CREATE TYPE "AiEmailRecipientSendStatus" AS ENUM ('PENDING', 'SENT', 'FAILED');

-- AlterTable
ALTER TABLE "AiEmailDraftRecipient" ADD COLUMN "sendStatus" "AiEmailRecipientSendStatus" NOT NULL DEFAULT 'PENDING';
ALTER TABLE "AiEmailDraftRecipient" ADD COLUMN "sendError" TEXT;

UPDATE "AiEmailDraftRecipient" SET "sendStatus" = 'SENT' WHERE "emailMessageId" IS NOT NULL;
