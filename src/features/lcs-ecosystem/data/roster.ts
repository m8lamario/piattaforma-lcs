import { prisma } from "@/shared/lib/prisma";
import { writeAuditLog } from "@/shared/lib/audit";
import { buildDisplayName } from "@/features/lcs-pass/domain/displayName";
import { LCS_LEAGUE_ROSTER_BUDGET_MS } from "../config";
import { leagueConsentFlags, leagueExportLastName } from "../domain/consentFlags";
import { cursorId, encodeOpaqueCursor, parseLimit } from "../domain/pagination";

export type LeagueRosterMember = {
  externalUserId: string;
  eslMemberId: string;
  registrationId: string;
  editionId: string;
  teamId: string | null;
  category: "PLAYER" | "STAFF";
  displayName: string;
  firstName: string;
  lastName: string | null;
  teamName: string;
  schoolName: string;
  jerseyNumber: string | null;
  rosterRole: string | null;
  editionLabel: string;
  eligibility: "APPROVED";
  userLifecycle: "ACTIVE";
  sourceVersion: number;
  sourceUpdatedAt: string;
  consents: ReturnType<typeof leagueConsentFlags>;
};

function parseCategory(value: string | null): "PLAYER" | "STAFF" | null {
  if (value === "PLAYER" || value === "STAFF") return value;
  return null;
}

export async function exportLeagueRoster(input: {
  editionId: string | null;
  teamId?: string | null;
  category?: string | null;
  includeStaff?: string | null;
  cursor?: string | null;
  limit?: string | null;
}) {
  if (!input.editionId) return { ok: false as const, status: 400, code: "INVALID_PAYLOAD" as const };
  const edition = await prisma.edition.findUnique({
    where: { id: input.editionId },
    select: { id: true, name: true, year: true, competition: { select: { name: true } } },
  });
  if (!edition) return { ok: false as const, status: 404, code: "EDITION_NOT_FOUND" as const };

  if (input.teamId) {
    const team = await prisma.team.findFirst({
      where: { id: input.teamId, editionId: input.editionId },
      select: { id: true },
    });
    if (!team) return { ok: false as const, status: 404, code: "TEAM_NOT_FOUND" as const };
  }

  const includeStaff = input.includeStaff === "true" || input.includeStaff === "1";
  const explicitCategory = parseCategory(input.category ?? null);
  if (input.category && !explicitCategory) {
    return { ok: false as const, status: 400, code: "INVALID_PAYLOAD" as const };
  }
  const categories: Array<"PLAYER" | "STAFF"> = explicitCategory
    ? [explicitCategory]
    : includeStaff
      ? ["PLAYER", "STAFF"]
      : ["PLAYER"];

  const take = parseLimit(input.limit ?? null);
  const started = Date.now();
  let afterId = cursorId(input.cursor ?? null);
  const members: LeagueRosterMember[] = [];
  let lastExaminedId: string | null = null;
  let exhausted = false;

  while (members.length < take && Date.now() - started < LCS_LEAGUE_ROSTER_BUDGET_MS) {
    const remaining = take - members.length;
    const rows = await prisma.registration.findMany({
      where: {
        editionId: input.editionId,
        category: { in: categories },
        status: "APPROVED",
        playerProfile: { user: { lifecycleStatus: "ACTIVE" } },
        ...(input.teamId ? { teamId: input.teamId } : {}),
        ...(afterId ? { id: { gt: afterId } } : {}),
      },
      orderBy: { id: "asc" },
      take: remaining + 1,
      select: {
        id: true,
        teamId: true,
        editionId: true,
        category: true,
        status: true,
        ecosystemVersion: true,
        updatedAt: true,
        playerProfile: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            birthDate: true,
            userId: true,
          },
        },
        team: {
          select: {
            id: true,
            name: true,
            school: { select: { name: true } },
          },
        },
        consentChoices: {
          orderBy: { createdAt: "asc" },
          select: { code: true, accepted: true, value: true, createdAt: true, actorKind: true },
        },
        authorizations: {
          select: { authorizationType: true, status: true },
        },
      },
    });
    if (rows.length === 0) {
      exhausted = true;
      break;
    }
    const hasMore = rows.length > remaining;
    const batch = rows.slice(0, remaining);
    const userIds = batch.map((row) => row.playerProfile.userId);
    const memberships = await prisma.teamMembership.findMany({
      where: { userId: { in: userIds }, teamId: { in: batch.map((row) => row.teamId) } },
      select: { userId: true, teamId: true, jerseyNumber: true, rosterRole: true },
    });
    const membershipByKey = new Map(
      memberships.map((row) => [`${row.userId}:${row.teamId}`, row] as const),
    );

    for (const row of batch) {
      lastExaminedId = row.id;
      const displayName = buildDisplayName(row.playerProfile.firstName, row.playerProfile.lastName);
      if (!displayName) continue;
      const enrollment = row.authorizations.find((item) => item.authorizationType === "ENROLLMENT");
      const publication = row.authorizations.find((item) => item.authorizationType === "PUBLICATION");
      const consents = leagueConsentFlags({
        birthDate: row.playerProfile.birthDate,
        choices: row.consentChoices.map((choice) => ({
          code: choice.code,
          accepted: choice.accepted,
          value: choice.value,
          createdAt: choice.createdAt.getTime(),
          actorKind: choice.actorKind,
        })),
        enrollmentAuthorized: enrollment?.status === "AUTHORIZED",
        category: row.category,
        publicationAuthorizationStatus: publication?.status ?? null,
      });
      const membership = membershipByKey.get(`${row.playerProfile.userId}:${row.teamId}`);
      members.push({
        externalUserId: row.playerProfile.userId,
        eslMemberId: row.playerProfile.id,
        registrationId: row.id,
        editionId: row.editionId,
        teamId: row.team.id ?? row.teamId ?? null,
        category: row.category,
        displayName,
        firstName: row.playerProfile.firstName,
        lastName: leagueExportLastName({
          lastName: row.playerProfile.lastName,
          fullSurnameAllowed: consents.fullSurnameAllowed,
        }),
        teamName: row.team.name,
        schoolName: row.team.school.name,
        jerseyNumber: membership?.jerseyNumber ?? null,
        rosterRole: membership?.rosterRole ?? null,
        editionLabel: `${edition.competition.name} ${edition.year}`.trim(),
        eligibility: "APPROVED",
        userLifecycle: "ACTIVE",
        sourceVersion: row.ecosystemVersion,
        sourceUpdatedAt: row.updatedAt.toISOString(),
        consents,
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
    action: "LEAGUE_ROSTER_EXPORT",
    entityType: "Edition",
    entityId: input.editionId,
    metadata: { editionId: input.editionId, teamId: input.teamId ?? null, resultCount: members.length },
  }).catch(() => undefined);

  const nextCursor = exhausted ? null : lastExaminedId ? encodeOpaqueCursor({ id: lastExaminedId }) : input.cursor ?? null;
  return {
    ok: true as const,
    members,
    nextCursor,
    exportedAt: new Date().toISOString(),
  };
}
