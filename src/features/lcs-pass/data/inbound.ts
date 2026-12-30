import { Prisma as PrismaNs } from "@generated/client";
import { prisma } from "@/shared/lib/prisma";
import { lcsPassOnDemandEnabled, lcsPassS2sReadEnabled, lcsPassSyncEnabled } from "../config";
import { LCS_PASS_SEARCH_BUDGET_MS, LCS_PASS_SEARCH_DEFAULT_LIMIT, LCS_PASS_SEARCH_MAX_LIMIT } from "../config";
import type { AuthorizedPassSnapshot, EligibleMember, PassCategory, PassDesiredStatus, QueuedSyncPayload } from "../domain/types";
import { buildDisplayName } from "../domain/displayName";
import { fingerprintOf } from "../domain/fingerprint";
import { loadRegistrationWorkspace, type PlayerWorkspace } from "@/features/registrations/data/workspace";
import { applyWorkspaceToTarget, editionLabelOf, isEditionPassReady, payloadFromWorkspace, projectWorkspaceDesired } from "./project";
import { outboundReady } from "./client";
import { findTarget, keepSnapshotQueued, UpsertVersionConflict, UPSERT_RETRY_LIMIT } from "./targets";
import { nextSourceVersion } from "./sequence";
import { writeAuditLog } from "@/shared/lib/audit";

export type SnapshotResult =
  | { ok: true; body: AuthorizedPassSnapshot }
  | { ok: false; status: number; code: string };

function parseCategory(value: string | null): PassCategory | null {
  if (value === "PLAYER" || value === "STAFF") return value;
  return null;
}

async function ensurePositiveVersion(targetId: string, current: number) {
  if (current >= 1) return current;
  const next = await nextSourceVersion();
  await prisma.passSyncTarget.update({
    where: { id: targetId },
    data: { sourceVersion: next, versionedAt: new Date(), dirtyAt: new Date(), nextAttemptAt: new Date() },
  });
  return next;
}

export async function getPassSnapshot(input: {
  externalUserId: string | null;
  editionId: string | null;
  category: string | null;
}): Promise<SnapshotResult> {
  if (!lcsPassS2sReadEnabled()) return { ok: false, status: 503, code: "SNAPSHOT_DISABLED" };
  const category = parseCategory(input.category);
  if (!input.externalUserId || !input.editionId || !category) {
    return { ok: false, status: 400, code: "INVALID_PAYLOAD" };
  }

  const edition = await prisma.edition.findUnique({
    where: { id: input.editionId },
    select: { id: true, endsAt: true, passSyncStartedAt: true },
  });
  if (!edition || !edition.passSyncStartedAt) return { ok: false, status: 404, code: "SNAPSHOT_NOT_ELIGIBLE" };
  if (!edition.endsAt) return { ok: false, status: 409, code: "EDITION_ENDS_AT_MISSING" };

  const registration = await prisma.registration.findFirst({
    where: {
      editionId: input.editionId,
      category,
      playerProfile: { userId: input.externalUserId },
    },
    select: { id: true },
  });
  if (!registration) return { ok: false, status: 404, code: "SNAPSHOT_NOT_ELIGIBLE" };

  const workspace = await loadRegistrationWorkspace(registration.id);
  if (!workspace) return { ok: false, status: 404, code: "SNAPSHOT_NOT_ELIGIBLE" };
  if (!isEditionPassReady(workspace.registration)) {
    return workspace.registration.endsAt
      ? { ok: false, status: 404, code: "SNAPSHOT_NOT_ELIGIBLE" }
      : { ok: false, status: 409, code: "EDITION_ENDS_AT_MISSING" };
  }

  if (lcsPassOnDemandEnabled()) {
    return getOnDemandSnapshot({
      externalUserId: input.externalUserId,
      editionId: input.editionId,
      category,
      registrationId: registration.id,
      workspace,
    });
  }

  const target = await applyWorkspaceToTarget({ workspace });
  if (!target || target.desiredStatus !== "ACTIVE" || target.blockedReason) {
    return { ok: false, status: 404, code: "SNAPSHOT_NOT_ELIGIBLE" };
  }
  await keepSnapshotQueued(target.id);
  const payload = payloadFromWorkspace(workspace) ?? findQueued(target.queuedPayload);
  if (!payload) return { ok: false, status: 404, code: "SNAPSHOT_NOT_ELIGIBLE" };

  await writeAuditLog({
    actorKind: "SYSTEM",
    action: "LCS_PASS_SNAPSHOT",
    entityType: "PassSyncTarget",
    entityId: target.id,
    metadata: { editionId: input.editionId, category },
  }).catch(() => undefined);

  const refreshed = await findTarget({
    externalUserId: input.externalUserId,
    editionId: input.editionId,
    category,
  });
  const sourceVersion = await ensurePositiveVersion((refreshed ?? target).id, (refreshed ?? target).sourceVersion);
  return {
    ok: true,
    body: {
      externalUserId: input.externalUserId,
      editionId: input.editionId,
      category,
      displayName: payload.displayName,
      teamName: payload.teamName,
      schoolName: payload.schoolName,
      editionLabel: payload.editionLabel,
      editionEndsAt: payload.editionEndsAt,
      sourceUpdatedAt: (refreshed ?? target).versionedAt.toISOString(),
      eligibility: "APPROVED",
      userLifecycle: "ACTIVE",
      eslMemberId: payload.eslMemberId,
      sourceRegistrationId: payload.sourceRegistrationId,
      sourceVersion,
    },
  };
}

