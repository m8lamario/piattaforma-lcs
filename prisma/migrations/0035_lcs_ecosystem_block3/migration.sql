-- Blocco 3 ecosistema LCS: outbox Lega, collegamento account, OTP, idempotenza inbound,
-- versioni export, pass on-demand. Solo additivo: rollback del codice senza DROP.

CREATE TYPE "EcosystemServiceId" AS ENUM ('LEGA_CALCIO_STUDENTI');

CREATE TYPE "EcosystemRecipientReason" AS ENUM (
    'ROSTER_IMPORTED',
    'ACCOUNT_LINKED'
);

CREATE TYPE "EcosystemOutboxStatus" AS ENUM (
    'PENDING',
    'SENDING',
    'SENT',
    'FAILED',
    'DEAD'
);

CREATE TYPE "LeagueLinkStatus" AS ENUM (
    'PENDING_OTP',
    'LINKED',
    'REVOKED'
);

CREATE TYPE "LeagueOtpPurpose" AS ENUM ('ACCOUNT_LINK');

ALTER TABLE "User" ADD COLUMN "ecosystemVersion" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "Registration" ADD COLUMN "ecosystemVersion" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "PassSyncTarget" ADD COLUMN "activationRequestedAt" TIMESTAMP(3);
ALTER TABLE "PassSyncTarget" ADD COLUMN "activationSource" TEXT;
ALTER TABLE "PassSyncTarget" ADD COLUMN "onDemand" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "EcosystemRecipient" (
    "id" TEXT NOT NULL,
    "service" "EcosystemServiceId" NOT NULL,
    "externalUserId" TEXT NOT NULL,
    "editionId" TEXT NOT NULL,
    "category" "ParticipantCategory" NOT NULL,
    "registrationId" TEXT NOT NULL,
    "reason" "EcosystemRecipientReason" NOT NULL,
    "sourceVersion" INTEGER NOT NULL DEFAULT 1,
    "importedAt" TIMESTAMP(3),
    "linkedAt" TIMESTAMP(3),
    "unackedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EcosystemRecipient_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "EcosystemRecipient_service_externalUserId_editionId_category_key" ON "EcosystemRecipient"("service", "externalUserId", "editionId", "category");
CREATE INDEX "EcosystemRecipient_service_editionId_idx" ON "EcosystemRecipient"("service", "editionId");
CREATE INDEX "EcosystemRecipient_externalUserId_idx" ON "EcosystemRecipient"("externalUserId");
CREATE INDEX "EcosystemRecipient_registrationId_idx" ON "EcosystemRecipient"("registrationId");

CREATE TABLE "EcosystemOutbox" (
    "id" TEXT NOT NULL,
    "service" "EcosystemServiceId" NOT NULL,
    "type" TEXT NOT NULL,
    "externalUserId" TEXT NOT NULL,
    "editionId" TEXT,
    "category" "ParticipantCategory",
    "registrationId" TEXT,
    "sourceVersion" INTEGER NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "EcosystemOutboxStatus" NOT NULL DEFAULT 'PENDING',
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3),
    "lastErrorCode" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "leaseOwner" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "EcosystemOutbox_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "EcosystemOutbox_idempotencyKey_key" ON "EcosystemOutbox"("idempotencyKey");
CREATE INDEX "EcosystemOutbox_status_nextAttemptAt_idx" ON "EcosystemOutbox"("status", "nextAttemptAt");
CREATE INDEX "EcosystemOutbox_service_externalUserId_idx" ON "EcosystemOutbox"("service", "externalUserId");
CREATE INDEX "EcosystemOutbox_leaseUntil_idx" ON "EcosystemOutbox"("leaseUntil");

CREATE TABLE "LeagueAccountLink" (
    "id" TEXT NOT NULL,
    "externalUserId" TEXT NOT NULL,
    "leagueAccountId" TEXT NOT NULL,
    "editionId" TEXT,
    "status" "LeagueLinkStatus" NOT NULL,
    "linkedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeagueAccountLink_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "LeagueAccountLink_externalUserId_idx" ON "LeagueAccountLink"("externalUserId");
CREATE INDEX "LeagueAccountLink_leagueAccountId_idx" ON "LeagueAccountLink"("leagueAccountId");
CREATE INDEX "LeagueAccountLink_status_idx" ON "LeagueAccountLink"("status");
CREATE UNIQUE INDEX "LeagueAccountLink_externalUserId_linked_key" ON "LeagueAccountLink"("externalUserId") WHERE status = 'LINKED';
CREATE UNIQUE INDEX "LeagueAccountLink_leagueAccountId_linked_key" ON "LeagueAccountLink"("leagueAccountId") WHERE status = 'LINKED';

CREATE TABLE "LeagueLinkOtp" (
    "id" TEXT NOT NULL,
    "challengeId" TEXT NOT NULL,
    "externalUserId" TEXT NOT NULL,
    "registrationId" TEXT NOT NULL,
    "leagueAccountId" TEXT NOT NULL,
    "purpose" "LeagueOtpPurpose" NOT NULL DEFAULT 'ACCOUNT_LINK',
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 5,
    "consumedAt" TIMESTAMP(3),
    "invalidatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeagueLinkOtp_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "LeagueLinkOtp_challengeId_key" ON "LeagueLinkOtp"("challengeId");
CREATE INDEX "LeagueLinkOtp_externalUserId_createdAt_idx" ON "LeagueLinkOtp"("externalUserId", "createdAt");
CREATE INDEX "LeagueLinkOtp_expiresAt_idx" ON "LeagueLinkOtp"("expiresAt");
CREATE INDEX "LeagueLinkOtp_leagueAccountId_createdAt_idx" ON "LeagueLinkOtp"("leagueAccountId", "createdAt");
CREATE INDEX "LeagueLinkOtp_registrationId_createdAt_idx" ON "LeagueLinkOtp"("registrationId", "createdAt");

CREATE TABLE "LeagueInboundNonce" (
    "id" TEXT NOT NULL,
    "nonce" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeagueInboundNonce_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "LeagueInboundNonce_serviceId_nonce_key" ON "LeagueInboundNonce"("serviceId", "nonce");
CREATE INDEX "LeagueInboundNonce_expiresAt_idx" ON "LeagueInboundNonce"("expiresAt");

CREATE TABLE "LeagueInboundIdempotency" (
    "id" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "responseCode" INTEGER NOT NULL,
    "responseBody" JSONB NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeagueInboundIdempotency_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "LeagueInboundIdempotency_serviceId_idempotencyKey_key" ON "LeagueInboundIdempotency"("serviceId", "idempotencyKey");
CREATE INDEX "LeagueInboundIdempotency_expiresAt_idx" ON "LeagueInboundIdempotency"("expiresAt");

CREATE TABLE "EcosystemRetryControl" (
    "id" TEXT NOT NULL,
    "lastSuccessAt" TIMESTAMP(3),
    "lastFailureAt" TIMESTAMP(3),
    "pendingCount" INTEGER NOT NULL DEFAULT 0,
    "deadCount" INTEGER NOT NULL DEFAULT 0,
    "alertedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EcosystemRetryControl_pkey" PRIMARY KEY ("id")
);
