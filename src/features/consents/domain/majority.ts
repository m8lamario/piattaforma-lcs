import { isMinor } from "@/features/players/domain/age";
import { lcsPublicProfileConsentEnabled } from "@/features/lcs-ecosystem/config";
import {
  HEALTH_CODE,
  latestAccepted,
  latestChoices,
  MEDIA_USE_CODES,
  mediaBoxesRecorded,
  privacyBoxesComplete,
  type ChoiceSnapshot,
  type ConsentBoxCode,
  type ConsentParticipantCategory,
} from "./boxes";

export type MajorityConsentState =
  | "minor"
  | "adult_enrolled"
  | "majority_review_pending"
  | "majority_review_complete"
  | "adult_wizard";

export type MajorityEvidence = {
  birthDate: Date | null;
  choices: ChoiceSnapshot[];
  enrollmentAuthorized: boolean;
  category?: ConsentParticipantCategory;
  now?: Date;
};

export const MINOR_AUTHORIZATION_CODES = [
  "G1",
  "G2",
  "G4",
  "G5",
  "G6",
  "G7",
  "G8",
  "G9",
  "G10",
  "G11",
  "G12",
  "G13",
  "G15",
  "G16",
] as const;

export const GUARDIAN_TO_ADULT_BOX: Record<string, ConsentBoxCode> = {
  G2: "M2",
  G4: "M3",
  G6: "M4",
  G7: "M5",
  G8: "M6",
  G9: "M7",
  G10: "M8",
  G11: "M9",
  G12: "M10",
  G13: "M11",
  G15: "M12",
  G16: "M13",
};

export const ADULT_TO_GUARDIAN_BOX: Partial<Record<ConsentBoxCode, ConsentBoxCode>> = {
  M2: "G2",
  M3: "G4",
  M4: "G6",
  M5: "G7",
  M6: "G8",
  M7: "G9",
  M8: "G10",
  M9: "G11",
  M10: "G12",
  M11: "G13",
  M12: "G15",
  M13: "G16",
};

const MEDIA_REVOCATION_CODES = new Set<string>([
  "G5",
  "G9",
  "G10",
  "G11",
  "G12",
  "G13",
  "G14",
  "G15",
  "G16",
  "M12",
  "M13",
  ...MEDIA_USE_CODES.adult,
]);

function actorIsUser(snapshot: ChoiceSnapshot | undefined) {
  return snapshot?.actorKind == null || snapshot.actorKind === "USER";
}

export function hasMinorAuthorizationActs(
  choices: ChoiceSnapshot[],
  enrollmentAuthorized: boolean,
) {
  if (enrollmentAuthorized) return true;
  const codes = new Set<string>(MINOR_AUTHORIZATION_CODES);
  return choices.some((choice) => codes.has(choice.code));
}

function latestUserAccepted(map: Map<string, ChoiceSnapshot>, code: string) {
  const row = map.get(code);
  return row?.accepted === true && actorIsUser(row);
}

function adultRequiredAccepted(
  map: Map<string, ChoiceSnapshot>,
  category: ConsentParticipantCategory,
) {
  if (!latestUserAccepted(map, "M1") || !latestUserAccepted(map, "M2")) return false;
  if (category === "PLAYER" && !latestUserAccepted(map, HEALTH_CODE.adult)) return false;
  return true;
}

export function majorityConsentState(input: MajorityEvidence): MajorityConsentState {
  if (input.birthDate && isMinor(input.birthDate, input.now)) {
    return "minor";
  }
  const map = latestChoices(input.choices);
  const category = input.category ?? "PLAYER";
  const minorActs = hasMinorAuthorizationActs(input.choices, input.enrollmentAuthorized);
  if (minorActs) {
    return latestUserAccepted(map, "M1") && latestUserAccepted(map, "M2")
      ? "majority_review_complete"
      : "majority_review_pending";
  }
  return adultRequiredAccepted(map, category) ? "adult_enrolled" : "adult_wizard";
}

export function isMajorityReviewPending(state: MajorityConsentState) {
  return state === "majority_review_pending";
}

export function effectiveChoiceMap(
  map: Map<string, ChoiceSnapshot>,
  state: MajorityConsentState,
): Map<string, ChoiceSnapshot> {
  if (state !== "majority_review_pending") return map;
  const next = new Map(map);
  for (const [guardian, adult] of Object.entries(GUARDIAN_TO_ADULT_BOX)) {
    if (next.has(adult)) continue;
    const source = next.get(guardian);
    if (!source) continue;
    next.set(adult, { ...source, code: adult });
  }
  return next;
}

export function inheritedAdultDefaults(map: Map<string, ChoiceSnapshot>) {
  const defaults: Partial<Record<ConsentBoxCode, boolean>> & { fullSurname: boolean } = {
    M1: false,
    fullSurname: latestAccepted(map, "G5"),
  };
  for (const [guardian, adult] of Object.entries(GUARDIAN_TO_ADULT_BOX)) {
    defaults[adult] = latestAccepted(map, guardian);
  }
  return defaults;
}

export function majorityReviewRequiredBoxes(
  category: ConsentParticipantCategory = "PLAYER",
  partnersPublished = false,
): ConsentBoxCode[] {
  const codes: ConsentBoxCode[] = ["M1", "M2"];
  if (category === "PLAYER") codes.push("M3");
  if (partnersPublished) {
    /* M5 resta facoltativa */
  }
  return codes;
}

export function majorityReviewOptionalBoxes(partnersPublished: boolean): ConsentBoxCode[] {
  const codes: ConsentBoxCode[] = ["M4", "M6", "M7", "M8", "M9", "M10", "M11"];
  if (partnersPublished) codes.splice(1, 0, "M5");
  if (lcsPublicProfileConsentEnabled()) codes.push("M12", "M13");
  return codes;
}

export function privacyCompleteForMajority(
  state: MajorityConsentState,
  partnersPublished: boolean,
  map: Map<string, ChoiceSnapshot>,
  category: ConsentParticipantCategory = "PLAYER",
) {
  if (state === "majority_review_pending") {
    const effective = effectiveChoiceMap(map, state);
    if (!latestAccepted(effective, "T1") || !latestAccepted(effective, "M2")) return false;
    if (category === "PLAYER" && !latestAccepted(effective, "M3")) return false;
    return true;
  }
  return privacyBoxesComplete(state === "minor", partnersPublished, map, category);
}

export function mediaRecordedForMajority(
  state: MajorityConsentState,
  map: Map<string, ChoiceSnapshot>,
) {
  if (state === "majority_review_pending") {
    return mediaBoxesRecorded(true, map) || mediaBoxesRecorded(false, effectiveChoiceMap(map, state));
  }
  return mediaBoxesRecorded(state === "minor", map);
}

export function isMediaRevocationCode(code: string) {
  return MEDIA_REVOCATION_CODES.has(code);
}

export function guardianLinkBlockedByMajority(birthDate: Date | null | undefined, now?: Date) {
  return Boolean(birthDate && !isMinor(birthDate, now));
}
