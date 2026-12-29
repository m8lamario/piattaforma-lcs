import {
  MEDIA_USE_CODES,
  isHealthConsent,
  latestChoices,
  type ChoiceSnapshot,
  type ConsentBoxCode,
  type G3Value,
} from "@/features/consents/domain/boxes";
import { lcsPublicProfileConsentEnabled } from "@/features/lcs-ecosystem/config";

export const GUARDIAN_LINK_PURPOSES = ["AUTHORIZE", "REVOKE", "PUBLICATION"] as const;
export type GuardianLinkPurpose = (typeof GUARDIAN_LINK_PURPOSES)[number];

export const ENROLLMENT_REQUIRED_CODES: ConsentBoxCode[] = ["G1", "T1", "G2", "G4"];

export function enrollmentRequiredCodes(category: "PLAYER" | "STAFF" = "PLAYER"): ConsentBoxCode[] {
  if (category === "STAFF") return ["G1", "T1", "G2"];
  return ENROLLMENT_REQUIRED_CODES;
}

export function enrollmentNeedsG3(g3: G3Value | null | undefined) {
  return g3 !== "OTHER_PARENT" && g3 !== "SOLE";
}

export function suggestedEnrollmentG3(input: {
  submitted?: string | null;
  contact?: string | null;
  hasSecondary?: boolean;
  soleResponsibility?: boolean;
}): G3Value | "" {
  if (input.submitted === "OTHER_PARENT" || input.submitted === "SOLE") return input.submitted;
  if (input.contact === "OTHER_PARENT" || input.contact === "SOLE") return input.contact;
  if (input.hasSecondary) return "OTHER_PARENT";
  if (input.soleResponsibility) return "SOLE";
  return "";
}

export const PUBLICATION_CONFIRM_CODE: ConsentBoxCode = "C1";

export function normalizePersonName(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

export function selfAsGuardianReason(input: {
  playerFirstName: string;
  playerLastName: string;
  playerEmail: string;
  guardianFirstName: string;
  guardianLastName: string;
  guardianEmail: string;
}): "email" | "name" | null {
  if (input.guardianEmail.trim().toLowerCase() === input.playerEmail.trim().toLowerCase()) {
    return "email";
  }
  if (
    normalizePersonName(`${input.guardianFirstName} ${input.guardianLastName}`) ===
    normalizePersonName(`${input.playerFirstName} ${input.playerLastName}`)
  ) {
    return "name";
  }
  return null;
}

export function enrollmentBoxCodes(
  partnersPublished: boolean,
  category: "PLAYER" | "STAFF" = "PLAYER",
): ConsentBoxCode[] {
  const boxes: ConsentBoxCode[] = [
    "G1",
    "T1",
    "G2",
    "G3",
    "G4",
    "G5",
    "G6",
    ...(partnersPublished ? (["G7"] as const) : []),
    "G8",
    ...MEDIA_USE_CODES.minor,
    ...(lcsPublicProfileConsentEnabled() ? (["G15", "G16"] as const) : []),
  ];
  return category === "STAFF" ? boxes.filter((code) => !isHealthConsent(code)) : boxes;
}

export function publicationBoxCodes(partnersPublished: boolean): ConsentBoxCode[] {
  return [
    "C1",
    "G5",
    ...(partnersPublished ? (["G7"] as const) : []),
    ...MEDIA_USE_CODES.minor,
    ...(lcsPublicProfileConsentEnabled() ? (["G15", "G16"] as const) : []),
  ];
}

export function revokeBoxCodes(partnersPublished: boolean): ConsentBoxCode[] {
  return [
    "G5",
    "G6",
    ...(partnersPublished ? (["G7"] as const) : []),
    "G8",
    ...MEDIA_USE_CODES.minor,
    ...(lcsPublicProfileConsentEnabled() ? (["G15", "G16"] as const) : []),
  ];
}

export function isOpenAuthorizationStatus(status: string) {
  return status === "PENDING" || status === "OPENED";
}

export function canAdminResendGuardianAuthorization(status: string | null | undefined) {
  return status === "PENDING" || status === "OPENED" || status === "AUTHORIZED" || status === "REFUSED";
}

export function isAuthorizedStatus(status: string) {
  return status === "AUTHORIZED";
}

export function isSubmittedAuthorizationStatus(status: string) {
  return status === "AUTHORIZED" || status === "REFUSED";
}

export type GuardianDecisionInput = {
  code: string;
  accepted: boolean;
  value?: string | null;
};

export type GuardianDecisionChange = GuardianDecisionInput & {
  previousAccepted: boolean | null;
  previousValue: string | null;
};

export function latestGuardianDecisions(
  events: Array<{ code: string; accepted: boolean; value?: string | null; createdAt: Date | number }>,
): Map<string, ChoiceSnapshot> {
  return latestChoices(
    events.map((event) => ({
      code: event.code,
      accepted: event.accepted,
      value: event.value,
      createdAt: event.createdAt instanceof Date ? event.createdAt.getTime() : event.createdAt,
    })),
  );
}

export function changedGuardianDecisions(
  previous: Map<string, { accepted: boolean; value?: string | null }>,
  next: GuardianDecisionInput[],
): GuardianDecisionChange[] {
  const changes: GuardianDecisionChange[] = [];
  for (const box of next) {
    const prev = previous.get(box.code);
    const nextValue = box.value ?? null;
    const previousValue = prev?.value ?? null;
    if (!prev) {
      changes.push({ ...box, previousAccepted: null, previousValue: null });
      continue;
    }
    if (prev.accepted !== box.accepted || previousValue !== nextValue) {
      changes.push({ ...box, previousAccepted: prev.accepted, previousValue });
    }
  }
  return changes;
}

export type GuardianLinkStale = "used" | "expired" | "invalid";

export function inspectGuardianLink(input: {
  purpose: GuardianLinkPurpose;
  usedAt: Date | null;
  expiresAt: Date;
  authorization: { status: string } | null;
  now?: Date;
}): GuardianLinkStale | null {
  const now = input.now ?? new Date();
  if (input.usedAt) return "used";
  if (input.expiresAt.getTime() <= now.getTime()) return "expired";
  const auth = input.authorization;
  if (!auth || auth.status === "SUPERSEDED" || auth.status === "EXPIRED") return "invalid";
  if (input.purpose === "AUTHORIZE" || input.purpose === "PUBLICATION") {
    if (auth.status === "REVOKED") return "used";
  }
  if (input.purpose === "REVOKE" && auth.status !== "AUTHORIZED") return "invalid";
  return null;
}

export function guardianAuthorizationChecklistStatus(input: {
  hasContact: boolean;
  enrollmentStatus: string | null;
}): "complete" | "todo" | "attention" {
  if (input.enrollmentStatus === "AUTHORIZED") return "complete";
  if (input.hasContact) return "attention";
  return "todo";
}
