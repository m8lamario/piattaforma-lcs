import type { PassDesiredStatus } from "./types";

export type RegistrationLikeStatus =
  | "INVITED"
  | "ACCOUNT_CREATED"
  | "IN_PROGRESS"
  | "PENDING_REVIEW"
  | "CHANGES_REQUESTED"
  | "PAYMENT_PENDING"
  | "APPROVED"
  | "WITHDRAWN"
  | "REMOVED";

const LOST_APPROVED: ReadonlySet<string> = new Set([
  "INVITED",
  "ACCOUNT_CREATED",
  "IN_PROGRESS",
  "PENDING_REVIEW",
  "CHANGES_REQUESTED",
  "PAYMENT_PENDING",
]);

export type DesiredStatusInput = {
  editionStarted: boolean;
  endsAt: Date | null;
  now: Date;
  userLifecycle: "ACTIVE" | "DELETED" | "ANONYMIZED";
  registrationPresent: boolean;
  storedStatus: RegistrationLikeStatus | null;
  projectedStatus: RegistrationLikeStatus | null;
  majorityReviewPending: boolean;
  displayNameMaskable: boolean;
  firstAttemptAt: Date | null;
  lastSentPassId?: string | null;
  activationRequestedAt?: Date | null;
  onDemandEnabled?: boolean;
};

export type HoldDemotionInput = {
  storedStatus: RegistrationLikeStatus | null;
  projectedStatus: RegistrationLikeStatus | null;
  majorityReviewPending: boolean;
  userLifecycle: "ACTIVE" | "DELETED" | "ANONYMIZED";
  registrationPresent: boolean;
  endsAt: Date | null;
  now: Date;
  firstAttemptAt: Date | null;
  lastSentStatus: PassDesiredStatus | null;
  lastSentPassId?: string | null;
  activationRequestedAt?: Date | null;
};

export type DesiredStatusResult = {
  desiredStatus: PassDesiredStatus;
  blockedReason: "PRIVACY" | null;
  freezeDisplayName: boolean;
  skipBecauseNotStarted: boolean;
  leaveUnchanged: boolean;
};

function effectiveRegistrationStatus(
  input: Pick<
    DesiredStatusInput,
    "registrationPresent" | "storedStatus" | "projectedStatus" | "majorityReviewPending"
  >,
): RegistrationLikeStatus | null {
  if (!input.registrationPresent) return null;
  if (input.storedStatus === "WITHDRAWN" || input.storedStatus === "REMOVED") return input.storedStatus;
  const projected = input.projectedStatus ?? input.storedStatus;
  if (
    input.storedStatus === "APPROVED" &&
    projected === "IN_PROGRESS" &&
    input.majorityReviewPending
  ) {
    return "APPROVED";
  }
  return projected;
}

export function hasPassAttempt(input: {
  firstAttemptAt: Date | null;
  activationRequestedAt?: Date | null;
  lastSentPassId?: string | null;
}): boolean {
  return Boolean(input.firstAttemptAt || input.activationRequestedAt || input.lastSentPassId);
}

function ifAttempted(input: DesiredStatusInput, status: PassDesiredStatus): PassDesiredStatus {
  return hasPassAttempt(input) ? status : "NONE";
}

