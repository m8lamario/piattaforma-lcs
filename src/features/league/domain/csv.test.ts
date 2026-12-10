import { describe, expect, it } from "vitest";
import { leaguePlayersToCsv, leagueSummaryToCsv } from "./csv";
import type { LeaguePlayerRecord, LeagueSchoolRecord } from "./status";

describe("league csv", () => {
  it("esporta solo le colonne di supervisione", () => {
    const row: LeaguePlayerRecord = {
      registrationId: "r1",
      category: "PLAYER",
      firstName: "Anna",
      lastName: "Bianchi",
      schoolId: "s1",
      schoolName: "Liceo Alfa",
      teamName: "Alfa",
      teamCountInSchool: 1,
      registrationStatus: "APPROVED",
      medicalStatus: "approved",
      paymentStatus: "paid",
      completedAt: "2026-03-01T10:00:00.000Z",
    };
    const csv = leaguePlayersToCsv([row], {
      role: () => "Giocatore",
      status: () => "Iscrizione approvata",
      medical: () => "Valido",
      notRequired: "Non richiesto",
      payment: () => "Saldato",
      completedAt: (value) => value ?? "",
    });
    expect(csv).toContain("Nome;Cognome;Ruolo;Scuola");
    expect(csv).toContain("Giocatore");
    expect(csv).not.toContain("storageKey");
    expect(csv).not.toContain("fiscalCode");
    expect(csv).not.toContain("receiptUrl");
    expect(csv).not.toContain("reason");
    expect(csv).not.toContain("@");
  });

  it("segna lo staff senza stato del certificato", () => {
    const row: LeaguePlayerRecord = {
      registrationId: "r2",
      category: "STAFF",
      firstName: "Marta",
      lastName: "Neri",
      schoolId: "s1",
      schoolName: "Liceo Alfa",
      teamName: "Alfa",
      teamCountInSchool: 1,
      registrationStatus: "IN_PROGRESS",
      medicalStatus: "none",
      paymentStatus: "pending",
      completedAt: null,
    };
    const csv = leaguePlayersToCsv([row], {
      role: () => "Staff tecnico",
      status: () => "In corso",
      medical: () => "Da caricare",
      notRequired: "Non richiesto",
      payment: () => "In sospeso",
      completedAt: () => "",
    });
    expect(csv).toContain("Staff tecnico");
    expect(csv).toContain("Non richiesto");
    expect(csv).not.toContain("Da caricare");
  });

  it("esporta il riepilogo per scuola", () => {
    const school: LeagueSchoolRecord = {
      schoolId: "s1",
      schoolName: "Liceo Alfa",
      city: "Torino",
      teamNames: ["Alfa"],
      playerCount: 2,
      completedCount: 1,
      incompleteCount: 1,
      withdrawnCount: 0,
      percent: 50,
      status: "in_progress",
      issues: [],
    };
    expect(leagueSummaryToCsv([school], () => "In corso")).toContain("Liceo Alfa;2;1;1;50%;In corso");
  });
});
