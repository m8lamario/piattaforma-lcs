import { describe, expect, it } from "vitest";
import {
  countRosterPendingOtherParent,
  filterRoster,
  parseRosterFilter,
  rosterBucket,
  rosterPendingOtherParent,
  summarizeRoster,
  summarizeRosterCauses,
  toRosterRow,
  toStaffRosterView,
  teammateIsVisible,
  toTeammateRow,
} from "./roster";

describe("team roster projection", () => {
  it("espone solo nome, stato iscrizione e stato certificato", () => {
    const row = toRosterRow({
      registrationId: "r1",
      firstName: "Anna",
      lastName: "Rossi",
      registrationStatus: "IN_PROGRESS",
      medicalStatus: "PENDING_REVIEW",
    });
    expect(row).toEqual({
      registrationId: "r1",
      userId: undefined,
      membershipId: undefined,
      membershipRole: undefined,
      firstName: "Anna",
      lastName: "Rossi",
      jerseyNumber: null,
      rosterRole: null,
      shirtSize: null,
      registrationStatus: "IN_PROGRESS",
      medicalStatus: "pending",
      publication: null,
      category: "PLAYER",
      paymentCovered: false,
      consentDue: false,
      isCoach: false,
      emailVerified: true,
      guardianState: "na",
      guardianEmailUndeliverable: false,
      secondGuardianEmailUndeliverable: false,
      personalDataComplete: true,
      privacyComplete: true,
      mediaComplete: true,
      sportEligible: false,
    });
    expect(Object.keys(row)).not.toContain("fiscalCode");
    expect(Object.keys(row)).not.toContain("storageKey");
    expect(Object.keys(row)).not.toContain("email");
  });

  it("espone la taglia al rappresentante solo per i giocatori", () => {
    const player = toRosterRow({
      registrationId: "r-size",
      firstName: "Eva",
      lastName: "Test",
      registrationStatus: "APPROVED",
      shirtSize: "M",
    });
    const staff = toRosterRow({
      registrationId: "s-size",
      category: "STAFF",
      firstName: "Ada",
      lastName: "Coach",
      registrationStatus: "APPROVED",
      shirtSize: "M",
    });
    expect(player.shirtSize).toBe("M");
    expect(staff.shirtSize).toBeNull();
    expect(Object.keys(toStaffRosterView(staff))).not.toContain("shirtSize");
  });

  it("mappa CHANGES_REQUESTED come certificato da ricaricare, senza motivo", () => {
    const row = toRosterRow({
      registrationId: "r2",
      firstName: "Luca",
      lastName: "Verdi",
      registrationStatus: "IN_PROGRESS",
      medicalStatus: "CHANGES_REQUESTED",
    });
    expect(row.medicalStatus).toBe("rejected");
  });

  it("conteggia la rosa senza PII extra", () => {
    const counts = summarizeRoster([
      { registrationStatus: "APPROVED", medicalStatus: "approved" },
      { registrationStatus: "IN_PROGRESS", medicalStatus: "pending" },
      { registrationStatus: "CHANGES_REQUESTED", medicalStatus: "rejected" },
      { registrationStatus: "ACCOUNT_CREATED", medicalStatus: "none" },
      { registrationStatus: "WITHDRAWN", medicalStatus: "none" },
    ]);
    expect(counts).toEqual({
      total: 5,
      invited: 1,
      inProgress: 1,
      attention: 1,
      ok: 1,
      withdrawn: 1,
    });
  });

  it("filtra la rosa sugli stessi bucket dei conteggi", () => {
    const rows = [
      toRosterRow({ registrationId: "1", firstName: "A", lastName: "A", registrationStatus: "APPROVED" }),
      toRosterRow({
        registrationId: "2",
        firstName: "B",
        lastName: "B",
        registrationStatus: "ACCOUNT_CREATED",
      }),
      toRosterRow({
        registrationId: "3",
        firstName: "C",
        lastName: "C",
        registrationStatus: "CHANGES_REQUESTED",
        medicalStatus: "REJECTED",
      }),
    ];
    expect(rosterBucket(rows[1]!)).toBe("invited");
    expect(filterRoster(rows, "ok")).toHaveLength(1);
    expect(filterRoster(rows, "open").map((row) => row.registrationId)).toEqual(["2", "3"]);
    expect(parseRosterFilter("attention")).toBe("attention");
    expect(parseRosterFilter("unverified")).toBe("unverified");
    expect(parseRosterFilter("nope")).toBeNull();
    expect(
      filterRoster(
        [
          toRosterRow({
            registrationId: "u",
            firstName: "D",
            lastName: "D",
            registrationStatus: "IN_PROGRESS",
            emailVerified: false,
          }),
        ],
        "unverified",
      ),
    ).toHaveLength(1);
    expect(
      summarizeRosterCauses([
        toRosterRow({
          registrationId: "u",
          firstName: "D",
          lastName: "D",
          registrationStatus: "IN_PROGRESS",
          emailVerified: false,
          paymentCovered: false,
          sportEligible: false,
        }),
      ]),
    ).toEqual({ unverified: 1, guardian: 0, unpaid: 1, medical: 1, jersey: 1 });
    expect(
      filterRoster(
        [
          toRosterRow({
            registrationId: "g",
            firstName: "E",
            lastName: "E",
            registrationStatus: "APPROVED",
            guardianState: "authorized",
            secondGuardianEmailUndeliverable: true,
          }),
        ],
        "guardian",
      ),
    ).toHaveLength(1);
  });

  it("segnala l’attesa dell’altro genitore senza ritirati", () => {
    const pending = toRosterRow({
      registrationId: "p",
      firstName: "P",
      lastName: "P",
      registrationStatus: "APPROVED",
      guardianState: "authorized",
      publication: {
        status: "pending_other_parent",
        channels: false,
        promotion: false,
        sponsor: false,
        press: false,
        interviews: false,
        fullSurname: false,
      },
    });
    const withdrawn = toRosterRow({
      registrationId: "w",
      firstName: "W",
      lastName: "W",
      registrationStatus: "WITHDRAWN",
      publication: {
        status: "pending_other_parent",
        channels: false,
        promotion: false,
        sponsor: false,
        press: false,
        interviews: false,
        fullSurname: false,
      },
    });
    expect(rosterPendingOtherParent(pending)).toBe(true);
    expect(rosterPendingOtherParent(withdrawn)).toBe(false);
    expect(countRosterPendingOtherParent([pending, withdrawn])).toBe(1);
  });

  it("nella vista compagni mostra taglia, maglia e ruolo se inseriti, senza stato medico", () => {
    const row = toTeammateRow({
      userId: "u1",
      firstName: "Anna",
      lastName: "Rossi",
      shirtSize: "M",
      jerseyNumber: "7",
      rosterRole: "Playmaker",
    });
    expect(row).toEqual({
      userId: "u1",
      firstName: "Anna",
      lastName: "Rossi",
      shirtSize: "M",
      jerseyNumber: "7",
      rosterRole: "Playmaker",
    });
    expect(toTeammateRow({ userId: "u2", firstName: "Luca", lastName: "Verdi", shirtSize: "3XL" }).shirtSize).toBeNull();
    expect(Object.keys(row)).not.toContain("medicalStatus");
    expect(Object.keys(row)).not.toContain("fiscalCode");
    expect(Object.keys(row)).not.toContain("email");
  });

  it("include il referente iscritto come giocatore e lascia fuori lo staff", () => {
    expect(teammateIsVisible({ membershipRole: "PLAYER", hasActivePlayerRegistration: true })).toBe(true);
    expect(teammateIsVisible({ membershipRole: "REPRESENTATIVE", hasActivePlayerRegistration: true })).toBe(true);
    expect(teammateIsVisible({ membershipRole: "REPRESENTATIVE", hasActivePlayerRegistration: false })).toBe(false);
    expect(teammateIsVisible({ membershipRole: "STAFF", hasActivePlayerRegistration: false })).toBe(false);
  });

  it("la vista staff non espone stato medico, file o contatti", () => {
    const view = toStaffRosterView(
      toRosterRow({
        registrationId: "s1",
        category: "STAFF",
        firstName: "Chiara",
        lastName: "Neri",
        registrationStatus: "PAYMENT_PENDING",
        medicalStatus: "APPROVED",
        paymentCovered: false,
        consentDue: false,
        isCoach: true,
      }),
    );
    expect(view).toEqual({
      registrationId: "s1",
      firstName: "Chiara",
      lastName: "Neri",
      registrationStatus: "PAYMENT_PENDING",
      paymentCovered: false,
      consentDue: false,
      isCoach: true,
    });
    expect(Object.keys(view)).not.toContain("medicalStatus");
    expect(Object.keys(view)).not.toContain("fiscalCode");
    expect(Object.keys(view)).not.toContain("email");
  });

  it("filtra i numeri maglia mancanti o duplicati", () => {
    const rows = [
      toRosterRow({
        registrationId: "ok",
        firstName: "A",
        lastName: "A",
        registrationStatus: "APPROVED",
        jerseyNumber: "1",
      }),
      toRosterRow({
        registrationId: "missing",
        firstName: "B",
        lastName: "B",
        registrationStatus: "IN_PROGRESS",
        jerseyNumber: null,
      }),
      toRosterRow({
        registrationId: "dup-a",
        firstName: "C",
        lastName: "C",
        registrationStatus: "APPROVED",
        jerseyNumber: "7",
      }),
      toRosterRow({
        registrationId: "dup-b",
        firstName: "D",
        lastName: "D",
        registrationStatus: "APPROVED",
        jerseyNumber: "7",
      }),
      toRosterRow({
        registrationId: "staff",
        category: "STAFF",
        firstName: "E",
        lastName: "E",
        registrationStatus: "APPROVED",
        jerseyNumber: null,
      }),
    ];
    expect(filterRoster(rows, "jersey").map((row) => row.registrationId)).toEqual(["missing", "dup-a", "dup-b"]);
    expect(summarizeRosterCauses(rows).jersey).toBe(3);
  });
});
