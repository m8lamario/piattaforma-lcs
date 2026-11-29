import { describe, expect, it } from "vitest";
import {
  createAiConfirmationCode,
  hashAiConfirmationCode,
  judgeAiConfirmation,
  normalizeAiConfirmationCode,
} from "./confirm";
import { canRevertPlayerFix, normalizePlayerFixFields, playerFixFieldError } from "./playerFix";

describe("conferma a due passaggi", () => {
  it("accetta solo un codice a 6 cifre", () => {
    const code = createAiConfirmationCode();
    expect(code).toMatch(/^\d{6}$/);
    expect(normalizeAiConfirmationCode("12 34 56")).toBe("123456");
    expect(normalizeAiConfirmationCode("abc")).toBeNull();
  });

  it("blocca l’invio senza codice o con codice errato", () => {
    const id = "draft_1";
    const hash = hashAiConfirmationCode({ code: "123456", purpose: "email", id, secret: "s" });
    const base = {
      status: "PENDING",
      expiresAt: new Date("2026-04-11T00:00:00.000Z"),
      attempts: 0,
      hash,
      now: new Date("2026-04-10T00:00:00.000Z"),
    };
    expect(judgeAiConfirmation({ ...base, presentedHash: null })).toBe("code_required");
    expect(
      judgeAiConfirmation({
        ...base,
        presentedHash: hashAiConfirmationCode({ code: "000000", purpose: "email", id, secret: "s" }),
      }),
    ).toBe("code_mismatch");
    expect(judgeAiConfirmation({ ...base, presentedHash: hash })).toBe("ok");
    expect(judgeAiConfirmation({ ...base, status: "SENT", presentedHash: hash })).toBe("already_done");
    expect(judgeAiConfirmation({ ...base, expiresAt: new Date("2026-04-09T00:00:00.000Z"), presentedHash: hash })).toBe(
      "expired",
    );
    expect(judgeAiConfirmation({ ...base, presentedHash: null, skipCode: true })).toBe("ok");
    expect(judgeAiConfirmation({ ...base, presentedHash: null, attempts: 5, skipCode: true })).toBe("ok");
  });
});

describe("proposta anagrafica", () => {
  it("rifiuta CF e altri campi vietati", () => {
    expect(playerFixFieldError({ fiscalCode: "X" })).toBe("forbidden_field");
    expect(playerFixFieldError({ first_name: "Anna" })).toBeNull();
    const normalized = normalizePlayerFixFields({
      currentFirst: "Anna",
      currentLast: "Rossi",
      fields: { first_name: "Rossi", last_name: "Anna" },
    });
    expect(normalized.afterFirstName).toBe("Rossi");
    expect(canRevertPlayerFix({
      currentFirst: "Rossi",
      currentLast: "Anna",
      afterFirstName: "Rossi",
      afterLastName: "Anna",
    })).toBe(true);
    expect(canRevertPlayerFix({
      currentFirst: "Luca",
      currentLast: "Anna",
      afterFirstName: "Rossi",
      afterLastName: "Anna",
    })).toBe(false);
  });
});
