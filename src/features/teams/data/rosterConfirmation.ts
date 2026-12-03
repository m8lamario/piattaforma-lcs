import type { Prisma } from "@generated/client";
import { prisma } from "@/shared/lib/prisma";
import { liveTeamId } from "@/features/teams/domain/mergedTeam";
import {
  confirmRosterDecision,
  projectRosterConfirmation,
  revokeRosterDecision,
  toRosterConfirmationSnapshot,
} from "@/features/teams/domain/rosterConfirmation";
import { listTeamRoster } from "@/features/teams/data/roster";

const CLOSED = { notIn: ["WITHDRAWN", "REMOVED"] as ("WITHDRAWN" | "REMOVED")[] };

async function lockRoster(tx: Prisma.TransactionClient, teamId: string) {
  await tx.$queryRaw`SELECT "id" FROM "Team" WHERE "id" = ${teamId} FOR UPDATE`;
  await tx.$queryRaw`SELECT "id" FROM "TeamMembership" WHERE "teamId" = ${teamId} FOR UPDATE`;
  await tx.$queryRaw`SELECT "id" FROM "Registration" WHERE "teamId" = ${teamId} FOR UPDATE`;
}

export async function resolveLiveTeamId(teamId: string) {
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: { id: true, mergedIntoTeamId: true },
  });
  return liveTeamId(team) ?? teamId;
}

export async function teamHasRosterLock(teamId: string) {
  const liveId = await resolveLiveTeamId(teamId);
  const team = await prisma.team.findUnique({
    where: { id: liveId },
    select: { rosterConfirmedAt: true },
  });
  return team?.rosterConfirmedAt != null;
}

export async function userHasPlayerRosterLock(userId: string) {
  const row = await prisma.registration.findFirst({
    where: {
      category: "PLAYER",
      status: CLOSED,
      team: { rosterConfirmedAt: { not: null } },
      playerProfile: { userId },
    },
    select: { id: true },
  });
  return Boolean(row);
}

export async function playerProfileHasRosterLock(playerProfileId: string) {
  const row = await prisma.registration.findFirst({
    where: {
      playerProfileId,
      category: "PLAYER",
      status: CLOSED,
      team: { rosterConfirmedAt: { not: null } },
    },
    select: { id: true },
  });
  return Boolean(row);
}

export async function getTeamRosterConfirmation(teamId: string) {
  const liveId = await resolveLiveTeamId(teamId);
  const [team, active] = await Promise.all([
    prisma.team.findUnique({
      where: { id: liveId },
      select: {
        rosterConfirmedAt: true,
        rosterConfirmedBy: { select: { id: true, name: true } },
      },
    }),
    prisma.rosterConfirmation.findFirst({
      where: { teamId: liveId, revokedAt: null },
      orderBy: { confirmedAt: "desc" },
      select: {
        id: true,
        confirmedAt: true,
        snapshot: true,
        confirmedBy: { select: { name: true } },
      },
    }),
  ]);
  return {
    locked: team?.rosterConfirmedAt != null,
    confirmedAt: team?.rosterConfirmedAt ?? active?.confirmedAt ?? null,
    confirmedByName: team?.rosterConfirmedBy?.name ?? active?.confirmedBy.name ?? null,
    snapshot: active?.snapshot ?? null,
  };
}

export async function confirmTeamRoster(input: {
  teamId: string;
  actorUserId: string;
  fingerprint: string;
  reviewedIds: string[];
}) {
  const liveId = await resolveLiveTeamId(input.teamId);
  return prisma.$transaction(async (tx) => {
    await lockRoster(tx, liveId);
    const team = await tx.team.findUnique({
      where: { id: liveId },
      select: { id: true, rosterConfirmedAt: true },
    });
    if (!team) return { ok: false as const, reason: "not_found" as const };

    const rows = await listTeamRoster(liveId, tx);
    const projected = projectRosterConfirmation(rows);
    const decision = confirmRosterDecision({
      locked: team.rosterConfirmedAt != null,
      ready: projected.ready,
      fingerprint: projected.fingerprint,
      submittedFingerprint: input.fingerprint,
      reviewedIds: input.reviewedIds,
      activeIds: projected.players.map((player) => player.registrationId),
    });
    if (!decision.ok) return decision;
    if (decision.action === "already") return { ok: true as const, already: true as const };

    const now = new Date();
    await tx.team.update({
      where: { id: liveId },
      data: {
        rosterConfirmedAt: now,
        rosterConfirmedByUserId: input.actorUserId,
      },
    });
    await tx.rosterConfirmation.create({
      data: {
        teamId: liveId,
        confirmedAt: now,
        confirmedByUserId: input.actorUserId,
        snapshot: toRosterConfirmationSnapshot(projected.players) as Prisma.InputJsonValue,
      },
    });
    await tx.playerInvite.updateMany({
      where: { teamId: liveId, status: "PENDING" },
      data: { status: "REVOKED" },
    });
    return { ok: true as const, already: false as const, playerCount: projected.players.length };
  });
}

export async function revokeTeamRosterConfirmation(input: {
  teamId: string;
  actorUserId: string;
  reason: string;
}) {
  const liveId = await resolveLiveTeamId(input.teamId);
  const judgement = revokeRosterDecision({
    locked: await teamHasRosterLock(liveId),
    reason: input.reason,
  });
  if (!judgement.ok) return judgement;

  return prisma.$transaction(async (tx) => {
    await lockRoster(tx, liveId);
    const team = await tx.team.findUnique({
      where: { id: liveId },
      select: { rosterConfirmedAt: true },
    });
    if (!team?.rosterConfirmedAt) return { ok: false as const, reason: "not_locked" as const };

    const now = new Date();
    await tx.team.update({
      where: { id: liveId },
      data: { rosterConfirmedAt: null, rosterConfirmedByUserId: null },
    });
    await tx.rosterConfirmation.updateMany({
      where: { teamId: liveId, revokedAt: null },
      data: {
        revokedAt: now,
        revokedByUserId: input.actorUserId,
        revokeReason: input.reason.trim(),
      },
    });
    return { ok: true as const };
  });
}
