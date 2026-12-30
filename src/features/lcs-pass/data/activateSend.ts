import { randomBytes } from "node:crypto";
import { prisma } from "@/shared/lib/prisma";
import { logger } from "@/shared/lib/logger";
import { activateIdempotencyKey } from "@/features/lcs-ecosystem/domain/idempotencyKey";
import {
  classifyActivateOutcome,
  isActivePassStatus,
  isRetryableActivateErrorCode,
} from "@/features/lcs-ecosystem/domain/activateErrors";
import {
  lcsPassOnDemandEnabled,
  lcsPassS2sReadEnabled,
  lcsPassSyncEnabled,
  LCS_PASS_AFTER_BUDGET_MS,
} from "../config";
import { createLcsPassClient, outboundReady, type LcsPassClient } from "./client";
import { acquireActivationRetryTargets, releaseLease } from "./lease";

const REVOKE_LIKE = new Set(["REVOKED", "SUSPENDED", "EXPIRED", "ERASED"]);

function isActivateWritableStatus(desiredStatus: string) {
  return desiredStatus === "ACTIVE" || desiredStatus === "NONE";
}

export async function persistActivateOutcome(input: {
  targetId: string;
  classification: ReturnType<typeof classifyActivateOutcome>;
  now: Date;
  sentVersion: number;
}) {
  const { classification, targetId, now, sentVersion } = input;
  const existing = await prisma.passSyncTarget.findUnique({ where: { id: targetId } });
  if (!existing) return;

  if (classification.kind === "success") {
    const returnedStatus = classification.status;
    const active = isActivePassStatus(returnedStatus);
    const lastSentStatus =
      returnedStatus === "ACTIVE" ||
      returnedStatus === "SUSPENDED" ||
      returnedStatus === "REVOKED" ||
      returnedStatus === "EXPIRED" ||
      returnedStatus === "ERASED"
        ? returnedStatus
        : "NONE";
    const versionUnchanged = existing.sourceVersion === sentVersion;
    const writable = isActivateWritableStatus(existing.desiredStatus);
    if (versionUnchanged && writable) {
      const createdFields =
        classification.created === true
          ? { lastSentVersion: sentVersion, lastSentFingerprint: existing.fingerprint }
          : {};
      const aligned = await prisma.passSyncTarget.updateMany({
        where: { id: targetId, sourceVersion: sentVersion, desiredStatus: { in: ["ACTIVE", "NONE"] } },
        data: {
          lastSentPassId: classification.passId,
          lastSentStatus,
          lastSentAt: now,
          firstAttemptAt: existing.firstAttemptAt ?? now,
          lastErrorCode: active ? null : returnedStatus,
          dirtyAt: active ? null : now,
          desiredStatus: active ? "ACTIVE" : lastSentStatus === "NONE" ? "NONE" : lastSentStatus,
          leaseUntil: null,
          leaseOwner: null,
          ...createdFields,
        },
      });
      if (aligned.count > 0) return;
    }
    await prisma.passSyncTarget.updateMany({
      where: { id: targetId },
      data: {
        lastSentPassId: classification.passId,
        lastSentStatus,
        lastSentAt: now,
        ...(existing.firstAttemptAt ? {} : { firstAttemptAt: now }),
        leaseUntil: null,
        leaseOwner: null,
      },
    });
    return;
  }

  if (classification.kind === "definitive") {
    const aligned = await prisma.passSyncTarget.updateMany({
      where: { id: targetId, sourceVersion: sentVersion, desiredStatus: { in: ["ACTIVE", "NONE"] } },
      data: {
        lastErrorCode: classification.code,
        blockedReason: classification.blockedReason ?? undefined,
        nextAttemptAt: null,
        dirtyAt: classification.blockedReason === "PASS_TOMBSTONED" ? now : null,
        leaseUntil: null,
        leaseOwner: null,
      },
    });
    if (aligned.count === 0) {
      await prisma.passSyncTarget.updateMany({
        where: { id: targetId },
        data: { leaseUntil: null, leaseOwner: null },
      });
    }
    if (classification.alert) logger.error("lcs_pass.activate_definitive", { code: classification.code });
    return;
  }

  const aligned = await prisma.passSyncTarget.updateMany({
    where: { id: targetId, sourceVersion: sentVersion },
    data: {
      lastErrorCode: classification.code,
      nextAttemptAt: classification.retryAt,
      dirtyAt: now,
      attemptCount: { increment: 1 },
      leaseUntil: null,
      leaseOwner: null,
    },
  });
  if (aligned.count === 0) {
    await prisma.passSyncTarget.updateMany({
      where: { id: targetId },
      data: { leaseUntil: null, leaseOwner: null },
    });
  }
  if (classification.alert) logger.warn("lcs_pass.activate_retry", { code: classification.code });
}

