import { describe, expect, it } from "vitest";
import { assertExportAllowlist, ExportPrivacyRejectedError, serializedResponseLeaksPii } from "./exportAllowlist";
import { buildRegistrationEnvelope, buildUserEnvelope } from "./events";

describe("allowlist export Lega", () => {
  it("rifiuta email, CF, telefono, guardian", () => {
    expect(() => assertExportAllowlist({ email: "tizio@example.test" })).toThrow(ExportPrivacyRejectedError);
    expect(() => assertExportAllowlist({ fiscalCode: "RSSMRA80A01H501U" })).toThrow(ExportPrivacyRejectedError);
    expect(() => assertExportAllowlist({ phone: "+39000000000" })).toThrow(ExportPrivacyRejectedError);
    expect(() => assertExportAllowlist({ guardian: { email: "genitore@example.test" } })).toThrow(
      ExportPrivacyRejectedError,
    );
  });

  it("accetta la busta eventi senza PII vietate", () => {
    const envelope = buildRegistrationEnvelope({
      eventId: "evt-1",
      type: "ROSTER_UPSERT",
      occurredAt: new Date("2026-04-01T10:00:00.000Z"),
      externalUserId: "user-demo-1",
      editionId: "ed-demo-2026",
      registrationId: "reg-demo-1",
      category: "PLAYER",
      sourceVersion: 2,
      data: {
        displayName: "Marco R.",
        firstName: "Marco",
        lastName: null,
        teamId: "team-1",
        teamName: "A",
        schoolName: "S",
        jerseyNumber: "10",
        rosterRole: "ATT",
        eligibility: "APPROVED",
        registrationStatus: "APPROVED",
        userLifecycle: "ACTIVE",
        consents: {
          fullSurnameAllowed: true,
          photoAllowed: false,
          publicProfileAllowed: false,
          statsAllowed: false,
          channelsAllowed: true,
          majorityState: "adult",
        },
      },
    });
    expect(envelope.externalUserId).toBe("user-demo-1");
    expect(envelope.type).toBe("ROSTER_UPSERT");
    expect(serializedResponseLeaksPii(envelope)).toBe(false);
  });

  it("ACCOUNT_ERASED è user-level con editionId null", () => {
    const envelope = buildUserEnvelope({
      eventId: "evt-erase",
      type: "ACCOUNT_ERASED",
      occurredAt: new Date("2026-04-01T10:00:00.000Z"),
      externalUserId: "user-demo-1",
      sourceVersion: 3,
      data: { userLifecycle: "DELETED" },
    });
    expect(envelope.editionId).toBeNull();
    expect(envelope.registrationId).toBeNull();
    expect(envelope.category).toBeNull();
    expect(envelope.externalUserId).toBe("user-demo-1");
  });
});
