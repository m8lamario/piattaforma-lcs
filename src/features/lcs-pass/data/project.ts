import { prisma } from "@/shared/lib/prisma";
import { loadRegistrationWorkspace, type PlayerWorkspace } from "@/features/registrations/data/workspace";
import { buildDisplayName } from "../domain/displayName";
import { computeDesiredStatus, keepRevokedOverSuspended, shouldHoldDemotion } from "../domain/desiredStatus";
import { lcsPassOnDemandEnabled } from "../config";
import type { PassCanonicalKey, PassCategory, PassDesiredStatus, PassSyncTargetState, QueuedSyncPayload } from "../domain/types";
import {
  findTarget,
  toState,
  upsertTargetState,
  UpsertVersionConflict,
  UPSERT_RETRY_LIMIT,
} from "./targets";

export function editionLabelOf(name: string, year: number) {
  return `${name} ${year}`.trim();
}

export function payloadFromWorkspace(workspace: PlayerWorkspace): QueuedSyncPayload | null {
  const displayName = buildDisplayName(workspace.profile.firstName, workspace.profile.lastName);
  if (!displayName || !workspace.registration.endsAt) return null;
  return {
    displayName,
    teamName: workspace.registration.teamName,
    schoolName: workspace.registration.schoolName,
    editionLabel: editionLabelOf(workspace.registration.editionName, workspace.registration.editionYear),
    editionEndsAt: workspace.registration.endsAt.toISOString(),
    sourceRegistrationId: workspace.registration.id,
    eslMemberId: workspace.profile.id,
    eligibility: "APPROVED",
    userLifecycle: "ACTIVE",
  };
}

export function projectWorkspaceDesired(input: {
  workspace: PlayerWorkspace;
  firstAttemptAt: Date | null;
  lastSentStatus?: PassDesiredStatus | null;
  lastSentPassId?: string | null;
  activationRequestedAt?: Date | null;
  previousStatus: PassDesiredStatus | null;
  now?: Date;
}) {
  const workspace = input.workspace;
  const now = input.now ?? new Date();
  const displayName = buildDisplayName(workspace.profile.firstName, workspace.profile.lastName);
  const computed = computeDesiredStatus({
    editionStarted: Boolean(workspace.registration.passSyncStartedAt),
    endsAt: workspace.registration.endsAt,
    now,
    userLifecycle: workspace.user.lifecycleStatus,
    registrationPresent: true,
    storedStatus: workspace.registration.status,
    projectedStatus: workspace.projectedStatus,
    majorityReviewPending: workspace.majorityState === "majority_review_pending",
    displayNameMaskable: Boolean(displayName),
    firstAttemptAt: input.firstAttemptAt,
    lastSentPassId: input.lastSentPassId ?? null,
    activationRequestedAt: input.activationRequestedAt ?? null,
    onDemandEnabled: lcsPassOnDemandEnabled(),
  });
  return {
    ...computed,
    desiredStatus: keepRevokedOverSuspended(input.previousStatus, computed.desiredStatus),
    payload: computed.freezeDisplayName ? null : payloadFromWorkspace(workspace),
    displayName,
    holdDemotion: shouldHoldDemotion({
      storedStatus: workspace.registration.status,
      projectedStatus: workspace.projectedStatus,
      majorityReviewPending: workspace.majorityState === "majority_review_pending",
      userLifecycle: workspace.user.lifecycleStatus,
      registrationPresent: true,
      endsAt: workspace.registration.endsAt,
      now,
      firstAttemptAt: input.firstAttemptAt,
      lastSentStatus: input.lastSentStatus ?? null,
      lastSentPassId: input.lastSentPassId ?? null,
      activationRequestedAt: input.activationRequestedAt ?? null,
    }),
  };
}

async function applyWorkspaceOnce(workspace: PlayerWorkspace, now?: Date) {
  const key = {
    externalUserId: workspace.user.id,
    editionId: workspace.registration.editionId,
    category: workspace.registration.category,
  };
  const existing = await findTarget(key);
  const computed = projectWorkspaceDesired({
    workspace,
    firstAttemptAt: existing?.firstAttemptAt ?? null,
    lastSentStatus: existing?.lastSentStatus ?? null,
    lastSentPassId: existing?.lastSentPassId ?? null,
    activationRequestedAt: existing?.activationRequestedAt ?? null,
    previousStatus: existing?.lastSentStatus ?? existing?.desiredStatus ?? null,
    now,
  });
  if (computed.skipBecauseNotStarted) return null;
  if (computed.leaveUnchanged && existing) return existing;
  if (computed.leaveUnchanged && !existing && computed.desiredStatus === "NONE") return null;
  const payload = computed.freezeDisplayName
    ? existing?.queuedPayload ?? payloadFromWorkspace(workspace)
    : payloadFromWorkspace(workspace);
  return upsertTargetState({
    key,
    desiredStatus: computed.desiredStatus,
    payload,
    blockedReason: computed.blockedReason,
    freezeDisplayName: computed.freezeDisplayName,
    holdDemotion: computed.holdDemotion,
    now,
  });
}

export async function applyWorkspaceToTarget(input: { workspace: PlayerWorkspace; now?: Date }) {
  let workspace = input.workspace;
  const keyOf = (row: PlayerWorkspace) => ({
    externalUserId: row.user.id,
    editionId: row.registration.editionId,
    category: row.registration.category,
  });
  for (let attempt = 0; attempt < UPSERT_RETRY_LIMIT; attempt++) {
    try {
      return await applyWorkspaceOnce(workspace, input.now);
    } catch (error) {
      if (!(error instanceof UpsertVersionConflict)) throw error;
      if (attempt === UPSERT_RETRY_LIMIT - 1) return findTarget(keyOf(workspace));
      const reloaded = await loadRegistrationWorkspace(workspace.registration.id);
      if (!reloaded) return findTarget(keyOf(workspace));
      workspace = reloaded;
    }
  }
  return findTarget(keyOf(workspace));
}

