-- LCS Pass: coda S2S, versioni, nonce in ingresso, avvio per edizione, cursore riconciliazione.
-- Solo additivo: rollback del codice senza DROP.

CREATE TYPE "PassSyncDesiredStatus" AS ENUM (
    'ACTIVE',
    'SUSPENDED',
    'REVOKED',
    'EXPIRED',
    'NONE',
    'ERASED'
);

ALTER TABLE "Edition" ADD COLUMN "passSyncStartedAt" TIMESTAMP(3);

CREATE INDEX "Edition_passSyncStartedAt_idx" ON "Edition"("passSyncStartedAt");

CREATE SEQUENCE "lcs_pass_source_version" AS INTEGER START WITH 1 INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647;

CREATE TABLE "PassSyncTarget" (
    "id" TEXT NOT NULL,
    "externalUserId" TEXT NOT NULL,
    "editionId" TEXT NOT NULL,
    "category" "ParticipantCategory" NOT NULL,
    "desiredStatus" "PassSyncDesiredStatus" NOT NULL DEFAULT 'NONE',
    "fingerprint" TEXT NOT NULL DEFAULT '',
    "sourceVersion" INTEGER NOT NULL DEFAULT 0,
    "versionedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "queuedPayload" JSONB,
    "lastSentStatus" "PassSyncDesiredStatus",
    "lastSentFingerprint" TEXT,
    "lastSentVersion" INTEGER,
    "lastSentAt" TIMESTAMP(3),
    "lastSentPassId" TEXT,
    "firstAttemptAt" TIMESTAMP(3),
    "leaseUntil" TIMESTAMP(3),
    "leaseOwner" TEXT,
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3),
    "lastErrorCode" TEXT,
    "blockedReason" TEXT,
    "dirtyAt" TIMESTAMP(3),
    "lastSyncN" INTEGER NOT NULL DEFAULT 0,
    "lastStatusN" INTEGER NOT NULL DEFAULT 0,
    "lastEraseN" INTEGER NOT NULL DEFAULT 0,
    "explicitEvent" BOOLEAN NOT NULL DEFAULT false,
    "pendingDesiredStatus" "PassSyncDesiredStatus",
    "pendingAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PassSyncTarget_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PassSyncTarget_externalUserId_editionId_category_key" ON "PassSyncTarget"("externalUserId", "editionId", "category");
CREATE INDEX "PassSyncTarget_editionId_desiredStatus_idx" ON "PassSyncTarget"("editionId", "desiredStatus");
CREATE INDEX "PassSyncTarget_nextAttemptAt_idx" ON "PassSyncTarget"("nextAttemptAt");
CREATE INDEX "PassSyncTarget_dirtyAt_idx" ON "PassSyncTarget"("dirtyAt");
CREATE INDEX "PassSyncTarget_leaseUntil_idx" ON "PassSyncTarget"("leaseUntil");
CREATE INDEX "PassSyncTarget_blockedReason_idx" ON "PassSyncTarget"("blockedReason");
CREATE INDEX "PassSyncTarget_editionId_idx" ON "PassSyncTarget"("editionId");
CREATE INDEX "PassSyncTarget_pendingDesiredStatus_idx" ON "PassSyncTarget"("pendingDesiredStatus");

CREATE TABLE "LcsPassInboundNonce" (
    "id" TEXT NOT NULL,
    "nonce" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LcsPassInboundNonce_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "LcsPassInboundNonce_serviceId_nonce_key" ON "LcsPassInboundNonce"("serviceId", "nonce");
CREATE INDEX "LcsPassInboundNonce_expiresAt_idx" ON "LcsPassInboundNonce"("expiresAt");

CREATE TABLE "LcsPassSyncControl" (
    "id" TEXT NOT NULL,
    "massHaltAt" TIMESTAMP(3),
    "massHaltCount" INTEGER,
    "massHaltActiveCount" INTEGER,
    "confirmedAt" TIMESTAMP(3),
    "confirmedByUserId" TEXT,
    "reconcileEditionId" TEXT,
    "reconcileRegistrationCursor" TEXT,
    "reconcileOrphanCursor" TEXT,
    "reconcilePhase" TEXT,
    "reconcilePendingCount" INTEGER NOT NULL DEFAULT 0,
    "pendingApplyAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LcsPassSyncControl_pkey" PRIMARY KEY ("id")
);
