import { describe, expect, it } from "vitest";
import type { FeeResolution } from "./fees";
import {
  actorIsTeamRepresentative,
  evaluateTeamBatchPerson,
  isIsolatedTeamBatchChild,
  sameRegistrationSet,
  summarizeTeamBatch,
  teamBatchAvailable,
  teamBatchIdempotencyKey,
  teamBatchLineItemName,
  teamBatchPersonCovered,
  teamBatchSelectionCounts,
  type TeamBatchPersonInput,
} from "./team-batch";

const ready: FeeResolution = { status: "ready", cents: 4000 };

function person(overrides: Partial<TeamBatchPersonInput> = {}): TeamBatchPersonInput {
  return {
    registrationId: "reg-1",
    userId: "user-1",
    category: "PLAYER",
    firstName: "Ada",
    lastName: "Rossi",
    status: "IN_PROGRESS",
    playerSucceeded: false,
    inOpenBatch: false,
    fee: ready,
    ...overrides,
  };
}

describe("eleggibilità batch referente", () => {
  it("è disponibile solo in PLAYER e BOTH", () => {
    expect(teamBatchAvailable("PLAYER")).toBe(true);
    expect(teamBatchAvailable("BOTH")).toBe(true);
    expect(teamBatchAvailable("TEAM")).toBe(false);
  });

  it("include il minore senza autorizzazione genitore", () => {
    const row = evaluateTeamBatchPerson(person({ status: "ACCOUNT_CREATED" }), {
      paymentMode: "PLAYER",
      teamSucceeded: false,
    });
    expect(row.payable).toBe(true);
    expect(row.reason).toBeNull();
    expect(row.cents).toBe(4000);
  });

  it("esclude ritirati, già pagati, gratuiti, quota mancante e sessione aperta", () => {
    expect(
      evaluateTeamBatchPerson(person({ status: "WITHDRAWN" }), { paymentMode: "PLAYER", teamSucceeded: false }).reason,
    ).toBe("withdrawn");
    expect(
      evaluateTeamBatchPerson(person({ status: "REMOVED" }), { paymentMode: "PLAYER", teamSucceeded: false }).reason,
    ).toBe("withdrawn");
    expect(
      evaluateTeamBatchPerson(person({ playerSucceeded: true }), { paymentMode: "PLAYER", teamSucceeded: false }).reason,
    ).toBe("paid");
    expect(
      evaluateTeamBatchPerson(person({ fee: { status: "free" } }), { paymentMode: "PLAYER", teamSucceeded: false }).reason,
    ).toBe("free");
    expect(
      evaluateTeamBatchPerson(person({ fee: { status: "missing" } }), { paymentMode: "PLAYER", teamSucceeded: false })
        .reason,
    ).toBe("missing");
    expect(
      evaluateTeamBatchPerson(person({ inOpenBatch: true }), { paymentMode: "PLAYER", teamSucceeded: false }).reason,
    ).toBe("batch_open");
  });

  it("in TEAM non è pagabile", () => {
    const row = evaluateTeamBatchPerson(person(), { paymentMode: "TEAM", teamSucceeded: false });
    expect(row.payable).toBe(false);
    expect(row.reason).toBe("not_due");
  });

  it("in BOTH con quota squadra già pagata considera coperte le righe e non parte il batch", () => {
    const row = evaluateTeamBatchPerson(person(), { paymentMode: "BOTH", teamSucceeded: true });
    expect(row.payable).toBe(false);
    expect(row.covered).toBe(true);
    expect(row.reason).toBe("team_covered");
    expect(
      teamBatchPersonCovered(person(), { paymentMode: "BOTH", teamSucceeded: true }),
    ).toBe(true);
    const summary = summarizeTeamBatch([row]);
    expect(summary.dueCount).toBe(0);
    expect(summary.residualCents).toBe(0);
    expect(summary.covered).toBe(1);
  });
});

describe("totali e riepilogo selezione", () => {
  it("somma solo i pagabili e descrive giocatori + staff", () => {
    const rows = [
      evaluateTeamBatchPerson(person({ registrationId: "p1", category: "PLAYER" }), {
        paymentMode: "PLAYER",
        teamSucceeded: false,
      }),
      evaluateTeamBatchPerson(
        person({
          registrationId: "s1",
          userId: "u2",
          category: "STAFF",
          firstName: "Eva",
          lastName: "Bianchi",
          fee: { status: "ready", cents: 500 },
        }),
        { paymentMode: "PLAYER", teamSucceeded: false },
      ),
      evaluateTeamBatchPerson(
        person({
          registrationId: "p2",
          playerSucceeded: true,
          firstName: "Lia",
        }),
        { paymentMode: "PLAYER", teamSucceeded: false },
      ),
    ];
    expect(summarizeTeamBatch(rows)).toEqual({
      covered: 1,
      dueCount: 2,
      residualCents: 4500,
      total: 3,
    });
    expect(teamBatchSelectionCounts(rows.filter((row) => row.payable))).toEqual({ players: 1, staff: 1 });
    expect(teamBatchLineItemName(2)).toBe("Quote squadra (2 persone)");
    expect(teamBatchLineItemName(1)).toBe("Quote squadra (1 persona)");
  });

  it("confronta la selezione per insieme, non per ordine", () => {
    expect(sameRegistrationSet(["a", "b"], ["b", "a"])).toBe(true);
    expect(sameRegistrationSet(["a"], ["a", "b"])).toBe(false);
  });
});

describe("referente vs admin", () => {
  it("riconosce il ruolo TEAM_REPRESENTATIVE o representativeUserId", () => {
    expect(
      actorIsTeamRepresentative(
        { userId: "admin", roles: [{ role: "SUPER_ADMIN" }] },
        { id: "team-1", representativeUserId: "rep" },
      ),
    ).toBe(false);
    expect(
      actorIsTeamRepresentative(
        { userId: "rep", roles: [{ role: "TEAM_REPRESENTATIVE", teamId: "team-1" }] },
        { id: "team-1", representativeUserId: null },
      ),
    ).toBe(true);
    expect(
      actorIsTeamRepresentative(
        { userId: "rep", roles: [] },
        { id: "team-1", representativeUserId: "rep" },
      ),
    ).toBe(true);
    expect(teamBatchIdempotencyKey("batch_1")).toBe("team-batch:batch_1");
    expect(isIsolatedTeamBatchChild({ batchId: "batch_1" })).toBe(true);
    expect(isIsolatedTeamBatchChild({ batchId: null })).toBe(false);
  });
});
