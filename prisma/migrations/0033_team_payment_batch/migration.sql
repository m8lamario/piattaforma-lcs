-- Pagamento cumulativo del referente. Il batch non è un Payment:
-- un Payment con registrationId nullo coprirebbe l'intera rosa.
-- Ogni persona selezionata ha una riga Payment figlia (registrationId + teamId + batchId).

CREATE TYPE "TeamPaymentBatchStatus" AS ENUM (
  'OPEN',
  'SUCCEEDED',
  'FAILED',
  'EXPIRED',
  'CANCELLED',
  'REFUNDED'
);

CREATE TABLE "TeamPaymentBatch" (
    "id" TEXT NOT NULL,
    "editionId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "payerUserId" TEXT,
    "amount" DECIMAL(10,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'EUR',
    "status" "TeamPaymentBatchStatus" NOT NULL DEFAULT 'OPEN',
    "provider" TEXT NOT NULL,
    "providerSessionId" TEXT,
    "providerPaymentId" TEXT,
    "checkoutUrl" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "paidAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "refundedAt" TIMESTAMP(3),
    "failureCode" TEXT,
    "billingName" TEXT,
    "billingEmail" TEXT,
    "billingLine1" TEXT,
    "billingLine2" TEXT,
    "billingPostalCode" TEXT,
    "billingCity" TEXT,
    "billingState" TEXT,
    "billingCountry" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TeamPaymentBatch_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "TeamPaymentBatch"
  ADD CONSTRAINT "TeamPaymentBatch_amount_positive" CHECK ("amount" > 0);

CREATE UNIQUE INDEX "TeamPaymentBatch_providerSessionId_key"
  ON "TeamPaymentBatch"("providerSessionId");

CREATE INDEX "TeamPaymentBatch_editionId_status_idx"
  ON "TeamPaymentBatch"("editionId", "status");
CREATE INDEX "TeamPaymentBatch_teamId_status_idx"
  ON "TeamPaymentBatch"("teamId", "status");
CREATE INDEX "TeamPaymentBatch_payerUserId_idx"
  ON "TeamPaymentBatch"("payerUserId");
CREATE INDEX "TeamPaymentBatch_provider_providerPaymentId_idx"
  ON "TeamPaymentBatch"("provider", "providerPaymentId");

CREATE UNIQUE INDEX "TeamPaymentBatch_one_open_team"
  ON "TeamPaymentBatch"("teamId")
  WHERE "status" = 'OPEN';

ALTER TABLE "TeamPaymentBatch"
  ADD CONSTRAINT "TeamPaymentBatch_editionId_fkey"
  FOREIGN KEY ("editionId") REFERENCES "Edition"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "TeamPaymentBatch"
  ADD CONSTRAINT "TeamPaymentBatch_teamId_editionId_fkey"
  FOREIGN KEY ("teamId", "editionId") REFERENCES "Team"("id", "editionId")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "TeamPaymentBatch"
  ADD CONSTRAINT "TeamPaymentBatch_payerUserId_fkey"
  FOREIGN KEY ("payerUserId") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Payment" ADD COLUMN "batchId" TEXT;

CREATE INDEX "Payment_batchId_idx" ON "Payment"("batchId");

ALTER TABLE "Payment"
  ADD CONSTRAINT "Payment_batchId_fkey"
  FOREIGN KEY ("batchId") REFERENCES "TeamPaymentBatch"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Payment"
  ADD CONSTRAINT "Payment_batch_requires_registration"
  CHECK ("batchId" IS NULL OR "registrationId" IS NOT NULL);

ALTER TABLE "Payment"
  ADD CONSTRAINT "Payment_batch_requires_team"
  CHECK ("batchId" IS NULL OR "teamId" IS NOT NULL);

CREATE UNIQUE INDEX "Payment_one_pending_batch_registration"
  ON "Payment"("registrationId")
  WHERE "status" = 'PENDING' AND "batchId" IS NOT NULL AND "registrationId" IS NOT NULL;
