import { beforeEach, describe, expect, it, vi } from "vitest";

const store = {
  row: null as Record<string, unknown> | null,
  acquired: false,
};

const { findUnique, updateMany, update } = vi.hoisted(() => ({
  findUnique: vi.fn(),
  updateMany: vi.fn(),
  update: vi.fn(),
}));

vi.mock("@/shared/lib/prisma", () => ({
  prisma: {
    passSyncTarget: { findUnique, updateMany, update },
    lcsPassSyncControl: { findUnique: vi.fn() },
  },
}));

vi.mock("./lease", () => ({
  acquireLeasedTargets: vi.fn(async () => {
    if (store.acquired || !store.row) return [];
    store.acquired = true;
    return [store.row];
  }),
  releaseLease: vi.fn(),
  renewLease: vi.fn(async () => true),
}));

vi.mock("./project", () => ({
  recalcTargetFromDb: vi.fn(async () => store.row),
  loadTargetState: vi.fn(async () => store.row),
}));

vi.mock("./inbound-auth", () => ({
  purgeExpiredInboundNonces: vi.fn(),
}));

vi.mock("./sequence", () => ({
  nextSourceVersion: vi.fn(async () => 99),
}));

vi.mock("./client", () => ({
  outboundReady: () => true,
  createLcsPassClient: () => ({
    sync: vi.fn(),
    status: vi.fn(),
    erase: vi.fn(),
    activate: vi.fn(),
    webLink: vi.fn(),
    walletLink: vi.fn(),
  }),
}));

function activeRow(over: Record<string, unknown> = {}) {
  return {
    id: "t1",
    externalUserId: "u1",
    editionId: "e1",
    category: "PLAYER",
    desiredStatus: "ACTIVE",
    fingerprint: "fp",
    sourceVersion: 3,
    versionedAt: new Date("2026-03-01T10:00:00.000Z"),
    queuedPayload: {
      displayName: "Marco R.",
      teamName: "A",
      schoolName: "S",
      editionLabel: "Cup",
      editionEndsAt: "2026-06-01T22:00:00.000Z",
      eligibility: "APPROVED",
      userLifecycle: "ACTIVE",
    },
    lastSentStatus: null,
    lastSentFingerprint: null,
    lastSentVersion: null,
    lastSentPassId: null,
    firstAttemptAt: new Date(),
    attemptCount: 0,
    nextAttemptAt: null,
    lastErrorCode: null,
    blockedReason: null,
    lastSyncN: 0,
    lastStatusN: 0,
    lastEraseN: 0,
    explicitEvent: true,
    dirtyAt: new Date(),
    pendingDesiredStatus: null,
    pendingAt: null,
    ...over,
  };
}

