-- CreateEnum
CREATE TYPE "ArchiveStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "AiSchoolMergeStatus" AS ENUM ('PENDING', 'APPLIED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "AiSchoolReferentStatus" AS ENUM ('PENDING', 'APPLIED', 'CANCELLED');

-- AlterTable
ALTER TABLE "School" ADD COLUMN "status" "ArchiveStatus" NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE "School" ADD COLUMN "mergedIntoId" TEXT;
ALTER TABLE "School" ADD COLUMN "archivedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Team" ADD COLUMN "status" "ArchiveStatus" NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE "Team" ADD COLUMN "mergedIntoTeamId" TEXT;
ALTER TABLE "Team" ADD COLUMN "archivedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "AiSchoolMergeDraft" (
    "id" TEXT NOT NULL,
    "sourceSchoolId" TEXT NOT NULL,
    "targetSchoolId" TEXT NOT NULL,
    "editionId" TEXT NOT NULL,
    "sourceTeamId" TEXT NOT NULL,
    "targetTeamId" TEXT NOT NULL,
    "confirmationCodeHash" TEXT NOT NULL,
    "codeAttempts" INTEGER NOT NULL DEFAULT 0,
    "status" "AiSchoolMergeStatus" NOT NULL DEFAULT 'PENDING',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "preview" JSONB NOT NULL,
    "movedRegistrationIds" JSONB,
    "appliedAt" TIMESTAMP(3),
    "confirmedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiSchoolMergeDraft_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiSchoolReferentDraft" (
    "id" TEXT NOT NULL,
    "schoolId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "confirmationCodeHash" TEXT NOT NULL,
    "codeAttempts" INTEGER NOT NULL DEFAULT 0,
    "status" "AiSchoolReferentStatus" NOT NULL DEFAULT 'PENDING',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "appliedAt" TIMESTAMP(3),
    "confirmedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiSchoolReferentDraft_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "School_status_idx" ON "School"("status");
CREATE INDEX "School_mergedIntoId_idx" ON "School"("mergedIntoId");
CREATE INDEX "Team_status_idx" ON "Team"("status");
CREATE INDEX "Team_mergedIntoTeamId_idx" ON "Team"("mergedIntoTeamId");
CREATE INDEX "AiSchoolMergeDraft_status_expiresAt_idx" ON "AiSchoolMergeDraft"("status", "expiresAt");
CREATE INDEX "AiSchoolMergeDraft_sourceSchoolId_idx" ON "AiSchoolMergeDraft"("sourceSchoolId");
CREATE INDEX "AiSchoolMergeDraft_targetSchoolId_idx" ON "AiSchoolMergeDraft"("targetSchoolId");
CREATE INDEX "AiSchoolMergeDraft_editionId_idx" ON "AiSchoolMergeDraft"("editionId");
CREATE INDEX "AiSchoolReferentDraft_status_expiresAt_idx" ON "AiSchoolReferentDraft"("status", "expiresAt");
CREATE INDEX "AiSchoolReferentDraft_schoolId_idx" ON "AiSchoolReferentDraft"("schoolId");
CREATE INDEX "AiSchoolReferentDraft_userId_idx" ON "AiSchoolReferentDraft"("userId");

-- AddForeignKey
ALTER TABLE "School" ADD CONSTRAINT "School_mergedIntoId_fkey" FOREIGN KEY ("mergedIntoId") REFERENCES "School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Team" ADD CONSTRAINT "Team_mergedIntoTeamId_fkey" FOREIGN KEY ("mergedIntoTeamId") REFERENCES "Team"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
