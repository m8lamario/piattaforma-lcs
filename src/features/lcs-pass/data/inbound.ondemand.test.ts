import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlayerWorkspace } from "@/features/registrations/data/workspace";

const { findUnique, findFirst, create, updateMany } = vi.hoisted(() => ({
  findUnique: vi.fn(),
  findFirst: vi.fn(),
  create: vi.fn(),
  updateMany: vi.fn(),
}));

const { findTarget } = vi.hoisted(() => ({ findTarget: vi.fn() }));
const { outboundReady } = vi.hoisted(() => ({ outboundReady: vi.fn(() => true) }));
const { loadRegistrationWorkspace } = vi.hoisted(() => ({ loadRegistrationWorkspace: vi.fn() }));

vi.mock("@/shared/lib/prisma", () => ({
  prisma: {
    edition: { findUnique },
    registration: { findFirst, findMany: vi.fn() },
    passSyncTarget: { findUnique, create, updateMany },
  },
}));

vi.mock("./targets", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./targets")>();
  return { ...actual, findTarget, keepSnapshotQueued: vi.fn() };
});

vi.mock("./client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./client")>();
  return { ...actual, outboundReady };
});

vi.mock("./sequence", () => ({ nextSourceVersion: vi.fn(async () => 11) }));

vi.mock("@/features/registrations/data/workspace", () => ({
  loadRegistrationWorkspace,
}));

vi.mock("@/shared/lib/audit", () => ({ writeAuditLog: vi.fn(async () => undefined) }));

const endsAt = new Date("2027-06-01T22:00:00.000Z");
const nowPast = new Date("2027-07-01T00:00:00.000Z");

function workspace(over: { lifecycle?: "ACTIVE" | "DELETED"; status?: string; endsAt?: Date } = {}): PlayerWorkspace {
  return {
    user: { id: "u1", email: "a@b.c", emailVerified: true, lifecycleStatus: over.lifecycle ?? "ACTIVE" },
    profile: { id: "p1", firstName: "Marco", lastName: "Rossi", birthDate: null, fiscalCode: null, phone: null, shirtSize: null },
    registration: {
      id: "r1",
      status: over.status ?? "APPROVED",
      teamId: "t1",
      teamName: "A",
      schoolName: "S",
      editionId: "e1",
      editionName: "Cup",
      editionYear: 2026,
      endsAt: over.endsAt ?? endsAt,
      passSyncStartedAt: new Date("2026-03-01T00:00:00.000Z"),
      category: "PLAYER",
    },
    projectedStatus: over.status ?? "APPROVED",
    majorityState: "adult",
  } as unknown as PlayerWorkspace;
}

describe("snapshot on-demand", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  beforeEach(() => {
    vi.stubEnv("LCS_PASS_S2S_READ_ENABLED", "true");
    vi.stubEnv("LCS_PASS_ON_DEMAND_ENABLED", "true");
    vi.stubEnv("LCS_PASS_SYNC_ENABLED", "true");
    outboundReady.mockReturnValue(true);
    findUnique.mockReset();
    findFirst.mockReset();
    create.mockReset();
    updateMany.mockReset();
    findTarget.mockReset();
    loadRegistrationWorkspace.mockReset();
    findUnique.mockResolvedValue({
      id: "e1",
      endsAt,
      passSyncStartedAt: new Date("2026-03-01T00:00:00.000Z"),
    });
    findFirst.mockResolvedValue({ id: "r1" });
    loadRegistrationWorkspace.mockResolvedValue(workspace());
    findTarget.mockResolvedValue(null);
    create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      id: "tgt-new",
      ...data,
      versionedAt: data.versionedAt ?? new Date(),
    }));
  });

  it("LCS_PASS_SYNC_ENABLED=false -> 503 SNAPSHOT_DISABLED", async () => {
    vi.stubEnv("LCS_PASS_SYNC_ENABLED", "");
    const { getPassSnapshot } = await import("./inbound");
    const result = await getPassSnapshot({ externalUserId: "u1", editionId: "e1", category: "PLAYER" });
    expect(result).toEqual({ ok: false, status: 503, code: "SNAPSHOT_DISABLED" });
  });

  it("outbound non pronto -> 503 SNAPSHOT_DISABLED", async () => {
    outboundReady.mockReturnValue(false);
    const { getPassSnapshot } = await import("./inbound");
    const result = await getPassSnapshot({ externalUserId: "u1", editionId: "e1", category: "PLAYER" });
    expect(result).toEqual({ ok: false, status: 503, code: "SNAPSHOT_DISABLED" });
  });

  it("now > endsAt -> 404 SNAPSHOT_NOT_ELIGIBLE mai 409", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(nowPast);
    loadRegistrationWorkspace.mockResolvedValue(workspace());
    const { getPassSnapshot } = await import("./inbound");
    const result = await getPassSnapshot({ externalUserId: "u1", editionId: "e1", category: "PLAYER" });
    expect(result).toEqual({ ok: false, status: 404, code: "SNAPSHOT_NOT_ELIGIBLE" });
    vi.useRealTimers();
  });

  it("blockedReason AUTH -> 503 SNAPSHOT_DISABLED", async () => {
    findTarget.mockResolvedValue({
      id: "tgt1",
      blockedReason: "AUTH",
      desiredStatus: "ACTIVE",
      firstAttemptAt: new Date(),
      sourceVersion: 2,
      fingerprint: "fp",
    });
    const { getPassSnapshot } = await import("./inbound");
    const result = await getPassSnapshot({ externalUserId: "u1", editionId: "e1", category: "PLAYER" });
    expect(result).toEqual({ ok: false, status: 503, code: "SNAPSHOT_DISABLED" });
  });

  it("blockedReason PRIVACY -> 404 SNAPSHOT_NOT_ELIGIBLE", async () => {
    findTarget.mockResolvedValue({
      id: "tgt1",
      blockedReason: "PRIVACY",
      desiredStatus: "ACTIVE",
      firstAttemptAt: new Date(),
      sourceVersion: 2,
      fingerprint: "fp",
    });
    const { getPassSnapshot } = await import("./inbound");
    const result = await getPassSnapshot({ externalUserId: "u1", editionId: "e1", category: "PLAYER" });
    expect(result).toEqual({ ok: false, status: 404, code: "SNAPSHOT_NOT_ELIGIBLE" });
  });

  it("create: desiredStatus ACTIVE, firstAttemptAt valorizzato, dirtyAt null", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-04-01T10:00:00.000Z");
    vi.setSystemTime(now);
    const { getPassSnapshot } = await import("./inbound");
    const result = await getPassSnapshot({ externalUserId: "u1", editionId: "e1", category: "PLAYER" });
    expect(result.ok).toBe(true);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          desiredStatus: "ACTIVE",
          firstAttemptAt: now,
          dirtyAt: null,
          lastErrorCode: null,
          onDemand: true,
        }),
      }),
    );
    vi.useRealTimers();
  });
});