function isUniqueConflict(error: unknown) {
  return error instanceof PrismaNs.PrismaClientKnownRequestError && error.code === "P2002";
}

async function persistOnDemandSnapshotRow(input: {
  key: { externalUserId: string; editionId: string; category: PassCategory };
  existing: Awaited<ReturnType<typeof findTarget>>;
  payload: QueuedSyncPayload;
  desiredStatus: PassDesiredStatus;
  now: Date;
}) {
  const { key, existing, payload, desiredStatus, now } = input;
  const fingerprint = fingerprintOf({ desiredStatus, payload, blockedReason: null });
  let sourceVersion = existing?.sourceVersion ?? 0;
  let versionedAt = existing?.versionedAt ?? now;
  if (!existing || existing.sourceVersion < 1 || existing.fingerprint !== fingerprint) {
    sourceVersion = await nextSourceVersion();
    versionedAt = now;
  }
  const firstAttemptAt = existing?.firstAttemptAt ?? now;
  const activationRequestedAt = existing?.activationRequestedAt ?? now;

  if (!existing) {
    try {
      return await prisma.passSyncTarget.create({
        data: {
          ...key,
          desiredStatus,
          fingerprint,
          sourceVersion,
          versionedAt,
          queuedPayload: payload as object,
          onDemand: true,
          activationRequestedAt,
          activationSource: "LCS_PASS_SNAPSHOT",
          firstAttemptAt,
          dirtyAt: null,
          lastErrorCode: null,
        },
      });
    } catch (error) {
      if (isUniqueConflict(error)) throw new UpsertVersionConflict();
      throw error;
    }
  }

  const result = await prisma.passSyncTarget.updateMany({
    where: { id: existing.id, sourceVersion: existing.sourceVersion },
    data: {
      fingerprint,
      sourceVersion,
      versionedAt,
      queuedPayload: payload as object,
      desiredStatus,
      onDemand: true,
      activationRequestedAt,
      activationSource: existing.activationSource ?? "LCS_PASS_SNAPSHOT",
      firstAttemptAt,
    },
  });
  if (result.count === 0) throw new UpsertVersionConflict();
  return prisma.passSyncTarget.findUnique({ where: { id: existing.id } });
}

