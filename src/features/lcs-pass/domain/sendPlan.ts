import { hasPassAttempt } from "./desiredStatus";
import {
  errorCodeFromBody,
  isAppliedFalse,
  isBareNotFound,
  isPassIssued,
  isTypedNotFound,
  type LcsPassHttpOutcome,
  type PassDesiredStatus,
  type PassSyncTargetState,
  type QueuedSyncPayload,
} from "./types";

export type SendOp = "sync" | "status" | "erase";

export type SendStep = {
  op: SendOp;
  idempotencyKey: string;
  status?: Exclude<PassDesiredStatus, "NONE" | "ERASED">;
};

export type SendPlan = {
  steps: SendStep[];
  saveFirstAttemptBefore: boolean;
};

export function idempotencyKey(targetId: string, op: SendOp, version: number, n: number) {
  return `plt:${targetId}:${op}:${version}:${n}`;
}

function nFor(target: PassSyncTargetState, op: SendOp) {
  if (op === "sync") return target.lastSyncN;
  if (op === "erase") return target.lastEraseN;
  return target.lastStatusN;
}

/**
 * AUTH ferma tutto (credenziali globali; sblocco da admin).
 * PASS_TOMBSTONED ferma tutto tranne ERASED (LCS Pass accetta erase su pass già tombstonato).
 * PRIVACY e altri: solo sync con dati personali (ACTIVE). Status-only e erase non portano nome/squadra/scuola.
 */
export function blockStopsSend(blockedReason: string | null, desiredStatus: PassDesiredStatus): boolean {
  if (!blockedReason) return false;
  if (blockedReason === "AUTH") return true;
  if (blockedReason === "PASS_TOMBSTONED") return desiredStatus !== "ERASED";
  return desiredStatus === "ACTIVE" || desiredStatus === "NONE";
}

/**
 * Clausola SQL: `blockStopsSend` è false. Deve restare allineata a blockStopsSend
 * (lease.ts la interpola così com'è).
 */
export const BLOCK_ALLOWS_SEND_SQL = `(
  "blockedReason" IS NULL
  OR ("blockedReason" = 'PASS_TOMBSTONED' AND "desiredStatus" = 'ERASED')
  OR (
    "blockedReason" IS DISTINCT FROM 'AUTH'
    AND "blockedReason" IS DISTINCT FROM 'PASS_TOMBSTONED'
    AND "desiredStatus" IN ('SUSPENDED', 'REVOKED', 'EXPIRED', 'ERASED')
  )
)`;

export function needsSend(target: PassSyncTargetState) {
  if (target.pendingDesiredStatus) return false;
  if (blockStopsSend(target.blockedReason, target.desiredStatus)) return false;
  if (target.desiredStatus === "NONE") return false;
  if (
    target.lastSentVersion === target.sourceVersion &&
    target.lastSentStatus === target.desiredStatus &&
    (target.desiredStatus !== "ACTIVE" || Boolean(target.lastSentPassId))
  ) {
    return false;
  }
  return true;
}

export function buildSendPlan(target: PassSyncTargetState): SendPlan | null {
  if (!needsSend(target)) return null;
  const version = target.sourceVersion;
  if (target.desiredStatus === "ACTIVE") {
    return {
      saveFirstAttemptBefore: !hasPassAttempt(target),
      steps: [
        {
          op: "sync",
          idempotencyKey: idempotencyKey(target.id, "sync", version, nFor(target, "sync")),
        },
        {
          op: "status",
          status: "ACTIVE",
          idempotencyKey: idempotencyKey(target.id, "status", version, nFor(target, "status")),
        },
      ],
    };
  }
  if (!hasPassAttempt(target)) return null;
  if (target.desiredStatus === "ERASED") {
    return {
      saveFirstAttemptBefore: false,
      steps: [
        {
          op: "erase",
          idempotencyKey: idempotencyKey(target.id, "erase", version, nFor(target, "erase")),
        },
      ],
    };
  }
  if (target.desiredStatus === "SUSPENDED" || target.desiredStatus === "REVOKED" || target.desiredStatus === "EXPIRED") {
    return {
      saveFirstAttemptBefore: false,
      steps: [
        {
          op: "status",
          status: target.desiredStatus,
          idempotencyKey: idempotencyKey(target.id, "status", version, nFor(target, "status")),
        },
      ],
    };
  }
  return null;
}

export type ApplyResult =
  | { action: "complete"; passId: string | null; bumpN: SendOp }
  | { action: "retry_same"; retryAt: Date | null; bumpN?: never }
  | { action: "retry_new_key"; bumpN: SendOp }
  | { action: "block"; reason: string; bumpN: SendOp }
  | { action: "stop_run"; reason: "AUTH"; bumpN: SendOp }
  | { action: "recompute"; bumpN: SendOp }
  | { action: "stale_version"; bumpN: SendOp };

export function retryBackoffMs(attemptCount: number) {
  const capped = Math.min(attemptCount, 8);
  return Math.min(15_000 * 2 ** capped, 15 * 60_000);
}

