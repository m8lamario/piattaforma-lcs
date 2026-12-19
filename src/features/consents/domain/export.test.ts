import { describe, expect, it } from "vitest";
import { latestChoices, publicationFlags } from "./boxes";
import { buildConsentExport, consentExportText } from "./export";

describe("export consensi", () => {
  it("include storico G*, scelte M* e stato revisione", () => {
    const map = latestChoices([
      { code: "G2", accepted: true, createdAt: 1, actorKind: "GUARDIAN_LINK" },
      { code: "G9", accepted: true, createdAt: 1, actorKind: "GUARDIAN_LINK" },
      { code: "M2", accepted: true, createdAt: 2, actorKind: "USER" },
    ]);
    const payload = buildConsentExport({
      player: { firstName: "Luca", lastName: "Bianchi", email: "luca@example.test" },
      registration: {
        id: "reg-1",
        teamName: "Liceo",
        editionName: "2026",
        competitionName: "Mole Cup",
      },
      documents: [{ slug: "privacy-policy", versionId: "v1", accepted: true, isCurrent: true }],
      isMinor: false,
      needsAgreement: false,
      partnersPublished: false,
      map,
      publication: publicationFlags({ isMinor: false, needsAgreement: false, map, pendingReview: true }),
      marketingOptIn: false,
      majorityState: "majority_review_pending",
      history: [...map.values()],
    });
    expect(payload.majorityReview).toEqual({ state: "majority_review_pending", pending: true });
    expect(payload.guardianHistory.some((row) => row.code === "G2")).toBe(true);
    const text = consentExportText(payload);
    expect(text).toContain("Storico genitore (G*)");
    expect(text).toContain("Scelte attuali (M*)");
    expect(text).toContain("Revisione 18 anni: in attesa");
  });
});
