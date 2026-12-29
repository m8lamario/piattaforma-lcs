import "dotenv/config";
import { randomBytes } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { blockStopsSend } from "../domain/sendPlan";
import type { PassDesiredStatus } from "../domain/types";

const LOCAL_DB_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

function isLocalDatabaseUrl(raw: string | undefined) {
  if (!raw) return false;
  try {
    const hostname = new URL(raw.trim()).hostname.replace(/^\[|\]$/g, "");
    return LOCAL_DB_HOSTS.has(hostname);
  } catch {
    return false;
  }
}

const hasLocalDatabase = isLocalDatabaseUrl(process.env.DATABASE_URL);

async function db() {
  const { prisma } = await import("@/shared/lib/prisma");
  return prisma;
}

describe.skipIf(!hasLocalDatabase)("lease SQL allineato a blockStopsSend", () => {
  const suffix = randomBytes(4).toString("hex");
  const editionId = `lease-${suffix}`;
  const owner = `test:${suffix}`;

  async function deleteOwnTargets() {
    const prisma = await db();
    await prisma.passSyncTarget.deleteMany({ where: { editionId } });
  }

  async function skipIfForeignTargets(skip: (note?: string) => void) {
    const prisma = await db();
    const foreign = await prisma.passSyncTarget.count({
      where: { editionId: { not: editionId } },
    });
    if (foreign > 0) skip();
  }

  afterEach(async () => {
    vi.unstubAllEnvs();
    if (!hasLocalDatabase) return;
    await deleteOwnTargets();
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    if (!hasLocalDatabase) return;
    const prisma = await db();
    await prisma.passSyncTarget.deleteMany({ where: { editionId } });
    await prisma.$disconnect();
  });

  beforeEach(async ({ skip }) => {
    await deleteOwnTargets();
    await skipIfForeignTargets(skip);
  });

  async function insert(over: {
    idSuffix: string;
    desiredStatus: PassDesiredStatus;
    blockedReason: string | null;
    dirtyAt?: Date | null;
    nextAttemptAt?: Date | null;
    pendingDesiredStatus?: PassDesiredStatus | null;
    firstAttemptAt?: Date | null;
    lastSentStatus?: PassDesiredStatus | null;
  }) {
    const prisma = await db();
    const now = new Date();
    return prisma.passSyncTarget.create({
      data: {
        externalUserId: `u-${over.idSuffix}-${suffix}`,
        editionId,
        category: "PLAYER",
        desiredStatus: over.desiredStatus,
        blockedReason: over.blockedReason,
        fingerprint: `fp-${over.idSuffix}`,
        sourceVersion: 3,
        dirtyAt: over.dirtyAt === undefined ? now : over.dirtyAt,
        nextAttemptAt: over.nextAttemptAt === undefined ? now : over.nextAttemptAt,
        pendingDesiredStatus: over.pendingDesiredStatus ?? null,
        firstAttemptAt: over.firstAttemptAt === undefined ? now : over.firstAttemptAt,
        lastSentStatus: over.lastSentStatus ?? "ACTIVE",
        lastSentPassId: "p1",
        lastSentVersion: 2,
      },
    });
  }

  it("raccoglie solo le righe che blockStopsSend lascia passare", async ({ skip }) => {
    const { acquireLeasedTargets, releaseLease } = await import("./lease");
    const cases: Array<{
      idSuffix: string;
      desiredStatus: PassDesiredStatus;
      blockedReason: string | null;
      pending?: PassDesiredStatus;
    }> = [
      { idSuffix: "erase-tomb", desiredStatus: "ERASED", blockedReason: "PASS_TOMBSTONED" },
      { idSuffix: "rev-priv", desiredStatus: "REVOKED", blockedReason: "PRIVACY" },
      { idSuffix: "sus-priv", desiredStatus: "SUSPENDED", blockedReason: "PRIVACY" },
      { idSuffix: "exp-priv", desiredStatus: "EXPIRED", blockedReason: "PRIVACY" },
      { idSuffix: "erase-priv", desiredStatus: "ERASED", blockedReason: "PRIVACY" },
      { idSuffix: "act-priv", desiredStatus: "ACTIVE", blockedReason: "PRIVACY" },
      { idSuffix: "erase-auth", desiredStatus: "ERASED", blockedReason: "AUTH" },
      { idSuffix: "act-tomb", desiredStatus: "ACTIVE", blockedReason: "PASS_TOMBSTONED" },
      { idSuffix: "rev-auth", desiredStatus: "REVOKED", blockedReason: "AUTH" },
      { idSuffix: "clear", desiredStatus: "ACTIVE", blockedReason: null },
      { idSuffix: "pending", desiredStatus: "REVOKED", blockedReason: "PRIVACY", pending: "REVOKED" },
    ];
    const rows = [];
    for (const row of cases) {
      rows.push(
        await insert({
          idSuffix: row.idSuffix,
          desiredStatus: row.desiredStatus,
          blockedReason: row.blockedReason,
          pendingDesiredStatus: row.pending ?? null,
        }),
      );
    }
    await skipIfForeignTargets(skip);
    const picked = await acquireLeasedTargets({ limit: 50, owner });
    const pickedIds = new Set(picked.map((row) => row.id));
    for (const row of rows) {
      const shouldPick =
        !row.pendingDesiredStatus &&
        row.desiredStatus !== "NONE" &&
        !blockStopsSend(row.blockedReason, row.desiredStatus as PassDesiredStatus);
      expect(pickedIds.has(row.id), `${row.externalUserId} desired=${row.desiredStatus} block=${row.blockedReason}`).toBe(
        shouldPick,
      );
    }
    for (const row of picked) {
      await releaseLease(row.id, owner);
    }
  });

  it("dirtyAt null non è in lease finché upsert/riconciliazione non sporca", async ({ skip }) => {
    const { acquireLeasedTargets } = await import("./lease");
    await insert({
      idSuffix: "clean-tomb",
      desiredStatus: "ERASED",
      blockedReason: "PASS_TOMBSTONED",
      dirtyAt: null,
      nextAttemptAt: null,
    });
    await skipIfForeignTargets(skip);
    const picked = await acquireLeasedTargets({ limit: 10, owner });
    expect(picked).toEqual([]);
  });

  it("stuck ERASED/PRIVACY: lease reale + worker mandano erase/status e puliscono", async ({ skip }) => {
    const prisma = await db();
    vi.stubEnv("LCS_PASS_SYNC_ENABLED", "true");
    vi.stubEnv("LCS_PASS_BASE_URL", "http://127.0.0.1:4015");
    vi.stubEnv("LCS_PASS_HMAC_SECRET", "ci-fake-hmac-secret-piattaforma-lcs-32b");
    const erased = await insert({
      idSuffix: "stuck-erase",
      desiredStatus: "ERASED",
      blockedReason: "PASS_TOMBSTONED",
      lastSentStatus: "ACTIVE",
    });
    const revoked = await insert({
      idSuffix: "stuck-rev",
      desiredStatus: "REVOKED",
      blockedReason: "PRIVACY",
      lastSentStatus: "ACTIVE",
    });
    try {
      await skipIfForeignTargets(skip);
      const { resetOutboundRateLimitForTests } = await import("./outbound-limit");
      resetOutboundRateLimitForTests();
      const { runPassSyncWorker } = await import("./worker");
      const passClient = {
        sync: vi.fn(),
        status: vi.fn(async () => ({ kind: "success" as const, status: 200, body: { applied: true } })),
        erase: vi.fn(async () => ({
          kind: "success" as const,
          status: 200,
          body: { applied: true, erased: false },
        })),
        webLink: vi.fn(),
        walletLink: vi.fn(),
        activate: vi.fn(),
      };
      await runPassSyncWorker({ budgetMs: 8_000, client: passClient, source: "lease-db" });
      const afterErase = await prisma.passSyncTarget.findUnique({ where: { id: erased.id } });
      const afterRevoke = await prisma.passSyncTarget.findUnique({ where: { id: revoked.id } });
      expect(passClient.erase).toHaveBeenCalled();
      expect(passClient.status).toHaveBeenCalled();
      expect(passClient.sync).not.toHaveBeenCalled();
      expect(afterErase?.lastSentStatus).toBe("ERASED");
      expect(afterErase?.blockedReason).toBeNull();
      expect(afterErase?.dirtyAt).toBeNull();
      expect(afterRevoke?.lastSentStatus).toBe("REVOKED");
      expect(afterRevoke?.blockedReason).toBeNull();
      expect(afterRevoke?.dirtyAt).toBeNull();
    } finally {
      await prisma.passSyncTarget.deleteMany({ where: { editionId } });
      vi.unstubAllEnvs();
    }
  });
});
