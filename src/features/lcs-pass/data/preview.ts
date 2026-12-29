import { prisma } from "@/shared/lib/prisma";
import { LCS_PASS_PREVIEW_PAGE_SIZE, lcsPassOnDemandEnabled } from "../config";
import { buildDisplayName } from "../domain/displayName";
import { computeDesiredStatus } from "../domain/desiredStatus";
import { loadRegistrationWorkspace } from "@/features/registrations/data/workspace";
import { loadStartedEdition } from "./project";
import { findTarget } from "./targets";

export type PreviewRow = {
  registrationId: string;
  displayName: string;
  teamName: string;
  schoolName: string;
  category: string;
  desiredStatus: string;
  blockedReason: string | null;
  alreadyQueued: boolean;
};

export type PreviewPage = {
  editionId: string;
  editionName: string;
  endsAt: Date | null;
  passSyncStartedAt: Date | null;
  eligible: number;
  blocked: number;
  queued: number;
  rows: PreviewRow[];
  nextCursor: string | null;
};

export async function previewEditionPass(input: { editionId: string; cursor?: string | null }) {
  const edition = await loadStartedEdition(input.editionId);
  if (!edition) return null;
  const take = LCS_PASS_PREVIEW_PAGE_SIZE;
  const afterId = input.cursor || undefined;
  const registrations = await prisma.registration.findMany({
    where: { editionId: input.editionId, ...(afterId ? { id: { gt: afterId } } : {}) },
    orderBy: { id: "asc" },
    take: take + 1,
    select: { id: true },
  });
  const page = registrations.slice(0, take);
  const workspaces = await Promise.all(page.map((row) => loadRegistrationWorkspace(row.id)));
  const rows: PreviewRow[] = [];
  for (const workspace of workspaces) {
    if (!workspace) continue;
    const displayName = buildDisplayName(workspace.profile.firstName, workspace.profile.lastName);
    const existing = await findTarget({
      externalUserId: workspace.user.id,
      editionId: workspace.registration.editionId,
      category: workspace.registration.category,
    });
    const computed = computeDesiredStatus({
      editionStarted: true,
      endsAt: edition.endsAt,
      now: new Date(),
      userLifecycle: workspace.user.lifecycleStatus,
      registrationPresent: true,
      storedStatus: workspace.registration.status,
      projectedStatus: workspace.projectedStatus,
      majorityReviewPending: workspace.majorityState === "majority_review_pending",
      displayNameMaskable: Boolean(displayName),
      firstAttemptAt: existing?.firstAttemptAt ?? null,
      lastSentPassId: existing?.lastSentPassId ?? null,
      activationRequestedAt: existing?.activationRequestedAt ?? null,
      onDemandEnabled: lcsPassOnDemandEnabled(),
    });
    rows.push({
      registrationId: workspace.registration.id,
      displayName: displayName ?? "—",
      teamName: workspace.registration.teamName,
      schoolName: workspace.registration.schoolName,
      category: workspace.registration.category,
      desiredStatus: computed.leaveUnchanged ? existing?.desiredStatus ?? "NONE" : computed.desiredStatus,
      blockedReason: computed.blockedReason ?? (!edition.endsAt ? "ENDS_AT_MISSING" : null),
      alreadyQueued: Boolean(existing),
    });
  }

  const [eligible, blocked, queued] = await Promise.all([
    prisma.registration.count({
      where: { editionId: input.editionId, status: "APPROVED" },
    }),
    prisma.passSyncTarget.count({ where: { editionId: input.editionId, blockedReason: { not: null } } }),
    prisma.passSyncTarget.count({ where: { editionId: input.editionId } }),
  ]);

  return {
    editionId: edition.id,
    editionName: `${edition.competition.name} · ${edition.name}`,
    endsAt: edition.endsAt,
    passSyncStartedAt: edition.passSyncStartedAt,
    eligible,
    blocked,
    queued,
    rows,
    nextCursor: registrations.length > take ? page[page.length - 1]?.id ?? null : null,
  } satisfies PreviewPage;
}

export async function listPassEditions() {
  return prisma.edition.findMany({
    orderBy: [{ year: "desc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      year: true,
      endsAt: true,
      passSyncStartedAt: true,
      competition: { select: { name: true } },
      _count: { select: { registrations: true } },
    },
  });
}

export async function listBlockedTargets(editionId?: string) {
  return prisma.passSyncTarget.findMany({
    where: { blockedReason: { not: null }, ...(editionId ? { editionId } : {}) },
    orderBy: { updatedAt: "desc" },
    take: 100,
    select: {
      id: true,
      editionId: true,
      category: true,
      desiredStatus: true,
      blockedReason: true,
      lastErrorCode: true,
      sourceVersion: true,
      updatedAt: true,
    },
  });
}

export async function startEditionPassSync(editionId: string) {
  const edition = await prisma.edition.findUnique({
    where: { id: editionId },
    select: { id: true, endsAt: true, passSyncStartedAt: true },
  });
  if (!edition) return { ok: false as const, error: "EDITION_NOT_FOUND" };
  if (!edition.endsAt) return { ok: false as const, error: "ENDS_AT_REQUIRED" };
  await prisma.edition.update({
    where: { id: editionId },
    data: { passSyncStartedAt: edition.passSyncStartedAt ?? new Date() },
  });
  return { ok: true as const };
}

export async function stopEditionPassSync(editionId: string) {
  await prisma.edition.update({
    where: { id: editionId },
    data: { passSyncStartedAt: null },
  });
}
