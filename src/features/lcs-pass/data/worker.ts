import { randomBytes } from "node:crypto";
import { prisma } from "@/shared/lib/prisma";
import { logger } from "@/shared/lib/logger";
import {
  lcsPassOnDemandEnabled,
  lcsPassSyncEnabled,
  LCS_PASS_AFTER_BUDGET_MS,
  LCS_PASS_CRON_BUDGET_MS,
} from "../config";
import {
  applyHttpOutcome,
  buildSendPlan,
  bumpOpN,
  eraseRequestBody,
  statusRequestBody,
  syncRequestBody,
  type SendOp,
} from "../domain/sendPlan";
import { fingerprintOf } from "../domain/fingerprint";
import type { PassDesiredStatus, PassSyncTargetState } from "../domain/types";
import { createLcsPassClient, outboundReady, type LcsPassClient } from "./client";
import { acquireLeasedTargets, releaseLease, renewLease } from "./lease";
import { consumeOutboundSlot } from "./outbound-limit";
import { persistAlignedSuccess, persistIfOwnerAndVersion } from "./persist";
import { loadTargetState, recalcTargetFromDb } from "./project";
import { bumpSourceVersion, markFirstAttempt, toState } from "./targets";
import { purgeExpiredInboundNonces } from "./inbound-auth";

export type WorkerResult = {
  processed: number;
  sent: number;
  skipped: number;
  halted: "AUTH" | "MASS" | null;
  syncEnabled: boolean;
};

function bumpFields(target: PassSyncTargetState, op: SendOp) {
  const n = bumpOpN(target, op);
  if (op === "sync") return { lastSyncN: n.lastSyncN };
  if (op === "erase") return { lastEraseN: n.lastEraseN };
  return { lastStatusN: n.lastStatusN };
}

function alignedFingerprint(target: PassSyncTargetState, sentStatus: PassDesiredStatus, clearPayload: boolean) {
  return fingerprintOf({
    desiredStatus: sentStatus,
    payload: clearPayload ? null : target.queuedPayload,
    blockedReason: null,
  });
}

async function processTarget(
  initial: PassSyncTargetState,
  client: LcsPassClient,
  now: Date,
  owner: string,
): Promise<"ok" | "AUTH" | "skip"> {
  if (!(await renewLease(initial.id, owner, now))) return "skip";

  await recalcTargetFromDb(initial);
  const target = (await loadTargetState(initial.id)) ?? initial;
  if (!(await renewLease(target.id, owner, now))) return "skip";

  if (target.pendingDesiredStatus) {
    await releaseLease(target.id, owner);
    return "skip";
  }

  if (
    lcsPassOnDemandEnabled() &&
    target.activationRequestedAt &&
    !target.lastSentPassId &&
    target.desiredStatus === "ACTIVE"
  ) {
    if (!lcsPassSyncEnabled() || !outboundReady()) {
      await releaseLease(target.id, owner);
      return "ok";
    }
    const { sendActivateForTarget } = await import("./activateSend");
    await sendActivateForTarget({ target, client, now });
    return "ok";
  }

  const plan = buildSendPlan(target);
  if (!plan) {
    await persistIfOwnerAndVersion({
      id: target.id,
      owner,
      sentVersion: target.sourceVersion,
      data: { dirtyAt: null, nextAttemptAt: null, leaseUntil: null, leaseOwner: null },
    });
    return "ok";
  }

  if (!lcsPassSyncEnabled() || !outboundReady()) {
    await releaseLease(target.id, owner);
    return "ok";
  }
  if (plan.saveFirstAttemptBefore) {
    await markFirstAttempt(target.id, now);
    target.firstAttemptAt = target.firstAttemptAt ?? now;
  }

  let passId = target.lastSentPassId;
  let sentStatus = target.desiredStatus;
  for (const step of plan.steps) {
    if (step.op === "sync" && !target.queuedPayload) {
      await persistIfOwnerAndVersion({
        id: target.id,
        owner,
        sentVersion: target.sourceVersion,
        data: {
          blockedReason: "PRIVACY",
          lastErrorCode: "PRIVACY_REJECTED",
          leaseUntil: null,
          leaseOwner: null,
        },
      });
      return "ok";
    }

    const waitMs = consumeOutboundSlot(step.op, now.getTime());
    if (waitMs > 0) {
      await persistIfOwnerAndVersion({
        id: target.id,
        owner,
        sentVersion: target.sourceVersion,
        data: {
          nextAttemptAt: new Date(now.getTime() + waitMs),
          lastErrorCode: "RATE_LIMITED",
          leaseUntil: null,
          leaseOwner: null,
        },
      });
      return "ok";
    }

    if (!(await renewLease(target.id, owner, new Date()))) return "skip";

    const outcome =
      step.op === "sync"
        ? await client.sync(syncRequestBody(target, target.queuedPayload!), step.idempotencyKey)
        : step.op === "erase"
          ? await client.erase(eraseRequestBody(target), step.idempotencyKey)
          : await client.status(statusRequestBody(target, step.status!), step.idempotencyKey);

    const applied = applyHttpOutcome({
      op: step.op,
      desiredStatus: target.desiredStatus,
      outcome,
      now,
      attemptCount: target.attemptCount,
    });

    if (applied.action === "retry_same") {
      await persistIfOwnerAndVersion({
        id: target.id,
        owner,
        sentVersion: target.sourceVersion,
        data: {
          attemptCount: { increment: 1 },
          nextAttemptAt: applied.retryAt,
          lastErrorCode: outcome.kind === "http" ? String(outcome.status) : outcome.kind,
          leaseUntil: null,
          leaseOwner: null,
        },
      });
      return "ok";
    }

    if (applied.action === "stop_run") {
      await persistIfOwnerAndVersion({
        id: target.id,
        owner,
        sentVersion: target.sourceVersion,
        data: {
          blockedReason: "AUTH",
          lastErrorCode: "UNAUTHENTICATED",
          ...bumpFields(target, applied.bumpN),
          leaseUntil: null,
          leaseOwner: null,
        },
      });
      logger.error("lcs_pass.auth_failed");
      return "AUTH";
    }

    if (applied.action === "block") {
      await persistIfOwnerAndVersion({
        id: target.id,
        owner,
        sentVersion: target.sourceVersion,
        data: {
          blockedReason: applied.reason,
          lastErrorCode: applied.reason,
          ...bumpFields(target, applied.bumpN),
          dirtyAt: null,
          leaseUntil: null,
          leaseOwner: null,
        },
      });
      return "ok";
    }

    if (applied.action === "stale_version") {
      await bumpSourceVersion(target.id, owner, target.sourceVersion, now, "STALE_VERSION");
      return "ok";
    }

    if (applied.action === "retry_new_key" || applied.action === "recompute") {
      if (applied.action === "recompute") {
        await recalcTargetFromDb(target);
      }
      await persistIfOwnerAndVersion({
        id: target.id,
        owner,
        sentVersion: target.sourceVersion,
        data: {
          ...bumpFields(target, applied.bumpN),
          dirtyAt: now,
          nextAttemptAt: now,
          leaseUntil: null,
          leaseOwner: null,
        },
      });
      return "ok";
    }

    if (applied.action === "complete") {
      if (applied.passId) passId = applied.passId;
      Object.assign(target, bumpOpN(target, applied.bumpN));
      sentStatus = step.status ?? target.desiredStatus;
      if (step.op === "erase") {
        await persistAlignedSuccess({
          id: target.id,
          owner,
          sentVersion: target.sourceVersion,
          now,
          lastSentStatus: "ERASED",
          lastSentFingerprint: alignedFingerprint(target, "ERASED", true),
          lastSentPassId: passId,
          lastSyncN: target.lastSyncN,
          lastStatusN: target.lastStatusN,
          lastEraseN: target.lastEraseN,
          clearPayload: true,
        });
        return "ok";
      }
    }
  }

  await persistAlignedSuccess({
    id: target.id,
    owner,
    sentVersion: target.sourceVersion,
    now,
    lastSentStatus: sentStatus,
    lastSentFingerprint: alignedFingerprint(target, sentStatus, false),
    lastSentPassId: passId,
    lastSyncN: target.lastSyncN,
    lastStatusN: target.lastStatusN,
    lastEraseN: target.lastEraseN,
  });
  return "ok";
}

