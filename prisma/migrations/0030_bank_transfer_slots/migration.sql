-- Posti prepagati sul bonifico di squadra. Null su entrambi = bonifico solo a nomi.

ALTER TABLE "TeamBankTransfer" ADD COLUMN "playerSlots" INTEGER;
ALTER TABLE "TeamBankTransfer" ADD COLUMN "staffSlots" INTEGER;

ALTER TABLE "TeamBankTransfer" ADD CONSTRAINT "TeamBankTransfer_slots_pair" CHECK (
  ("playerSlots" IS NULL AND "staffSlots" IS NULL)
  OR (
    "playerSlots" IS NOT NULL
    AND "staffSlots" IS NOT NULL
    AND "playerSlots" >= 0
    AND "staffSlots" >= 0
    AND "playerSlots" + "staffSlots" >= 1
  )
);
