import "dotenv/config";
import { randomBytes } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HMAC_BODY_MAX_BYTES, hmacHeaders } from "@/features/lcs-pass/domain/hmac";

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

const SECRET = "ci-fake-hmac-secret-lega-current-32bytes";
const PREVIOUS = "ci-fake-hmac-secret-lega-previous-32b";
const PEPPER = "ci-fake-league-otp-pepper-example";

vi.mock("@/features/lcs-ecosystem/domain/otp", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/lcs-ecosystem/domain/otp")>();
  return { ...actual, createLeagueOtpCode: () => "123456" };
});

async function db() {
  const { prisma } = await import("@/shared/lib/prisma");
  return prisma;
}

function leagueUuid(suffix: string) {
  return `aaaaaaaa-bbbb-4ccc-8ddd-${suffix.replace(/[^a-f0-9]/gi, "0").padEnd(12, "0").slice(0, 12)}`;
}

function signedRequest(input: {
  method: string;
  path: string;
  body?: unknown;
  secret?: string;
  timestamp?: number;
  nonce?: string;
  idempotencyKey?: string;
}) {
  const rawBody =
    input.body === undefined ? Buffer.alloc(0) : Buffer.isBuffer(input.body) ? input.body : Buffer.from(JSON.stringify(input.body));
  const url = new URL(input.path, "http://127.0.0.1");
  const headers = hmacHeaders({
    serviceId: "lega-calcio-studenti",
    secret: input.secret ?? SECRET,
    method: input.method,
    pathWithQuery: url.pathname + url.search,
    rawBody,
    nowSeconds: input.timestamp,
    nonce: input.nonce,
  });
  const h = new Headers(headers);
  if (input.idempotencyKey) h.set("Idempotency-Key", input.idempotencyKey);
  if (rawBody.byteLength > 0) h.set("Content-Type", "application/json");
  return new Request(url, {
    method: input.method,
    headers: h,
    body: rawBody.byteLength > 0 ? new Uint8Array(rawBody) : undefined,
  });
}

