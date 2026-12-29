export type PassCategory = "PLAYER" | "STAFF";

export type PassDesiredStatus = "ACTIVE" | "SUSPENDED" | "REVOKED" | "EXPIRED" | "NONE" | "ERASED";

export type PassCanonicalKey = {
  externalUserId: string;
  editionId: string;
  category: PassCategory;
};

export type QueuedSyncPayload = {
  displayName: string;
  teamName: string;
  schoolName: string;
  editionLabel: string;
  editionEndsAt: string;
  sourceRegistrationId?: string;
  eslMemberId?: string;
  eligibility: "APPROVED";
  userLifecycle: "ACTIVE";
};

export type AuthorizedPassSnapshot = {
  externalUserId: string;
  editionId: string;
  category: PassCategory;
  displayName: string;
  teamName: string;
  schoolName: string;
  editionLabel: string;
  editionEndsAt: string;
  sourceUpdatedAt: string;
  eligibility: "APPROVED";
  userLifecycle: "ACTIVE";
  eslMemberId?: string;
  sourceRegistrationId?: string;
  sourceVersion: number;
};

export type EligibleMember = {
  externalUserId: string;
  eslMemberId?: string;
  sourceRegistrationId?: string;
  displayName: string;
  teamName: string;
  schoolName: string;
  editionId: string;
  editionLabel: string;
  editionEndsAt: string;
  category: PassCategory;
  eligibility: "APPROVED";
  userLifecycle: "ACTIVE";
  sourceUpdatedAt: string;
  sourceVersion: number;
};

export type PassSyncTargetState = {
  id: string;
  externalUserId: string;
  editionId: string;
  category: PassCategory;
  desiredStatus: PassDesiredStatus;
  fingerprint: string;
  sourceVersion: number;
  versionedAt: Date;
  queuedPayload: QueuedSyncPayload | null;
  lastSentStatus: PassDesiredStatus | null;
  lastSentFingerprint: string | null;
  lastSentVersion: number | null;
  lastSentPassId: string | null;
  firstAttemptAt: Date | null;
  activationRequestedAt?: Date | null;
  activationSource?: string | null;
  onDemand?: boolean;
  attemptCount: number;
  nextAttemptAt: Date | null;
  lastErrorCode: string | null;
  blockedReason: string | null;
  lastSyncN: number;
  lastStatusN: number;
  lastEraseN: number;
  explicitEvent: boolean;
  dirtyAt: Date | null;
  pendingDesiredStatus: PassDesiredStatus | null;
  pendingAt: Date | null;
};

export type LcsPassErrorBody = {
  error?: { code?: string };
};

export type LcsPassHttpOutcome =
  | { kind: "success"; status: number; body: unknown }
  | { kind: "http"; status: number; body: unknown; retryAfterSeconds?: number }
  | { kind: "network" }
  | { kind: "timeout" };

export function isAppliedFalse(body: unknown): boolean {
  if (!body || typeof body !== "object") return false;
  return (body as { applied?: unknown }).applied === false;
}

export function isAppliedTrue(body: unknown): boolean {
  if (!body || typeof body !== "object") return false;
  return (body as { applied?: unknown }).applied === true;
}

export function isPassIssued(body: unknown): body is { passId: string } {
  if (!body || typeof body !== "object") return false;
  const passId = (body as { passId?: unknown }).passId;
  if (isAppliedFalse(body) && (typeof passId !== "string" || passId.length === 0)) return false;
  return typeof passId === "string" && passId.length > 0;
}

export const PROTECTED_BLOCK_REASONS = ["AUTH", "PASS_TOMBSTONED"] as const;
export type ProtectedBlockReason = (typeof PROTECTED_BLOCK_REASONS)[number];

export function isProtectedBlock(reason: string | null): reason is ProtectedBlockReason {
  return reason === "AUTH" || reason === "PASS_TOMBSTONED";
}

export function errorCodeFromBody(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const code = (body as LcsPassErrorBody).error?.code;
  return typeof code === "string" && code.length > 0 ? code : null;
}

export function isTypedNotFound(status: number, body: unknown) {
  return status === 404 && errorCodeFromBody(body) === "PASS_NOT_FOUND";
}

/** 404 senza `{ error: { code } }` = endpoint non distribuito: non è successo. */
export function isBareNotFound(status: number, body: unknown) {
  return status === 404 && errorCodeFromBody(body) == null;
}

export function isSafeOpenUrl(url: string) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:") return true;
    if (parsed.protocol === "http:" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}
