import { prisma } from "@/shared/lib/prisma";
import { cursorId, encodeOpaqueCursor, parseLimit } from "../domain/pagination";

export type LeagueEditionRow = {
  editionId: string;
  competitionName: string;
  editionName: string;
  year: number;
  startsAt: string | null;
  endsAt: string | null;
  isActive: boolean;
};

export async function listLeagueEditions(input: {
  cursor?: string | null;
  limit?: string | null;
  activeOnly?: string | null;
}) {
  const take = parseLimit(input.limit ?? null);
  const afterId = cursorId(input.cursor ?? null);
  const activeOnly = input.activeOnly === "true" || input.activeOnly === "1";
  const rows = await prisma.edition.findMany({
    where: {
      ...(activeOnly ? { isActive: true } : {}),
      ...(afterId ? { id: { gt: afterId } } : {}),
    },
    orderBy: { id: "asc" },
    take: take + 1,
    select: {
      id: true,
      name: true,
      year: true,
      startsAt: true,
      endsAt: true,
      isActive: true,
      competition: { select: { name: true } },
    },
  });
  const page = rows.slice(0, take);
  const editions: LeagueEditionRow[] = page.map((row) => ({
    editionId: row.id,
    competitionName: row.competition.name,
    editionName: row.name,
    year: row.year,
    startsAt: row.startsAt?.toISOString() ?? null,
    endsAt: row.endsAt?.toISOString() ?? null,
    isActive: row.isActive,
  }));
  const nextCursor = rows.length > take ? encodeOpaqueCursor({ id: page[page.length - 1]!.id }) : null;
  return { editions, nextCursor };
}