describe.skipIf(!hasLocalDatabase)("S2S Lega comportamentale (DB locale)", () => {
  const suffix = randomBytes(4).toString("hex");
  const ctx: {
    competitionId?: string;
    editionId?: string;
    teamId?: string;
    userId?: string;
    registrationId?: string;
    email?: string;
    minorUserId?: string;
    minorRegistrationId?: string;
    otherUserId?: string;
    otherRegistrationId?: string;
  } = {};

  beforeEach(() => {
    vi.stubEnv("LCS_LEAGUE_S2S_READ_ENABLED", "true");
    vi.stubEnv("LCS_LEAGUE_S2S_WRITE_ENABLED", "true");
    vi.stubEnv("LCS_LEAGUE_INBOUND_HMAC_SECRET", SECRET);
    vi.stubEnv("LCS_LEAGUE_INBOUND_HMAC_SECRET_PREVIOUS", PREVIOUS);
    vi.stubEnv("LCS_LEAGUE_INBOUND_SERVICE_ID", "lega-calcio-studenti");
    vi.stubEnv("LCS_LEAGUE_OTP_PEPPER", PEPPER);
    vi.stubEnv("LCS_PUBLIC_PROFILE_CONSENT_ENABLED", "");
    vi.stubEnv("LCS_LEAGUE_EVENTS_ENABLED", "true");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    if (!hasLocalDatabase) return;
    const prisma = await db();
    await prisma.leagueLinkOtp.deleteMany({ where: { leagueAccountId: { startsWith: "aaaaaaaa-bbbb-4ccc-8ddd-" } } });
    await prisma.leagueAccountLink.deleteMany({ where: { leagueAccountId: { startsWith: "aaaaaaaa-bbbb-4ccc-8ddd-" } } });
    await prisma.ecosystemRecipient.deleteMany({ where: { externalUserId: { in: [ctx.userId, ctx.minorUserId, ctx.otherUserId].filter(Boolean) as string[] } } });
    await prisma.leagueInboundNonce.deleteMany({ where: { serviceId: "lega-calcio-studenti" } });
    await prisma.leagueInboundIdempotency.deleteMany({ where: { serviceId: "lega-calcio-studenti" } });
    await prisma.rateLimitHit.deleteMany({ where: { key: { startsWith: "s2s:" } } });
    if (ctx.competitionId) {
      await prisma.consentChoice.deleteMany({ where: { registration: { edition: { competitionId: ctx.competitionId } } } });
      await prisma.guardianAuthorization.deleteMany({ where: { registration: { edition: { competitionId: ctx.competitionId } } } });
      await prisma.guardian.deleteMany({ where: { playerProfile: { user: { email: { contains: suffix } } } } });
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
      data: { name: `Eco Cup ${suffix}`, slug: `eco-${suffix}` },
    });
    const edition = await prisma.edition.create({
      data: {
        competitionId: competition.id,
        name: "2026",
        year: 2026,
        endsAt: new Date("2027-06-01T22:00:00.000Z"),
        passSyncStartedAt: new Date(),
      },
    });
    const school = await prisma.school.create({ data: { name: `Liceo ${suffix}` } });
    const team = await prisma.team.create({
      data: {
        editionId: edition.id,
        schoolId: school.id,
        name: `Azzurri ${suffix}`,
        inviteCode: `E-${suffix}`,
        registrationToken: `tok-e-${suffix}`,
      },
    });
    const adult = await prisma.user.create({
      data: {
        email: `adult-${suffix}@example.test`,
        emailVerified: new Date(),
        lifecycleStatus: "ACTIVE",
      },
    });
    const adultProfile = await prisma.playerProfile.create({
      data: {
        userId: adult.id,
        firstName: "Mario",
        lastName: "Rossi",
        birthDate: new Date("1990-03-15T00:00:00.000Z"),
      },
    });
    const adultReg = await prisma.registration.create({
      data: {
        playerProfileId: adultProfile.id,
        teamId: team.id,
        editionId: edition.id,
        category: "PLAYER",
        status: "APPROVED",
      },
    });
    const minor = await prisma.user.create({
      data: {
        email: `minor-${suffix}@example.test`,
        emailVerified: new Date(),
        lifecycleStatus: "ACTIVE",
      },
    });
    const minorProfile = await prisma.playerProfile.create({
      data: {
        userId: minor.id,
        firstName: "Luca",
        lastName: "Bianchi",
        birthDate: new Date("2012-06-01T00:00:00.000Z"),
      },
    });
    const minorReg = await prisma.registration.create({
      data: {
        playerProfileId: minorProfile.id,
        teamId: team.id,
        editionId: edition.id,
        category: "PLAYER",
        status: "APPROVED",
      },
    });
    const other = await prisma.user.create({
      data: {
        email: `other-${suffix}@example.test`,
        emailVerified: new Date(),
        lifecycleStatus: "ACTIVE",
      },
    });
    const otherProfile = await prisma.playerProfile.create({
      data: {
        userId: other.id,
        firstName: "Sara",
        lastName: "Verdi",
        birthDate: new Date("1992-01-01T00:00:00.000Z"),
      },
    });
    const otherReg = await prisma.registration.create({
      data: {
        playerProfileId: otherProfile.id,
        teamId: team.id,
        editionId: edition.id,
        category: "PLAYER",
        status: "IN_PROGRESS",
      },
    });
    await prisma.guardian.create({
      data: {
        playerProfileId: minorProfile.id,
        firstName: "Anna",
        lastName: "Bianchi",
        relationship: "madre",
        email: `guardian-${suffix}@example.test`,
        kind: "PRIMARY",
      },
    });
    ctx.competitionId = competition.id;
    ctx.editionId = edition.id;
    ctx.teamId = team.id;
    ctx.userId = adult.id;
    ctx.registrationId = adultReg.id;
    ctx.email = adult.email;
    ctx.minorUserId = minor.id;
    ctx.minorRegistrationId = minorReg.id;
    ctx.otherUserId = other.id;
    ctx.otherRegistrationId = otherReg.id;
  }

  it("HMAC: firma valida, firma errata, timestamp scaduto, nonce replay, chiave precedente, body >16KiB", async () => {
    await seed();
    const { GET } = await import("@/app/api/s2s/lega-calcio-studenti/roster/route");
    const path = `/api/s2s/lega-calcio-studenti/roster?editionId=${ctx.editionId}`;
    const ok = await GET(signedRequest({ method: "GET", path }));
    expect(ok.status).toBe(200);

    const bad = await GET(signedRequest({ method: "GET", path, secret: "wrong-secret-not-lega-32bytes!!!!" }));
    expect(bad.status).toBe(401);
    await expect(bad.json()).resolves.toMatchObject({ error: { code: "BAD_SIGNATURE" } });

    const stale = await GET(
      signedRequest({ method: "GET", path, timestamp: Math.floor(Date.now() / 1000) - 301 }),
    );
    expect(stale.status).toBe(401);
    await expect(stale.json()).resolves.toMatchObject({ error: { code: "STALE_TIMESTAMP" } });

    const nonce = randomBytes(8).toString("hex");
    const first = await GET(signedRequest({ method: "GET", path, nonce }));
    expect(first.status).toBe(200);
    const replay = await GET(signedRequest({ method: "GET", path, nonce }));
    expect(replay.status).toBe(401);
    await expect(replay.json()).resolves.toMatchObject({ error: { code: "REPLAY_NONCE" } });

    const prev = await GET(signedRequest({ method: "GET", path, secret: PREVIOUS }));
    expect(prev.status).toBe(200);

    const oversized = signedRequest({ method: "GET", path });
    oversized.headers.set("content-length", String(HMAC_BODY_MAX_BYTES + 1));
    const hugeHeader = await GET(oversized);
    expect(hugeHeader.status).toBe(400);
    await expect(hugeHeader.json()).resolves.toMatchObject({ error: { code: "INVALID_PAYLOAD" } });

    const { POST } = await import("@/app/api/s2s/lega-calcio-studenti/roster/import-ack/route");
    const hugeBody = await POST(
      signedRequest({
        method: "POST",
        path: "/api/s2s/lega-calcio-studenti/roster/import-ack",
        body: Buffer.alloc(HMAC_BODY_MAX_BYTES + 1, 97),
        idempotencyKey: `huge-${suffix}`,
      }),
    );
    expect(hugeBody.status).toBe(400);
    await expect(hugeBody.json()).resolves.toMatchObject({ error: { code: "INVALID_PAYLOAD" } });

    const prisma = await db();
    await prisma.rateLimitHit.createMany({
      data: Array.from({ length: 60 }, () => ({
        key: "s2s:lega-calcio-studenti:/api/s2s/lega-calcio-studenti/roster",
      })),
    });
    const limited = await GET(signedRequest({ method: "GET", path }));
    expect(limited.status).toBe(429);
    await expect(limited.json()).resolves.toMatchObject({ error: { code: "RATE_LIMITED" } });
  });

  it("flag lettura spento: 503 LEAGUE_S2S_DISABLED", async () => {
    vi.stubEnv("LCS_LEAGUE_S2S_READ_ENABLED", "");
    const { GET } = await import("@/app/api/s2s/lega-calcio-studenti/roster/route");
    const res = await GET(
      signedRequest({ method: "GET", path: `/api/s2s/lega-calcio-studenti/roster?editionId=x` }),
    );
    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toMatchObject({ error: { code: "LEAGUE_S2S_DISABLED" } });
  });

  it("roster: solo APPROVED, niente email, limit max 100, cursore opaco, lastName da fullSurnameAllowed", async () => {
    await seed();
    const { exportLeagueRoster } = await import("./roster");
    const page = await exportLeagueRoster({
      editionId: ctx.editionId!,
      limit: "1",
    });
    expect(page.ok).toBe(true);
    if (!page.ok) return;
    expect(page.members.length).toBe(1);
    expect(page.nextCursor).toBeTruthy();
    expect(page.nextCursor).not.toMatch(/cl[a-z]/i);
    const all = await exportLeagueRoster({ editionId: ctx.editionId!, limit: "500" });
    expect(all.ok).toBe(true);
    if (!all.ok) return;
    expect(all.members.length).toBeLessThanOrEqual(100);
    expect(all.members.every((row) => row.eligibility === "APPROVED")).toBe(true);
    expect(all.members.some((row) => row.registrationId === ctx.otherRegistrationId)).toBe(false);
    const adult = all.members.find((row) => row.registrationId === ctx.registrationId);
    expect(adult?.lastName).toBe("Rossi");
    expect(adult?.consents.fullSurnameAllowed).toBe(true);
    expect(adult?.consents.publicProfileAllowed).toBe(false);
    expect(adult?.consents.statsAllowed).toBe(false);
    const minor = all.members.find((row) => row.registrationId === ctx.minorRegistrationId);
    expect(minor?.lastName).toBeNull();
    const serialized = JSON.stringify(all.members);
    expect(serialized).not.toContain("@example.test");
    expect(serialized).not.toContain("guardian");
  });

  it("idempotenza: replay stessa risposta, 409 body diverso, riga scaduta è miss, errore non occupa la chiave", async () => {
    await seed();
    const { POST } = await import("@/app/api/s2s/lega-calcio-studenti/roster/import-ack/route");
    const key = `ack-${suffix}-replay`;
    const body = {
      editionId: ctx.editionId,
      members: [
        {
          externalUserId: ctx.userId,
          registrationId: ctx.registrationId,
          category: "PLAYER",
          sourceVersion: 1,
        },
      ],
    };
    const first = await POST(
      signedRequest({ method: "POST", path: "/api/s2s/lega-calcio-studenti/roster/import-ack", body, idempotencyKey: key }),
    );
    expect(first.status).toBe(200);
    const firstJson = await first.json();
    const replay = await POST(
      signedRequest({ method: "POST", path: "/api/s2s/lega-calcio-studenti/roster/import-ack", body, idempotencyKey: key }),
    );
    expect(replay.status).toBe(200);
    await expect(replay.json()).resolves.toEqual(firstJson);

    const conflict = await POST(
      signedRequest({
        method: "POST",
        path: "/api/s2s/lega-calcio-studenti/roster/import-ack",
        body: { ...body, members: [{ ...body.members[0], sourceVersion: 2 }] },
        idempotencyKey: key,
      }),
    );
    expect(conflict.status).toBe(409);
    await expect(conflict.json()).resolves.toMatchObject({ error: { code: "IDEMPOTENCY_CONFLICT" } });

    const errKey = `ack-${suffix}-err`;
    const bad = await POST(
      signedRequest({
        method: "POST",
        path: "/api/s2s/lega-calcio-studenti/roster/import-ack",
        body: { editionId: ctx.editionId },
        idempotencyKey: errKey,
      }),
    );
    expect(bad.status).toBe(400);
    const prisma = await db();
    const occupied = await prisma.leagueInboundIdempotency.findUnique({
      where: { serviceId_idempotencyKey: { serviceId: "lega-calcio-studenti", idempotencyKey: errKey } },
    });
    expect(occupied).toBeNull();

    await prisma.leagueInboundIdempotency.updateMany({
      where: { idempotencyKey: key },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const afterExpiry = await POST(
      signedRequest({
        method: "POST",
        path: "/api/s2s/lega-calcio-studenti/roster/import-ack",
        body: { ...body, members: [{ ...body.members[0], sourceVersion: 3 }] },
        idempotencyKey: key,
      }),
    );
    expect(afterExpiry.status).toBe(200);
  });

  it("import-ack mantiene ACCOUNT_LINKED; unack verifica registrationId e non tocca altre persone", async () => {
    await seed();
    const prisma = await db();
    const { applyImportAck } = await import("./importAck");
    const { applyImportUnack } = await import("./importUnack");
    await applyImportAck({
      editionId: ctx.editionId,
      members: [
        {
          externalUserId: ctx.userId,
          registrationId: ctx.registrationId,
          category: "PLAYER",
          sourceVersion: 4,
        },
      ],
    });
    await prisma.leagueAccountLink.create({
      data: {
        externalUserId: ctx.userId!,
        leagueAccountId: leagueUuid(`${suffix}aa`),
        editionId: ctx.editionId,
        status: "LINKED",
        linkedAt: new Date(),
      },
    });
    await applyImportAck({
      editionId: ctx.editionId,
      members: [
        {
          externalUserId: ctx.userId,
          registrationId: ctx.registrationId,
          category: "PLAYER",
          sourceVersion: 5,
        },
      ],
    });
    const linked = await prisma.ecosystemRecipient.findFirst({
      where: { externalUserId: ctx.userId, editionId: ctx.editionId },
    });
    expect(linked?.reason).toBe("ACCOUNT_LINKED");

    const wrong = await applyImportUnack({
      editionId: ctx.editionId,
      members: [
        {
          externalUserId: ctx.userId,
          registrationId: ctx.otherRegistrationId,
          category: "PLAYER",
        },
      ],
    });
    expect(wrong.ok).toBe(true);
    if (wrong.ok) {
      expect(wrong.body.rejected.length).toBe(1);
      expect(wrong.body.rejected[0]?.registrationId).toBe(ctx.otherRegistrationId);
    }
    const untouched = await prisma.ecosystemRecipient.findFirst({
      where: { externalUserId: ctx.userId, editionId: ctx.editionId },
    });
    expect(untouched?.unackedAt).toBeNull();

    const unack = await applyImportUnack({
      editionId: ctx.editionId,
      members: [
        {
          externalUserId: ctx.userId,
          registrationId: ctx.registrationId,
          category: "PLAYER",
        },
      ],
    });
    expect(unack.ok).toBe(true);
    const after = await prisma.ecosystemRecipient.findFirst({
      where: { externalUserId: ctx.userId, editionId: ctx.editionId },
    });
    expect(after?.unackedAt).not.toBeNull();
    expect(after?.revokedAt).toBeNull();

    const { enqueueRegistrationEvent, enqueueUserEvent } = await import("./outbox");
    const editionEvent = await enqueueRegistrationEvent({
      registrationId: ctx.registrationId!,
      type: "ROSTER_UPSERT",
    });
    expect(editionEvent).toBeNull();
    const userEvent = await enqueueUserEvent({
      externalUserId: ctx.userId!,
      type: "ACCOUNT_LINK_REVOKED",
      sourceVersion: 9,
      data: { linkStatus: "REVOKED" },
    });
    expect(userEvent?.type).toBe("ACCOUNT_LINK_REVOKED");
    expect(userEvent?.editionId).toBeNull();
  });

  it("match: linked, not_matched, emailVerified false, conflitto, non importato", async () => {
    await seed();
    const prisma = await db();
    await prisma.leagueAccountLink.deleteMany({ where: { externalUserId: ctx.userId } });
    await prisma.ecosystemRecipient.deleteMany({ where: { externalUserId: ctx.userId } });
    const { matchLeagueAccount } = await import("./accountLink");
    const account = leagueUuid(`${suffix}m1`);
    const unverified = await matchLeagueAccount({
      leagueAccountId: account,
      editionId: ctx.editionId,
      email: ctx.email,
      emailVerified: false,
    });
    expect(unverified).toMatchObject({ ok: true, body: { result: "not_matched" } });

    const notImported = await matchLeagueAccount({
      leagueAccountId: account,
      editionId: ctx.editionId,
      email: ctx.email,
      emailVerified: true,
    });
    expect(notImported).toMatchObject({ ok: true, body: { result: "not_matched" } });

    await prisma.ecosystemRecipient.upsert({
      where: {
        service_externalUserId_editionId_category: {
          service: "LEGA_CALCIO_STUDENTI",
          externalUserId: ctx.userId!,
          editionId: ctx.editionId!,
          category: "PLAYER",
        },
      },
      create: {
        service: "LEGA_CALCIO_STUDENTI",
        externalUserId: ctx.userId!,
        editionId: ctx.editionId!,
        category: "PLAYER",
        registrationId: ctx.registrationId!,
        reason: "ROSTER_IMPORTED",
        sourceVersion: 1,
        importedAt: new Date(),
      },
      update: { importedAt: new Date(), unackedAt: null, revokedAt: null },
    });
    const linked = await matchLeagueAccount({
      leagueAccountId: account,
      editionId: ctx.editionId,
      email: ctx.email,
      emailVerified: true,
    });
    expect(linked).toMatchObject({ ok: true, body: { result: "linked", externalUserId: ctx.userId } });

    const conflict = await matchLeagueAccount({
      leagueAccountId: leagueUuid(`${suffix}m2`),
      editionId: ctx.editionId,
      email: ctx.email,
      emailVerified: true,
    });
    expect(conflict).toMatchObject({ ok: true, body: { result: "not_matched" } });
  });

  it("OTP: solo User.email verificata, mai genitore; scadenza, 5 tentativi, cooldown, monouso, 409 conflitto", async () => {
    await seed();
    const prisma = await db();
    await prisma.leagueAccountLink.deleteMany({ where: { externalUserId: ctx.userId } });
    await prisma.leagueLinkOtp.deleteMany({ where: { externalUserId: ctx.userId } });
    await prisma.ecosystemRecipient.upsert({
      where: {
        service_externalUserId_editionId_category: {
          service: "LEGA_CALCIO_STUDENTI",
          externalUserId: ctx.userId!,
          editionId: ctx.editionId!,
          category: "PLAYER",
        },
      },
      create: {
        service: "LEGA_CALCIO_STUDENTI",
        externalUserId: ctx.userId!,
        editionId: ctx.editionId!,
        category: "PLAYER",
        registrationId: ctx.registrationId!,
        reason: "ROSTER_IMPORTED",
        sourceVersion: 1,
        importedAt: new Date(),
      },
      update: { importedAt: new Date(), unackedAt: null, revokedAt: null },
    });
    const { requestLeagueOtp, verifyLeagueOtp } = await import("./otp");
    const account = leagueUuid(`${suffix}o1`);
    const req1 = await requestLeagueOtp({
      leagueAccountId: account,
      registrationId: ctx.registrationId,
      editionId: ctx.editionId,
    });
    expect(req1.ok).toBe(true);
    if (!req1.ok) return;
    const challengeId = req1.body.challengeId;
    const emails = await prisma.emailMessage.findMany({
      where: { purpose: "LEAGUE_LINK_OTP", userId: ctx.userId },
    });
    expect(emails.length).toBeGreaterThan(0);
    expect(emails.every((row) => row.toAddress === ctx.email)).toBe(true);
    expect(emails.some((row) => row.toAddress.includes("guardian"))).toBe(false);

    const cooldown = await requestLeagueOtp({
      leagueAccountId: account,
      registrationId: ctx.registrationId,
      editionId: ctx.editionId,
    });
    expect(cooldown.ok).toBe(true);
    if (cooldown.ok) expect(cooldown.body.challengeId).toBe(challengeId);
    expect(await prisma.emailMessage.count({ where: { purpose: "LEAGUE_LINK_OTP", userId: ctx.userId } })).toBe(
      emails.length,
    );

    await prisma.leagueLinkOtp.update({
      where: { challengeId },
      data: { expiresAt: new Date(Date.now() - 1000), createdAt: new Date(Date.now() - 61_000) },
    });
    const expired = await verifyLeagueOtp({ challengeId, leagueAccountId: account, code: "123456" });
    expect(expired).toMatchObject({ ok: false, status: 401 });

    const fresh = await requestLeagueOtp({
      leagueAccountId: account,
      registrationId: ctx.registrationId,
      editionId: ctx.editionId,
    });
    expect(fresh.ok).toBe(true);
    if (!fresh.ok) return;
    await prisma.leagueLinkOtp.updateMany({
      where: { challengeId: fresh.body.challengeId },
      data: { createdAt: new Date(Date.now() - 61_000), expiresAt: new Date(Date.now() + 600_000) },
    });
    const lockedChallenge = fresh.body.challengeId;
    for (let i = 0; i < 5; i += 1) {
      const miss = await verifyLeagueOtp({
        challengeId: lockedChallenge,
        leagueAccountId: account,
        code: "000000",
      });
      expect(miss).toMatchObject({ ok: false, status: 401 });
    }
    const sixth = await verifyLeagueOtp({
      challengeId: lockedChallenge,
      leagueAccountId: account,
      code: "123456",
    });
    expect(sixth).toMatchObject({ ok: false, status: 401 });

    const monoReq = await requestLeagueOtp({
      leagueAccountId: account,
      registrationId: ctx.registrationId,
      editionId: ctx.editionId,
    });
    expect(monoReq.ok).toBe(true);
    if (!monoReq.ok) return;
    await prisma.leagueLinkOtp.updateMany({
      where: { challengeId: monoReq.body.challengeId },
      data: { createdAt: new Date(Date.now() - 61_000), attempts: 0, expiresAt: new Date(Date.now() + 600_000) },
    });
    const ok = await verifyLeagueOtp({
      challengeId: monoReq.body.challengeId,
      leagueAccountId: account,
      code: "123456",
    });
    expect(ok).toMatchObject({ ok: true, body: { linked: true, externalUserId: ctx.userId } });
    const reuse = await verifyLeagueOtp({
      challengeId: monoReq.body.challengeId,
      leagueAccountId: account,
      code: "123456",
    });
    expect(reuse).toMatchObject({ ok: false, status: 401 });

    await prisma.leagueLinkOtp.create({
      data: {
        challengeId: `clxchal${suffix}conf`,
        externalUserId: ctx.minorUserId!,
        registrationId: ctx.minorRegistrationId!,
        leagueAccountId: account,
        codeHash: (await import("../domain/otp")).hashLeagueOtpCode({
          pepper: PEPPER,
          challengeId: `clxchal${suffix}conf`,
          code: "123456",
        }),
        expiresAt: new Date(Date.now() + 600_000),
        maxAttempts: 5,
      },
    });
    await prisma.ecosystemRecipient.upsert({
      where: {
        service_externalUserId_editionId_category: {
          service: "LEGA_CALCIO_STUDENTI",
          externalUserId: ctx.minorUserId!,
          editionId: ctx.editionId!,
          category: "PLAYER",
        },
      },
      create: {
        service: "LEGA_CALCIO_STUDENTI",
        externalUserId: ctx.minorUserId!,
        editionId: ctx.editionId!,
        category: "PLAYER",
        registrationId: ctx.minorRegistrationId!,
        reason: "ROSTER_IMPORTED",
        sourceVersion: 1,
        importedAt: new Date(),
      },
      update: { importedAt: new Date(), unackedAt: null, revokedAt: null },
    });
    const conflict = await verifyLeagueOtp({
      challengeId: `clxchal${suffix}conf`,
      leagueAccountId: account,
      code: "123456",
    });
    expect(conflict).toMatchObject({ ok: false, status: 409, code: "LINK_UNAVAILABLE" });
  });

  it("rate limit per leagueAccountId e registrationId", async () => {
    await seed();
    const prisma = await db();
    const account = leagueUuid(`${suffix}rl`);
    await prisma.rateLimitHit.createMany({
      data: Array.from({ length: 10 }, () => ({ key: `s2s:lega:match:account:${account}` })),
    });
    const { matchLeagueAccount } = await import("./accountLink");
    const limited = await matchLeagueAccount({
      leagueAccountId: account,
      editionId: ctx.editionId,
      email: ctx.email,
      emailVerified: true,
    });
    expect(limited).toMatchObject({ ok: false, status: 429, code: "RATE_LIMITED" });

    await prisma.rateLimitHit.createMany({
      data: Array.from({ length: 5 }, () => ({ key: `s2s:lega:otp-req:reg:${ctx.registrationId}` })),
    });
    const { requestLeagueOtp } = await import("./otp");
    const otpLimited = await requestLeagueOtp({
      leagueAccountId: leagueUuid(`${suffix}r2`),
      registrationId: ctx.registrationId,
      editionId: ctx.editionId,
    });
    expect(otpLimited).toMatchObject({ ok: false, status: 429, code: "RATE_LIMITED" });
  });
});
