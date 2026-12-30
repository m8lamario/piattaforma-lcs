import { describe, expect, it } from "vitest";
import {
  applyHttpOutcome,
  blockStopsSend,
  buildSendPlan,
  idempotencyKey,
  needsSend,
  statusRequestBody,
  syncRequestBody,
} from "./sendPlan";
import type { PassDesiredStatus, PassSyncTargetState, QueuedSyncPayload } from "./types";

const payload: QueuedSyncPayload = {
  displayName: "Marco R.",
  teamName: "A",
  schoolName: "S",
  editionLabel: "Cup",
  editionEndsAt: "2026-06-01T22:00:00.000Z",
  eligibility: "APPROVED",
  userLifecycle: "ACTIVE",
};

function target(over: Partial<PassSyncTargetState> = {}): PassSyncTargetState {
  return {
    id: "t1",
    externalUserId: "u1",
    editionId: "e1",
    category: "PLAYER",
    desiredStatus: "ACTIVE",
    fingerprint: "fp",
    sourceVersion: 3,
    versionedAt: new Date("2026-03-01T10:00:00.000Z"),
    queuedPayload: payload,
    lastSentStatus: null,
    lastSentFingerprint: null,
    lastSentVersion: null,
    lastSentPassId: null,
    firstAttemptAt: null,
    attemptCount: 0,
    nextAttemptAt: null,
    lastErrorCode: null,
    blockedReason: null,
    lastSyncN: 0,
    lastStatusN: 0,
    lastEraseN: 0,
    explicitEvent: false,
    dirtyAt: new Date(),
    pendingDesiredStatus: null,
    pendingAt: null,
    ...over,
  };
}

