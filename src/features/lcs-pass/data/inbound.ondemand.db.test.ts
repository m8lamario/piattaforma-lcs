import "dotenv/config";
import { randomBytes } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const LOCAL_DB_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
function isLocalDatabaseUrl(raw: string | undefined) {
  if (!raw) return false;
  try {
    return LOCAL_DB_HOSTS.has(new URL(raw.trim()).hostname.replace(/^\[|\]$/g, ""));
  } catch {
    return false;
  }
}
const hasLocalDatabase = isLocalDatabaseUrl(process.env.DATABASE_URL);

async function db() {
  const { prisma } = await import("@/shared/lib/prisma");
  return prisma;
}

describe.skipIf(!hasLocalDatabase)("snapshot on-demand (DB locale)", () => {
  const suffix = randomBytes(4).toString("hex");
  const ctx: {
    competitionId?: string;
    editionId?: string;
    userId?: string;
    registrationId?: string;
  } = {};

  beforeEach(() => {
    vi.stubEnv("LCS_PASS_S2S_READ_ENABLED", "true");
    vi.stubEnv("LCS_PASS_ON_DEMAND_ENABLED", "true");
    vi.stubEnv("LCS_PASS_SYNC_ENABLED", "true");
    vi.stubEnv("LCS_PASS_BASE_URL", "http://127.0.0.1:9");
    vi.stubEnv("LCS_PASS_HMAC_SECRET", "ci-fake-hmac-secret-piattaforma-lcs-32b");
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    if (!hasLocalDatabase || !ctx.registrationId) return;
    const prisma = await db();
    await prisma.registration.update({
      where: { id: ctx.registrationId },
      data: { status: "APPROVED" },
    });
    if (ctx.editionId) {
      await prisma.edition.update({
        where: { id: ctx.editionId },
        data: { endsAt: new Date("2027-06-01T22:00:00.000Z") },
      });
    }
  });

  afterAll(async () => {
    if (!hasLocalDatabase) return;
    const prisma = await db();
    if (ctx.userId) await prisma.passSyncTarget.deleteMany({ where: { externalUserId: ctx.userId } });
    if (ctx.competitionId) {
      await prisma.registration.deleteMany({ where: { edition: { competitionId: ctx.competitionId } } });
      await prisma.playerProfile.deleteMany({ where: { user: { email: { contains: suffix } } } });
      await prisma.user.deleteMany({ where: { email: { contains: suffix } } });
      await prisma.team.deleteMany({ where: { edition: { competitionId: ctx.competitionId } } });
      await prisma.school.deleteMany({ where: { name: { contains: suffix } } });
      await prisma.edition.deleteMany({ where: { competitionId: ctx.competitionId } });
      await prisma.competition.deleteMany({ where: { id: ctx.competitionId } });
    }
    await prisma.$disconnect();
  });

  async function seed() {
    if (ctx.registrationId) return;
    const prisma = await db();
    const competition = await prisma.competition.create({
      data: { name: `Od Cup ${suffix}`, slug: `od-${suffix}` },
    });
    const edition = await prisma.edition.create({
      data: {
        competitionId: competition.id,
        name: "2026",
        year: 2026,
        endsAt: new Date("2027-06-01T22:00:00.000Z"),
        passSyncStartedAt: new Date(),
        isActive: true,
      },
    });
    await prisma.editionRequirement.createMany({
      data: [
        { editionId: edition.id, code: "PERSONAL_DATA", required: true, appliesTo: "ALL" },
        { editionId: edition.id, code: "GUARDIAN_IF_MINOR", required: true, appliesTo: "MINOR" },
        { editionId: edition.id, code: "MEDICAL_CERT", required: false, appliesTo: "ALL" },
        { editionId: edition.id, code: "PRIVACY", required: false, appliesTo: "ALL" },
        { editionId: edition.id, code: "MEDIA_RELEASE", required: false, appliesTo: "ALL" },
        { editionId: edition.id, code: "PAYMENT", required: false, appliesTo: "ALL" },
      ],
    });
    const school = await prisma.school.create({ data: { name: `Od School ${suffix}` } });
    const team = await prisma.team.create({
      data: {
        editionId: edition.id,
        schoolId: school.id,
        name: `Od Team ${suffix}`,
        inviteCode: `OD-${suffix}`,
        registrationToken: `tok-od-${suffix}`,
      },
    });
    const user = await prisma.user.create({
      data: { email: `od-${suffix}@example.test`, emailVerified: new Date(), lifecycleStatus: "ACTIVE" },
    });
    const profile = await prisma.playerProfile.create({
      data: {
        userId: user.id,
        firstName: "Omar",
        lastName: "Dessi",
        birthDate: new Date("1990-01-01T00:00:00.000Z"),
        fiscalCode: `OD${suffix.toUpperCase()}`,
        phone: "3331111111",
        shirtSize: "M",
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
    ctx.competitionId = competition.id;
    ctx.editionId = edition.id;
    ctx.userId = user.id;
    ctx.registrationId = registration.id;
  }

  it("snapshot valorizza firstAttemptAt e ACTIVE senza sporcare; revoca immediata senza reconcile", async () => {
    await seed();
    const prisma = await db();
    const { getPassSnapshot } = await import("./inbound");
    const snap = await getPassSnapshot({
      externalUserId: ctx.userId!,
      editionId: ctx.editionId!,
      category: "PLAYER",
    });
    expect(snap.ok).toBe(true);
    const target = await prisma.passSyncTarget.findFirst({ where: { externalUserId: ctx.userId } });
    expect(target?.desiredStatus).toBe("ACTIVE");
    expect(target?.firstAttemptAt).not.toBeNull();
    expect(target?.dirtyAt).toBeNull();

    await prisma.registration.update({ where: { id: ctx.registrationId }, data: { status: "WITHDRAWN" } });
    const { applyRegistrationId } = await import("./project");
    await applyRegistrationId(ctx.registrationId!);
    const after = await prisma.passSyncTarget.findFirst({ where: { externalUserId: ctx.userId } });
    expect(after?.desiredStatus).toBe("REVOKED");
    expect(after?.dirtyAt).not.toBeNull();
  });

  it("target bloccato AUTH rifiutato 503; PRIVACY 404", async () => {
    await seed();
    const prisma = await db();
    await prisma.passSyncTarget.deleteMany({ where: { externalUserId: ctx.userId } });
    await prisma.passSyncTarget.create({
      data: {
        externalUserId: ctx.userId!,
        editionId: ctx.editionId!,
        category: "PLAYER",
        desiredStatus: "ACTIVE",
        fingerprint: "fp",
        sourceVersion: 2,
        blockedReason: "AUTH",
        firstAttemptAt: new Date(),
      },
    });
    const { getPassSnapshot } = await import("./inbound");
    const auth = await getPassSnapshot({
      externalUserId: ctx.userId!,
      editionId: ctx.editionId!,
      category: "PLAYER",
    });
    expect(auth).toEqual({ ok: false, status: 503, code: "SNAPSHOT_DISABLED" });

    await prisma.passSyncTarget.updateMany({
      where: { externalUserId: ctx.userId },
      data: { blockedReason: "PRIVACY" },
    });
    const privacy = await getPassSnapshot({
      externalUserId: ctx.userId!,
      editionId: ctx.editionId!,
      category: "PLAYER",
    });
    expect(privacy).toEqual({ ok: false, status: 404, code: "SNAPSHOT_NOT_ELIGIBLE" });
  });

  it("now > endsAt -> 404 SNAPSHOT_NOT_ELIGIBLE", async () => {
    await seed();
    const prisma = await db();
    await prisma.edition.update({
      where: { id: ctx.editionId },
      data: { endsAt: new Date("2020-01-01T00:00:00.000Z") },
    });
    const { getPassSnapshot } = await import("./inbound");
    const result = await getPassSnapshot({
      externalUserId: ctx.userId!,
      editionId: ctx.editionId!,
      category: "PLAYER",
    });
    expect(result).toEqual({ ok: false, status: 404, code: "SNAPSHOT_NOT_ELIGIBLE" });
    await prisma.edition.update({
      where: { id: ctx.editionId },
      data: { endsAt: new Date("2027-06-01T22:00:00.000Z") },
    });
  });

  it("LCS_PASS_SYNC_ENABLED=false -> 503 SNAPSHOT_DISABLED", async () => {
    await seed();
    vi.stubEnv("LCS_PASS_SYNC_ENABLED", "");
    const { getPassSnapshot } = await import("./inbound");
    const result = await getPassSnapshot({
      externalUserId: ctx.userId!,
      editionId: ctx.editionId!,
      category: "PLAYER",
    });
    expect(result).toEqual({ ok: false, status: 503, code: "SNAPSHOT_DISABLED" });
  });

  it("realignOnDemandSnapshotTargets su firstAttemptAt null", async () => {
    await seed();
    const prisma = await db();
    await prisma.passSyncTarget.deleteMany({ where: { externalUserId: ctx.userId } });
    const requestedAt = new Date("2026-03-01T10:00:00.000Z");
    await prisma.passSyncTarget.create({
      data: {
        externalUserId: ctx.userId!,
        editionId: ctx.editionId!,
        category: "PLAYER",
        desiredStatus: "NONE",
        fingerprint: "fp-old",
        sourceVersion: 1,
        onDemand: true,
        activationRequestedAt: requestedAt,
        firstAttemptAt: null,
        lastSentPassId: null,
        blockedReason: null,
      },
    });
    const { realignOnDemandSnapshotTargets } = await import("./reconcile");
    const result = await realignOnDemandSnapshotTargets({ limit: 50 });
    expect(result.scanned).toBeGreaterThanOrEqual(1);
    const row = await prisma.passSyncTarget.findFirst({ where: { externalUserId: ctx.userId } });
    expect(row?.firstAttemptAt).not.toBeNull();
    expect(row?.desiredStatus).toBe("ACTIVE");
  });

  it("persistActivateOutcome non sovrascrive una revoca concorrente", async () => {
    await seed();
    const prisma = await db();
    await prisma.passSyncTarget.deleteMany({ where: { externalUserId: ctx.userId } });
    const created = await prisma.passSyncTarget.create({
      data: {
        externalUserId: ctx.userId!,
        editionId: ctx.editionId!,
        category: "PLAYER",
        desiredStatus: "REVOKED",
        fingerprint: "fp-rev",
        sourceVersion: 8,
        firstAttemptAt: new Date(),
        dirtyAt: new Date(),
        nextAttemptAt: new Date(),
      },
    });
    const { persistActivateOutcome } = await import("./activateSend");
    await persistActivateOutcome({
      targetId: created.id,
      classification: {
        kind: "success",
        created: true,
        passId: "pass-x",
        opaqueId: null,
        status: "ACTIVE",
      },
      now: new Date(),
      sentVersion: 3,
    });
    const after = await prisma.passSyncTarget.findUnique({ where: { id: created.id } });
    expect(after?.desiredStatus).toBe("REVOKED");
    expect(after?.dirtyAt).not.toBeNull();
    expect(after?.lastSentPassId).toBe("pass-x");
    expect(after?.lastSentVersion).toBeNull();
    expect(after?.lastSentFingerprint).toBeNull();
  });
});
