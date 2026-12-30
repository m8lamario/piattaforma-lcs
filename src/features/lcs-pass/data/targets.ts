import type { PassSyncDesiredStatus, Prisma } from "@generated/client";
import { Prisma as PrismaNs } from "@generated/client";
import { prisma } from "@/shared/lib/prisma";
import { fingerprintOf, assignVersionIfChanged } from "../domain/fingerprint";
import { hasPassAttempt, isDemotion, keepRevokedOverSuspended } from "../domain/desiredStatus";
import {
  isProtectedBlock,
  type PassCanonicalKey,
  type PassCategory,
  type PassDesiredStatus,
  type PassSyncTargetState,
  type QueuedSyncPayload,
} from "../domain/types";
import { nextSourceVersion } from "./sequence";

export const UPSERT_RETRY_LIMIT = 3;

export class UpsertVersionConflict extends Error {
  constructor() {
    super("UPSERT_VERSION_CONFLICT");
    this.name = "UpsertVersionConflict";
  }
}

function isUniqueConflict(error: unknown) {
  return error instanceof PrismaNs.PrismaClientKnownRequestError && error.code === "P2002";
}

export async function retryVersionedUpsert<T>(
  key: PassCanonicalKey,
  work: () => Promise<T>,
): Promise<T | Awaited<ReturnType<typeof findTarget>>> {
  for (let attempt = 0; attempt < UPSERT_RETRY_LIMIT; attempt++) {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof UpsertVersionConflict)) throw error;
      if (attempt === UPSERT_RETRY_LIMIT - 1) return findTarget(key);
    }
  }
  return findTarget(key);
}

function asPayload(value: Prisma.JsonValue | null): QueuedSyncPayload | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.displayName !== "string" || typeof row.teamName !== "string") return null;
  return row as unknown as QueuedSyncPayload;
}

export function toState(row: {
  id: string;
  externalUserId: string;
  editionId: string;
  category: PassCategory;
  desiredStatus: PassDesiredStatus;
  fingerprint: string;
  sourceVersion: number;
  versionedAt: Date;
  queuedPayload: Prisma.JsonValue | null;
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
  pendingDesiredStatus?: PassDesiredStatus | null;
  pendingAt?: Date | null;
}): PassSyncTargetState {
  return {
    ...row,
    queuedPayload: asPayload(row.queuedPayload),
    pendingDesiredStatus: row.pendingDesiredStatus ?? null,
    pendingAt: row.pendingAt ?? null,
  };
}

export async function findTarget(key: PassCanonicalKey) {
  const row = await prisma.passSyncTarget.findUnique({
    where: {
      externalUserId_editionId_category: key,
    },
  });
  return row ? toState(row) : null;
}

function alreadySentMatching(existing: PassSyncTargetState, fingerprint: string, desiredStatus: PassDesiredStatus) {
  return (
    existing.fingerprint === fingerprint &&
    existing.desiredStatus === desiredStatus &&
    existing.lastSentVersion === existing.sourceVersion &&
    existing.lastSentStatus === desiredStatus &&
    (desiredStatus !== "ACTIVE" || Boolean(existing.lastSentPassId))
  );
}

async function loadTargetRow(id: string) {
  return prisma.passSyncTarget.findUnique({ where: { id } });
}

async function persistExisting(input: {
  id: string;
  sourceVersion: number;
  data: Prisma.PassSyncTargetUpdateManyMutationInput;
}) {
  const result = await prisma.passSyncTarget.updateMany({
    where: { id: input.id, sourceVersion: input.sourceVersion },
    data: input.data,
  });
  if (result.count === 0) throw new UpsertVersionConflict();
  return loadTargetRow(input.id);
}

