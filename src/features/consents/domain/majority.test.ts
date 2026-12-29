import { describe, expect, it } from "vitest";
import { latestChoices, publicationFlags, type ChoiceSnapshot } from "./boxes";
import {
  ADULT_TO_GUARDIAN_BOX,
  effectiveChoiceMap,
  GUARDIAN_TO_ADULT_BOX,
  hasMinorAuthorizationActs,
  inheritedAdultDefaults,
  majorityConsentState,
  majorityReviewRequiredBoxes,
  mediaRecordedForMajority,
  privacyCompleteForMajority,
} from "./majority";

function utcDate(year: number, month: number, day: number) {
  return new Date(Date.UTC(year, month - 1, day));
}

function snapshots(rows: Array<Partial<ChoiceSnapshot> & { code: string; accepted: boolean }>): ChoiceSnapshot[] {
  return rows.map((row, index) => ({
    code: row.code,
    accepted: row.accepted,
    value: row.value,
    createdAt: row.createdAt ?? index + 1,
    actorKind: row.actorKind,
  }));
}

const adultNow = utcDate(2026, 10, 19);
const minorBirth = utcDate(2011, 1, 1);
const justAdultBirth = utcDate(2008, 10, 19);

describe("majorityConsentState", () => {
  it("resta minore sotto i 18 anni", () => {
    expect(
      majorityConsentState({
        birthDate: minorBirth,
        choices: snapshots([{ code: "G2", accepted: true }]),
        enrollmentAuthorized: true,
        now: adultNow,
      }),
    ).toBe("minor");
  });

  it("passa in revisione se ci sono atti G* e mancano M1/M2 USER", () => {
    expect(
      majorityConsentState({
        birthDate: justAdultBirth,
        choices: snapshots([
          { code: "G1", accepted: true, actorKind: "GUARDIAN_LINK" },
          { code: "G2", accepted: true, actorKind: "GUARDIAN_LINK" },
        ]),
        enrollmentAuthorized: true,
        now: adultNow,
      }),
    ).toBe("majority_review_pending");
  });

  it("completa la revisione con M1 e M2 accettate dall’adulto", () => {
    expect(
      majorityConsentState({
        birthDate: justAdultBirth,
        choices: snapshots([
          { code: "G2", accepted: true, actorKind: "GUARDIAN_LINK" },
          { code: "M1", accepted: true, actorKind: "USER" },
          { code: "M2", accepted: true, actorKind: "USER" },
        ]),
        enrollmentAuthorized: true,
        now: adultNow,
      }),
    ).toBe("majority_review_complete");
  });

  it("G3 o G14 da soli non aprono la revisione: va al wizard adulto", () => {
    expect(hasMinorAuthorizationActs(snapshots([{ code: "G3", accepted: true, value: "SOLE" }]), false)).toBe(false);
    expect(hasMinorAuthorizationActs(snapshots([{ code: "G14", accepted: true }]), false)).toBe(false);
    expect(
      majorityConsentState({
        birthDate: justAdultBirth,
        choices: snapshots([
          { code: "G3", accepted: true, value: "SOLE" },
          { code: "G14", accepted: true },
        ]),
        enrollmentAuthorized: false,
        now: adultNow,
      }),
    ).toBe("adult_wizard");
  });

  it("senza atti minori e con M1+M2(+M3) è iscritto da adulto", () => {
    expect(
      majorityConsentState({
        birthDate: utcDate(2000, 1, 1),
        choices: snapshots([
          { code: "T1", accepted: true, actorKind: "USER" },
          { code: "M1", accepted: true, actorKind: "USER" },
          { code: "M2", accepted: true, actorKind: "USER" },
          { code: "M3", accepted: true, actorKind: "USER" },
        ]),
        enrollmentAuthorized: false,
        now: adultNow,
      }),
    ).toBe("adult_enrolled");
  });

  it("STAFF iscritto da adulto non richiede M3", () => {
    expect(
      majorityConsentState({
        birthDate: utcDate(2000, 1, 1),
        choices: snapshots([
          { code: "M1", accepted: true, actorKind: "USER" },
          { code: "M2", accepted: true, actorKind: "USER" },
        ]),
        enrollmentAuthorized: false,
        category: "STAFF",
        now: adultNow,
      }),
    ).toBe("adult_enrolled");
    expect(majorityReviewRequiredBoxes("STAFF")).toEqual(["M1", "M2"]);
    expect(majorityReviewRequiredBoxes("PLAYER")).toEqual(["M1", "M2", "M3"]);
  });
});

