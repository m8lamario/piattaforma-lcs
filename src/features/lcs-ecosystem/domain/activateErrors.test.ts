import { describe, expect, it } from "vitest";
import { classifyActivateOutcome, isRetryableActivateErrorCode } from "./activateErrors";
import { LCS_PASS_ACTIVATE_TIMEOUT_MS } from "@/features/lcs-pass/config";
import type { LcsPassHttpOutcome } from "@/features/lcs-pass/domain/types";

const now = new Date("2026-04-01T10:00:00.000Z");

function http(status: number, code?: string, extra?: Record<string, unknown>): LcsPassHttpOutcome {
  return {
    kind: "http",
    status,
    body: code ? { error: { code }, ...extra } : extra ?? {},
  };
}

function success(body: Record<string, unknown>): LcsPassHttpOutcome {
  return { kind: "success", status: 200, body };
}

describe("classificazione errori activate", () => {
  it("timeout client ≥ 15 s", () => {
    expect(LCS_PASS_ACTIVATE_TIMEOUT_MS).toBeGreaterThanOrEqual(15_000);
  });

  it("200 created true/false e status non ACTIVE", () => {
    expect(
      classifyActivateOutcome({
        outcome: success({ applied: true, created: true, passId: "p1", opaqueId: "o1", status: "ACTIVE" }),
        now,
        attemptCount: 0,
      }),
    ).toMatchObject({ kind: "success", created: true, passId: "p1", status: "ACTIVE" });
    expect(
      classifyActivateOutcome({
        outcome: success({ applied: true, created: false, passId: "p1", opaqueId: "o1", status: "ACTIVE" }),
        now,
        attemptCount: 0,
      }),
    ).toMatchObject({ kind: "success", created: false });
    expect(
      classifyActivateOutcome({
        outcome: success({ applied: true, created: false, passId: "p1", opaqueId: "o1", status: "SUSPENDED" }),
        now,
        attemptCount: 0,
      }),
    ).toMatchObject({ kind: "success", status: "SUSPENDED" });
    expect(
      classifyActivateOutcome({
        outcome: success({ applied: true, created: false, passId: "p1", opaqueId: "o1", status: "REVOKED" }),
        now,
        attemptCount: 0,
      }),
    ).toMatchObject({ kind: "success", status: "REVOKED" });
  });

  it("errori definitivi vs retry", () => {
    expect(classifyActivateOutcome({ outcome: http(400, "INVALID_PAYLOAD"), now, attemptCount: 0 }).kind).toBe(
      "definitive",
    );
    expect(classifyActivateOutcome({ outcome: http(400, "PRIVACY_REJECTED"), now, attemptCount: 0 })).toMatchObject({
      kind: "definitive",
      blockedReason: "PRIVACY",
    });
    expect(classifyActivateOutcome({ outcome: http(401, "UNAUTHENTICATED"), now, attemptCount: 0 })).toMatchObject({
      kind: "definitive",
      alert: true,
    });
    expect(classifyActivateOutcome({ outcome: http(403, "FORBIDDEN"), now, attemptCount: 0 }).kind).toBe("definitive");
    expect(classifyActivateOutcome({ outcome: http(404, "NOT_FOUND"), now, attemptCount: 0 })).toMatchObject({
      kind: "definitive",
      alert: true,
    });
    expect(classifyActivateOutcome({ outcome: http(404, "SNAPSHOT_NOT_ELIGIBLE"), now, attemptCount: 0 })).toMatchObject(
      {
        kind: "definitive",
        cta: "NOT_READY",
      },
    );
    expect(classifyActivateOutcome({ outcome: http(409, "PASS_TOMBSTONED"), now, attemptCount: 0 })).toMatchObject({
      kind: "definitive",
      blockedReason: "PASS_TOMBSTONED",
    });
    expect(classifyActivateOutcome({ outcome: http(409, "IDEMPOTENCY_CONFLICT"), now, attemptCount: 0 })).toMatchObject({
      kind: "definitive",
      alert: true,
    });
    expect(classifyActivateOutcome({ outcome: http(409, "EDITION_ENDS_AT_MISSING"), now, attemptCount: 0 }).kind).toBe(
      "definitive",
    );
    expect(classifyActivateOutcome({ outcome: http(409, "SOURCE_VERSION_STALE"), now, attemptCount: 0 })).toMatchObject({
      kind: "retry",
      immediate: true,
    });
    expect(classifyActivateOutcome({ outcome: http(409, "SNAPSHOT_UNAVAILABLE"), now, attemptCount: 0 }).kind).toBe(
      "retry",
    );
    expect(classifyActivateOutcome({ outcome: http(422, "NOT_ELIGIBLE"), now, attemptCount: 0 }).kind).toBe("definitive");
    expect(classifyActivateOutcome({ outcome: http(422, "USER_NOT_ACTIVE"), now, attemptCount: 0 }).kind).toBe(
      "definitive",
    );
    expect(classifyActivateOutcome({ outcome: http(429, "RATE_LIMITED"), now, attemptCount: 0 }).kind).toBe("retry");
    expect(classifyActivateOutcome({ outcome: http(503, "SNAPSHOT_DISABLED"), now, attemptCount: 0 }).kind).toBe("retry");
    expect(classifyActivateOutcome({ outcome: http(500, "INTERNAL"), now, attemptCount: 0 }).kind).toBe("retry");
    expect(classifyActivateOutcome({ outcome: { kind: "timeout" }, now, attemptCount: 0 }).kind).toBe("retry");
    expect(classifyActivateOutcome({ outcome: { kind: "network" }, now, attemptCount: 0 }).kind).toBe("retry");
  });

  it("codici ritentabili vs definitivi per il drain on-demand", () => {
    expect(isRetryableActivateErrorCode("timeout")).toBe(true);
    expect(isRetryableActivateErrorCode("network")).toBe(true);
    expect(isRetryableActivateErrorCode("SOURCE_VERSION_STALE")).toBe(true);
    expect(isRetryableActivateErrorCode("SNAPSHOT_UNAVAILABLE")).toBe(true);
    expect(isRetryableActivateErrorCode("SNAPSHOT_DISABLED")).toBe(true);
    expect(isRetryableActivateErrorCode("RATE_LIMITED")).toBe(true);
    expect(isRetryableActivateErrorCode("500")).toBe(true);
    expect(isRetryableActivateErrorCode("NOT_FOUND")).toBe(false);
    expect(isRetryableActivateErrorCode("PASS_TOMBSTONED")).toBe(false);
    expect(isRetryableActivateErrorCode("SNAPSHOT_NOT_ELIGIBLE")).toBe(false);
    expect(isRetryableActivateErrorCode(null)).toBe(false);
  });
});
