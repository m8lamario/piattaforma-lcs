import { describe, expect, it } from "vitest";
import { toRosterRow } from "./roster";
import {
  confirmRosterDecision,
  projectRosterConfirmation,
  revokeRosterDecision,
  shirtSizeTally,
} from "./rosterConfirmation";

function player(
  overrides: Partial<Parameters<typeof toRosterRow>[0]> & { registrationId: string } = {
    registrationId: "r1",
  },
) {
  return toRosterRow({
    firstName: "Anna",
    lastName: "Rossi",
    registrationStatus: "APPROVED",
    jerseyNumber: "7",
    shirtSize: "M",
    personalDataComplete: true,
    guardianState: "na",
    privacyComplete: true,
    mediaComplete: true,
    paymentCovered: true,
    sportEligible: false,
    ...overrides,
  });
}

describe("prontezza conferma rosa", () => {
  it("è pronta con giocatori completi, numeri univoci e certificati mancanti", () => {
    const result = projectRosterConfirmation([
      player({ registrationId: "a", jerseyNumber: "1" }),
      player({ registrationId: "b", firstName: "Luca", lastName: "Verdi", jerseyNumber: "2", shirtSize: "L" }),
    ]);
    expect(result.ready).toBe(true);
    expect(result.players).toHaveLength(2);
    expect(result.gaps).toEqual([]);
    expect(result.shirtSizes).toEqual([
      { size: "M", count: 1 },
      { size: "L", count: 1 },
    ]);
  });

  it("ignora staff, ritirati e l’attesa del secondo genitore", () => {
    const result = projectRosterConfirmation([
      player({ registrationId: "ok", jerseyNumber: "4" }),
      toRosterRow({
        registrationId: "staff",
        category: "STAFF",
        firstName: "Ada",
        lastName: "Coach",
        registrationStatus: "APPROVED",
        personalDataComplete: false,
        paymentCovered: false,
      }),
      player({ registrationId: "out", registrationStatus: "WITHDRAWN", jerseyNumber: null, personalDataComplete: false }),
      player({
        registrationId: "pub",
        jerseyNumber: "9",
        publication: {
          status: "pending_other_parent",
          channels: false,
          promotion: false,
          sponsor: false,
          press: false,
          interviews: false,
          fullSurname: false,
        },
      }),
    ]);
    expect(result.ready).toBe(true);
    expect(result.players.map((row) => row.registrationId)).toEqual(["ok", "pub"]);
  });

  it("include il referente iscritto come giocatore", () => {
    const result = projectRosterConfirmation([
      player({ registrationId: "rep", membershipRole: "REPRESENTATIVE", jerseyNumber: "10" }),
    ]);
    expect(result.ready).toBe(true);
    expect(result.players).toHaveLength(1);
  });

  it("elenca i buchi amministrativi senza il certificato", () => {
    const result = projectRosterConfirmation([
      player({
        registrationId: "gap",
        personalDataComplete: false,
        guardianState: "pending",
        privacyComplete: false,
        mediaComplete: false,
        paymentCovered: false,
        jerseyNumber: null,
        shirtSize: null,
      }),
    ]);
    expect(result.ready).toBe(false);
    expect(result.gaps.map((gap) => gap.id)).toEqual([
      "personal",
      "guardian",
      "privacy",
      "media",
      "payment",
      "jersey",
    ]);
    expect(result.gaps.find((gap) => gap.id === "jersey")?.href).toBe("/squadra?stato=jersey");
  });

  it("rifiuta numeri mancanti o ripetuti e una rosa vuota", () => {
    expect(projectRosterConfirmation([]).gaps.map((gap) => gap.id)).toEqual(["empty"]);
    const missing = projectRosterConfirmation([player({ registrationId: "a", jerseyNumber: "  " })]);
    expect(missing.gaps.map((gap) => gap.id)).toContain("jersey");
    const dup = projectRosterConfirmation([
      player({ registrationId: "a", jerseyNumber: "7" }),
      player({ registrationId: "b", firstName: "Luca", lastName: "Verdi", jerseyNumber: " 7 " }),
    ]);
    expect(dup.ready).toBe(false);
    expect(dup.gaps.find((gap) => gap.id === "jerseyDuplicate")?.count).toBe(2);
  });

  it("conta le taglie nell’ordine XS–XXL", () => {
    expect(
      shirtSizeTally([
        { shirtSize: "XL" },
        { shirtSize: "S" },
        { shirtSize: "S" },
        { shirtSize: "nope" },
      ]),
    ).toEqual([
      { size: "S", count: 2 },
      { size: "XL", count: 1 },
    ]);
  });
});

describe("decisione conferma e riapertura", () => {
  const base = {
    ready: true,
    fingerprint: "fp",
    submittedFingerprint: "fp",
    reviewedIds: ["a", "b"],
    activeIds: ["b", "a"],
  };

  it("è idempotente se la rosa è già bloccata", () => {
    expect(confirmRosterDecision({ ...base, locked: true })).toEqual({ ok: true, action: "already" });
  });

  it("conferma solo con fingerprint e caselle coincidenti", () => {
    expect(confirmRosterDecision({ ...base, locked: false })).toEqual({ ok: true, action: "confirm" });
    expect(confirmRosterDecision({ ...base, locked: false, ready: false })).toMatchObject({ reason: "not_ready" });
    expect(confirmRosterDecision({ ...base, locked: false, submittedFingerprint: "old" })).toMatchObject({
      reason: "stale",
    });
    expect(confirmRosterDecision({ ...base, locked: false, reviewedIds: ["a"] })).toMatchObject({
      reason: "review_incomplete",
    });
  });

  it("riapre solo una rosa bloccata con un motivo", () => {
    expect(revokeRosterDecision({ locked: false, reason: "Errore di battitura sul numero" }).reason).toBe("not_locked");
    expect(revokeRosterDecision({ locked: true, reason: "breve" }).reason).toBe("reason_required");
    expect(revokeRosterDecision({ locked: true, reason: "Numero maglia errato" }).ok).toBe(true);
  });
});
