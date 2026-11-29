-- CreateEnum
CREATE TYPE "AiEmailDraftStatus" AS ENUM ('PENDING', 'SENT', 'CANCELLED');

-- CreateEnum
CREATE TYPE "AiPlayerFixStatus" AS ENUM ('PENDING', 'APPLIED', 'CANCELLED', 'REVERTED');

-- CreateEnum
CREATE TYPE "AiEmailRecipientKind" AS ENUM ('PLAYER', 'SCHOOL_REFERENT');

-- CreateTable
CREATE TABLE "AiEmailDraft" (
    "id" TEXT NOT NULL,
    "templateKey" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "textBody" TEXT NOT NULL,
    "confirmationCodeHash" TEXT NOT NULL,
    "codeAttempts" INTEGER NOT NULL DEFAULT 0,
    "status" "AiEmailDraftStatus" NOT NULL DEFAULT 'PENDING',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "sentAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "cancelledById" TEXT,
    "confirmedById" TEXT,
    "recipientCount" INTEGER NOT NULL,
    "previewText" TEXT NOT NULL,
    "variables" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiEmailDraft_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiEmailDraftRecipient" (
    "id" TEXT NOT NULL,
    "draftId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "AiEmailRecipientKind" NOT NULL,
    "playerProfileId" TEXT,
    "schoolId" TEXT,
    "emailMessageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiEmailDraftRecipient_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiPlayerFixProposal" (
    "id" TEXT NOT NULL,
    "playerProfileId" TEXT NOT NULL,
    "beforeFirstName" TEXT NOT NULL,
    "beforeLastName" TEXT NOT NULL,
    "afterFirstName" TEXT NOT NULL,
    "afterLastName" TEXT NOT NULL,
    "motivo" TEXT NOT NULL,
    "confirmationCodeHash" TEXT NOT NULL,
    "codeAttempts" INTEGER NOT NULL DEFAULT 0,
    "status" "AiPlayerFixStatus" NOT NULL DEFAULT 'PENDING',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "appliedAt" TIMESTAMP(3),
    "appliedById" TEXT,
    "revertedAt" TIMESTAMP(3),
    "revertedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiPlayerFixProposal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiAction" (
    "id" TEXT NOT NULL,
    "toolName" TEXT NOT NULL,
    "isRead" BOOLEAN NOT NULL DEFAULT true,
    "outcome" TEXT NOT NULL,
    "errorCode" TEXT,
    "entityType" TEXT,
    "entityId" TEXT,
    "schoolId" TEXT,
    "editionId" TEXT,
    "confirmedById" TEXT,
    "actorUserId" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiAction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AiEmailDraft_status_expiresAt_idx" ON "AiEmailDraft"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "AiEmailDraft_createdAt_idx" ON "AiEmailDraft"("createdAt");

-- CreateIndex
CREATE INDEX "AiEmailDraft_cancelledById_idx" ON "AiEmailDraft"("cancelledById");

-- CreateIndex
CREATE INDEX "AiEmailDraft_confirmedById_idx" ON "AiEmailDraft"("confirmedById");

-- CreateIndex
CREATE UNIQUE INDEX "AiEmailDraftRecipient_draftId_userId_key" ON "AiEmailDraftRecipient"("draftId", "userId");

-- CreateIndex
CREATE INDEX "AiEmailDraftRecipient_userId_idx" ON "AiEmailDraftRecipient"("userId");

-- CreateIndex
CREATE INDEX "AiEmailDraftRecipient_schoolId_idx" ON "AiEmailDraftRecipient"("schoolId");

-- CreateIndex
CREATE INDEX "AiPlayerFixProposal_playerProfileId_status_idx" ON "AiPlayerFixProposal"("playerProfileId", "status");

-- CreateIndex
CREATE INDEX "AiPlayerFixProposal_status_expiresAt_idx" ON "AiPlayerFixProposal"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "AiPlayerFixProposal_appliedById_idx" ON "AiPlayerFixProposal"("appliedById");

-- CreateIndex
CREATE INDEX "AiPlayerFixProposal_revertedById_idx" ON "AiPlayerFixProposal"("revertedById");

-- CreateIndex
CREATE INDEX "AiAction_createdAt_idx" ON "AiAction"("createdAt");

-- CreateIndex
CREATE INDEX "AiAction_toolName_createdAt_idx" ON "AiAction"("toolName", "createdAt");

-- CreateIndex
CREATE INDEX "AiAction_schoolId_createdAt_idx" ON "AiAction"("schoolId", "createdAt");

-- CreateIndex
CREATE INDEX "AiAction_editionId_createdAt_idx" ON "AiAction"("editionId", "createdAt");

-- CreateIndex
CREATE INDEX "AiAction_isRead_createdAt_idx" ON "AiAction"("isRead", "createdAt");

-- CreateIndex
CREATE INDEX "AiAction_outcome_createdAt_idx" ON "AiAction"("outcome", "createdAt");

-- CreateIndex
CREATE INDEX "AiAction_confirmedById_idx" ON "AiAction"("confirmedById");

-- CreateIndex
CREATE INDEX "AiAction_actorUserId_idx" ON "AiAction"("actorUserId");

-- AddForeignKey
ALTER TABLE "AiEmailDraft" ADD CONSTRAINT "AiEmailDraft_cancelledById_fkey" FOREIGN KEY ("cancelledById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiEmailDraft" ADD CONSTRAINT "AiEmailDraft_confirmedById_fkey" FOREIGN KEY ("confirmedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiEmailDraftRecipient" ADD CONSTRAINT "AiEmailDraftRecipient_draftId_fkey" FOREIGN KEY ("draftId") REFERENCES "AiEmailDraft"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiEmailDraftRecipient" ADD CONSTRAINT "AiEmailDraftRecipient_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiPlayerFixProposal" ADD CONSTRAINT "AiPlayerFixProposal_playerProfileId_fkey" FOREIGN KEY ("playerProfileId") REFERENCES "PlayerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiPlayerFixProposal" ADD CONSTRAINT "AiPlayerFixProposal_appliedById_fkey" FOREIGN KEY ("appliedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiPlayerFixProposal" ADD CONSTRAINT "AiPlayerFixProposal_revertedById_fkey" FOREIGN KEY ("revertedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiAction" ADD CONSTRAINT "AiAction_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiAction" ADD CONSTRAINT "AiAction_editionId_fkey" FOREIGN KEY ("editionId") REFERENCES "Edition"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiAction" ADD CONSTRAINT "AiAction_confirmedById_fkey" FOREIGN KEY ("confirmedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiAction" ADD CONSTRAINT "AiAction_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
