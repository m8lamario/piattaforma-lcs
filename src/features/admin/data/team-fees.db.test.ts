import "dotenv/config";
import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";

const hasDatabase = Boolean(process.env.DATABASE_URL);

async function client() {
  const { prisma } = await import("@/shared/lib/prisma");
  return prisma;
}

describe.skipIf(!hasDatabase)("quote squadra sul database", () => {
  afterAll(async () => {
    if (!hasDatabase) return;
    const prisma = await client();
    await prisma.$disconnect();
  });

  it("accetta l'override staff a zero (gratuito)", async () => {
    const prisma = await client();
    const { saveTeamFeeOverrides } = await import("./team-fees");
    const suffix = randomBytes(4).toString("hex");
    const cup = await prisma.competition.create({ data: { name: `Quote ${suffix}`, slug: `quote-${suffix}` } });
    const edition = await prisma.edition.create({
      data: { competitionId: cup.id, name: "2026", year: 2026 },
    });
    const school = await prisma.school.create({ data: { name: `Istituto ${suffix}` } });
    const team = await prisma.team.create({
      data: {
        editionId: edition.id,
        schoolId: school.id,
        name: "Alfa",
        inviteCode: `QF-${suffix}`,
        registrationToken: `tok-qf-${suffix}`,
      },
    });

    try {
      const saved = await saveTeamFeeOverrides({
        editionId: edition.id,
        teamId: team.id,
        playerFeeCents: 4000,
        staffFeeCents: 0,
        teamFeeCents: null,
      });
      expect(saved?.updated.id).toBe(team.id);
      const row = await prisma.team.findUnique({
        where: { id: team.id },
        select: { playerFeeCents: true, staffFeeCents: true, teamFeeCents: true },
      });
      expect(row).toEqual({ playerFeeCents: 4000, staffFeeCents: 0, teamFeeCents: null });
    } finally {
      await prisma.team.delete({ where: { id: team.id } });
      await prisma.school.delete({ where: { id: school.id } });
      await prisma.edition.delete({ where: { id: edition.id } });
      await prisma.competition.delete({ where: { id: cup.id } });
    }
  });
});
