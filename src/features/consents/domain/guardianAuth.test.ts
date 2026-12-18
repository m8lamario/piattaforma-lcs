import { describe, expect, it } from "vitest";
import {
  changedGuardianDecisions,
  enrollmentBoxCodes,
  enrollmentNeedsG3,
  enrollmentRequiredCodes,
  guardianAuthorizationChecklistStatus,
  suggestedEnrollmentG3,
  inspectGuardianLink,
  latestGuardianDecisions,
  publicationBoxCodes,
  selfAsGuardianReason,
  canAdminResendGuardianAuthorization,
} from "./guardianAuth";

describe("selfAsGuardianReason", () => {
  it("rifiuta l’email del minore come email del genitore", () => {
    expect(
      selfAsGuardianReason({
        playerFirstName: "Luca",
        playerLastName: "Bianchi",
        playerEmail: "luca@test.it",
        guardianFirstName: "Anna",
        guardianLastName: "Bianchi",
        guardianEmail: "LUCA@test.it",
      }),
    ).toBe("email");
  });

  it("rifiuta nome e cognome identici al minore", () => {
    expect(
      selfAsGuardianReason({
        playerFirstName: "Luca",
        playerLastName: "Bianchi",
        playerEmail: "luca@test.it",
        guardianFirstName: " luca ",
        guardianLastName: "BIANCHI",
        guardianEmail: "anna@test.it",
      }),
    ).toBe("name");
  });

  it("accetta un contatto distinto", () => {
    expect(
      selfAsGuardianReason({
        playerFirstName: "Luca",
        playerLastName: "Bianchi",
        playerEmail: "luca@test.it",
        guardianFirstName: "Anna",
        guardianLastName: "Bianchi",
        guardianEmail: "anna@test.it",
      }),
    ).toBeNull();
  });
});

describe("caselle del link genitore", () => {
  it("tiene G1 e salute nel pacchetto di iscrizione, distinti dalle foto", () => {
    const codes = enrollmentBoxCodes(false);
    expect(codes.slice(0, 5)).toEqual(["G1", "T1", "G2", "G3", "G4"]);
    expect(codes).toContain("G9");
    expect(codes).not.toContain("G7");
    expect(codes).not.toContain("G14");
    expect(enrollmentBoxCodes(true)).toContain("G7");
    expect(enrollmentBoxCodes(false, "STAFF")).not.toContain("G4");
    expect(enrollmentRequiredCodes("STAFF")).not.toContain("G4");
    expect(enrollmentRequiredCodes("PLAYER")).toContain("G4");
    expect(enrollmentNeedsG3(null)).toBe(true);
    expect(enrollmentNeedsG3("OTHER_PARENT")).toBe(false);
    expect(enrollmentNeedsG3("SOLE")).toBe(false);
  });

  it("ripropone la scelta G3 del ragazzo sul link del primo genitore", () => {
    expect(
      suggestedEnrollmentG3({
        contact: "OTHER_PARENT",
        hasSecondary: true,
      }),
    ).toBe("OTHER_PARENT");
    expect(
      suggestedEnrollmentG3({
        submitted: "SOLE",
        contact: "OTHER_PARENT",
        hasSecondary: true,
      }),
    ).toBe("SOLE");
    expect(suggestedEnrollmentG3({ hasSecondary: true })).toBe("OTHER_PARENT");
    expect(suggestedEnrollmentG3({ soleResponsibility: true })).toBe("SOLE");
    expect(suggestedEnrollmentG3({})).toBe("");
  });

  it("limita il secondo genitore a C1, cognome e usi", () => {
    expect(publicationBoxCodes(false)[0]).toBe("C1");
    expect(publicationBoxCodes(false)).toContain("G5");
    expect(publicationBoxCodes(false)).not.toContain("G4");
  });
});

describe("checklist tutore", () => {
  it("resta in attenzione finché manca l’autorizzazione", () => {
    expect(guardianAuthorizationChecklistStatus({ hasContact: true, enrollmentStatus: "PENDING" })).toBe(
      "attention",
    );
    expect(guardianAuthorizationChecklistStatus({ hasContact: true, enrollmentStatus: "REFUSED" })).toBe(
      "attention",
    );
    expect(guardianAuthorizationChecklistStatus({ hasContact: true, enrollmentStatus: "AUTHORIZED" })).toBe(
      "complete",
    );
    expect(guardianAuthorizationChecklistStatus({ hasContact: false, enrollmentStatus: null })).toBe("todo");
  });
});

