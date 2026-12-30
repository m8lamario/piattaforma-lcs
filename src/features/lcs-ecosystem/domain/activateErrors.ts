import { retryBackoffMs } from "@/features/lcs-pass/domain/sendPlan";
import { errorCodeFromBody, type LcsPassHttpOutcome } from "@/features/lcs-pass/domain/types";

export type ActivateClass =
  | { kind: "success"; created: boolean; passId: string | null; opaqueId: string | null; status: string }
  | { kind: "definitive"; code: string; blockedReason?: string; alert?: boolean; cta?: "NOT_READY" }
  | { kind: "retry"; code: string; retryAt: Date; immediate?: boolean; alert?: boolean };

function passStatus(body: unknown): string {
  if (!body || typeof body !== "object") return "ACTIVE";
  const status = (body as { status?: unknown }).status;
  return typeof status === "string" && status.length > 0 ? status : "ACTIVE";
}

function stringField(body: unknown, key: string): string | null {
  if (!body || typeof body !== "object") return null;
  const value = (body as Record<string, unknown>)[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function classifyActivateOutcome(input: {
  outcome: LcsPassHttpOutcome;
  now: Date;
  attemptCount: number;
}): ActivateClass {
  const { outcome, now, attemptCount } = input;
  if (outcome.kind === "timeout" || outcome.kind === "network") {
    return { kind: "retry", code: outcome.kind, retryAt: new Date(now.getTime() + retryBackoffMs(attemptCount)) };
  }
  const status = outcome.status;
  const body = outcome.body;
  const code = errorCodeFromBody(body) ?? "";

  if (outcome.kind === "success" && status === 200) {
    return {
      kind: "success",
      created: (body as { created?: unknown })?.created === true,
      passId: stringField(body, "passId"),
      opaqueId: stringField(body, "opaqueId"),
      status: passStatus(body),
    };
  }

  if (status === 400 && (code === "INVALID_PAYLOAD" || code === "PRIVACY_REJECTED")) {
    return { kind: "definitive", code: code || "INVALID_PAYLOAD", blockedReason: code === "PRIVACY_REJECTED" ? "PRIVACY" : undefined };
  }
  if (status === 401 || status === 403) {
    return { kind: "definitive", code: code || "UNAUTHENTICATED", blockedReason: "AUTH", alert: true };
  }
  if (status === 404 && code === "NOT_FOUND") {
    return { kind: "definitive", code: "NOT_FOUND", alert: true };
  }
  if (status === 404 && code === "SNAPSHOT_NOT_ELIGIBLE") {
    return { kind: "definitive", code: "SNAPSHOT_NOT_ELIGIBLE", cta: "NOT_READY" };
  }
  if (status === 409 && code === "PASS_TOMBSTONED") {
    return { kind: "definitive", code: "PASS_TOMBSTONED", blockedReason: "PASS_TOMBSTONED" };
  }
  if (status === 409 && code === "IDEMPOTENCY_CONFLICT") {
    return { kind: "definitive", code: "IDEMPOTENCY_CONFLICT", alert: true };
  }
  if (status === 409 && code === "EDITION_ENDS_AT_MISSING") {
    return { kind: "definitive", code: "EDITION_ENDS_AT_MISSING" };
  }
  if (status === 409 && code === "SOURCE_VERSION_STALE") {
    return { kind: "retry", code: "SOURCE_VERSION_STALE", retryAt: now, immediate: true };
  }
  if (status === 409 && code === "SNAPSHOT_UNAVAILABLE") {
    return { kind: "retry", code: "SNAPSHOT_UNAVAILABLE", retryAt: new Date(now.getTime() + retryBackoffMs(attemptCount)) };
  }
  if (status === 422 && (code === "NOT_ELIGIBLE" || code === "USER_NOT_ACTIVE")) {
    return { kind: "definitive", code: code || "NOT_ELIGIBLE" };
  }
  if (status === 429) {
    const retryAfter = outcome.kind === "http" ? outcome.retryAfterSeconds : undefined;
    const retryAt = retryAfter
      ? new Date(now.getTime() + Math.max(1, retryAfter) * 1000)
      : new Date(now.getTime() + retryBackoffMs(attemptCount));
    return { kind: "retry", code: "RATE_LIMITED", retryAt };
  }
  if (status === 503 && code === "SNAPSHOT_DISABLED") {
    return {
      kind: "retry",
      code: "SNAPSHOT_DISABLED",
      retryAt: new Date(now.getTime() + retryBackoffMs(attemptCount)),
      alert: true,
    };
  }
  if (status >= 500) {
    return { kind: "retry", code: code || String(status), retryAt: new Date(now.getTime() + retryBackoffMs(attemptCount)) };
  }
  return { kind: "retry", code: code || String(status), retryAt: new Date(now.getTime() + retryBackoffMs(attemptCount)) };
}

export function isActivePassStatus(status: string) {
  return status === "ACTIVE";
}

const DEFINITIVE_ACTIVATE_CODES = new Set([
  "INVALID_PAYLOAD",
  "PRIVACY_REJECTED",
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "NOT_FOUND",
  "SNAPSHOT_NOT_ELIGIBLE",
  "PASS_TOMBSTONED",
  "IDEMPOTENCY_CONFLICT",
  "EDITION_ENDS_AT_MISSING",
  "NOT_ELIGIBLE",
  "USER_NOT_ACTIVE",
  "AUTH",
]);

export function isRetryableActivateErrorCode(code: string | null | undefined) {
  if (!code) return false;
  return !DEFINITIVE_ACTIVATE_CODES.has(code);
}
