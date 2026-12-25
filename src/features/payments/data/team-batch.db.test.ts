import "dotenv/config";
import { randomBytes } from "node:crypto";
import { Prisma } from "@generated/client";
import { afterAll, describe, expect, it } from "vitest";
import { actorIsTeamRepresentative, isIsolatedTeamBatchChild, TEAM_BATCH_TTL_MS } from "@/features/payments/domain/team-batch";

const hasDatabase = Boolean(process.env.DATABASE_URL);

async function client() {
  const { prisma } = await import("@/shared/lib/prisma");
  return prisma;
}

describe.skipIf(!hasDatabase)("pagamento cumulativo sul database", () => {
  afterAll(async () => {
    if (!hasDatabase) return;
    const prisma = await client();
    await prisma.$disconnect();
  });

  async function world(overrides?: { paymentMode?: "PLAYER" | "TEAM" | "BOTH"; closedWindow?: boolean }) {
    const prisma = await client();
    const suffix = randomBytes(4).toString("hex");
    const competition = await prisma.competition.create({
      data: { name: `Batch ${suffix}`, slug: `batch-${suffix}` },
    });
    const now = Date.now();
    const edition = await prisma.edition.create({
      data: {
        competitionId: competition.id,
        name: "2026",
        year: 2026,
        paymentMode: overrides?.paymentMode ?? "PLAYER",
        playerFeeAmount: 40,
        staffFeeAmount: 5,
        teamFeeAmount: 200,
        isActive: true,
        registrationOpensAt: new Date(now - 86_400_000),
        registrationClosesAt: overrides?.closedWindow ? new Date(now - 3_600_000) : new Date(now + 86_400_000),
      },
    });
    const school = await prisma.school.create({ data: { name: `Istituto ${suffix}` } });
    const representative = await prisma.user.create({ data: { email: `rep-${suffix}@example.test` } });
    const admin = await prisma.user.create({ data: { email: `admin-${suffix}@example.test` } });
    await prisma.userRole.create({ data: { userId: admin.id, role: "SUPER_ADMIN" } });
    const team = await prisma.team.create({
      data: {
        editionId: edition.id,
        schoolId: school.id,
        name: "Alfa",
        inviteCode: `B-${suffix}`,
        registrationToken: `tok-b-${suffix}`,
        representativeUserId: representative.id,
      },
    });
    await prisma.userRole.create({
      data: { userId: representative.id, role: "TEAM_REPRESENTATIVE", teamId: team.id },
    });

    async function addPerson(index: number, extra?: { category?: "PLAYER" | "STAFF"; birthDate?: Date }) {
      const user = await prisma.user.create({ data: { email: `p-${suffix}-${index}@example.test` } });
      const profile = await prisma.playerProfile.create({
        data: {
          userId: user.id,
          firstName: `Nome${index}`,
          lastName: "Batch",
          birthDate: extra?.birthDate,
        },
      });
      const registration = await prisma.registration.create({
        data: {
          playerProfileId: profile.id,
          teamId: team.id,
          editionId: edition.id,
          category: extra?.category ?? "PLAYER",
          status: "ACCOUNT_CREATED",
        },
      });
      return { user, profile, registration };
    }

    const player = await addPerson(1);
    const staff = await addPerson(2, { category: "STAFF" });
    const minor = await addPerson(3, { birthDate: new Date("2009-01-15T00:00:00.000Z") });

    async function cleanup() {
      await prisma.payment.deleteMany({ where: { teamId: team.id } });
      await prisma.teamPaymentBatch.deleteMany({ where: { teamId: team.id } });
      await prisma.registration.deleteMany({ where: { teamId: team.id } });
      await prisma.playerProfile.deleteMany({
        where: { user: { email: { contains: suffix } } },
      });
      await prisma.userRole.deleteMany({ where: { userId: { in: [representative.id, admin.id] } } });
      await prisma.team.delete({ where: { id: team.id } });
      await prisma.user.deleteMany({ where: { email: { contains: suffix } } });
      await prisma.school.delete({ where: { id: school.id } });
      await prisma.edition.delete({ where: { id: edition.id } });
      await prisma.competition.delete({ where: { id: competition.id } });
    }

    return {
      prisma,
      suffix,
      edition,
      team,
      representative,
      admin,
      player,
      staff,
      minor,
      cleanup,
    };
  }

  it("rifiuta figlia senza registrationId, due OPEN e due SUCCEEDED", async () => {
    const ctx = await world();
    const { prisma, team, edition, representative, player, cleanup } = ctx;
    try {
      const batch = await prisma.teamPaymentBatch.create({
        data: {
          editionId: edition.id,
          teamId: team.id,
          payerUserId: representative.id,
          amount: new Prisma.Decimal("40.00"),
          currency: "EUR",
          status: "OPEN",
          provider: "stub",
          expiresAt: new Date(Date.now() + TEAM_BATCH_TTL_MS),
        },
      });
      await expect(
        prisma.payment.create({
          data: {
            editionId: edition.id,
            teamId: team.id,
            payerUserId: representative.id,
            amount: new Prisma.Decimal("40.00"),
            currency: "EUR",
            status: "PENDING",
            provider: "stub",
            batchId: batch.id,
          },
        }),
      ).rejects.toThrow();

      const child = await prisma.payment.create({
        data: {
          editionId: edition.id,
          teamId: team.id,
          registrationId: player.registration.id,
          payerUserId: representative.id,
          amount: new Prisma.Decimal("40.00"),
          currency: "EUR",
          status: "PENDING",
          provider: "stub",
          batchId: batch.id,
        },
      });
      expect(isIsolatedTeamBatchChild(child)).toBe(true);

      await expect(
        prisma.teamPaymentBatch.create({
          data: {
            editionId: edition.id,
            teamId: team.id,
            payerUserId: representative.id,
            amount: new Prisma.Decimal("5.00"),
            currency: "EUR",
            status: "OPEN",
            provider: "stub",
            expiresAt: new Date(Date.now() + TEAM_BATCH_TTL_MS),
          },
        }),
      ).rejects.toThrow();

      await prisma.payment.update({
        where: { id: child.id },
        data: { status: "SUCCEEDED", paidAt: new Date() },
      });
      await expect(
        prisma.payment.create({
          data: {
            editionId: edition.id,
            registrationId: player.registration.id,
            payerUserId: player.user.id,
            amount: new Prisma.Decimal("40.00"),
            currency: "EUR",
            status: "SUCCEEDED",
            provider: "stub",
            paidAt: new Date(),
          },
        }),
      ).rejects.toThrow();
    } finally {
      await cleanup();
    }
  });

  it("blocca una figlia di un’altra squadra e accetta il lock concorrente", async () => {
    const ctx = await world();
    try {
      const { createTeamPaymentBatch } = await import("./team-batch");
      const teamB = await ctx.prisma.team.create({
        data: {
          editionId: ctx.edition.id,
          schoolId: (await ctx.prisma.school.findFirstOrThrow({ where: { name: { contains: ctx.suffix } } })).id,
          name: "Beta",
          inviteCode: `BB-${ctx.suffix}`,
          registrationToken: `tok-bb-${ctx.suffix}`,
        },
      });
      const outsider = await ctx.prisma.user.create({ data: { email: `out-${ctx.suffix}@example.test` } });
      const outProfile = await ctx.prisma.playerProfile.create({
        data: { userId: outsider.id, firstName: "Fuori", lastName: "Rosa" },
      });
      const outRegistration = await ctx.prisma.registration.create({
        data: {
          playerProfileId: outProfile.id,
          teamId: teamB.id,
          editionId: ctx.edition.id,
          category: "PLAYER",
          status: "ACCOUNT_CREATED",
        },
      });

      const first = await createTeamPaymentBatch({
        teamId: ctx.team.id,
        payerUserId: ctx.representative.id,
        registrationIds: [ctx.player.registration.id],
      });
      expect(first.ok).toBe(true);
      if (!first.ok) return;

      await expect(
        ctx.prisma.payment.create({
          data: {
            editionId: ctx.edition.id,
            teamId: ctx.team.id,
            registrationId: outRegistration.id,
            payerUserId: ctx.representative.id,
            amount: new Prisma.Decimal("40.00"),
            currency: "EUR",
            status: "PENDING",
            provider: "stub",
            batchId: first.batch.id,
          },
        }),
      ).rejects.toThrow();

      await ctx.prisma.payment.updateMany({
        where: { batchId: first.batch.id },
        data: { status: "FAILED" },
      });
      await ctx.prisma.teamPaymentBatch.update({
        where: { id: first.batch.id },
        data: { status: "CANCELLED" },
      });
      const race = await Promise.allSettled([
        createTeamPaymentBatch({
          teamId: ctx.team.id,
          payerUserId: ctx.representative.id,
          registrationIds: [ctx.staff.registration.id],
        }),
        createTeamPaymentBatch({
          teamId: ctx.team.id,
          payerUserId: ctx.representative.id,
          registrationIds: [ctx.staff.registration.id],
        }),
      ]);
      const opened = race.filter((row) => row.status === "fulfilled" && row.value.ok);
      expect(opened).toHaveLength(1);

      await ctx.prisma.payment.deleteMany({ where: { teamId: teamB.id } });
      await ctx.prisma.registration.deleteMany({ where: { teamId: teamB.id } });
      await ctx.prisma.team.delete({ where: { id: teamB.id } });
    } finally {
      await ctx.cleanup();
    }
  });

  it("applica webhook, rifiuta importo errato e rimborsa solo le SUCCEEDED", async () => {
    const ctx = await world();
    const { applyTeamBatchWebhookResult, createTeamPaymentBatch } = await import("./team-batch");
    try {
      const created = await createTeamPaymentBatch({
        teamId: ctx.team.id,
        payerUserId: ctx.representative.id,
        registrationIds: [ctx.player.registration.id, ctx.staff.registration.id],
      });
      expect(created.ok).toBe(true);
      if (!created.ok) return;

      const mismatch = await applyTeamBatchWebhookResult({
        batchId: created.batch.id,
        providerPaymentId: "pi_wrong",
        status: "SUCCEEDED",
        amountCents: 1,
        currency: "EUR",
      });
      expect(mismatch).toEqual({ ok: false, reason: "conflict" });

      const ok = await applyTeamBatchWebhookResult({
        batchId: created.batch.id,
        providerPaymentId: "pi_ok",
        status: "SUCCEEDED",
        amountCents: created.batch.amountCents,
        currency: "EUR",
      });
      expect(ok.ok).toBe(true);
      const again = await applyTeamBatchWebhookResult({
        batchId: created.batch.id,
        providerPaymentId: "pi_ok",
        status: "SUCCEEDED",
        amountCents: created.batch.amountCents,
        currency: "EUR",
      });
      expect(again.ok && again.idempotent).toBe(true);

      const failedChild = await ctx.prisma.payment.findFirst({
        where: { batchId: created.batch.id, registrationId: ctx.staff.registration.id },
      });
      await ctx.prisma.payment.update({
        where: { id: failedChild!.id },
        data: { status: "FAILED", failureCode: "COVERED_ELSEWHERE" },
      });

      const refunded = await applyTeamBatchWebhookResult({
        batchId: created.batch.id,
        providerPaymentId: "pi_ok",
        status: "REFUNDED",
      });
      expect(refunded.ok).toBe(true);
      const children = await ctx.prisma.payment.findMany({ where: { batchId: created.batch.id } });
      expect(children.find((row) => row.registrationId === ctx.player.registration.id)?.status).toBe("REFUNDED");
      expect(children.find((row) => row.registrationId === ctx.staff.registration.id)?.status).toBe("FAILED");
    } finally {
      await ctx.cleanup();
    }
  });

  it("parte a finestra chiusa, copre il minore senza genitore e rifiuta BOTH già coperto", async () => {
    const closed = await world({ closedWindow: true });
    const both = await world({ paymentMode: "BOTH" });
    const { createTeamPaymentBatch, prepareTeamBatchStart } = await import("./team-batch");
    const { getActorByUserId } = await import("@/shared/authz/getActor");
    const { refreshProjectedRegistrationStatus } = await import("@/features/registrations/data/workspace");
    try {
      const started = await createTeamPaymentBatch({
        teamId: closed.team.id,
        payerUserId: closed.representative.id,
        registrationIds: [closed.minor.registration.id],
      });
      expect(started.ok).toBe(true);
      if (!started.ok) return;
      const applied = await (await import("./team-batch")).applyTeamBatchWebhookResult({
        batchId: started.batch.id,
        providerPaymentId: "pi_minor",
        status: "SUCCEEDED",
        amountCents: started.batch.amountCents,
        currency: "EUR",
      });
      expect(applied.ok).toBe(true);
      await refreshProjectedRegistrationStatus([closed.minor.user.id]);
      const after = await closed.prisma.registration.findUnique({
        where: { id: closed.minor.registration.id },
        select: { status: true },
      });
      expect(after?.status).not.toBe("APPROVED");

      await both.prisma.payment.create({
        data: {
          editionId: both.edition.id,
          teamId: both.team.id,
          payerUserId: both.representative.id,
          amount: new Prisma.Decimal("200.00"),
          currency: "EUR",
          status: "SUCCEEDED",
          provider: "stub",
          paidAt: new Date(),
        },
      });
      const blocked = await prepareTeamBatchStart({
        teamId: both.team.id,
        registrationIds: [both.player.registration.id],
      });
      expect(blocked.ok).toBe(false);
      if (!blocked.ok) expect(blocked.reason).toBe("covered");

      const adminActor = await getActorByUserId(closed.admin.id);
      expect(adminActor).toBeTruthy();
      expect(
        actorIsTeamRepresentative(adminActor!, {
          id: closed.team.id,
          representativeUserId: closed.team.representativeUserId,
        }),
      ).toBe(false);
      expect(
        actorIsTeamRepresentative(await getActorByUserId(closed.representative.id) ?? { userId: "", roles: [] }, {
          id: closed.team.id,
          representativeUserId: closed.representative.id,
        }),
      ).toBe(true);
    } finally {
      await closed.cleanup();
      await both.cleanup();
    }
  });
});