export async function applyRegistrationId(registrationId: string) {
  const row = await prisma.registration.findUnique({
    where: { id: registrationId },
    select: { edition: { select: { passSyncStartedAt: true } } },
  });
  if (!row?.edition.passSyncStartedAt) return null;
  const workspace = await loadRegistrationWorkspace(registrationId);
  if (!workspace) return null;
  return applyWorkspaceToTarget({ workspace });
}

export function projectOrphanDesired(input: {
  userLifecycle: "ACTIVE" | "DELETED" | "ANONYMIZED";
  editionStarted: boolean;
  endsAt: Date | null;
  firstAttemptAt: Date | null;
  lastSentPassId?: string | null;
  activationRequestedAt?: Date | null;
  previousStatus: PassDesiredStatus | null;
  now?: Date;
}) {
  const computed = computeDesiredStatus({
    editionStarted: input.editionStarted,
    endsAt: input.endsAt,
    now: input.now ?? new Date(),
    userLifecycle: input.userLifecycle,
    registrationPresent: false,
    storedStatus: null,
    projectedStatus: null,
    majorityReviewPending: false,
    displayNameMaskable: true,
    firstAttemptAt: input.firstAttemptAt,
    lastSentPassId: input.lastSentPassId ?? null,
    activationRequestedAt: input.activationRequestedAt ?? null,
  });
  return {
    ...computed,
    desiredStatus: keepRevokedOverSuspended(input.previousStatus, computed.desiredStatus),
  };
}

async function applyOrphanOnce(input: {
  key: PassCanonicalKey;
  userLifecycle: "ACTIVE" | "DELETED" | "ANONYMIZED";
  editionStarted: boolean;
  endsAt: Date | null;
  now?: Date;
}) {
  const existing = await findTarget(input.key);
  const computed = projectOrphanDesired({
    userLifecycle: input.userLifecycle,
    editionStarted: input.editionStarted,
    endsAt: input.endsAt,
    firstAttemptAt: existing?.firstAttemptAt ?? null,
    lastSentPassId: existing?.lastSentPassId ?? null,
    activationRequestedAt: existing?.activationRequestedAt ?? null,
    previousStatus: existing?.lastSentStatus ?? existing?.desiredStatus ?? null,
    now: input.now,
  });
  if (computed.skipBecauseNotStarted) return null;
  if (computed.leaveUnchanged && existing) return existing;
  return upsertTargetState({
    key: input.key,
    desiredStatus: computed.desiredStatus,
    payload: existing?.queuedPayload ?? null,
    blockedReason: computed.blockedReason,
    freezeDisplayName: true,
    now: input.now,
  });
}

export async function applyOrphanTarget(input: {
  key: PassCanonicalKey;
  userLifecycle: "ACTIVE" | "DELETED" | "ANONYMIZED";
  editionStarted: boolean;
  endsAt: Date | null;
  now?: Date;
}) {
  let userLifecycle = input.userLifecycle;
  for (let attempt = 0; attempt < UPSERT_RETRY_LIMIT; attempt++) {
    try {
      return await applyOrphanOnce({ ...input, userLifecycle });
    } catch (error) {
      if (!(error instanceof UpsertVersionConflict)) throw error;
      if (attempt === UPSERT_RETRY_LIMIT - 1) return findTarget(input.key);
      userLifecycle = await userLifecycleOf(input.key.externalUserId);
    }
  }
  return findTarget(input.key);
}

export async function userLifecycleOf(userId: string): Promise<"ACTIVE" | "DELETED" | "ANONYMIZED"> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { lifecycleStatus: true } });
  if (!user) return "DELETED";
  if (user.lifecycleStatus === "DELETED" || user.lifecycleStatus === "ANONYMIZED") return user.lifecycleStatus;
  return "ACTIVE";
}

export async function recalcTargetFromDb(target: PassSyncTargetState) {
  const registration = await prisma.registration.findFirst({
    where: {
      editionId: target.editionId,
      category: target.category,
      playerProfile: { userId: target.externalUserId },
    },
    select: { id: true },
  });
  if (registration) {
    return applyRegistrationId(registration.id);
  }
  const edition = await loadStartedEdition(target.editionId);
  return applyOrphanTarget({
    key: {
      externalUserId: target.externalUserId,
      editionId: target.editionId,
      category: target.category,
    },
    userLifecycle: await userLifecycleOf(target.externalUserId),
    editionStarted: Boolean(edition?.passSyncStartedAt),
    endsAt: edition?.endsAt ?? null,
  });
}

export async function loadTargetState(id: string) {
  const row = await prisma.passSyncTarget.findUnique({ where: { id } });
  return row ? toState(row) : null;
}

export async function loadStartedEdition(editionId: string) {
  return prisma.edition.findUnique({
    where: { id: editionId },
    select: {
      id: true,
      name: true,
      year: true,
      endsAt: true,
      passSyncStartedAt: true,
      startsAt: true,
      registrationClosesAt: true,
      competition: { select: { name: true } },
    },
  });
}

export function isEditionPassReady(edition: { passSyncStartedAt: Date | null; endsAt: Date | null }) {
  return Boolean(edition.passSyncStartedAt && edition.endsAt);
}

export async function listStartedEditionIds() {
  const rows = await prisma.edition.findMany({
    where: { passSyncStartedAt: { not: null }, endsAt: { not: null } },
    select: { id: true },
  });
  return rows.map((row) => row.id);
}

export function categoryOf(value: string): PassCategory {
  return value === "STAFF" ? "STAFF" : "PLAYER";
}
