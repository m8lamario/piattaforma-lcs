-- Quota staff 0 = gratuita sull'override di squadra. Null resta la predefinita dell'edizione.
-- Giocatore e squadra restano maggiori di zero.

ALTER TABLE "Team" DROP CONSTRAINT "Team_staffFeeCents_positive";
ALTER TABLE "Team" ADD CONSTRAINT "Team_staffFeeCents_non_negative" CHECK ("staffFeeCents" IS NULL OR "staffFeeCents" >= 0);
