import { describe, expect, it } from "vitest";
import { isCertificateExpiring } from "@/features/documents/domain/retention";
import {
  certificateBucket,
  countSchoolCertificates,
  joinReferentNames,
  memberMatchesIncomplete,
  schoolPayloadHasSensitiveKeys,
  schoolStatusLabel,
  type SchoolMemberSnapshot,
} from "./schools";

const now = new Date("2026-04-10T12:00:00.000Z");

function member(overrides: Partial<SchoolMemberSnapshot> = {}): SchoolMemberSnapshot {
  return {
    player_id: "pl_1",
    registration_id: "reg_1",
    nome: "Anna",
    cognome: "Rossi",
    ruolo: "Giocatore",
    stato_iscrizione: "IN_PROGRESS",
    certificato: { stato: "mancante", scadenza: null },
    liberatoria: "mancante",
    ...overrides,
  };
}

describe("conteggi scuola MCP", () => {
  it("non conta lo staff nei certificati e separa i segnalati dagli in attesa", () => {
    const counts = countSchoolCertificates([
      member({ certificato: { stato: "approvato", scadenza: "2027-01-01" }, liberatoria: "presente" }),
      member({ player_id: "pl_2", certificato: { stato: "in_attesa", scadenza: null } }),
      member({ player_id: "pl_3", certificato: { stato: "segnalato", scadenza: null } }),
      member({
        player_id: "pl_4",
        ruolo: "Staff tecnico",
        certificato: { stato: "non_richiesto", scadenza: null },
        liberatoria: "presente",
      }),
    ]);
    expect(counts.n_iscritti).toBe(4);
    expect(counts.n_certificati_approvati).toBe(1);
    expect(counts.n_in_attesa).toBe(1);
    expect(counts.n_segnalati).toBe(1);
    expect(counts.n_mancanti).toBe(0);
    expect(counts.n_liberatorie_presenti).toBe(2);
  });

  it("classifica certificato e in scadenza", () => {
    expect(certificateBucket({ category: "STAFF" })).toBe("non_richiesto");
    expect(certificateBucket({ category: "PLAYER", status: "PENDING_REVIEW", aiReviewState: "FLAGGED" })).toBe(
      "segnalato",
    );
    expect(
      certificateBucket({
        category: "PLAYER",
        status: "APPROVED",
        expiresAt: new Date("2026-04-10T00:00:00.000Z"),
        now,
      }),
    ).toBe("scaduto");
    expect(
      isCertificateExpiring(new Date("2026-05-01T00:00:00.000Z"), 30, now),
    ).toBe(true);
    expect(
      memberMatchesIncomplete(member({ certificato: { stato: "approvato", scadenza: "2026-05-01" } }), "certificato_in_scadenza", {
        expiresAt: new Date("2026-05-01T00:00:00.000Z"),
        days: 30,
        now,
      }),
    ).toBe(true);
  });

  it("unisce i referenti e rifiuta chiavi sensibili", () => {
    expect(joinReferentNames(["Mario Rossi", "Mario Rossi", "Anna Bianchi"])).toBe("Mario Rossi, Anna Bianchi");
    expect(schoolStatusLabel("issues")).toBe("con problemi");
    expect(schoolPayloadHasSensitiveKeys({ school_id: "s", n_iscritti: 1 })).toBe(false);
    expect(schoolPayloadHasSensitiveKeys({ email: "a@b.c" })).toBe(true);
    expect(schoolPayloadHasSensitiveKeys({ players: [{ tax_code: "X" }] })).toBe(true);
    const listRow = {
      school_id: "s1",
      nome: "Liceo Demo",
      edition_id: "ed1",
      edizione: "2026",
      referente: "Mario Rossi",
      stato_iscrizione: "in corso",
      n_iscritti: 2,
      n_certificati_approvati: 1,
      n_in_attesa: 1,
      n_segnalati: 0,
      n_mancanti: 0,
      n_liberatorie_presenti: 1,
      n_liberatorie_mancanti: 1,
    };
    const statusRow = {
      ...listRow,
      iscritti: [
        {
          player_id: "pl_1",
          nome: "Anna",
          cognome: "Rossi",
          ruolo: "Giocatore",
          stato_iscrizione: "IN_PROGRESS",
          certificato: { stato: "in_attesa", scadenza: null },
          liberatoria: "mancante",
        },
      ],
    };
    expect(schoolPayloadHasSensitiveKeys(listRow)).toBe(false);
    expect(schoolPayloadHasSensitiveKeys(statusRow)).toBe(false);
    expect(schoolPayloadHasSensitiveKeys({ ...statusRow, email: "a@b.c" })).toBe(true);
    expect(schoolPayloadHasSensitiveKeys({ ...statusRow, aiFlagReason: "x" })).toBe(true);
  });
});
