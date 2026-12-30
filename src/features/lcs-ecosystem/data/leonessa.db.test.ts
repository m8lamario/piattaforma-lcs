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

const SECRET = "ci-fake-hmac-secret-leonessa-current32";
const PREVIOUS = "ci-fake-hmac-secret-leonessa-prev-32b";
const PEPPER = "ci-fake-leonessa-otp-pepper-example";
const LEAGUE_SECRET = "ci-fake-hmac-secret-lega-current-32bytes";

vi.mock("@/features/lcs-ecosystem/domain/otp", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/lcs-ecosystem/domain/otp")>();
  return { ...actual, createLeagueOtpCode: () => "123456" };
});

async function db() {
  const { prisma } = await import("@/shared/lib/prisma");
  return prisma;
}

function leoUuid(label: string) {
  const hex = Buffer.from(label, "utf8").toString("hex").padStart(12, "0").slice(-12);
  return `bbbbbbbb-cccc-4ddd-8eee-${hex}`;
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
    serviceId: "leonessa-app",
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

describe.skipIf(!hasLocalDatabase)("S2S Leonessa App (DB locale)", () => {
  const suffix = randomBytes(4).toString("hex");
  const ctx: {
    competitionId?: string;
    editionId?: string;
    userId?: string;
    registrationId?: string;
    email?: string;
    staffUserId?: string;
    staffRegistrationId?: string;
    guardianEmail?: string;
    minorUserId?: string;
    parentPlayerEmail?: string;
    parentPlayerUserId?: string;
  } = {};

  beforeEach(() => {
    vi.stubEnv("LCS_LEONESSA_ACCOUNT_LINK_ENABLED", "true");
    vi.stubEnv("LCS_LEONESSA_EVENTS_ENABLED", "true");
    vi.stubEnv("LCS_LEONESSA_INBOUND_HMAC_SECRET", SECRET);
    vi.stubEnv("LCS_LEONESSA_INBOUND_HMAC_SECRET_PREVIOUS", PREVIOUS);
    vi.stubEnv("LCS_LEONESSA_INBOUND_SERVICE_ID", "leonessa-app");
    vi.stubEnv("LCS_LEONESSA_OTP_PEPPER", PEPPER);
    vi.stubEnv("LCS_LEAGUE_INBOUND_HMAC_SECRET", LEAGUE_SECRET);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    if (!hasLocalDatabase) return;
    const prisma = await db();
    await prisma.leonessaLinkOtp.deleteMany({ where: { leonessaUserId: { startsWith: "bbbbbbbb-cccc-4ddd-8eee-" } } });
    await prisma.leonessaAccountLink.deleteMany({ where: { leonessaUserId: { startsWith: "bbbbbbbb-cccc-4ddd-8eee-" } } });
    await prisma.leagueInboundNonce.deleteMany({ where: { serviceId: "leonessa-app" } });
    await prisma.leagueInboundIdempotency.deleteMany({ where: { serviceId: "leonessa-app" } });
    await prisma.ecosystemOutbox.deleteMany({
      where: { OR: [{ service: "LEONESSA_APP" }, { externalUserId: { contains: suffix } }] },
    });
    await prisma.rateLimitHit.deleteMany({ where: { key: { startsWith: "s2s:leonessa" } } });
    if (ctx.editionId) {
      await prisma.passSyncTarget.deleteMany({ where: { editionId: ctx.editionId } });
    }
    if (ctx.competitionId) {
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
      data: { name: `Leo Cup ${suffix}`, slug: `leo-${suffix}` },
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
    const school = await prisma.school.create({ data: { name: `Leo Liceo ${suffix}` } });
    const team = await prisma.team.create({
      data: {
        editionId: edition.id,
        schoolId: school.id,
        name: `Leonessa ${suffix}`,
        inviteCode: `L-${suffix}`,
        registrationToken: `tok-l-${suffix}`,
      },
    });
    const adult = await prisma.user.create({
      data: { email: `leo-adult-${suffix}@example.test`, emailVerified: new Date(), lifecycleStatus: "ACTIVE" },
    });
    const adultProfile = await prisma.playerProfile.create({
      data: { userId: adult.id, firstName: "Lara", lastName: "Conti", birthDate: new Date("1991-02-02T00:00:00.000Z") },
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
    const staff = await prisma.user.create({
      data: { email: `leo-staff-${suffix}@example.test`, emailVerified: new Date(), lifecycleStatus: "ACTIVE" },
    });
    const staffProfile = await prisma.playerProfile.create({
      data: { userId: staff.id, firstName: "Stefano", lastName: "Staff", birthDate: new Date("1985-05-05T00:00:00.000Z") },
    });
    const staffReg = await prisma.registration.create({
      data: {
        playerProfileId: staffProfile.id,
        teamId: team.id,
        editionId: edition.id,
        category: "STAFF",
        status: "APPROVED",
      },
    });
    const minor = await prisma.user.create({
      data: { email: `leo-minor-${suffix}@example.test`, emailVerified: new Date(), lifecycleStatus: "ACTIVE" },
    });
    const minorProfile = await prisma.playerProfile.create({
      data: { userId: minor.id, firstName: "Leo", lastName: "Piccolo", birthDate: new Date("2013-01-01T00:00:00.000Z") },
    });
    await prisma.registration.create({
      data: {
        playerProfileId: minorProfile.id,
        teamId: team.id,
        editionId: edition.id,
        category: "PLAYER",
        status: "APPROVED",
      },
    });
    const guardianEmail = `leo-guardian-${suffix}@example.test`;
    await prisma.guardian.create({
      data: {
        playerProfileId: minorProfile.id,
        firstName: "Anna",
        lastName: "Piccolo",
        relationship: "madre",
        email: guardianEmail,
        kind: "PRIMARY",
      },
    });
    ctx.competitionId = competition.id;
    ctx.editionId = edition.id;
    ctx.userId = adult.id;
    ctx.registrationId = adultReg.id;
    ctx.email = adult.email;
    ctx.staffUserId = staff.id;
    ctx.staffRegistrationId = staffReg.id;
    ctx.guardianEmail = guardianEmail;
    ctx.minorUserId = minor.id;
    const parentEmail = `leo-same-${suffix}@example.test`;
    const parentPlayer = await prisma.user.create({
      data: { email: parentEmail, emailVerified: new Date(), lifecycleStatus: "ACTIVE" },
    });
    const parentProfile = await prisma.playerProfile.create({
      data: {
        userId: parentPlayer.id,
        firstName: "Pietro",
        lastName: "Genitore",
        birthDate: new Date("2012-02-02T00:00:00.000Z"),
      },
    });
    await prisma.registration.create({
      data: {
        playerProfileId: parentProfile.id,
        teamId: team.id,
        editionId: edition.id,
        category: "PLAYER",
        status: "APPROVED",
      },
    });
    await prisma.guardian.create({
      data: {
        playerProfileId: parentProfile.id,
        firstName: "Pietro",
        lastName: "Genitore",
        relationship: "padre",
        email: parentEmail,
        kind: "PRIMARY",
      },
    });
    ctx.parentPlayerEmail = parentEmail;
    ctx.parentPlayerUserId = parentPlayer.id;
  }

  it("flag spento: 503 LEONESSA_S2S_DISABLED", async () => {
    vi.stubEnv("LCS_LEONESSA_ACCOUNT_LINK_ENABLED", "");
    const { POST } = await import("@/app/api/s2s/leonessa-app/account-links/match/route");
    const res = await POST(
      signedRequest({
        method: "POST",
        path: "/api/s2s/leonessa-app/account-links/match",
        body: { leonessaUserId: leoUuid(`${suffix}aa`), email: "a@b.c", emailVerified: true },
        idempotencyKey: `off-${suffix}`,
      }),
    );
    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toMatchObject({ error: { code: "LEONESSA_S2S_DISABLED" } });
  });

  it("HMAC: firma, nonce, segreto Lega rifiutato, body >16KiB", async () => {
    await seed();
    const { GET } = await import("@/app/api/s2s/leonessa-app/account-links/status/route");
    const path = `/api/s2s/leonessa-app/account-links/status?leonessaUserId=${leoUuid(`${suffix}st`)}`;
    const ok = await GET(signedRequest({ method: "GET", path }));
    expect(ok.status).toBe(200);

    const bad = await GET(signedRequest({ method: "GET", path, secret: LEAGUE_SECRET }));
    expect(bad.status).toBe(401);

    const nonce = randomBytes(8).toString("hex");
    const first = await GET(signedRequest({ method: "GET", path, nonce }));
    expect(first.status).toBe(200);
    const replay = await GET(signedRequest({ method: "GET", path, nonce }));
    expect(replay.status).toBe(401);

    const { POST } = await import("@/app/api/s2s/leonessa-app/account-links/match/route");
    const huge = await POST(
      signedRequest({
        method: "POST",
        path: "/api/s2s/leonessa-app/account-links/match",
        body: Buffer.alloc(HMAC_BODY_MAX_BYTES + 1, 97),
        idempotencyKey: `huge-leo-${suffix}`,
      }),
    );
    expect(huge.status).toBe(400);
  });

  it("match: UUID, emailVerified, REVOKED non ricollega, conflitto, email genitore, staff, registrations", async () => {
    await seed();
    const prisma = await db();
    const { matchLeonessaAccount } = await import("./leonessaLink");
    const account = leoUuid(`${suffix}m1`);

    const badUuid = await matchLeonessaAccount({
      leonessaUserId: "not-a-uuid",
      email: ctx.email,
      emailVerified: true,
    });
    expect(badUuid).toMatchObject({ ok: false, status: 400 });

    const unverified = await matchLeonessaAccount({
      leonessaUserId: account,
      email: ctx.email,
      emailVerified: false,
    });
    expect(unverified).toMatchObject({ ok: true, body: { result: "not_matched" } });

    const guardianOnly = await matchLeonessaAccount({
      leonessaUserId: leoUuid(`${suffix}mg`),
      email: ctx.guardianEmail,
      emailVerified: true,
    });
    expect(guardianOnly).toMatchObject({ ok: true, body: { result: "not_matched" } });

    const coinciding = await matchLeonessaAccount({
      leonessaUserId: leoUuid(`${suffix}mp`),
      email: ctx.parentPlayerEmail,
      emailVerified: true,
    });
    expect(coinciding).toMatchObject({
      ok: true,
      body: { result: "linked", externalUserId: ctx.parentPlayerUserId },
    });
    await prisma.leonessaAccountLink.deleteMany({ where: { leonessaUserId: leoUuid(`${suffix}mp`) } });

    const linked = await matchLeonessaAccount({
      leonessaUserId: account,
      email: ctx.email,
      emailVerified: true,
    });
    expect(linked.ok).toBe(true);
    if (linked.ok && linked.body.result === "linked") {
      expect(linked.body.externalUserId).toBe(ctx.userId);
      expect(linked.body.registrations[0]).toMatchObject({
        editionId: ctx.editionId,
        category: "PLAYER",
        registrationStatus: "APPROVED",
      });
      expect(linked.body.registrations[0]?.editionLabel).toContain("2026");
      expect(typeof linked.body.registrations[0]?.passAvailable).toBe("boolean");
    }

    const conflict = await matchLeonessaAccount({
      leonessaUserId: leoUuid(`${suffix}m2`),
      email: ctx.email,
      emailVerified: true,
    });
    expect(conflict).toMatchObject({ ok: true, body: { result: "not_matched" } });

    const staff = await matchLeonessaAccount({
      leonessaUserId: leoUuid(`${suffix}ms`),
      email: `leo-staff-${suffix}@example.test`,
      emailVerified: true,
    });
    expect(staff).toMatchObject({ ok: true, body: { result: "linked", externalUserId: ctx.staffUserId } });

    await prisma.leonessaAccountLink.updateMany({
      where: { leonessaUserId: account },
      data: { status: "REVOKED", revokedAt: new Date(), revokedBy: "LEONESSA_S2S" },
    });
    const rematch = await matchLeonessaAccount({
      leonessaUserId: account,
      email: ctx.email,
      emailVerified: true,
    });
    expect(rematch).toMatchObject({ ok: true, body: { result: "not_matched" } });
  });

  it("otp/request: pepper 503, dummy, cooldown senza 429, email in after; verify 400 e 409", async () => {
    await seed();
    const prisma = await db();
    const seededUserIds = [ctx.userId, ctx.staffUserId, ctx.parentPlayerUserId].filter(
      (id): id is string => Boolean(id),
    );
    await prisma.leonessaAccountLink.deleteMany({ where: { externalUserId: { in: seededUserIds } } });
    await prisma.leonessaLinkOtp.deleteMany({ where: { externalUserId: { in: seededUserIds } } });
    const { requestLeonessaOtp, verifyLeonessaOtp } = await import("./leonessaOtp");
    const account = leoUuid(`${suffix}o1`);

    vi.stubEnv("LCS_LEONESSA_OTP_PEPPER", "");
    const noPepper = await requestLeonessaOtp({ leonessaUserId: account, email: ctx.email });
    expect(noPepper).toMatchObject({ ok: false, status: 503, code: "OTP_UNAVAILABLE" });
    vi.stubEnv("LCS_LEONESSA_OTP_PEPPER", PEPPER);

    const challengeFormat = /^clxchal[0-9a-f]{16}$/;
    const unknown = await requestLeonessaOtp({
      leonessaUserId: account,
      email: `missing-${suffix}@example.test`,
    });
    expect(unknown.ok).toBe(true);
    if (unknown.ok) {
      expect(unknown.body.expiresInSeconds).toBe(600);
      expect(unknown.body.resendAfterSeconds).toBe(60);
      expect(unknown.body.challengeId).toMatch(challengeFormat);
    }

    const guardianOtp = await requestLeonessaOtp({
      leonessaUserId: leoUuid(`${suffix}og`),
      email: ctx.guardianEmail,
    });
    expect(guardianOtp.ok).toBe(true);
    if (guardianOtp.ok) expect(guardianOtp.body.challengeId).toMatch(challengeFormat);
    const guardianMails = await prisma.emailMessage.findMany({
      where: { purpose: "LEONESSA_LINK_OTP", toAddress: ctx.guardianEmail },
    });
    expect(guardianMails).toHaveLength(0);
    const guardianOtpRows = await prisma.leonessaLinkOtp.findMany({
      where: { leonessaUserId: leoUuid(`${suffix}og`) },
    });
    expect(guardianOtpRows).toHaveLength(0);

    const coincidingOtp = await requestLeonessaOtp({
      leonessaUserId: leoUuid(`${suffix}op`),
      email: ctx.parentPlayerEmail,
    });
    expect(coincidingOtp.ok).toBe(true);
    if (coincidingOtp.ok) expect(coincidingOtp.body.challengeId).toMatch(challengeFormat);
    const parentMails = await prisma.emailMessage.findMany({
      where: { purpose: "LEONESSA_LINK_OTP", userId: ctx.parentPlayerUserId },
    });
    expect(parentMails.length).toBeGreaterThan(0);
    expect(parentMails.every((row) => row.toAddress === ctx.parentPlayerEmail)).toBe(true);

    const req1 = await requestLeonessaOtp({ leonessaUserId: account, email: ctx.email });
    expect(req1.ok).toBe(true);
    if (!req1.ok) return;
    expect(req1.body.challengeId).toMatch(challengeFormat);
    const emails = await prisma.emailMessage.findMany({
      where: { purpose: "LEONESSA_LINK_OTP", userId: ctx.userId },
    });
    expect(emails.length).toBeGreaterThan(0);
    expect(emails.every((row) => row.toAddress === ctx.email)).toBe(true);

    const cooldown = await requestLeonessaOtp({ leonessaUserId: account, email: ctx.email });
    expect(cooldown.ok).toBe(true);
    if (cooldown.ok) {
      expect(cooldown.body.challengeId).not.toBe(req1.body.challengeId);
    }

    const invalid = await verifyLeonessaOtp({
      leonessaUserId: account,
      challengeId: req1.body.challengeId,
      code: "000000",
    });
    expect(invalid).toMatchObject({ ok: false, status: 400, code: "OTP_INVALID" });

    await prisma.rateLimitHit.deleteMany({ where: { key: { startsWith: "s2s:leonessa:otp" } } });
    await prisma.leonessaLinkOtp.updateMany({
      where: { challengeId: req1.body.challengeId },
      data: { invalidatedAt: null, consumedAt: null, expiresAt: new Date(Date.now() + 600_000), attempts: 0 },
    });
    const other = leoUuid(`${suffix}ox`);
    await prisma.leonessaAccountLink.create({
      data: {
        externalUserId: ctx.staffUserId!,
        leonessaUserId: other,
        status: "LINKED",
        linkedAt: new Date(),
      },
    });
    const conflictOther = await prisma.leonessaAccountLink.create({
      data: {
        externalUserId: ctx.userId!,
        leonessaUserId: leoUuid(`${suffix}oy`),
        status: "LINKED",
        linkedAt: new Date(),
      },
    });
    void conflictOther;
    const conflictVerify = await verifyLeonessaOtp({
      leonessaUserId: other,
      challengeId: req1.body.challengeId,
      code: "123456",
    });
    expect(conflictVerify).toMatchObject({ ok: false, status: 400, code: "OTP_INVALID" });

    const okReq = await requestLeonessaOtp({
      leonessaUserId: leoUuid(`${suffix}oz`),
      email: ctx.email,
    });
    expect(okReq.ok).toBe(true);
  });

  it("otp/verify 409 LINK_UNAVAILABLE solo dopo codice valido; status e unlink", async () => {
    await seed();
    const prisma = await db();
    await prisma.leonessaAccountLink.deleteMany({
      where: { OR: [{ externalUserId: ctx.userId }, { externalUserId: ctx.staffUserId }] },
    });
    await prisma.leonessaLinkOtp.deleteMany({ where: { externalUserId: ctx.userId } });
    await prisma.rateLimitHit.deleteMany({ where: { key: { startsWith: "s2s:leonessa" } } });
    const { requestLeonessaOtp, verifyLeonessaOtp } = await import("./leonessaOtp");
    const { leonessaLinkStatus, unlinkLeonessaAccount, persistLeonessaUnlink } = await import("./leonessaLink");
    const account = leoUuid(`${suffix}v1`);
    const req = await requestLeonessaOtp({ leonessaUserId: account, email: ctx.email });
    expect(req.ok).toBe(true);
    if (!req.ok) return;

    await prisma.leonessaAccountLink.create({
      data: {
        externalUserId: ctx.staffUserId!,
        leonessaUserId: account,
        status: "LINKED",
        linkedAt: new Date(),
      },
    });
    const conflict = await verifyLeonessaOtp({
      leonessaUserId: account,
      challengeId: req.body.challengeId,
      code: "123456",
    });
    expect(conflict).toMatchObject({ ok: false, status: 409, code: "LINK_UNAVAILABLE" });

    await prisma.leonessaAccountLink.deleteMany({ where: { leonessaUserId: account } });
    await prisma.leonessaLinkOtp.update({
      where: { challengeId: req.body.challengeId },
      data: { consumedAt: null, invalidatedAt: null, attempts: 0, expiresAt: new Date(Date.now() + 600_000) },
    });
    const linked = await verifyLeonessaOtp({
      leonessaUserId: account,
      challengeId: req.body.challengeId,
      code: "123456",
    });
    expect(linked).toMatchObject({ ok: true, body: { result: "linked", externalUserId: ctx.userId } });

    const status = await leonessaLinkStatus({ leonessaUserId: account });
    expect(status.ok).toBe(true);
    if (status.ok && status.body.status === "LINKED") {
      expect(status.body.externalUserId).toBe(ctx.userId);
      expect(status.body.registrations[0]?.editionLabel).toBeTruthy();
    }

    const unlinked = await unlinkLeonessaAccount({ leonessaUserId: account });
    expect(unlinked).toMatchObject({ ok: true, body: { unlinked: true } });
    const again = await unlinkLeonessaAccount({ leonessaUserId: account });
    expect(again).toMatchObject({ ok: true, body: { unlinked: true } });

    const revoked = await leonessaLinkStatus({ leonessaUserId: account });
    expect(revoked).toMatchObject({ ok: true, body: { status: "REVOKED" } });
    if (revoked.ok) {
      expect(revoked.body).not.toHaveProperty("externalUserId");
      expect(revoked.body).not.toHaveProperty("registrations");
    }

    const missing = await leonessaLinkStatus({ leonessaUserId: leoUuid(`${suffix}zz`) });
    expect(missing).toMatchObject({ ok: true, body: { status: "NOT_LINKED" } });

    vi.stubEnv("LCS_LEONESSA_EVENTS_ENABLED", "");
    const relink = await persistLeonessaUnlink({ leonessaUserId: account, revokedBy: "ADMIN" });
    expect(relink.changed).toBe(false);
  });

  it("dispatcher isolato per service; erase accoda Leonessa anche a flag spenti", async () => {
    await seed();
    const prisma = await db();
    const leoId = leoUuid(`${suffix}ds`);
    await prisma.leonessaAccountLink.create({
      data: {
        externalUserId: ctx.userId!,
        leonessaUserId: leoId,
        status: "LINKED",
        linkedAt: new Date(),
      },
    });
    await prisma.ecosystemOutbox.create({
      data: {
        service: "LEONESSA_APP",
        type: "ACCOUNT_LINK_REVOKED",
        externalUserId: ctx.userId!,
        sourceVersion: 1,
        idempotencyKey: `plt:leonessa:iso:${suffix}`,
        payload: {
          eventId: "evt-leo",
          type: "ACCOUNT_LINK_REVOKED",
          occurredAt: new Date().toISOString(),
          externalUserId: ctx.userId,
          leonessaUserId: leoId,
          sourceVersion: 1,
        },
        status: "PENDING",
        nextAttemptAt: new Date(),
      },
    });
    await prisma.ecosystemOutbox.create({
      data: {
        service: "LEGA_CALCIO_STUDENTI",
        type: "ACCOUNT_LINK_REVOKED",
        externalUserId: ctx.userId!,
        sourceVersion: 1,
        idempotencyKey: `plt:lega:iso:${suffix}`,
        payload: {
          eventId: "evt-lega",
          type: "ACCOUNT_LINK_REVOKED",
          occurredAt: new Date().toISOString(),
          externalUserId: ctx.userId,
          editionId: null,
          registrationId: null,
          category: null,
          sourceVersion: 1,
          data: { linkStatus: "REVOKED" },
        },
        status: "PENDING",
        nextAttemptAt: new Date(),
      },
    });

    vi.stubEnv("LCS_LEAGUE_EVENTS_ENABLED", "true");
    vi.stubEnv("LCS_LEAGUE_OUTBOUND_HMAC_SECRET", LEAGUE_SECRET);
    vi.stubEnv("LCS_LEAGUE_BASE_URL", "http://127.0.0.1:9");
    vi.stubEnv("LCS_LEONESSA_EVENTS_ENABLED", "");
    vi.stubEnv("LCS_LEONESSA_OUTBOUND_HMAC_SECRET", SECRET);
    vi.stubEnv("LCS_LEONESSA_BASE_URL", "http://127.0.0.1:9");

    const { acquireOutboxRows, dispatchLeagueOutbox, dispatchLeonessaOutbox } = await import("./dispatcher");
    const pickedLeague = await acquireOutboxRows({
      service: "LEGA_CALCIO_STUDENTI",
      limit: 10,
      owner: `test-lega-${suffix}`,
      now: new Date(),
      leaseMs: 30_000,
    });
    const leagueIds = new Set(pickedLeague.map((row) => row.id));
    const leoRow = await prisma.ecosystemOutbox.findUnique({ where: { idempotencyKey: `plt:leonessa:iso:${suffix}` } });
    expect(leoRow && leagueIds.has(leoRow.id)).toBe(false);

    const leoDispatch = await dispatchLeonessaOutbox({ budgetMs: 2_000, source: "test" });
    expect(leoDispatch.processed).toBe(0);

    vi.stubEnv("LCS_LEONESSA_EVENTS_ENABLED", "");
    const { hookAccountErasedEcosystem } = await import("./hooks");
    await hookAccountErasedEcosystem(ctx.userId!, "DELETED");
    const erased = await prisma.ecosystemOutbox.findMany({
      where: { service: "LEONESSA_APP", type: "ACCOUNT_ERASED", externalUserId: ctx.userId },
    });
    expect(erased.length).toBeGreaterThanOrEqual(1);
    const payload = JSON.stringify(erased[0]?.payload);
    expect(payload).not.toContain("@example.test");
    expect(payload).not.toContain("123456");

    void dispatchLeagueOutbox;
  });

  it("passAvailable è false se PassSyncTarget ha blockedReason", async () => {
    await seed();
    vi.stubEnv("LCS_PASS_ON_DEMAND_ENABLED", "true");
    vi.stubEnv("LCS_PASS_SYNC_ENABLED", "true");
    vi.stubEnv("LCS_PASS_S2S_READ_ENABLED", "true");
    vi.stubEnv("LCS_PASS_BASE_URL", "https://pass.example.test");
    vi.stubEnv("LCS_PASS_HMAC_SECRET", "ci-fake-pass-hmac-secret-32bytes!!");
    const { listLeonessaRegistrations } = await import("./leonessaLink");
    const before = await listLeonessaRegistrations({ userId: ctx.userId!, approvedOnly: true });
    expect(before[0]?.passAvailable).toBe(true);

    const prisma = await db();
    await prisma.passSyncTarget.create({
      data: {
        externalUserId: ctx.userId!,
        editionId: ctx.editionId!,
        category: "PLAYER",
        desiredStatus: "ACTIVE",
        fingerprint: "fp-blocked",
        sourceVersion: 1,
        blockedReason: "PRIVACY",
      },
    });
    const after = await listLeonessaRegistrations({ userId: ctx.userId!, approvedOnly: true });
    expect(after[0]?.passAvailable).toBe(false);
    await prisma.passSyncTarget.deleteMany({ where: { externalUserId: ctx.userId } });
  });
});