async function getOnDemandSnapshot(input: {
  externalUserId: string;
  editionId: string;
  category: PassCategory;
  registrationId: string;
  workspace: PlayerWorkspace;
}): Promise<SnapshotResult> {
  if (!lcsPassSyncEnabled() || !outboundReady()) {
    return { ok: false, status: 503, code: "SNAPSHOT_DISABLED" };
  }
  if (input.workspace.user.lifecycleStatus !== "ACTIVE") {
    return { ok: false, status: 404, code: "SNAPSHOT_NOT_ELIGIBLE" };
  }
  if (input.workspace.registration.status !== "APPROVED") {
    return { ok: false, status: 404, code: "SNAPSHOT_NOT_ELIGIBLE" };
  }
  const now = new Date();
  const endsAt = input.workspace.registration.endsAt;
  if (endsAt && now.getTime() > endsAt.getTime()) {
    return { ok: false, status: 404, code: "SNAPSHOT_NOT_ELIGIBLE" };
  }
  const payload = payloadFromWorkspace(input.workspace);
  if (!payload) return { ok: false, status: 404, code: "SNAPSHOT_NOT_ELIGIBLE" };

  const key = {
    externalUserId: input.externalUserId,
    editionId: input.editionId,
    category: input.category,
  };

  for (let attempt = 0; attempt < UPSERT_RETRY_LIMIT; attempt++) {
    const existing = await findTarget(key);
    if (existing?.blockedReason) {
      if (existing.blockedReason === "AUTH") {
        return { ok: false, status: 503, code: "SNAPSHOT_DISABLED" };
      }
      return { ok: false, status: 404, code: "SNAPSHOT_NOT_ELIGIBLE" };
    }

    const computed = projectWorkspaceDesired({
      workspace: input.workspace,
      firstAttemptAt: existing?.firstAttemptAt ?? now,
      activationRequestedAt: existing?.activationRequestedAt ?? now,
      lastSentPassId: existing?.lastSentPassId ?? null,
      previousStatus: existing?.lastSentStatus ?? existing?.desiredStatus ?? null,
      now,
    });
    if (computed.desiredStatus !== "ACTIVE" || computed.blockedReason != null) {
      return { ok: false, status: 404, code: "SNAPSHOT_NOT_ELIGIBLE" };
    }

    try {
      const row = await persistOnDemandSnapshotRow({
        key,
        existing,
        payload,
        desiredStatus: computed.desiredStatus,
        now,
      });
      if (!row) return { ok: false, status: 404, code: "SNAPSHOT_NOT_ELIGIBLE" };

      await writeAuditLog({
        actorKind: "SYSTEM",
        action: "LCS_PASS_SNAPSHOT",
        entityType: "PassSyncTarget",
        entityId: row.id,
        metadata: { editionId: input.editionId, category: input.category },
      }).catch(() => undefined);

      return {
        ok: true,
        body: {
          externalUserId: input.externalUserId,
          editionId: input.editionId,
          category: input.category,
          displayName: payload.displayName,
          teamName: payload.teamName,
          schoolName: payload.schoolName,
          editionLabel: payload.editionLabel,
          editionEndsAt: payload.editionEndsAt,
          sourceUpdatedAt: row.versionedAt.toISOString(),
          eligibility: "APPROVED",
          userLifecycle: "ACTIVE",
          eslMemberId: payload.eslMemberId,
          sourceRegistrationId: payload.sourceRegistrationId,
          sourceVersion: row.sourceVersion,
        },
      };
    } catch (error) {
      if (!(error instanceof UpsertVersionConflict)) throw error;
      if (attempt === UPSERT_RETRY_LIMIT - 1) {
        return { ok: false, status: 404, code: "SNAPSHOT_NOT_ELIGIBLE" };
      }
    }
  }

  return { ok: false, status: 404, code: "SNAPSHOT_NOT_ELIGIBLE" };
}

function findQueued(value: unknown) {
  if (!value || typeof value !== "object") return null;
  return value as {
    displayName: string;
    teamName: string;
    schoolName: string;
    editionLabel: string;
    editionEndsAt: string;
    eslMemberId?: string;
    sourceRegistrationId?: string;
  };
}

function decodeCursor(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as { id?: string };
    return parsed.id ?? null;
  } catch {
    return null;
  }
}

function encodeCursor(id: string) {
  return Buffer.from(JSON.stringify({ id }), "utf8").toString("base64url");
}