describe("inspectGuardianLink", () => {
  const now = new Date("2026-10-06T12:00:00Z");
  const expiresAt = new Date("2026-10-13T12:00:00Z");

  it("rifiuta token già usato o scaduto", () => {
    expect(
      inspectGuardianLink({
        purpose: "AUTHORIZE",
        usedAt: now,
        expiresAt,
        authorization: { status: "OPENED" },
        now,
      }),
    ).toBe("used");
    expect(
      inspectGuardianLink({
        purpose: "AUTHORIZE",
        usedAt: null,
        expiresAt: new Date("2026-10-01T00:00:00Z"),
        authorization: { status: "PENDING" },
        now,
      }),
    ).toBe("expired");
  });

  it("tiene il link di autorizzazione modificabile dopo accettazione o rifiuto", () => {
    expect(
      inspectGuardianLink({
        purpose: "AUTHORIZE",
        usedAt: null,
        expiresAt,
        authorization: { status: "AUTHORIZED" },
        now,
      }),
    ).toBeNull();
    expect(
      inspectGuardianLink({
        purpose: "PUBLICATION",
        usedAt: null,
        expiresAt,
        authorization: { status: "REFUSED" },
        now,
      }),
    ).toBeNull();
  });

  it("chiude il link se il token è già stato consumato, revocato o scaduto", () => {
    expect(
      inspectGuardianLink({
        purpose: "AUTHORIZE",
        usedAt: now,
        expiresAt,
        authorization: { status: "AUTHORIZED" },
        now,
      }),
    ).toBe("used");
    expect(
      inspectGuardianLink({
        purpose: "AUTHORIZE",
        usedAt: null,
        expiresAt,
        authorization: { status: "REVOKED" },
        now,
      }),
    ).toBe("used");
    expect(
      inspectGuardianLink({
        purpose: "AUTHORIZE",
        usedAt: null,
        expiresAt: new Date("2026-10-01T00:00:00Z"),
        authorization: { status: "AUTHORIZED" },
        now,
      }),
    ).toBe("expired");
  });

  it("accetta la revoca solo su un’autorizzazione ancora valida", () => {
    expect(
      inspectGuardianLink({
        purpose: "REVOKE",
        usedAt: null,
        expiresAt,
        authorization: { status: "PENDING" },
        now,
      }),
    ).toBe("invalid");
    expect(
      inspectGuardianLink({
        purpose: "REVOKE",
        usedAt: null,
        expiresAt,
        authorization: { status: "AUTHORIZED" },
        now,
      }),
    ).toBeNull();
  });
});

describe("canAdminResendGuardianAuthorization", () => {
  it("consente il reinvio admin sugli stati ancora apribili", () => {
    expect(canAdminResendGuardianAuthorization("PENDING")).toBe(true);
    expect(canAdminResendGuardianAuthorization("OPENED")).toBe(true);
    expect(canAdminResendGuardianAuthorization("AUTHORIZED")).toBe(true);
    expect(canAdminResendGuardianAuthorization("REFUSED")).toBe(true);
    expect(canAdminResendGuardianAuthorization("REVOKED")).toBe(false);
    expect(canAdminResendGuardianAuthorization("SUPERSEDED")).toBe(false);
  });
});

describe("storico decisioni genitore", () => {
  it("tiene l’ultima scelta per codice e segnala solo i cambi", () => {
    const latest = latestGuardianDecisions([
      { code: "G9", accepted: true, createdAt: 1 },
      { code: "G9", accepted: false, createdAt: 2 },
      { code: "G1", accepted: true, createdAt: 1 },
    ]);
    expect(latest.get("G9")?.accepted).toBe(false);
    expect(
      changedGuardianDecisions(latest, [
        { code: "G1", accepted: true },
        { code: "G9", accepted: true },
        { code: "G10", accepted: false },
      ]),
    ).toEqual([
      { code: "G9", accepted: true, previousAccepted: false, previousValue: null },
      { code: "G10", accepted: false, previousAccepted: null, previousValue: null },
    ]);
  });
});