describe("worker: ritiro in volo e applied:false", () => {
  beforeEach(() => {
    findUnique.mockReset();
    updateMany.mockReset();
    update.mockReset();
    update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
      if (store.row) Object.assign(store.row, data);
      return store.row;
    });
    store.row = null;
    store.acquired = false;
    vi.stubEnv("LCS_PASS_SYNC_ENABLED", "true");
    vi.stubEnv("LCS_PASS_BASE_URL", "http://127.0.0.1:4015");
    vi.stubEnv("LCS_PASS_HMAC_SECRET", "ci-fake-hmac-secret-piattaforma-lcs-32b");
  });

  it("se la versione cambia durante l'invio resta dirty e tiene lastSentPassId", async () => {
    store.row = activeRow();
    findUnique.mockImplementation(async () => store.row);
    updateMany.mockImplementation(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      if (where.sourceVersion && where.sourceVersion !== store.row?.sourceVersion) {
        return { count: 0 };
      }
      if (store.row) Object.assign(store.row, data);
      return { count: 1 };
    });
    const { runPassSyncWorker } = await import("./worker");
    const { resetOutboundRateLimitForTests } = await import("./outbound-limit");
    resetOutboundRateLimitForTests();
    const client = {
      sync: vi.fn(async () => {
        store.row = { ...store.row!, desiredStatus: "REVOKED", sourceVersion: 4, dirtyAt: new Date() };
        return { kind: "success" as const, status: 200, body: { applied: true, passId: "pass-1" } };
      }),
      status: vi.fn(async () => ({ kind: "success" as const, status: 200, body: { applied: true, passId: "pass-1" } })),
      erase: vi.fn(),
      webLink: vi.fn(),
      walletLink: vi.fn(),
      activate: vi.fn(),
    };
    await runPassSyncWorker({ budgetMs: 5_000, client, source: "test" });
    expect(store.row?.lastSentPassId).toBe("pass-1");
    expect(store.row?.lastSentStatus).toBe("ACTIVE");
    expect(store.row?.dirtyAt).not.toBeNull();
    expect(store.row?.sourceVersion).toBe(4);
    expect(store.row?.desiredStatus).toBe("REVOKED");
  });

  it("con flag spento non prende lease", async () => {
    vi.stubEnv("LCS_PASS_SYNC_ENABLED", "");
    store.row = activeRow();
    const lease = await import("./lease");
    vi.mocked(lease.acquireLeasedTargets).mockClear();
    const { runPassSyncWorker } = await import("./worker");
    const result = await runPassSyncWorker({ budgetMs: 5_000, source: "test" });
    expect(result.syncEnabled).toBe(false);
    expect(result.processed).toBe(0);
    expect(lease.acquireLeasedTargets).not.toHaveBeenCalled();
  });

  it("pendingDesiredStatus: non invia e non gira in loop", async () => {
    store.row = activeRow({
      pendingDesiredStatus: "SUSPENDED",
      lastSentStatus: "ACTIVE",
      lastSentPassId: "p1",
      lastSentVersion: 3,
    });
    findUnique.mockImplementation(async () => store.row);
    updateMany.mockResolvedValue({ count: 1 });
    const lease = await import("./lease");
    vi.mocked(lease.acquireLeasedTargets).mockClear();
    vi.mocked(lease.releaseLease).mockClear();
    const { runPassSyncWorker } = await import("./worker");
    const { resetOutboundRateLimitForTests } = await import("./outbound-limit");
    resetOutboundRateLimitForTests();
    const client = {
      sync: vi.fn(),
      status: vi.fn(),
      erase: vi.fn(),
      webLink: vi.fn(),
      walletLink: vi.fn(),
      activate: vi.fn(),
    };
    const result = await runPassSyncWorker({ budgetMs: 5_000, client, source: "test" });
    expect(client.sync).not.toHaveBeenCalled();
    expect(client.status).not.toHaveBeenCalled();
    expect(lease.releaseLease).toHaveBeenCalled();
    expect(result.sent).toBe(0);
    expect(result.skipped).toBe(1);
    expect(vi.mocked(lease.acquireLeasedTargets).mock.calls.length).toBeLessThanOrEqual(2);
  });

  it("riga ERASED + PASS_TOMBSTONED: manda erase, applied:true erased:false, pulisce il blocco", async () => {
    store.row = activeRow({
      desiredStatus: "ERASED",
      blockedReason: "PASS_TOMBSTONED",
      lastSentStatus: "ACTIVE",
      lastSentPassId: "p1",
      lastSentVersion: 2,
      queuedPayload: {
        displayName: "Marco R.",
        teamName: "A",
        schoolName: "S",
        editionLabel: "Cup",
        editionEndsAt: "2026-06-01T22:00:00.000Z",
        eligibility: "APPROVED",
        userLifecycle: "ACTIVE",
      },
    });
    findUnique.mockImplementation(async () => store.row);
    updateMany.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
      if (store.row) Object.assign(store.row, data);
      return { count: 1 };
    });
    const { runPassSyncWorker } = await import("./worker");
    const { resetOutboundRateLimitForTests } = await import("./outbound-limit");
    resetOutboundRateLimitForTests();
    const client = {
      sync: vi.fn(),
      status: vi.fn(),
      erase: vi.fn(async () => ({
        kind: "success" as const,
        status: 200,
        body: { applied: true, erased: false },
      })),
      webLink: vi.fn(),
      walletLink: vi.fn(),
      activate: vi.fn(),
    };
    await runPassSyncWorker({ budgetMs: 5_000, client, source: "test" });
    expect(client.erase).toHaveBeenCalledTimes(1);
    expect(client.sync).not.toHaveBeenCalled();
    expect(client.status).not.toHaveBeenCalled();
    expect(store.row?.lastSentStatus).toBe("ERASED");
    expect(store.row?.blockedReason).toBeNull();
    expect(store.row?.dirtyAt).toBeNull();
  });

  it("riga REVOKED + PRIVACY: solo status, niente sync con dati personali", async () => {
    store.row = activeRow({
      desiredStatus: "REVOKED",
      blockedReason: "PRIVACY",
      lastSentStatus: "ACTIVE",
      lastSentPassId: "p1",
      lastSentVersion: 2,
    });
    findUnique.mockImplementation(async () => store.row);
    updateMany.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
      if (store.row) Object.assign(store.row, data);
      return { count: 1 };
    });
    const { runPassSyncWorker } = await import("./worker");
    const { resetOutboundRateLimitForTests } = await import("./outbound-limit");
    resetOutboundRateLimitForTests();
    const client = {
      sync: vi.fn(),
      status: vi.fn(async () => ({ kind: "success" as const, status: 200, body: { applied: true } })),
      erase: vi.fn(),
      webLink: vi.fn(),
      walletLink: vi.fn(),
      activate: vi.fn(),
    };
    await runPassSyncWorker({ budgetMs: 5_000, client, source: "test" });
    expect(client.status).toHaveBeenCalledTimes(1);
    expect(client.status).toHaveBeenCalledWith(expect.objectContaining({ status: "REVOKED" }), expect.any(String));
    expect(client.sync).not.toHaveBeenCalled();
    expect(store.row?.lastSentStatus).toBe("REVOKED");
    expect(store.row?.blockedReason).toBeNull();
    expect(store.row?.dirtyAt).toBeNull();
  });

  it("ACTIVE + PRIVACY: non invia", async () => {
    store.row = activeRow({
      desiredStatus: "ACTIVE",
      blockedReason: "PRIVACY",
      lastSentStatus: null,
      lastSentPassId: null,
      lastSentVersion: null,
    });
    findUnique.mockImplementation(async () => store.row);
    updateMany.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
      if (store.row) Object.assign(store.row, data);
      return { count: 1 };
    });
    const { runPassSyncWorker } = await import("./worker");
    const { resetOutboundRateLimitForTests } = await import("./outbound-limit");
    resetOutboundRateLimitForTests();
    const client = {
      sync: vi.fn(),
      status: vi.fn(),
      erase: vi.fn(),
      webLink: vi.fn(),
      walletLink: vi.fn(),
      activate: vi.fn(),
    };
    await runPassSyncWorker({ budgetMs: 5_000, client, source: "test" });
    expect(client.sync).not.toHaveBeenCalled();
    expect(client.status).not.toHaveBeenCalled();
    expect(client.erase).not.toHaveBeenCalled();
  });

  it("erase applied:false resta ritentabile", async () => {
    store.row = activeRow({
      desiredStatus: "ERASED",
      blockedReason: "PASS_TOMBSTONED",
      lastSentStatus: "ACTIVE",
      lastSentPassId: "p1",
      lastSentVersion: 2,
    });
    findUnique.mockImplementation(async () => store.row);
    updateMany.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
      if (store.row) Object.assign(store.row, data);
      return { count: 1 };
    });
    const { runPassSyncWorker } = await import("./worker");
    const { resetOutboundRateLimitForTests } = await import("./outbound-limit");
    resetOutboundRateLimitForTests();
    const client = {
      sync: vi.fn(),
      status: vi.fn(),
      erase: vi.fn(async () => ({ kind: "success" as const, status: 200, body: { applied: false, erased: false } })),
      webLink: vi.fn(),
      walletLink: vi.fn(),
      activate: vi.fn(),
    };
    await runPassSyncWorker({ budgetMs: 5_000, client, source: "test" });
    expect(store.row?.lastErrorCode).toBe("STALE_VERSION");
    expect(store.row?.dirtyAt).not.toBeNull();
    expect(store.row?.blockedReason).toBe("PASS_TOMBSTONED");
  });

  it("applied:false forza STALE_VERSION e tiene dirty", async () => {
    store.row = activeRow();
    findUnique.mockImplementation(async () => store.row);
    updateMany.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
      if (store.row) Object.assign(store.row, data);
      return { count: 1 };
    });
    const { runPassSyncWorker } = await import("./worker");
    const { resetOutboundRateLimitForTests } = await import("./outbound-limit");
    resetOutboundRateLimitForTests();
    const client = {
      sync: vi.fn(async () => ({ kind: "success" as const, status: 200, body: { applied: false } })),
      status: vi.fn(),
      erase: vi.fn(),
      webLink: vi.fn(),
      walletLink: vi.fn(),
      activate: vi.fn(),
    };
    await runPassSyncWorker({ budgetMs: 5_000, client, source: "test" });
    expect(store.row?.lastErrorCode).toBe("STALE_VERSION");
    expect(store.row?.dirtyAt).not.toBeNull();
    expect(store.row?.sourceVersion).toBe(99);
  });

  it("on-demand: target richiesto senza pass usa /activate, mai /sync di creazione", async () => {
    vi.stubEnv("LCS_PASS_ON_DEMAND_ENABLED", "true");
    store.row = activeRow({
      activationRequestedAt: new Date(),
      lastSentPassId: null,
      firstAttemptAt: null,
      lastErrorCode: "timeout",
    });
    findUnique.mockImplementation(async () => store.row);
    updateMany.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
      if (store.row) Object.assign(store.row, data);
      return { count: 1 };
    });
    const { runPassSyncWorker } = await import("./worker");
    const { resetOutboundRateLimitForTests } = await import("./outbound-limit");
    resetOutboundRateLimitForTests();
    const client = {
      sync: vi.fn(),
      status: vi.fn(),
      erase: vi.fn(),
      webLink: vi.fn(),
      walletLink: vi.fn(),
      activate: vi.fn(async () => ({
        kind: "success" as const,
        status: 200,
        body: { applied: true, created: true, passId: "pass-od", status: "ACTIVE" },
      })),
    };
    await runPassSyncWorker({ budgetMs: 5_000, client, source: "test" });
    expect(client.activate).toHaveBeenCalledTimes(1);
    expect(client.sync).not.toHaveBeenCalled();
    expect(store.row?.lastSentPassId).toBe("pass-od");
  });
});