export function computeDesiredStatus(input: DesiredStatusInput): DesiredStatusResult {
  if (!input.editionStarted) {
    return {
      desiredStatus: "NONE",
      blockedReason: null,
      freezeDisplayName: false,
      skipBecauseNotStarted: true,
      leaveUnchanged: true,
    };
  }

  if (input.userLifecycle === "DELETED" || input.userLifecycle === "ANONYMIZED") {
    return {
      desiredStatus: ifAttempted(input, "ERASED"),
      blockedReason: null,
      freezeDisplayName: true,
      skipBecauseNotStarted: false,
      leaveUnchanged: false,
    };
  }

  if (!input.registrationPresent) {
    return {
      desiredStatus: ifAttempted(input, "REVOKED"),
      blockedReason: null,
      freezeDisplayName: false,
      skipBecauseNotStarted: false,
      leaveUnchanged: false,
    };
  }

  if (!input.endsAt) {
    return {
      desiredStatus: "NONE",
      blockedReason: null,
      freezeDisplayName: false,
      skipBecauseNotStarted: false,
      leaveUnchanged: hasPassAttempt(input),
    };
  }

  if (input.now.getTime() > input.endsAt.getTime()) {
    return {
      desiredStatus: ifAttempted(input, "EXPIRED"),
      blockedReason: null,
      freezeDisplayName: false,
      skipBecauseNotStarted: false,
      leaveUnchanged: false,
    };
  }

  const status = effectiveRegistrationStatus(input);
  const privacyBlock = !input.displayNameMaskable;

  if (status === "WITHDRAWN" || status === "REMOVED") {
    return {
      desiredStatus: ifAttempted(input, "REVOKED"),
      blockedReason: null,
      freezeDisplayName: privacyBlock,
      skipBecauseNotStarted: false,
      leaveUnchanged: false,
    };
  }

  if (status === "APPROVED" && input.userLifecycle === "ACTIVE") {
    const neverRequested = Boolean(input.onDemandEnabled) && !hasPassAttempt(input);
    if (privacyBlock) {
      return {
        desiredStatus: hasPassAttempt(input) ? "ACTIVE" : "NONE",
        blockedReason: "PRIVACY",
        freezeDisplayName: hasPassAttempt(input),
        skipBecauseNotStarted: false,
        leaveUnchanged: neverRequested,
      };
    }
    if (neverRequested) {
      return {
        desiredStatus: "NONE",
        blockedReason: null,
        freezeDisplayName: false,
        skipBecauseNotStarted: false,
        leaveUnchanged: true,
      };
    }
    return {
      desiredStatus: "ACTIVE",
      blockedReason: null,
      freezeDisplayName: false,
      skipBecauseNotStarted: false,
      leaveUnchanged: false,
    };
  }

  if (status && LOST_APPROVED.has(status)) {
    return {
      desiredStatus: ifAttempted(input, "SUSPENDED"),
      blockedReason: null,
      freezeDisplayName: privacyBlock,
      skipBecauseNotStarted: false,
      leaveUnchanged: false,
    };
  }

  return {
    desiredStatus: ifAttempted(input, "SUSPENDED"),
    blockedReason: null,
    freezeDisplayName: false,
    skipBecauseNotStarted: false,
    leaveUnchanged: false,
  };
}

export function neverAttemptedPass(input: {
  firstAttemptAt: Date | null;
  lastSentStatus?: PassDesiredStatus | null;
  lastSentPassId?: string | null;
  activationRequestedAt?: Date | null;
}) {
  return !hasPassAttempt(input) && input.lastSentStatus == null;
}

/**
 * Retrocessione in sospeso solo se lo status memorizzato è ancora idoneo (APPROVED)
 * ma la proiezione live dice di no. Dati già persistiti (ritiro, erase, fine edizione, …)
 * e chi non è mai stato tentato si applicano subito.
 */
export function shouldHoldDemotion(input: HoldDemotionInput): boolean {
  if (neverAttemptedPass(input)) return false;
  if (!input.registrationPresent) return false;
  if (input.userLifecycle !== "ACTIVE") return false;
  if (input.storedStatus !== "APPROVED") return false;
  if (input.endsAt && input.now.getTime() > input.endsAt.getTime()) return false;
  return effectiveRegistrationStatus(input) !== "APPROVED";
}

export function isDemotion(from: PassDesiredStatus | null, to: PassDesiredStatus) {
  const activeLike = from === "ACTIVE" || from == null;
  return activeLike && (to === "SUSPENDED" || to === "REVOKED" || to === "ERASED");
}

/** Re-invito dopo ritiro: non coprire un REVOKED già inviato con SUSPENDED. */
export function keepRevokedOverSuspended(
  previous: PassDesiredStatus | null,
  next: PassDesiredStatus,
): PassDesiredStatus {
  if (next === "SUSPENDED" && previous === "REVOKED") return "REVOKED";
  return next;
}

export function sendPriority(status: PassDesiredStatus) {
  switch (status) {
    case "ERASED":
      return 0;
    case "REVOKED":
      return 1;
    case "SUSPENDED":
      return 2;
    case "EXPIRED":
      return 3;
    case "ACTIVE":
      return 4;
    default:
      return 9;
  }
}
