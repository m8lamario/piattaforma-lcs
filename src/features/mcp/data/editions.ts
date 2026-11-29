import { prisma } from "@/shared/lib/prisma";

export async function resolveEditionIds(edizione?: string) {
  if (edizione) {
    const row = await prisma.edition.findUnique({ where: { id: edizione }, select: { id: true } });
    if (!row) return { ok: false as const, reason: "edition_not_found" as const };
    return { ok: true as const, ids: [row.id] };
  }
  const rows = await prisma.edition.findMany({
    where: { isActive: true },
    select: { id: true },
    orderBy: [{ year: "desc" }, { name: "asc" }],
  });
  return { ok: true as const, ids: rows.map((row) => row.id) };
}
