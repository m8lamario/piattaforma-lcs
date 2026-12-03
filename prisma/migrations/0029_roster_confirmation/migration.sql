-- AlterTable
ALTER TABLE "Team" ADD COLUMN "rosterConfirmedAt" TIMESTAMP(3);
ALTER TABLE "Team" ADD COLUMN "rosterConfirmedByUserId" TEXT;

-- CreateTable
CREATE TABLE "RosterConfirmation" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "confirmedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedByUserId" TEXT NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedByUserId" TEXT,
    "revokeReason" TEXT,
    "snapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RosterConfirmation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Team_rosterConfirmedByUserId_idx" ON "Team"("rosterConfirmedByUserId");

-- CreateIndex
CREATE INDEX "RosterConfirmation_teamId_idx" ON "RosterConfirmation"("teamId");

-- CreateIndex
CREATE INDEX "RosterConfirmation_confirmedByUserId_idx" ON "RosterConfirmation"("confirmedByUserId");

-- CreateIndex
CREATE INDEX "RosterConfirmation_revokedByUserId_idx" ON "RosterConfirmation"("revokedByUserId");

-- CreateIndex
CREATE UNIQUE INDEX "RosterConfirmation_teamId_active_key" ON "RosterConfirmation"("teamId") WHERE "revokedAt" IS NULL;

-- AddForeignKey
ALTER TABLE "Team" ADD CONSTRAINT "Team_rosterConfirmedByUserId_fkey" FOREIGN KEY ("rosterConfirmedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RosterConfirmation" ADD CONSTRAINT "RosterConfirmation_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RosterConfirmation" ADD CONSTRAINT "RosterConfirmation_confirmedByUserId_fkey" FOREIGN KEY ("confirmedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RosterConfirmation" ADD CONSTRAINT "RosterConfirmation_revokedByUserId_fkey" FOREIGN KEY ("revokedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