export function applyHttpOutcome(input: {
  op: SendOp;
  desiredStatus: PassDesiredStatus;
  outcome: LcsPassHttpOutcome;
  now: Date;
  attemptCount: number;
}): ApplyResult {
  const bumpN = input.op;
  if (input.outcome.kind === "timeout" || input.outcome.kind === "network") {
    return { action: "retry_same", retryAt: new Date(input.now.getTime() + retryBackoffMs(input.attemptCount)) };
  }
  const { status, body } = input.outcome.kind === "success" || input.outcome.kind === "http" ? input.outcome : { status: 0, body: null };
  const code = errorCodeFromBody(body);

  if (input.outcome.kind === "success" && (status === 200 || status === 202)) {
    if (isAppliedFalse(body)) {
      return { action: "stale_version", bumpN };
    }
    const passId = isPassIssued(body) ? body.passId : null;
    return { action: "complete", passId, bumpN };
  }

  if (status === 429) {
    const retryAfter = input.outcome.kind === "http" ? input.outcome.retryAfterSeconds : undefined;
    const retryAt = retryAfter
      ? new Date(input.now.getTime() + Math.max(1, retryAfter) * 1000)
      : new Date(input.now.getTime() + retryBackoffMs(input.attemptCount));
    return { action: "retry_same", retryAt };
  }

  if (status === 401 || code === "UNAUTHENTICATED" || code === "BAD_SIGNATURE" || code === "STALE_TIMESTAMP") {
    return { action: "stop_run", reason: "AUTH", bumpN };
  }

  if (code === "PRIVACY_REJECTED") {
    return { action: "block", reason: "PRIVACY", bumpN };
  }

  if (status === 400) {
    return { action: "recompute", bumpN };
  }

  if (code === "PASS_TOMBSTONED" || (status === 409 && code === "PASS_TOMBSTONED")) {
    return { action: "block", reason: "PASS_TOMBSTONED", bumpN };
  }

  if (code === "SOURCE_VERSION_STALE" || (status === 409 && code === "SOURCE_VERSION_STALE")) {
    return { action: "stale_version", bumpN };
  }

  if (code === "IDEMPOTENCY_CONFLICT") {
    return { action: "retry_new_key", bumpN };
  }

  if (status === 409) {
    return { action: "recompute", bumpN };
  }

  if (status === 422) {
    return { action: "recompute", bumpN };
  }

  if (input.op !== "sync" && isTypedNotFound(status, body)) {
    if (input.desiredStatus === "ACTIVE") {
      return { action: "retry_same", retryAt: new Date(input.now.getTime() + retryBackoffMs(input.attemptCount)) };
    }
    return { action: "complete", passId: null, bumpN };
  }

  if (isBareNotFound(status, body)) {
    return { action: "retry_same", retryAt: new Date(input.now.getTime() + retryBackoffMs(input.attemptCount)) };
  }

  if (status >= 500) {
    return { action: "retry_same", retryAt: new Date(input.now.getTime() + retryBackoffMs(input.attemptCount)) };
  }

  return { action: "retry_same", retryAt: new Date(input.now.getTime() + retryBackoffMs(input.attemptCount)) };
}

export function bumpOpN(target: PassSyncTargetState, op: SendOp): Pick<PassSyncTargetState, "lastSyncN" | "lastStatusN" | "lastEraseN"> {
  return {
    lastSyncN: op === "sync" ? target.lastSyncN + 1 : target.lastSyncN,
    lastStatusN: op === "status" ? target.lastStatusN + 1 : target.lastStatusN,
    lastEraseN: op === "erase" ? target.lastEraseN + 1 : target.lastEraseN,
  };
}

export function syncRequestBody(target: PassSyncTargetState, payload: QueuedSyncPayload) {
  return {
    externalUserId: target.externalUserId,
    editionId: target.editionId,
    category: target.category,
    sourceUpdatedAt: target.versionedAt.toISOString(),
    editionEndsAt: payload.editionEndsAt,
    displayName: payload.displayName,
    teamName: payload.teamName,
    schoolName: payload.schoolName,
    editionLabel: payload.editionLabel,
    eligibility: payload.eligibility,
    userLifecycle: payload.userLifecycle,
    sourceVersion: target.sourceVersion,
    ...(payload.sourceRegistrationId ? { sourceRegistrationId: payload.sourceRegistrationId } : {}),
    ...(payload.eslMemberId ? { eslMemberId: payload.eslMemberId } : {}),
  };
}

export function statusRequestBody(target: PassSyncTargetState, status: Exclude<PassDesiredStatus, "NONE" | "ERASED">) {
  return {
    externalUserId: target.externalUserId,
    editionId: target.editionId,
    category: target.category,
    status,
    sourceVersion: target.sourceVersion,
  };
}

export function eraseRequestBody(target: PassSyncTargetState) {
  return {
    externalUserId: target.externalUserId,
    editionId: target.editionId,
    category: target.category,
    sourceVersion: target.sourceVersion,
  };
}