describe("piano di invio", () => {
  it("pendingDesiredStatus: niente sync né status ACTIVE", () => {
    expect(
      buildSendPlan(
        target({
          desiredStatus: "ACTIVE",
          pendingDesiredStatus: "SUSPENDED",
          firstAttemptAt: new Date(),
          lastSentStatus: "ACTIVE",
          lastSentPassId: "p1",
          lastSentVersion: 2,
        }),
      ),
    ).toBeNull();
  });

  it("ACTIVE: firstAttemptAt prima del sync, poi sempre status ACTIVE", () => {
    const plan = buildSendPlan(target());
    expect(plan?.saveFirstAttemptBefore).toBe(true);
    expect(plan?.steps.map((step) => step.op)).toEqual(["sync", "status"]);
    expect(plan?.steps[1]?.status).toBe("ACTIVE");
  });

  it("timeout di sync seguito da ritiro: si manda status REVOKED perché il tentativo è già segnato", () => {
    const afterTimeout = target({ firstAttemptAt: new Date("2026-03-01T10:00:01.000Z"), lastSyncN: 0 });
    const retry = applyHttpOutcome({
      op: "sync",
      desiredStatus: "ACTIVE",
      outcome: { kind: "timeout" },
      now: new Date("2026-03-01T10:00:02.000Z"),
      attemptCount: 0,
    });
    expect(retry.action).toBe("retry_same");
    const withdrawn = buildSendPlan(target({ ...afterTimeout, desiredStatus: "REVOKED", sourceVersion: 4 }));
    expect(withdrawn?.steps).toEqual([
      { op: "status", status: "REVOKED", idempotencyKey: idempotencyKey("t1", "status", 4, 0) },
    ]);
  });

  it("timeout di revoca seguito da riattivazione: sync + status ACTIVE", () => {
    const revoked = target({
      desiredStatus: "REVOKED",
      firstAttemptAt: new Date(),
      sourceVersion: 5,
    });
    expect(applyHttpOutcome({
      op: "status",
      desiredStatus: "REVOKED",
      outcome: { kind: "timeout" },
      now: new Date(),
      attemptCount: 1,
    }).action).toBe("retry_same");
    const reactivated = buildSendPlan(target({ ...revoked, desiredStatus: "ACTIVE", sourceVersion: 6 }));
    expect(reactivated?.steps.map((step) => step.op)).toEqual(["sync", "status"]);
  });

  it("cambio categoria: REVOKED sulla vecchia chiave, sync sulla nuova", () => {
    const oldKey = buildSendPlan(
      target({ desiredStatus: "REVOKED", firstAttemptAt: new Date(), category: "PLAYER", sourceVersion: 2 }),
    );
    const newKey = buildSendPlan(target({ desiredStatus: "ACTIVE", category: "STAFF", id: "t2", sourceVersion: 3 }));
    expect(oldKey?.steps[0]).toMatchObject({ op: "status", status: "REVOKED" });
    expect(newKey?.steps[0]?.op).toBe("sync");
  });

  it("iscrizione cancellata: REVOKED se già tentato, altrimenti niente", () => {
    expect(buildSendPlan(target({ desiredStatus: "NONE" }))).toBeNull();
    expect(buildSendPlan(target({ desiredStatus: "REVOKED", firstAttemptAt: null }))).toBeNull();
    expect(buildSendPlan(target({ desiredStatus: "REVOKED", firstAttemptAt: new Date() }))?.steps[0]?.status).toBe(
      "REVOKED",
    );
    expect(
      buildSendPlan(
        target({ desiredStatus: "REVOKED", firstAttemptAt: null, activationRequestedAt: new Date() }),
      )?.steps[0]?.status,
    ).toBe("REVOKED");
    expect(
      buildSendPlan(target({ desiredStatus: "REVOKED", firstAttemptAt: null, lastSentPassId: "p1" }))?.steps[0]?.status,
    ).toBe("REVOKED");
  });

  it("blockStopsSend: AUTH sempre; tombstone tranne ERASED; PRIVACY solo ACTIVE", () => {
    const reasons = [null, "AUTH", "PASS_TOMBSTONED", "PRIVACY", "UNKNOWN"] as const;
    const statuses: PassDesiredStatus[] = ["ACTIVE", "SUSPENDED", "REVOKED", "EXPIRED", "NONE", "ERASED"];
    for (const reason of reasons) {
      for (const status of statuses) {
        const stops = blockStopsSend(reason, status);
        if (!reason) expect(stops).toBe(false);
        else if (reason === "AUTH") expect(stops).toBe(true);
        else if (reason === "PASS_TOMBSTONED") expect(stops).toBe(status !== "ERASED");
        else expect(stops).toBe(status === "ACTIVE" || status === "NONE");
      }
    }
  });

  it("ERASED + PASS_TOMBSTONED: erase; ACTIVE + PRIVACY: niente; REVOKED + PRIVACY: solo status", () => {
    expect(
      buildSendPlan(target({ desiredStatus: "ERASED", firstAttemptAt: new Date(), blockedReason: "PASS_TOMBSTONED" }))
        ?.steps,
    ).toEqual([{ op: "erase", idempotencyKey: idempotencyKey("t1", "erase", 3, 0) }]);
    expect(buildSendPlan(target({ desiredStatus: "ACTIVE", firstAttemptAt: new Date(), blockedReason: "PRIVACY" }))).toBeNull();
    expect(needsSend(target({ desiredStatus: "ACTIVE", firstAttemptAt: new Date(), blockedReason: "PRIVACY" }))).toBe(
      false,
    );
    const revoked = buildSendPlan(
      target({
        desiredStatus: "REVOKED",
        firstAttemptAt: new Date(),
        blockedReason: "PRIVACY",
        lastSentStatus: "ACTIVE",
        lastSentPassId: "p1",
        lastSentVersion: 2,
      }),
    );
    expect(revoked?.steps).toEqual([{ op: "status", status: "REVOKED", idempotencyKey: idempotencyKey("t1", "status", 3, 0) }]);
    expect(statusRequestBody(target(), "REVOKED")).toEqual({
      externalUserId: "u1",
      editionId: "e1",
      category: "PLAYER",
      status: "REVOKED",
      sourceVersion: 3,
    });
    expect(
      buildSendPlan(target({ desiredStatus: "ERASED", firstAttemptAt: new Date(), blockedReason: "AUTH" })),
    ).toBeNull();
    expect(
      buildSendPlan(
        target({
          desiredStatus: "ACTIVE",
          pendingDesiredStatus: "SUSPENDED",
          blockedReason: "PRIVACY",
          firstAttemptAt: new Date(),
          lastSentStatus: "ACTIVE",
          lastSentPassId: "p1",
        }),
      ),
    ).toBeNull();
  });

  it("erase: POST erase, 404 tipizzato ok, 404 nudo da ritentare", () => {
    const plan = buildSendPlan(target({ desiredStatus: "ERASED", firstAttemptAt: new Date() }));
    expect(plan?.steps[0]?.op).toBe("erase");
    expect(
      applyHttpOutcome({
        op: "erase",
        desiredStatus: "ERASED",
        outcome: { kind: "http", status: 404, body: { error: { code: "PASS_NOT_FOUND" } } },
        now: new Date(),
        attemptCount: 0,
      }).action,
    ).toBe("complete");
    expect(
      applyHttpOutcome({
        op: "erase",
        desiredStatus: "ERASED",
        outcome: { kind: "http", status: 404, body: "not found" },
        now: new Date(),
        attemptCount: 0,
      }).action,
    ).toBe("retry_same");
  });

  it("stesso body al retry: sourceUpdatedAt = versionedAt", () => {
    const row = target();
    const body = syncRequestBody(row, payload);
    expect(body.sourceUpdatedAt).toBe("2026-03-01T10:00:00.000Z");
    expect(body.sourceVersion).toBe(3);
    expect(idempotencyKey("t1", "sync", 3, 0)).toBe("plt:t1:sync:3:0");
  });

  it("applied:false senza passId non è successo: stale_version", () => {
    const result = applyHttpOutcome({
      op: "sync",
      desiredStatus: "ACTIVE",
      outcome: { kind: "success", status: 200, body: { applied: false } },
      now: new Date(),
      attemptCount: 0,
    });
    expect(result).toMatchObject({ action: "stale_version" });
    expect(
      applyHttpOutcome({
        op: "erase",
        desiredStatus: "ERASED",
        outcome: { kind: "success", status: 200, body: { applied: false, erased: false } },
        now: new Date(),
        attemptCount: 0,
      }),
    ).toMatchObject({ action: "stale_version" });
    expect(
      applyHttpOutcome({
        op: "erase",
        desiredStatus: "ERASED",
        outcome: { kind: "success", status: 200, body: { applied: true, erased: false } },
        now: new Date(),
        attemptCount: 0,
      }),
    ).toMatchObject({ action: "complete" });
  });

  it("400 PRIVACY_REJECTED blocca; altri 400 ricalcolano; 409 versione è stale", () => {
    expect(
      applyHttpOutcome({
        op: "sync",
        desiredStatus: "ACTIVE",
        outcome: { kind: "http", status: 400, body: { error: { code: "PRIVACY_REJECTED" } } },
        now: new Date(),
        attemptCount: 0,
      }),
    ).toMatchObject({ action: "block", reason: "PRIVACY" });
    expect(
      applyHttpOutcome({
        op: "sync",
        desiredStatus: "ACTIVE",
        outcome: { kind: "http", status: 400, body: { error: { code: "INVALID_PAYLOAD" } } },
        now: new Date(),
        attemptCount: 0,
      }),
    ).toMatchObject({ action: "recompute" });
    expect(
      applyHttpOutcome({
        op: "status",
        desiredStatus: "REVOKED",
        outcome: { kind: "http", status: 409, body: { error: { code: "SOURCE_VERSION_STALE" } } },
        now: new Date(),
        attemptCount: 0,
      }),
    ).toMatchObject({ action: "stale_version" });
  });

  it("401 ferma il run; tombstone blocca; 429 usa Retry-After", () => {
    expect(
      applyHttpOutcome({
        op: "sync",
        desiredStatus: "ACTIVE",
        outcome: { kind: "http", status: 401, body: { error: { code: "UNAUTHENTICATED" } } },
        now: new Date(),
        attemptCount: 0,
      }),
    ).toMatchObject({ action: "stop_run", reason: "AUTH" });
    expect(
      applyHttpOutcome({
        op: "sync",
        desiredStatus: "ACTIVE",
        outcome: { kind: "http", status: 409, body: { error: { code: "PASS_TOMBSTONED" } } },
        now: new Date(),
        attemptCount: 0,
      }),
    ).toMatchObject({ action: "block", reason: "PASS_TOMBSTONED" });
    const limited = applyHttpOutcome({
      op: "sync",
      desiredStatus: "ACTIVE",
      outcome: { kind: "http", status: 429, body: { error: { code: "RATE_LIMITED" } }, retryAfterSeconds: 12 },
      now: new Date("2026-01-01T00:00:00.000Z"),
      attemptCount: 0,
    });
    expect(limited.action).toBe("retry_same");
    if (limited.action === "retry_same") {
      expect(limited.retryAt?.toISOString()).toBe("2026-01-01T00:00:12.000Z");
    }
  });
});
