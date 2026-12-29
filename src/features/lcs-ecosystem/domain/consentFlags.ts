import {
  isBoxActive,
  publicationFlags,
  type ChoiceSnapshot,
  type ConsentBoxCode,
} from "@/features/consents/domain/boxes";
import {
  majorityConsentState,
  type MajorityConsentState,
} from "@/features/consents/domain/majority";
import { needsMediaAgreement } from "@/features/players/domain/age";
import { lcsPublicProfileConsentEnabled } from "../config";

export type LeagueMajorityState = "minor" | "majority_review_pending" | "adult";

export type LeagueConsentFlags = {
  fullSurnameAllowed: boolean;
  photoAllowed: boolean;
  publicProfileAllowed: boolean;
  statsAllowed: boolean;
  channelsAllowed: boolean;
  majorityState: LeagueMajorityState;
};

export function mapMajorityState(state: MajorityConsentState): LeagueMajorityState {
  if (state === "minor") return "minor";
  if (state === "majority_review_pending") return "majority_review_pending";
  return "adult";
}

export function leagueConsentFlags(input: {
  birthDate: Date | null;
  choices: ChoiceSnapshot[];
  enrollmentAuthorized: boolean;
  category?: "PLAYER" | "STAFF";
  publicationAuthorizationStatus?: string | null;
  now?: Date;
  publicProfileEnabled?: boolean;
}): LeagueConsentFlags {
  const majority = majorityConsentState({
    birthDate: input.birthDate,
    choices: input.choices,
    enrollmentAuthorized: input.enrollmentAuthorized,
    category: input.category,
    now: input.now,
  });
  const isMinor = majority === "minor";
  const pendingReview = majority === "majority_review_pending";
  const inheritMinor = isMinor || pendingReview;
  const map = new Map(input.choices.map((row) => [row.code, row]));
  const needsAgreement = input.birthDate ? needsMediaAgreement(input.birthDate, input.now) : false;
  const publication = publicationFlags({
    isMinor,
    needsAgreement,
    map,
    pendingReview,
    publicationAuthorizationStatus: input.publicationAuthorizationStatus,
  });
  const enabled = input.publicProfileEnabled ?? lcsPublicProfileConsentEnabled();
  const boxInput = {
    isMinor: inheritMinor,
    needsAgreement: pendingReview ? true : needsAgreement,
    map,
    pendingReview,
    publicationAuthorizationStatus: input.publicationAuthorizationStatus,
  };

  let publicProfileAllowed = false;
  let statsAllowed = false;
  if (enabled) {
    const profileCode: ConsentBoxCode = inheritMinor ? "G15" : "M12";
    const statsCode: ConsentBoxCode = inheritMinor ? "G16" : "M13";
    publicProfileAllowed = isBoxActive(profileCode, boxInput);
    statsAllowed = isBoxActive(statsCode, boxInput);
  }

  return {
    fullSurnameAllowed: publication.fullSurname,
    photoAllowed: publication.channels,
    publicProfileAllowed,
    statsAllowed,
    channelsAllowed: publication.channels,
    majorityState: mapMajorityState(majority),
  };
}

export function exportConsentCodes() {
  return ["G5", "G9", "M7", "M12", "G15", "M13", "G16", "G14", "C1"] as const;
}

/** lastName verso Lega solo se fullSurnameAllowed. Indipendente da publicProfileAllowed. */
export function leagueExportLastName(input: {
  lastName: string;
  fullSurnameAllowed: boolean;
  registrationStatus?: string;
}): string | null {
  if (
    input.registrationStatus === "WITHDRAWN" ||
    input.registrationStatus === "REMOVED"
  ) {
    return null;
  }
  return input.fullSurnameAllowed ? input.lastName : null;
}
