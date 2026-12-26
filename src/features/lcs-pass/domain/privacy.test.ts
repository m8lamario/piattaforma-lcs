import { describe, expect, it } from "vitest";
import { assertPrivacyAllowlist, PrivacyRejectedError } from "./privacy";

describe("privacy allowlist LCS Pass", () => {
  it("accetta i campi del payload di sync", () => {
    expect(() =>
      assertPrivacyAllowlist({
        externalUserId: "u1",
        editionId: "e1",
        category: "PLAYER",
        displayName: "Marco R.",
        teamName: "Squadra",
        schoolName: "Liceo",
        editionLabel: "Cup 2026",
        sourceVersion: 3,
        eslMemberId: "p1",
        sourceRegistrationId: "r1",
      }),
    ).not.toThrow();
  });

  it("rifiuta cognome, email, CF e certificato", () => {
    for (const key of ["lastName", "email", "fiscalCode", "medicalCertificate", "birthDate"]) {
      expect(() => assertPrivacyAllowlist({ [key]: "x" })).toThrow(PrivacyRejectedError);
    }
  });
});
