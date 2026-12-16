import { prisma } from "@/shared/lib/prisma";
import { getLeagueEdition } from "@/features/league/data/overview";
import { buildLeagueKitSchools, type LeagueKitSourceRow } from "@/features/league/domain/kit";

export async function listLeagueKits(editionId: string, schoolId?: string) {
  const teamWhere = { editionId, ...(schoolId ? { schoolId } : {}) };
  const [edition, teams, registrations] = await Promise.all([
    getLeagueEdition(editionId),
    prisma.team.findMany({
      where: teamWhere,
      select: { id: true, school: { select: { id: true, name: true } } },
    }),
    prisma.registration.findMany({
      where: {
        editionId,
        category: "PLAYER",
        status: { notIn: ["WITHDRAWN", "REMOVED"] },
        ...(schoolId ? { team: { schoolId } } : {}),
      },
      select: {
        status: true,
        category: true,
        teamId: true,
        playerProfile: {
          select: { firstName: true, lastName: true, shirtSize: true, userId: true },
        },
        team: {
          select: { name: true, school: { select: { id: true, name: true } } },
        },
      },
    }),
  ]);

  const memberships =
    registrations.length === 0
      ? []
      : await prisma.teamMembership.findMany({
          where: {
            OR: registrations.map((row) => ({
              teamId: row.teamId,
              userId: row.playerProfile.userId,
            })),
          },
          select: { teamId: true, userId: true, jerseyNumber: true, rosterRole: true },
        });
  const membershipByKey = new Map(memberships.map((row) => [`${row.teamId}:${row.userId}`, row]));

  const rows: LeagueKitSourceRow[] = registrations.map((row) => {
    const membership = membershipByKey.get(`${row.teamId}:${row.playerProfile.userId}`);
    return {
      category: row.category,
      status: row.status,
      firstName: row.playerProfile.firstName,
      lastName: row.playerProfile.lastName,
      teamName: row.team.name,
      schoolId: row.team.school.id,
      schoolName: row.team.school.name,
      shirtSize: row.playerProfile.shirtSize,
      jerseyNumber: membership?.jerseyNumber ?? null,
      rosterRole: membership?.rosterRole ?? null,
    };
  });

  const schools = new Map<string, { schoolId: string; schoolName: string }>();
  for (const team of teams) {
    schools.set(team.school.id, { schoolId: team.school.id, schoolName: team.school.name });
  }

  return {
    edition,
    schools: buildLeagueKitSchools(rows, [...schools.values()]),
  };
}