export async function upsertTargetState(input: {
  key: PassCanonicalKey;
  desiredStatus: PassDesiredStatus;
  payload: QueuedSyncPayload | null;
  blockedReason: string | null;
  freezeDisplayName: boolean;
  holdDemotion?: boolean;
  applyPending?: boolean;
  clearProtectedBlock?: boolean;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const existing = await findTarget(input.key);
  const payload = input.freezeDisplayName ? (existing?.queuedPayload ?? input.payload) : input.payload;
  const desiredStatus = keepRevokedOverSuspended(
    existing?.lastSentStatus ?? existing?.desiredStatus ?? null,
    input.desiredStatus,
  );
  const from = existing?.lastSentStatus ?? existing?.desiredStatus ?? null;
  const holdDemotion =
    Boolean(input.holdDemotion) && !input.applyPending && isDemotion(from, desiredStatus);

  if (holdDemotion) {
    if (!existing) return null;
    if (existing.pendingDesiredStatus === desiredStatus && existing.pendingAt) {
      return loadTargetRow(existing.id);
    }
    return persistExisting({
      id: existing.id,
      sourceVersion: existing.sourceVersion,
      data: {
        pendingDesiredStatus: desiredStatus as PassSyncDesiredStatus,
        pendingAt: now,
      },
    });
  }

  const nextBlocked =
    existing && isProtectedBlock(existing.blockedReason) && !input.clearProtectedBlock
      ? existing.blockedReason
      : input.blockedReason;

  const fingerprint = fingerprintOf({
    desiredStatus,
    payload,
    blockedReason: nextBlocked,
  });
  const versioned = assignVersionIfChanged({
    previousFingerprint: existing?.fingerprint ?? "",
    previousVersion: existing?.sourceVersion ?? 0,
    previousVersionedAt: existing?.versionedAt ?? now,
    previousPayload: existing?.queuedPayload ?? null,
    nextFingerprint: fingerprint,
    nextPayload: payload,
    nextVersion: existing && fingerprint === existing.fingerprint ? existing.sourceVersion : await nextSourceVersion(),
    now,
  });

  const unchanged =
    existing && !versioned.bumped && existing.desiredStatus === desiredStatus && existing.blockedReason === nextBlocked;

  if (existing && unchanged && alreadySentMatching(existing, fingerprint, desiredStatus) && !existing.pendingDesiredStatus) {
    return loadTargetRow(existing.id);
  }

  const queuedPayload =
    versioned.payload === null ? PrismaNs.DbNull : (versioned.payload as Prisma.InputJsonValue);
  const dirty =
    existing && alreadySentMatching(existing, fingerprint, desiredStatus) && !versioned.bumped
      ? existing.dirtyAt
      : now;

  const data = {
    desiredStatus: desiredStatus as PassSyncDesiredStatus,
    fingerprint: versioned.fingerprint,
    sourceVersion: versioned.sourceVersion,
    versionedAt: versioned.versionedAt,
    queuedPayload,
    blockedReason: nextBlocked,
    pendingDesiredStatus: null,
    pendingAt: null,
    dirtyAt: dirty,
    nextAttemptAt: dirty ?? now,
  };

  if (!existing) {
    try {
      return await prisma.passSyncTarget.create({
        data: {
          externalUserId: input.key.externalUserId,
          editionId: input.key.editionId,
          category: input.key.category,
          ...data,
        },
      });
    } catch (error) {
      if (isUniqueConflict(error)) throw new UpsertVersionConflict();
      throw error;
    }
  }

  return persistExisting({
    id: existing.id,
    sourceVersion: existing.sourceVersion,
    data,
  });
}

export async function markFirstAttempt(targetId: string, at = new Date()) {
  await prisma.passSyncTarget.updateMany({
    where: { id: targetId, firstAttemptAt: null },
    data: { firstAttemptAt: at },
  });
}

export async function keepSnapshotQueued(targetId: string, at = new Date()) {
  await markFirstAttempt(targetId, at);
  await prisma.passSyncTarget.updateMany({
    where: { id: targetId },
    data: { dirtyAt: at, nextAttemptAt: at },
  });
}

export async function markKeysRevoked(keys: PassCanonicalKey[]) {
  for (const key of keys) {
    await retryVersionedUpsert(key, () =>
      upsertTargetState({
        key,
        desiredStatus: "REVOKED",
        payload: null,
        blockedReason: null,
        freezeDisplayName: true,
      }),
    );
  }
}

export async function markUserErased(externalUserId: string) {
  const rows = await prisma.passSyncTarget.findMany({
    where: { externalUserId },
    select: {
      id: true,
      editionId: true,
      category: true,
      firstAttemptAt: true,
      activationRequestedAt: true,
      lastSentPassId: true,
    },
  });
  for (const row of rows) {
    const key = { externalUserId, editionId: row.editionId, category: row.category };
    await retryVersionedUpsert(key, async () => {
      const latest = (await findTarget(key)) ?? row;
      return upsertTargetState({
        key,
        desiredStatus: hasPassAttempt(latest) ? "ERASED" : "NONE",
        payload: null,
        blockedReason: null,
        freezeDisplayName: true,
      });
    });
  }
  return rows;
}

export async function markEditionTargetsDirty(editionId: string) {
  const now = new Date();
  await prisma.passSyncTarget.updateMany({
    where: { editionId },
    data: { dirtyAt: now, nextAttemptAt: now },
  });
}

export async function markTeamTargetsDirty(teamId: string) {
  const now = new Date();
  const rows = await prisma.registration.findMany({
    where: { teamId },
    select: { editionId: true, category: true, playerProfile: { select: { userId: true } } },
  });
  for (const row of rows) {
    await prisma.passSyncTarget.updateMany({
      where: {
        externalUserId: row.playerProfile.userId,
        editionId: row.editionId,
        category: row.category,
      },
      data: { dirtyAt: now, nextAttemptAt: now },
    });
  }
}

export async function markSchoolTargetsDirty(schoolId: string) {
  const now = new Date();
  const rows = await prisma.registration.findMany({
    where: { team: { schoolId } },
    select: { editionId: true, category: true, playerProfile: { select: { userId: true } } },
  });
  for (const row of rows) {
    await prisma.passSyncTarget.updateMany({
      where: {
        externalUserId: row.playerProfile.userId,
        editionId: row.editionId,
        category: row.category,
      },
      data: { dirtyAt: now, nextAttemptAt: now },
    });
  }
}

export async function clearBlockedReason(input: {
  reason: "AUTH" | "PASS_TOMBSTONED" | "AUTH_OR_TOMBSTONE";
  editionId?: string;
  targetId?: string;
}) {
  const now = new Date();
  const reasons =
    input.reason === "AUTH_OR_TOMBSTONE" ? { in: ["AUTH", "PASS_TOMBSTONED"] } : input.reason;
  await prisma.passSyncTarget.updateMany({
    where: {
      blockedReason: reasons,
      ...(input.editionId ? { editionId: input.editionId } : {}),
      ...(input.targetId ? { id: input.targetId } : {}),
    },
    data: { blockedReason: null, lastErrorCode: null, dirtyAt: now, nextAttemptAt: now },
  });
}

export async function bumpSourceVersion(targetId: string, owner: string, sentVersion: number, now: Date, errorCode: string) {
  const next = await nextSourceVersion();
  const retryAt = new Date(now.getTime() + 15_000);
  const aligned = await prisma.passSyncTarget.updateMany({
    where: { id: targetId, leaseOwner: owner, sourceVersion: sentVersion },
    data: {
      sourceVersion: next,
      versionedAt: now,
      lastErrorCode: errorCode,
      dirtyAt: now,
      nextAttemptAt: retryAt,
      attemptCount: { increment: 1 },
      leaseUntil: null,
      leaseOwner: null,
    },
  });
  if (aligned.count > 0) return;
  await prisma.passSyncTarget.updateMany({
    where: { id: targetId, leaseOwner: owner },
    data: {
      lastErrorCode: errorCode,
      dirtyAt: now,
      nextAttemptAt: retryAt,
      attemptCount: { increment: 1 },
      leaseUntil: null,
      leaseOwner: null,
    },
  });
}
