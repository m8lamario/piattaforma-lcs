import { describe, expect, it } from "vitest";
import { STAFF_SLOT_LIMIT } from "@/features/teams/domain/staff";
import {
  describeSchoolMergeFailure,
  findDuplicatePeople,
  mergeHasBlockingConflict,
  paymentSummary,
  pendingInviteConflict,
  runMergeStep,
  SchoolMergeStepError,
  sharedEditionId,
  staffLimitConflict,
} from "./schoolMerge";

function person(overrides: Partial<{ player_id: string; user_id: string; email: string; firstName: string; lastName: string; birthDate: Date | null; category: "PLAYER" | "STAFF" }> = {}) {
  return {
    player_id: "pl_s",
    user_id: "u_s",
    email: "anna@example.test",
    firstName: "Anna",
    lastName: "Rossi",
    birthDate: new Date("2008-05-01T00:00:00.000Z"),
    category: "PLAYER" as const,
    ...overrides,
  };
}

describe("unione scuole", () => {
  it("rileva la stessa persona per email o per nome, cognome e nascita", () => {
    const byEmail = findDuplicatePeople(
      [person()],
      [person({ player_id: "pl_t", user_id: "u_t", firstName: "Altro", lastName: "Nome", birthDate: null })],
    );
    expect(byEmail).toHaveLength(1);
    expect(byEmail[0]?.tipo).toBe("persona_duplicata");
    expect(byEmail[0]?.bloccante).toBe(false);

    const byIdentity = findDuplicatePeople(
      [person({ email: "a@example.test" })],
      [person({ player_id: "pl_t", user_id: "u_t", email: "b@example.test" })],
    );
    expect(byIdentity).toHaveLength(1);

    const noBirth = findDuplicatePeople(
      [person({ email: "a@example.test", birthDate: null })],
      [person({ player_id: "pl_t", email: "b@example.test", birthDate: null })],
    );
    expect(noBirth).toHaveLength(0);
  });

  it("blocca se le scuole non condividono l’edizione", () => {
    expect(sharedEditionId(["ed_1"], ["ed_2"])).toEqual({ ok: false, reason: "different_editions" });
    expect(sharedEditionId(["ed_1"], ["ed_1"])).toEqual({ ok: true, editionId: "ed_1" });
    expect(sharedEditionId(["ed_1", "ed_2"], ["ed_1", "ed_2"])).toEqual({ ok: false, reason: "edition_ambiguous" });
  });

  it("blocca lo staff oltre il limite", () => {
    const conflict = staffLimitConflict(3, STAFF_SLOT_LIMIT);
    expect(conflict?.bloccante).toBe(true);
    expect(mergeHasBlockingConflict([conflict!])).toBe(true);
    expect(staffLimitConflict(1, 1)).toBeNull();
  });

  it("riassume i pagamenti senza importi", () => {
    expect(paymentSummary(["PENDING", "SUCCEEDED"])).toBe("Riuscito");
    expect(paymentSummary([])).toBe("nessuno");
  });

  it("segnala gli inviti in attesa con la stessa email senza bloccare", () => {
    const conflict = pendingInviteConflict(["A@example.test", "b@example.test"], ["a@example.test"]);
    expect(conflict).toMatchObject({ tipo: "invito_pendente", bloccante: false });
    expect(pendingInviteConflict(["a@example.test"], ["b@example.test"])).toBeNull();
  });

  it("descrive il passaggio fallito senza dati sensibili", async () => {
    await expect(
      runMergeStep("spostamento iscrizioni", async () => {
        throw Object.assign(new Error("Transaction already closed: The timeout for this transaction was 5000 ms."), {
          code: "P2028",
        });
      }),
    ).rejects.toBeInstanceOf(SchoolMergeStepError);

    expect(
      describeSchoolMergeFailure(
        new SchoolMergeStepError(
          "spostamento iscrizioni",
          Object.assign(new Error("Transaction already closed: The timeout for this transaction was 5000 ms."), {
            code: "P2028",
          }),
        ),
      ),
    ).toEqual({
      step: "spostamento iscrizioni",
      detail: "la transazione è scaduta prima di completare tutti i passaggi",
    });
    expect(
      describeSchoolMergeFailure(
        new SchoolMergeStepError("inviti giocatori", {
          code: "P2002",
          message: "Unique constraint failed",
          meta: { target: ["teamId", "email"], constraint: "PlayerInvite_pending_team_email_key" },
        }),
      ),
    ).toEqual({
      step: "inviti giocatori",
      detail: "invito in attesa già presente sulla scuola da tenere",
    });
    expect(describeSchoolMergeFailure(new Error("STAFF_LIMIT_REACHED"))).toEqual({
      step: "transazione",
      detail: "lo staff tecnico unito supererebbe il limite di 5",
    });
  });
});
