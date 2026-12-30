import { prisma } from "@/shared/lib/prisma";
import { cursorId, encodeOpaqueCursor, parseLimit } from "../domain/pagination";

export type LeagueTeamRow = {
  teamId: string;
  teamName: string;
  schoolName: string;
  approvedPlayerCount: number;
  approvedStaffCount: number;
};

export async function listLeagueEditionTeams(input: {
  editionId: string;
  cursor?: string | null;
  limit?: string | null;
}) {
  const edition = await prisma.edition.findUnique({ where: { id: input.editionId }, select: { id: true } });
  if (!edition) return { ok: false as const, code: "EDITION_NOT_FOUND" as const };

  const take = parseLimit(input.limit ?? null);
  const afterId = cursorId(input.cursor ?? null);
  const rows = await prisma.team.findMany({
    where: {
      editionId: input.editionId,
      ...(afterId ? { id: { gt: afterId } } : {}),
    },
    orderBy: { id: "asc" },
    take: take + 1,
    select: {
      id: true,
      name: true,
      school: { select: { name: true } },
      registrations: {
        where: { status: "APPROVED", playerProfile: { user: { lifecycleStatus: "ACTIVE" } } },
        select: { category: true },
      },
    },
  });
  const page = rows.slice(0, take);
  const teams: LeagueTeamRow[] = page.map((row) => ({
    teamId: row.id,
    teamName: row.name,
    schoolName: row.school.name,
    approvedPlayerCount: row.registrations.filter((item) => item.category === "PLAYER").length,
    approvedStaffCount: row.registrations.filter((item) => item.category === "STAFF").length,
  }));
  const nextCursor = rows.length > take ? encodeOpaqueCursor({ id: page[page.length - 1]!.id }) : null;
  return { ok: true as const, editionId: input.editionId, teams, nextCursor };
}