describe("mappatura G* → M*", () => {
  it("proietta G2–G13 su M2–M11 senza scrivere M1 e senza spostare G5", () => {
    expect(GUARDIAN_TO_ADULT_BOX.G2).toBe("M2");
    expect(GUARDIAN_TO_ADULT_BOX.G13).toBe("M11");
    expect(GUARDIAN_TO_ADULT_BOX.G15).toBe("M12");
    expect(GUARDIAN_TO_ADULT_BOX.G16).toBe("M13");
    expect(GUARDIAN_TO_ADULT_BOX.G5).toBeUndefined();
    expect(ADULT_TO_GUARDIAN_BOX.M7).toBe("G9");
    const map = latestChoices(
      snapshots([
        { code: "G2", accepted: true },
        { code: "G4", accepted: true },
        { code: "G5", accepted: false },
        { code: "G9", accepted: true },
      ]),
    );
    const effective = effectiveChoiceMap(map, "majority_review_pending");
    expect(effective.get("M2")?.accepted).toBe(true);
    expect(effective.get("M3")?.accepted).toBe(true);
    expect(effective.get("M7")?.accepted).toBe(true);
    expect(effective.has("M1")).toBe(false);
    const defaults = inheritedAdultDefaults(map);
    expect(defaults.M1).toBe(false);
    expect(defaults.M2).toBe(true);
    expect(defaults.fullSurname).toBe(false);
  });

  it("durante la revisione pending non richiede M1 e non forza il cognome", () => {
    const map = latestChoices(
      snapshots([
        { code: "T1", accepted: true },
        { code: "G2", accepted: true },
        { code: "G4", accepted: true },
        { code: "G5", accepted: false },
        { code: "G9", accepted: true },
        { code: "G10", accepted: true },
        { code: "G11", accepted: true },
        { code: "G12", accepted: true },
        { code: "G13", accepted: true },
      ]),
    );
    expect(privacyCompleteForMajority("majority_review_pending", false, map, "PLAYER")).toBe(true);
    expect(mediaRecordedForMajority("majority_review_pending", map)).toBe(true);
    const flags = publicationFlags({
      isMinor: false,
      needsAgreement: false,
      map,
      pendingReview: true,
    });
    expect(flags.fullSurname).toBe(false);
  });
});

describe("gate privacy durante majority_review_pending", () => {
  it("G9 true senza C1 (G3=OTHER_PARENT) resta not_publishable a 18 anni in pending", () => {
    const map = latestChoices(
      snapshots([
        { code: "G1", accepted: true },
        { code: "G3", accepted: true, value: "OTHER_PARENT" },
        { code: "G9", accepted: true },
        { code: "G14", accepted: true },
      ]),
    );
    const flags = publicationFlags({
      isMinor: false,
      needsAgreement: false,
      map,
      pendingReview: true,
    });
    expect(flags.status).toBe("not_publishable");
    expect(flags.channels).toBe(false);
  });

  it("G9 true con publicationAuthorizationStatus REVOKED resta not_publishable in pending", () => {
    const map = latestChoices(
      snapshots([
        { code: "G1", accepted: true },
        { code: "G3", accepted: true, value: "SOLE" },
        { code: "G9", accepted: true },
        { code: "G14", accepted: true },
      ]),
    );
    const flags = publicationFlags({
      isMinor: false,
      needsAgreement: false,
      map,
      pendingReview: true,
      publicationAuthorizationStatus: "REVOKED",
    });
    expect(flags.status).toBe("not_publishable");
    expect(flags.channels).toBe(false);
  });

  it("G5 false lascia fullSurname false in pending", () => {
    const map = latestChoices(
      snapshots([
        { code: "G1", accepted: true },
        { code: "G3", accepted: true, value: "SOLE" },
        { code: "G5", accepted: false },
        { code: "G9", accepted: true },
        { code: "G14", accepted: true },
      ]),
    );
    const flags = publicationFlags({
      isMinor: false,
      needsAgreement: false,
      map,
      pendingReview: true,
    });
    expect(flags.fullSurname).toBe(false);
  });
});
