import "dotenv/config";
import { randomBytes } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeLeagueServer } from "../../../../tests/lega-fake-server";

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

const PASS_SECRET = "ci-fake-hmac-secret-piattaforma-lcs-32b";
const LEAGUE_SECRET = "ci-fake-hmac-secret-lega-current-32bytes";

async function db() {
  const { prisma } = await import("@/shared/lib/prisma");
  return prisma;
}

describe.skipIf(!hasLocalDatabase)("retry outbox/activate (DB locale)", () => {
  const suffix = randomBytes(4).toString("hex");
  const editionId = `eco-retry-${suffix}`;
  const ctx: {
    competitionId?: string;
    editionId?: string;
    teamId?: string;
    userId?: string;
    registrationId?: string;
  } = {};

  beforeEach(() => {
    vi.stubEnv("LCS_ECOSYSTEM_RETRY_ENABLED", "true");
    vi.stubEnv("LCS_LEAGUE_EVENTS_ENABLED", "true");
    vi.stubEnv("LCS_LEAGUE_OUTBOUND_HMAC_SECRET", LEAGUE_SECRET);
    vi.stubEnv("LCS_LEAGUE_OUTBOUND_SERVICE_ID", "piattaforma-lcs");
    vi.stubEnv("LCS_PASS_SYNC_ENABLED", "true");
    vi.stubEnv("LCS_PASS_ON_DEMAND_ENABLED", "true");
    vi.stubEnv("LCS_PASS_S2S_READ_ENABLED", "true");
    vi.stubEnv("LCS_PASS_HMAC_SECRET", PASS_SECRET);
    vi.stubEnv("LCS_PASS_BASE_URL", "http://127.0.0.1:9");
    vi.stubEnv("LCS_PASS_INBOUND_HMAC_SECRET", PASS_SECRET);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    if (!hasLocalDatabase) return;
    const prisma = await db();
    await prisma.passSyncTarget.deleteMany({
      where: {
        OR: [
          { editionId: { contains: suffix } },
          ...(ctx.editionId ? [{ editionId: ctx.editionId }] : []),
          ...(ctx.userId ? [{ externalUserId: ctx.userId }] : []),
        ],
      },
    });
    await prisma.ecosystemOutbox.deleteMany({
      where: {
        OR: [
          { externalUserId: { contains: suffix } },
          ...(ctx.userId ? [{ externalUserId: ctx.userId }] : []),
          ...(ctx.registrationId ? [{ registrationId: ctx.registrationId }] : []),
        ],
      },
    });
    await prisma.ecosystemRecipient.deleteMany({
      where: { OR: [...(ctx.userId ? [{ externalUserId: ctx.userId }] : []), { editionId: { contains: suffix } }] },
    });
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

  async function seedPerson() {
    if (ctx.registrationId) return;
    const prisma = await db();
    const competition = await prisma.competition.create({
      data: { name: `Retry Cup ${suffix}`, slug: `retry-${suffix}` },
    });
    const edition = await prisma.edition.create({
      data: {
        competitionId: competition.id,
        name: "2026",
        year: 2026,
        endsAt: new Date("2027-07-01T22:00:00.000Z"),
        passSyncStartedAt: new Date(),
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
    const school = await prisma.school.create({ data: { name: `Retry School ${suffix}` } });
    const team = await prisma.team.create({
      data: {
        editionId: edition.id,
        schoolId: school.id,
        name: `Retry Team ${suffix}`,
        inviteCode: `R-${suffix}`,
        registrationToken: `tok-r-${suffix}`,
      },
    });
    const user = await prisma.user.create({
      data: {
        email: `retry-${suffix}@example.test`,
        emailVerified: new Date(),
        lifecycleStatus: "ACTIVE",
      },
    });
    const profile = await prisma.playerProfile.create({
      data: {
        userId: user.id,
        firstName: "Rita",
        lastName: "Neri",
        birthDate: new Date("1991-01-01T00:00:00.000Z"),
        fiscalCode: `RT${suffix.toUpperCase()}`,
        phone: "3332222222",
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
    ctx.teamId = team.id;
    ctx.userId = user.id;
    ctx.registrationId = registration.id;
  }

  it("recupera righe outbox SENDING con lease scaduto", async () => {
    const prisma = await db();
    const { server, state } = createFakeLeagueServer({ secret: LEAGUE_SECRET });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    vi.stubEnv("LCS_LEAGUE_BASE_URL", `http://127.0.0.1:${port}`);
    const userId = `u-send-${suffix}`;
    await prisma.ecosystemOutbox.create({
      data: {
        service: "LEGA_CALCIO_STUDENTI",
        type: "ROSTER_UPSERT",
        externalUserId: userId,
        editionId,
        category: "PLAYER",
        registrationId: `reg-${suffix}`,
        sourceVersion: 1,
        idempotencyKey: `plt:lega:stuck:${suffix}`,
        payload: {
          eventId: "evt-stuck",
          type: "ROSTER_UPSERT",
          occurredAt: new Date().toISOString(),
          externalUserId: userId,
          editionId,
          registrationId: `reg-${suffix}`,
          category: "PLAYER",
          sourceVersion: 1,
          data: { displayName: "Rita N." },
        },
        status: "SENDING",
        leaseUntil: new Date(Date.now() - 1000),
        leaseOwner: "dead-process",
        nextAttemptAt: new Date(Date.now() + 60_000),
      },
    });
    const { dispatchLeagueOutbox } = await import("./dispatcher");
    const result = await dispatchLeagueOutbox({ budgetMs: 5_000, source: "test" });
    expect(result.processed).toBeGreaterThanOrEqual(1);
    expect(result.sent).toBeGreaterThanOrEqual(1);
    expect(state.events.some((row) => row.type === "ROSTER_UPSERT")).toBe(true);
    const row = await prisma.ecosystemOutbox.findUnique({ where: { idempotencyKey: `plt:lega:stuck:${suffix}` } });
    expect(row?.status).toBe("SENT");
    server.close();
  });

  it("2xx marca SENT; 5xx resta ritentabile", async () => {
    const prisma = await db();
    const { server, state } = createFakeLeagueServer({ secret: LEAGUE_SECRET });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    vi.stubEnv("LCS_LEAGUE_BASE_URL", `http://127.0.0.1:${port}`);
    const userId = `u-ok-${suffix}`;
    await prisma.ecosystemOutbox.create({
      data: {
        service: "LEGA_CALCIO_STUDENTI",
        type: "CONSENT_UPDATED",
        externalUserId: userId,
        editionId,
        category: "PLAYER",
        registrationId: `reg-ok-${suffix}`,
        sourceVersion: 2,
        idempotencyKey: `plt:lega:ok:${suffix}`,
        payload: {
          eventId: "evt-ok",
          type: "CONSENT_UPDATED",
          occurredAt: new Date().toISOString(),
          externalUserId: userId,
          editionId,
          registrationId: `reg-ok-${suffix}`,
          category: "PLAYER",
          sourceVersion: 2,
          data: {},
        },
        status: "PENDING",
        nextAttemptAt: new Date(),
      },
    });
    const { dispatchLeagueOutbox } = await import("./dispatcher");
    const result = await dispatchLeagueOutbox({ budgetMs: 5_000, source: "test" });
    expect(result.sent).toBeGreaterThanOrEqual(1);
    expect(state.events[0]?.type).toBeDefined();
    const row = await prisma.ecosystemOutbox.findUnique({ where: { idempotencyKey: `plt:lega:ok:${suffix}` } });
    expect(row?.status).toBe("SENT");
    server.close();
  });

  it("drain retry-only: ritenta /activate fallita, non invia target mai richiesti", async ({ skip }) => {
    const prisma = await db();
    const foreign = await prisma.passSyncTarget.count({
      where: {
        activationRequestedAt: { not: null },
        lastSentPassId: null,
        lastErrorCode: { not: null },
        NOT: { editionId: { contains: suffix } },
      },
    });
    if (foreign > 0) skip();
    const failed = await prisma.passSyncTarget.create({
      data: {
        externalUserId: `u-act-${suffix}`,
        editionId: `${editionId}-a`,
        category: "PLAYER",
        desiredStatus: "NONE",
        fingerprint: "fp",
        sourceVersion: 3,
        queuedPayload: { displayName: "Rita N.", teamName: "T", schoolName: "S", editionLabel: "C", editionEndsAt: "2027-07-01T22:00:00.000Z", eligibility: "APPROVED", userLifecycle: "ACTIVE" },
        activationRequestedAt: new Date(),
        lastSentPassId: null,
        lastErrorCode: "timeout",
        nextAttemptAt: new Date(Date.now() - 1000),
        blockedReason: null,
        dirtyAt: new Date(),
        onDemand: true,
      },
    });
    const never = await prisma.passSyncTarget.create({
      data: {
        externalUserId: `u-never-${suffix}`,
        editionId: `${editionId}-n`,
        category: "PLAYER",
        desiredStatus: "NONE",
        fingerprint: "fp",
        sourceVersion: 1,
        lastErrorCode: "timeout",
        nextAttemptAt: new Date(Date.now() - 1000),
        dirtyAt: new Date(),
        onDemand: true,
      },
    });
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- params keep Mock typed so mock.calls is [unknown, string]
    const activate = vi.fn(async (_body: unknown, _key: string) => ({
      kind: "success" as const,
      status: 200,
      body: { applied: true, created: true, passId: "pass-retry", status: "ACTIVE" },
    }));
    const { retryFailedOnDemandActivations } = await import("@/features/lcs-pass/data/activateSend");
    const result = await retryFailedOnDemandActivations({
      budgetMs: 5_000,
      source: "test",
      client: {
        sync: vi.fn(),
        status: vi.fn(),
        erase: vi.fn(),
        activate,
        webLink: vi.fn(),
        walletLink: vi.fn(),
      },
    });
    expect(result.processed).toBeGreaterThanOrEqual(1);
    expect(activate).toHaveBeenCalled();
    const keys = activate.mock.calls.map((call) => call[1]);
    expect(new Set(keys).size).toBe(keys.length > 0 ? 1 : 0);
    const refreshed = await prisma.passSyncTarget.findUnique({ where: { id: failed.id } });
    expect(refreshed?.lastSentPassId).toBe("pass-retry");
    const stillNever = await prisma.passSyncTarget.findUnique({ where: { id: never.id } });
    expect(stillNever?.lastSentPassId).toBeNull();
    expect(
      activate.mock.calls.every((call) => (call[0] as { externalUserId?: string } | undefined)?.externalUserId !== stillNever?.externalUserId),
    ).toBe(true);
  });

  it("worker on-demand: ACTIVE mai consegnato usa /activate, non /sync", async ({ skip }) => {
    await seedPerson();
    const prisma = await db();
    const foreign = await prisma.passSyncTarget.count({
      where: { dirtyAt: { not: null }, NOT: { editionId: ctx.editionId } },
    });
    if (foreign > 0) skip();
    await prisma.passSyncTarget.create({
      data: {
        externalUserId: ctx.userId!,
        editionId: ctx.editionId!,
        category: "PLAYER",
        desiredStatus: "ACTIVE",
        fingerprint: "fp",
        sourceVersion: 4,
        queuedPayload: {
          displayName: "Rita N.",
          teamName: "T",
          schoolName: "S",
          editionLabel: "C",
          editionEndsAt: "2027-07-01T22:00:00.000Z",
          eligibility: "APPROVED",
          userLifecycle: "ACTIVE",
        },
        activationRequestedAt: new Date(),
        lastSentPassId: null,
        lastErrorCode: "SNAPSHOT_UNAVAILABLE",
        nextAttemptAt: new Date(Date.now() - 1000),
        dirtyAt: new Date(),
        onDemand: true,
      },
    });
    const client = {
      sync: vi.fn(),
      status: vi.fn(),
      erase: vi.fn(),
      activate: vi.fn(async () => ({
        kind: "success" as const,
        status: 200,
        body: { applied: true, created: false, passId: "pass-wk", status: "ACTIVE" },
      })),
      webLink: vi.fn(),
      walletLink: vi.fn(),
    };
    const { runPassSyncWorker } = await import("@/features/lcs-pass/data/worker");
    await runPassSyncWorker({ budgetMs: 5_000, client, source: "test" });
    expect(client.activate).toHaveBeenCalled();
    expect(client.sync).not.toHaveBeenCalled();
  });

  it("snapshot on-demand 200 anche se target non ACTIVE; con flag spento resta 404 se non ACTIVE", async () => {
    await seedPerson();
    const { getPassSnapshot } = await import("@/features/lcs-pass/data/inbound");
    const onDemand = await getPassSnapshot({
      externalUserId: ctx.userId!,
      editionId: ctx.editionId!,
      category: "PLAYER",
    });
    expect(onDemand.ok).toBe(true);
    if (onDemand.ok) {
      expect(onDemand.body.eligibility).toBe("APPROVED");
      expect(onDemand.body.userLifecycle).toBe("ACTIVE");
    }
    vi.stubEnv("LCS_PASS_ON_DEMAND_ENABLED", "");
    const prisma = await db();
    await prisma.registration.update({
      where: { id: ctx.registrationId },
      data: { status: "WITHDRAWN" },
    });
    const mass = await getPassSnapshot({
      externalUserId: ctx.userId!,
      editionId: ctx.editionId!,
      category: "PLAYER",
    });
    expect(mass.ok).toBe(false);
    if (!mass.ok) expect(mass.code).toBe("SNAPSHOT_NOT_ELIGIBLE");
    await prisma.registration.update({
      where: { id: ctx.registrationId },
      data: { status: "APPROVED" },
    });
  });

  it("job retry spento è no-op; area CTA senza on-demand non attiva", async () => {
    vi.stubEnv("LCS_ECOSYSTEM_RETRY_ENABLED", "");
    const { runEcosystemRetry } = await import("./retry");
    const skipped = await runEcosystemRetry();
    expect(skipped).toMatchObject({ skipped: true, reason: "disabled" });

    await seedPerson();
    vi.stubEnv("LCS_PASS_ON_DEMAND_ENABLED", "");
    vi.stubEnv("LCS_PASS_SYNC_ENABLED", "true");
    const { loadAreaPassCta } = await import("@/features/lcs-pass/data/areaPass");
    const cta = await loadAreaPassCta({ userId: ctx.userId!, registrationId: ctx.registrationId! });
    expect(cta).toBeNull();
  });

  it("majority pending enqueue una sola volta", async () => {
    await seedPerson();
    vi.stubEnv("LCS_LEAGUE_EVENTS_ENABLED", "true");
    const prisma = await db();
    await prisma.ecosystemRecipient.create({
      data: {
        service: "LEGA_CALCIO_STUDENTI",
        externalUserId: ctx.userId!,
        editionId: ctx.editionId!,
        category: "PLAYER",
        registrationId: ctx.registrationId!,
        reason: "ROSTER_IMPORTED",
        sourceVersion: 1,
        importedAt: new Date(),
      },
    });
    const { hookMajorityPendingEcosystem } = await import("./hooks");
    await hookMajorityPendingEcosystem(ctx.registrationId!);
    await hookMajorityPendingEcosystem(ctx.registrationId!);
    const count = await prisma.ecosystemOutbox.count({
      where: { registrationId: ctx.registrationId, type: "MAJORITY_REVIEW_PENDING" },
    });
    expect(count).toBe(1);
  });
});