export async function runPassSyncWorker(input?: {
  budgetMs?: number;
  limit?: number;
  client?: LcsPassClient;
  source?: string;
}): Promise<WorkerResult> {
  const budgetMs = input?.budgetMs ?? LCS_PASS_CRON_BUDGET_MS;
  const started = Date.now();
  const owner = `${input?.source ?? "worker"}:${randomBytes(6).toString("hex")}`;
  const client = input?.client ?? createLcsPassClient();
  const syncEnabled = lcsPassSyncEnabled();
  if (!syncEnabled || !outboundReady()) {
    return { processed: 0, sent: 0, skipped: 0, halted: null, syncEnabled };
  }
  let processed = 0;
  let sent = 0;
  let skipped = 0;
  let halted: "AUTH" | "MASS" | null = null;

  while (Date.now() - started < budgetMs) {
    const batch = await acquireLeasedTargets({ limit: 1, owner });
    if (batch.length === 0) break;
    const row = batch[0]!;
    processed += 1;
    const latest = await prisma.passSyncTarget.findUnique({ where: { id: row.id } });
    const target = latest ? toState(latest) : row;
    const result = await processTarget(target, client, new Date(), owner);
    if (result === "AUTH") {
      halted = "AUTH";
      await releaseLease(row.id, owner);
      return { processed, sent, skipped, halted, syncEnabled };
    }
    if (result === "skip") {
      skipped += 1;
      continue;
    }
    sent += 1;
  }

  return { processed, sent, skipped, halted, syncEnabled };
}

export async function runPassSyncAfterFlush() {
  try {
    return await runPassSyncWorker({ budgetMs: LCS_PASS_AFTER_BUDGET_MS, limit: 1, source: "after" });
  } catch {
    logger.error("lcs_pass.flush_failed");
    return null;
  }
}

export async function runPassSyncCron() {
  await purgeExpiredInboundNonces();
  const { reconcilePassSync, realignOnDemandSnapshotTargets } = await import("./reconcile");
  await realignOnDemandSnapshotTargets({ limit: 50 }).catch(() => undefined);
  const reconBudget = Math.min(20_000, LCS_PASS_CRON_BUDGET_MS);
  const recon = await reconcilePassSync({ budgetMs: reconBudget });
  const remaining = Math.max(5_000, LCS_PASS_CRON_BUDGET_MS - reconBudget);
  const worker = await runPassSyncWorker({ budgetMs: remaining, source: "cron" });
  return { recon, worker };
}
