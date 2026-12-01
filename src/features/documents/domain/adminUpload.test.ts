import { describe, expect, it } from "vitest";
import { parseAdminUploadCertificateDates } from "./adminUpload";

describe("date caricamento certificato dal Super Admin", () => {
  const now = new Date("2026-04-10T12:00:00.000Z");

  it("sull’agonistico richiede la scadenza scritta, successiva a oggi", () => {
    expect(
      parseAdminUploadCertificateDates({
        requiredKind: "COMPETITIVE",
        expiresAt: "2026-04-10",
        now,
      }),
    ).toEqual({ ok: false, reason: "expiry_required" });
    expect(
      parseAdminUploadCertificateDates({
        requiredKind: "COMPETITIVE",
        now,
      }).ok,
    ).toBe(false);

    const parsed = parseAdminUploadCertificateDates({
      requiredKind: "COMPETITIVE",
      expiresAt: "2026-12-01",
      now,
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.issuedAt).toBeNull();
    expect(parsed.expiresAt.toISOString().slice(0, 10)).toBe("2026-12-01");
  });

  it("sul non agonistico calcola un anno dalla visita e rifiuta una visita futura", () => {
    expect(
      parseAdminUploadCertificateDates({
        requiredKind: "NON_COMPETITIVE",
        issuedAt: "2026-04-11",
        now,
      }),
    ).toEqual({ ok: false, reason: "issued_invalid" });
    expect(
      parseAdminUploadCertificateDates({
        requiredKind: "NON_COMPETITIVE",
        now,
      }),
    ).toEqual({ ok: false, reason: "issued_invalid" });

    const parsed = parseAdminUploadCertificateDates({
      requiredKind: "NON_COMPETITIVE",
      issuedAt: "2026-01-15",
      expiresAt: "2026-02-01",
      now,
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.issuedAt?.toISOString().slice(0, 10)).toBe("2026-01-15");
    expect(parsed.expiresAt.toISOString().slice(0, 10)).toBe("2027-01-15");
  });

  it("sul non agonistico non approva se l’anno dalla visita è già passato", () => {
    expect(
      parseAdminUploadCertificateDates({
        requiredKind: "NON_COMPETITIVE",
        issuedAt: "2025-01-15",
        now,
      }),
    ).toEqual({ ok: false, reason: "expiry_required" });
  });
});
