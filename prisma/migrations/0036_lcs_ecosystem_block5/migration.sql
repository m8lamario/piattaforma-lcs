-- Blocco 5: Leonessa App account-link + riallineamento snapshot on-demand.
-- Solo DDL sul nuovo enum (nessun DML che usi LEONESSA_APP nella stessa transazione).

ALTER TYPE "EcosystemServiceId" ADD VALUE IF NOT EXISTS 'LEONESSA_APP';

CREATE TABLE "LeonessaAccountLink" (
    "id" TEXT NOT NULL,
    "externalUserId" TEXT NOT NULL,
    "leonessaUserId" TEXT NOT NULL,
    "status" "LeagueLinkStatus" NOT NULL,
    "linkedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "revokedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeonessaAccountLink_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "LeonessaAccountLink_externalUserId_idx" ON "LeonessaAccountLink"("externalUserId");
CREATE INDEX "LeonessaAccountLink_leonessaUserId_idx" ON "LeonessaAccountLink"("leonessaUserId");
CREATE INDEX "LeonessaAccountLink_status_idx" ON "LeonessaAccountLink"("status");
CREATE UNIQUE INDEX "LeonessaAccountLink_externalUserId_linked_key" ON "LeonessaAccountLink"("externalUserId") WHERE "status" = 'LINKED';
CREATE UNIQUE INDEX "LeonessaAccountLink_leonessaUserId_linked_key" ON "LeonessaAccountLink"("leonessaUserId") WHERE "status" = 'LINKED';

CREATE TABLE "LeonessaLinkOtp" (
    "id" TEXT NOT NULL,
    "challengeId" TEXT NOT NULL,
    "externalUserId" TEXT NOT NULL,
    "leonessaUserId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 5,
    "consumedAt" TIMESTAMP(3),
    "invalidatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeonessaLinkOtp_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "LeonessaLinkOtp_challengeId_key" ON "LeonessaLinkOtp"("challengeId");
CREATE INDEX "LeonessaLinkOtp_externalUserId_createdAt_idx" ON "LeonessaLinkOtp"("externalUserId", "createdAt");
CREATE INDEX "LeonessaLinkOtp_leonessaUserId_createdAt_idx" ON "LeonessaLinkOtp"("leonessaUserId", "createdAt");
CREATE INDEX "LeonessaLinkOtp_expiresAt_idx" ON "LeonessaLinkOtp"("expiresAt");

UPDATE "PassSyncTarget"
SET
  "firstAttemptAt" = COALESCE("activationRequestedAt", "createdAt"),
  "dirtyAt" = COALESCE("dirtyAt", NOW()),
  "nextAttemptAt" = COALESCE("nextAttemptAt", NOW())
WHERE ("onDemand" = true OR "activationRequestedAt" IS NOT NULL)
  AND "firstAttemptAt" IS NULL;
