import { parseDateOnly } from "@/features/players/domain/dates";
import {
  nonCompetitiveExpiryFromVisit,
  startOfUtcDay,
  validateAiApproveDates,
} from "@/features/documents/domain/aiReview";
import type { MedicalCertificateKind } from "@/features/documents/domain/medicalRequirement";

export function parseAdminUploadCertificateDates(input: {
  requiredKind: MedicalCertificateKind;
  expiresAt?: string;
  issuedAt?: string;
  now?: Date;
}):
  | { ok: true; issuedAt: Date | null; expiresAt: Date }
  | { ok: false; reason: "expiry_required" | "issued_invalid" } {
  const now = input.now ?? new Date();
  if (input.requiredKind === "NON_COMPETITIVE") {
    const issuedAt = parseDateOnly((input.issuedAt ?? "").trim());
    if (!issuedAt) return { ok: false, reason: "issued_invalid" };
    const expiresAt = nonCompetitiveExpiryFromVisit(issuedAt);
    const check = validateAiApproveDates({ issuedAt, expiresAt }, now);
    if (check !== "ok") return { ok: false, reason: check };
    return { ok: true, issuedAt, expiresAt };
  }

  const expiresAt = parseDateOnly((input.expiresAt ?? "").trim());
  if (!expiresAt || expiresAt.getTime() <= startOfUtcDay(now)) {
    return { ok: false, reason: "expiry_required" };
  }
  return { ok: true, issuedAt: null, expiresAt };
}
