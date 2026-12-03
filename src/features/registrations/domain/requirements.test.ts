import { describe, expect, it } from "vitest";
import {
  DEFAULT_EDITION_REQUIREMENTS,
  projectChecklist,
  projectRegistrationStatus,
  type EditionRequirement,
  type RegistrationEvidence,
} from "./requirements";

const defaultRequirements: EditionRequirement[] = DEFAULT_EDITION_REQUIREMENTS;

function evidence(overrides: Partial<RegistrationEvidence> = {}): RegistrationEvidence {
  return {
    category: "PLAYER",
    hasAccount: true,
    hasPersonalData: true,
    isMinor: false,
    hasGuardian: false,
    hasGuardianContact: false,
    guardianAuthorization: "none",
    medicalStatus: "approved",
    privacyAccepted: true,
    mediaDecision: "none",
    payment: {
      mode: "PLAYER",
      playerSucceeded: false,
      teamSucceeded: false,
    },
    ...overrides,
  };
}

describe("projectChecklist", () => {
  it("tiene il tutore in attenzione finché manca l’autorizzazione del genitore", () => {
    const pending = projectChecklist(
      defaultRequirements,
      evidence({ isMinor: true, hasGuardianContact: true, guardianAuthorization: "pending" }),
    );
    const authorized = projectChecklist(
      defaultRequirements,
      evidence({
        isMinor: true,
        hasGuardianContact: true,
        hasGuardian: true,
        guardianAuthorization: "authorized",
        privacyAccepted: true,
        mediaDecision: "submitted",
      }),
    );
    expect(pending.find((item) => item.code === "GUARDIAN_IF_MINOR")?.status).toBe("attention");
    expect(authorized.find((item) => item.code === "GUARDIAN_IF_MINOR")?.status).toBe("complete");
    const refused = projectChecklist(
      defaultRequirements,
      evidence({ isMinor: true, hasGuardianContact: true, guardianAuthorization: "refused" }),
    );
    expect(refused.find((item) => item.code === "GUARDIAN_IF_MINOR")?.status).toBe("attention");
  });

  it("richiede il tutore solo se il giocatore è minore", () => {
    const adult = projectChecklist(defaultRequirements, evidence({ isMinor: false }));
    const minor = projectChecklist(
      defaultRequirements,
      evidence({ isMinor: true, hasGuardian: false }),
    );
    expect(adult.find((item) => item.code === "GUARDIAN_IF_MINOR")?.status).toBe(
      "not_applicable",
    );
    expect(minor.find((item) => item.code === "GUARDIAN_IF_MINOR")?.status).toBe("todo");
  });

  it("non approva finché il passo liberatorie non è stato inviato", () => {
    const data = evidence({
      medicalStatus: "approved",
      payment: { mode: "PLAYER", playerSucceeded: true, teamSucceeded: false },
      mediaDecision: "none",
    });
    const checklist = projectChecklist(defaultRequirements, data);
    const media = checklist.find((item) => item.code === "MEDIA_RELEASE");
    expect(media?.required).toBe(true);
    expect(media?.status).toBe("todo");
    expect(projectRegistrationStatus(data, checklist)).toBe("IN_PROGRESS");
  });

  it("completa la liberatoria quando il passo è stato inviato, anche senza usi spuntati", () => {
    const data = evidence({
      payment: { mode: "PLAYER", playerSucceeded: true, teamSucceeded: false },
      mediaDecision: "submitted",
    });
    const checklist = projectChecklist(defaultRequirements, data);
    expect(checklist.find((item) => item.code === "MEDIA_RELEASE")?.status).toBe("complete");
    expect(projectRegistrationStatus(data, checklist)).toBe("APPROVED");
  });

  it("segna il certificato in attenzione se è in revisione o rifiutato", () => {
    const pending = projectChecklist(defaultRequirements, evidence({ medicalStatus: "pending" }));
    const rejectedEvidence = evidence({
      medicalStatus: "rejected",
      mediaDecision: "submitted",
      payment: { mode: "PLAYER", playerSucceeded: true, teamSucceeded: false },
    });
    const rejected = projectChecklist(defaultRequirements, rejectedEvidence);
    expect(pending.find((item) => item.code === "MEDICAL_CERT")?.status).toBe("attention");
    expect(rejected.find((item) => item.code === "MEDICAL_CERT")?.status).toBe("attention");
    expect(projectRegistrationStatus(rejectedEvidence, rejected)).toBe("APPROVED");
  });

  it("approva amministrativamente un giocatore senza certificato", () => {
    const data = evidence({
      medicalStatus: "none",
      mediaDecision: "submitted",
      payment: { mode: "PLAYER", playerSucceeded: true, teamSucceeded: false },
    });
    const checklist = projectChecklist(defaultRequirements, data);
    expect(checklist.find((item) => item.code === "MEDICAL_CERT")?.status).toBe("todo");
    expect(projectRegistrationStatus(data, checklist)).toBe("APPROVED");
  });

  it("chiude il pagamento se la quota individuale è gratuita", () => {
    const data = evidence({
      category: "STAFF",
      medicalStatus: "none",
      mediaDecision: "submitted",
      payment: { mode: "PLAYER", playerSucceeded: false, teamSucceeded: false, waived: true },
    });
    const checklist = projectChecklist(defaultRequirements, data);
    expect(checklist.find((item) => item.code === "PAYMENT")?.status).toBe("complete");
    expect(projectRegistrationStatus(data, checklist)).toBe("APPROVED");
  });

  it("obbliga il certificato al giocatore e lo esclude dallo staff", () => {
    const player = projectChecklist(defaultRequirements, evidence({ medicalStatus: "none", mediaDecision: "submitted" }));
    const staffEvidence = evidence({
      category: "STAFF",
      medicalStatus: "none",
      mediaDecision: "submitted",
      payment: { mode: "PLAYER", playerSucceeded: true, teamSucceeded: false },
    });
    const staff = projectChecklist(defaultRequirements, staffEvidence);
    expect(player.find((item) => item.code === "MEDICAL_CERT")).toMatchObject({
      required: true,
      status: "todo",
    });
    expect(staff.find((item) => item.code === "MEDICAL_CERT")).toMatchObject({
      required: false,
      status: "not_applicable",
    });
    expect(projectRegistrationStatus(staffEvidence, staff)).toBe("APPROVED");
    expect(projectRegistrationStatus(evidence({ medicalStatus: "none", mediaDecision: "submitted" }), player)).toBe(
      "PAYMENT_PENDING",
    );
  });

  it("per lo staff minore resta il consenso del genitore, senza certificato", () => {
    const staff = projectChecklist(
      defaultRequirements,
      evidence({
        category: "STAFF",
        isMinor: true,
        medicalStatus: "none",
        guardianAuthorization: "pending",
        hasGuardianContact: true,
      }),
    );
    expect(staff.find((item) => item.code === "GUARDIAN_IF_MINOR")?.status).toBe("attention");
    expect(staff.find((item) => item.code === "MEDICAL_CERT")?.status).toBe("not_applicable");
    expect(projectRegistrationStatus(evidence({ category: "STAFF", isMinor: true, medicalStatus: "rejected" }), staff)).not.toBe(
      "CHANGES_REQUESTED",
    );
  });

  it("senza dati personali (anche solo taglia mancante) non approva e lascia intatti gli altri requisiti", () => {
    const data = evidence({
      hasPersonalData: false,
      medicalStatus: "approved",
      privacyAccepted: true,
      mediaDecision: "submitted",
      payment: { mode: "PLAYER", playerSucceeded: true, teamSucceeded: false },
    });
    const checklist = projectChecklist(defaultRequirements, data);
    expect(checklist.find((item) => item.code === "PERSONAL_DATA")?.status).toBe("todo");
    expect(checklist.find((item) => item.code === "MEDICAL_CERT")?.status).toBe("complete");
    expect(checklist.find((item) => item.code === "PRIVACY")?.status).toBe("complete");
    expect(checklist.find((item) => item.code === "MEDIA_RELEASE")?.status).toBe("complete");
    expect(checklist.find((item) => item.code === "PAYMENT")?.status).toBe("complete");
    expect(projectRegistrationStatus(data, checklist)).toBe("ACCOUNT_CREATED");
  });

  it("considera coperto il pagamento giocatore se la squadra ha già pagato", () => {
    const data = evidence({
      payment: { mode: "BOTH", playerSucceeded: false, teamSucceeded: true },
      mediaDecision: "submitted",
    });
    const checklist = projectChecklist(defaultRequirements, data);
    expect(checklist.find((item) => item.code === "PAYMENT")?.status).toBe("complete");
    expect(projectRegistrationStatus(data, checklist)).toBe("APPROVED");
  });
});
