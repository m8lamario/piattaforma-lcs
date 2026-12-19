import "dotenv/config";
import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { createInviteToken, hashInviteToken } from "@/features/teams/domain/token";
import { eighteenthBirthdayRome, romeCalendarDate } from "@/features/players/domain/age";

const hasDatabase = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDatabase)("revisione consensi a 18 anni sul database", () => {
  afterAll(async () => {
    if (!hasDatabase) return;
    const { prisma } = await import("@/shared/lib/prisma");
    await prisma.$disconnect();
  });

  it("non degrada APPROVED in pending e blocca il link genitore", async () => {
    const { prisma } = await import("@/shared/lib/prisma");
    const suffix = randomBytes(4).toString("hex");
    const today = romeCalendarDate(new Date());
    const birth = new Date(Date.UTC(today.year - 18, today.month - 1, today.day));
    const competition = await prisma.competition.create({
      data: { name: `Majority Cup ${suffix}`, slug: `majority-${suffix}` },
    });
    const edition = await prisma.edition.create({
      data: { competitionId: competition.id, name: "2026", year: 2026, isActive: true },
    });
    const school = await prisma.school.create({ data: { name: `Liceo ${suffix}` } });
    const team = await prisma.team.create({
      data: {
        editionId: edition.id,
        schoolId: school.id,
        name: "Maggiorenni",
        inviteCode: `M-${suffix}`,
        registrationToken: `tok-m-${suffix}`,
      },
    });
    const player = await prisma.user.create({
      data: { email: `adult-${suffix}@example.test`, lifecycleStatus: "ACTIVE" },
    });
    const profile = await prisma.playerProfile.create({
      data: {
        userId: player.id,
        firstName: "Nora",
        lastName: "Rossi",
        birthDate: birth,
      },
    });
    const guardian = await prisma.guardian.create({
      data: {
        playerProfileId: profile.id,
        firstName: "Anna",
        lastName: "Rossi",
        relationship: "madre",
        email: `anna-m-${suffix}@example.test`,
        kind: "PRIMARY",
      },
    });
    const registration = await prisma.registration.create({
      data: {
        playerProfileId: profile.id,
        teamId: team.id,
        editionId: edition.id,
        category: "PLAYER",
        status: "APPROVED",
      },
    });
    await prisma.consentChoice.createMany({
      data: [
        { userId: player.id, registrationId: registration.id, code: "T1", accepted: true, actorKind: "GUARDIAN_LINK" },
        { userId: player.id, registrationId: registration.id, code: "G1", accepted: true, actorKind: "GUARDIAN_LINK" },
        { userId: player.id, registrationId: registration.id, code: "G2", accepted: true, actorKind: "GUARDIAN_LINK" },
        { userId: player.id, registrationId: registration.id, code: "G4", accepted: true, actorKind: "GUARDIAN_LINK" },
        { userId: player.id, registrationId: registration.id, code: "G9", accepted: true, actorKind: "GUARDIAN_LINK" },
      ],
    });
    const authorization = await prisma.guardianAuthorization.create({
      data: {
        guardianId: guardian.id,
        playerProfileId: profile.id,
        registrationId: registration.id,
        authorizationType: "ENROLLMENT",
        status: "AUTHORIZED",
        authorizedAt: new Date(),
      },
    });
    const token = createInviteToken();
    await prisma.guardianLinkToken.create({
      data: {
        tokenHash: hashInviteToken(token),
        purpose: "AUTHORIZE",
        guardianId: guardian.id,
        playerProfileId: profile.id,
        registrationId: registration.id,
        authorizationId: authorization.id,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    });

    try {
      const { loadPlayerWorkspace, persistRegistrationStatus } = await import(
        "@/features/registrations/data/workspace"
      );
      const { runMajorityNotice } = await import("@/features/consents/data/majorityNotice");
      const { submitGuardianAuthorization } = await import("@/features/consents/data/guardianAuth");
      const workspace = await loadPlayerWorkspace(player.id, registration.id);
      expect(workspace?.majorityState).toBe("majority_review_pending");
      expect(workspace?.publication.fullSurname).toBe(false);
      await persistRegistrationStatus(registration.id, "IN_PROGRESS", undefined, "majority_review_pending");
      const still = await prisma.registration.findUnique({
        where: { id: registration.id },
        select: { status: true },
      });
      expect(still?.status).toBe("APPROVED");

      const first = await runMajorityNotice();
      const second = await runMajorityNotice();
      expect(first.notified).toBeGreaterThanOrEqual(1);
      expect(second.notified).toBe(0);

      const blocked = await submitGuardianAuthorization({
        token,
        purpose: "AUTHORIZE",
        refuse: false,
        boxes: [],
        versionIds: {},
      });
      expect(blocked.ok).toBe(false);
      if (!blocked.ok) expect(blocked.reason).toBe("majority");
      expect(civilDateMatchesBirthday(birth)).toBe(true);
    } finally {
      await prisma.notification.deleteMany({ where: { userId: player.id } });
      await prisma.emailMessage.deleteMany({ where: { userId: player.id } });
      await prisma.consentChoice.deleteMany({ where: { registrationId: registration.id } });
      await prisma.guardianLinkToken.deleteMany({ where: { registrationId: registration.id } });
      await prisma.guardianAuthorization.deleteMany({ where: { registrationId: registration.id } });
      await prisma.registration.delete({ where: { id: registration.id } });
      await prisma.guardian.deleteMany({ where: { playerProfileId: profile.id } });
      await prisma.playerProfile.delete({ where: { id: profile.id } });
      await prisma.user.delete({ where: { id: player.id } });
      await prisma.team.delete({ where: { id: team.id } });
      await prisma.school.delete({ where: { id: school.id } });
      await prisma.edition.delete({ where: { id: edition.id } });
      await prisma.competition.delete({ where: { id: competition.id } });
    }
  });
});

function civilDateMatchesBirthday(birth: Date) {
  const eighteenth = eighteenthBirthdayRome(birth);
  const today = romeCalendarDate(new Date());
  return eighteenth.month === today.month && eighteenth.day === today.day;
}