export async function searchEligibleMembers(input: {
  editionId: string | null;
  category: string | null;
  q: string | null;
  externalUserId: string | null;
  eslMemberId: string | null;
  limit: string | null;
  cursor: string | null;
}): Promise<{ ok: true; members: EligibleMember[]; nextCursor: string | null } | SnapshotResult> {
  if (!lcsPassS2sReadEnabled()) return { ok: false, status: 503, code: "SNAPSHOT_DISABLED" };
  const category = parseCategory(input.category);
  if (!input.editionId || !category) return { ok: false, status: 400, code: "INVALID_PAYLOAD" };

  const edition = await prisma.edition.findUnique({
    where: { id: input.editionId },
    select: { id: true, endsAt: true, passSyncStartedAt: true, name: true, year: true },
  });
  if (!edition || !edition.passSyncStartedAt) return { ok: false, status: 404, code: "SNAPSHOT_NOT_ELIGIBLE" };
  if (!edition.endsAt) return { ok: false, status: 409, code: "EDITION_ENDS_AT_MISSING" };

  const take = Math.min(
    LCS_PASS_SEARCH_MAX_LIMIT,
    Math.max(1, Number.parseInt(input.limit ?? "", 10) || LCS_PASS_SEARCH_DEFAULT_LIMIT),
  );
  let afterId = decodeCursor(input.cursor);
  const q = input.q?.trim();
  const started = Date.now();
  const members: EligibleMember[] = [];
  let lastExaminedId: string | null = null;
  let exhausted = false;

  while (members.length < take && Date.now() - started < LCS_PASS_SEARCH_BUDGET_MS) {
    const remaining = take - members.length;
    const rows = await prisma.registration.findMany({
      where: {
        editionId: input.editionId,
        category,
        status: "APPROVED",
        playerProfile: {
          user: {
            lifecycleStatus: "ACTIVE",
            ...(input.externalUserId ? { id: input.externalUserId } : {}),
          },
          ...(input.eslMemberId ? { id: input.eslMemberId } : {}),
          ...(q
            ? {
                OR: [
                  { firstName: { contains: q, mode: "insensitive" } },
                  { user: { id: { contains: q, mode: "insensitive" } } },
                ],
              }
            : {}),
        },
        ...(afterId ? { id: { gt: afterId } } : {}),
      },
      orderBy: { id: "asc" },
      take: remaining + 1,
      select: {
        id: true,
        category: true,
        editionId: true,
        playerProfile: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            userId: true,
          },
        },
        team: { select: { name: true, school: { select: { name: true } } } },
      },
    });
    if (rows.length === 0) {
      exhausted = true;
      break;
    }
    const hasMore = rows.length > remaining;
    const batch = rows.slice(0, remaining);
    for (const row of batch) {
      lastExaminedId = row.id;
      const displayName = buildDisplayName(row.playerProfile.firstName, row.playerProfile.lastName);
      if (!displayName) continue;
      const target = await findTarget({
        externalUserId: row.playerProfile.userId,
        editionId: row.editionId,
        category,
      });
      if (target?.blockedReason) continue;
      if (target && target.desiredStatus !== "ACTIVE" && target.desiredStatus !== "NONE") continue;
      const sourceVersion = target && target.sourceVersion >= 1 ? target.sourceVersion : undefined;
      members.push({
        externalUserId: row.playerProfile.userId,
        eslMemberId: row.playerProfile.id,
        sourceRegistrationId: row.id,
        displayName,
        teamName: row.team.name,
        schoolName: row.team.school.name,
        editionId: row.editionId,
        editionLabel: editionLabelOf(edition.name, edition.year),
        editionEndsAt: edition.endsAt.toISOString(),
        category,
        eligibility: "APPROVED",
        userLifecycle: "ACTIVE",
        sourceUpdatedAt: (target?.versionedAt ?? new Date()).toISOString(),
        sourceVersion: sourceVersion ?? 1,
      });
      if (members.length >= take) break;
    }
    afterId = lastExaminedId;
    if (members.length >= take) {
      const examinedAllBatch = lastExaminedId === batch[batch.length - 1]?.id;
      exhausted = examinedAllBatch && !hasMore;
      break;
    }
    if (!hasMore) {
      exhausted = true;
      break;
    }
  }

  await writeAuditLog({
    actorKind: "SYSTEM",
    action: "LCS_PASS_SEARCH",
    entityType: "Edition",
    entityId: input.editionId,
    metadata: { category, limit: take, resultCount: members.length },
  }).catch(() => undefined);

  const nextCursor = exhausted
    ? null
    : lastExaminedId
      ? encodeCursor(lastExaminedId)
      : input.cursor;
  return { ok: true, members, nextCursor };
}