function canRetryActivate(row: {
  blockedReason: string | null;
  pendingDesiredStatus: string | null;
  desiredStatus: string;
} | null) {
  if (!row) return false;
  if (row.blockedReason) return false;
  if (row.pendingDesiredStatus) return false;
  if (REVOKE_LIKE.has(row.desiredStatus)) return false;
  return isActivateWritableStatus(row.desiredStatus);
}

export async function sendActivateForTarget(input: {
  target: {
    id: string;
    externalUserId: string;
    editionId: string;
    category: string;
    sourceVersion: number;
  };
  client: LcsPassClient;
  now: Date;
}) {
  const body = {
    externalUserId: input.target.externalUserId,
    editionId: input.target.editionId,
    category: input.target.category,
    sourceVersion: input.target.sourceVersion,
  };
  let sentVersion = input.target.sourceVersion;
  let outcome = await input.client.activate(
    body,
    activateIdempotencyKey(input.target.id, input.target.sourceVersion, 0),
  );
  let classification = classifyActivateOutcome({ outcome, now: input.now, attemptCount: 0 });
  if (classification.kind === "retry" && classification.immediate) {
    const refreshed = await prisma.passSyncTarget.findUnique({ where: { id: input.target.id } });
    if (!canRetryActivate(refreshed)) {
      await prisma.passSyncTarget.updateMany({
        where: { id: input.target.id },
        data: { leaseUntil: null, leaseOwner: null },
      });
      return classification;
    }
    const version = refreshed!.sourceVersion;
    sentVersion = version;
    outcome = await input.client.activate(
      { ...body, sourceVersion: version },
      activateIdempotencyKey(input.target.id, version, 1),
    );
    classification = classifyActivateOutcome({ outcome, now: input.now, attemptCount: 1 });
  }
  await persistActivateOutcome({
    targetId: input.target.id,
    classification,
    now: input.now,
    sentVersion,
  });
  return classification;
}

export type ActivationRetryResult = {
  processed: number;
  sent: number;
  skipped: number;
};

export async function retryFailedOnDemandActivations(input?: {
  budgetMs?: number;
  client?: LcsPassClient;
  source?: string;
}): Promise<ActivationRetryResult> {
  if (!lcsPassOnDemandEnabled() || !lcsPassSyncEnabled() || !outboundReady() || !lcsPassS2sReadEnabled()) {
    return { processed: 0, sent: 0, skipped: 0 };
  }
  const budgetMs = input?.budgetMs ?? LCS_PASS_AFTER_BUDGET_MS;
  const started = Date.now();
  const owner = `${input?.source ?? "activate-retry"}:${randomBytes(6).toString("hex")}`;
  const client = input?.client ?? createLcsPassClient();
  let processed = 0;
  let sent = 0;
  let skipped = 0;

  while (Date.now() - started < budgetMs) {
    const batch = await acquireActivationRetryTargets({ limit: 1, owner });
    if (batch.length === 0) break;
    const target = batch[0]!;
    processed += 1;
    if (!isRetryableActivateErrorCode(target.lastErrorCode)) {
      await releaseLease(target.id, owner);
      skipped += 1;
      continue;
    }
    const classification = await sendActivateForTarget({ target, client, now: new Date() });
    if (classification.kind === "success") sent += 1;
    else skipped += 1;
  }

  return { processed, sent, skipped };
}
