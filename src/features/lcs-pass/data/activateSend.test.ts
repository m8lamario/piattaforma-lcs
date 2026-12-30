import { beforeEach, describe, expect, it, vi } from "vitest";

const { findUnique, updateMany } = vi.hoisted(() => ({
  findUnique: vi.fn(),
  updateMany: vi.fn(),
}));

vi.mock("@/shared/lib/prisma", () => ({
  prisma: {
    passSyncTarget: { findUnique, updateMany },
  },
}));

vi.mock("@/shared/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn() },
}));

function row(over: Record<string, unknown> = {}) {
  return {
    id: "t1",
    sourceVersion: 3,
    desiredStatus: "ACTIVE",
    fingerprint: "fp-active",
    firstAttemptAt: new Date("2026-01-01T00:00:00.000Z"),
    blockedReason: null,
    pendingDesiredStatus: null,
    lastSentPassId: null,
    ...over,
  };
}

const success = {
  kind: "success" as const,
  created: true,
  passId: "pass-1",
  opaqueId: "op-1",
  status: "ACTIVE",
};

describe("persistActivateOutcome", () => {
  beforeEach(() => {
    findUnique.mockReset();
    updateMany.mockReset();
    updateMany.mockResolvedValue({ count: 1 });
  });

  it("success allineato: lastSentVersion/Fingerprint solo se created=true", async () => {
    const { persistActivateOutcome } = await import("./activateSend");
    findUnique.mockResolvedValue(row());
    await persistActivateOutcome({
      targetId: "t1",
      classification: success,
      now: new Date("2026-04-01T10:00:00.000Z"),
      sentVersion: 3,
    });
    expect(updateMany.mock.calls[0]?.[0].where).toEqual({
      id: "t1",
      sourceVersion: 3,
      desiredStatus: { in: ["ACTIVE", "NONE"] },
    });
    expect(updateMany.mock.calls[0]?.[0].data).toMatchObject({
      lastSentPassId: "pass-1",
      lastSentStatus: "ACTIVE",
      lastSentVersion: 3,
      lastSentFingerprint: "fp-active",
      desiredStatus: "ACTIVE",
      dirtyAt: null,
    });
  });

  it("success created=false: non salva lastSentVersion/Fingerprint", async () => {
    const { persistActivateOutcome } = await import("./activateSend");
    findUnique.mockResolvedValue(row());
    await persistActivateOutcome({
      targetId: "t1",
      classification: { ...success, created: false },
      now: new Date(),
      sentVersion: 3,
    });
    expect(updateMany.mock.calls[0]?.[0].data.lastSentVersion).toBeUndefined();
    expect(updateMany.mock.calls[0]?.[0].data.lastSentFingerprint).toBeUndefined();
    expect(updateMany.mock.calls[0]?.[0].data.lastSentPassId).toBe("pass-1");
  });

  it("revoca concorrente: non sovrascrive desiredStatus/dirtyAt", async () => {
    const { persistActivateOutcome } = await import("./activateSend");
    findUnique.mockResolvedValue(row({ desiredStatus: "REVOKED", sourceVersion: 4, dirtyAt: new Date() }));
    await persistActivateOutcome({
      targetId: "t1",
      classification: success,
      now: new Date("2026-04-01T10:00:00.000Z"),
      sentVersion: 3,
    });
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(updateMany.mock.calls[0]?.[0].where).toEqual({ id: "t1" });
    expect(updateMany.mock.calls[0]?.[0].data.desiredStatus).toBeUndefined();
    expect(updateMany.mock.calls[0]?.[0].data.dirtyAt).toBeUndefined();
    expect(updateMany.mock.calls[0]?.[0].data.nextAttemptAt).toBeUndefined();
    expect(updateMany.mock.calls[0]?.[0].data.blockedReason).toBeUndefined();
    expect(updateMany.mock.calls[0]?.[0].data).toMatchObject({
      lastSentPassId: "pass-1",
      lastSentAt: expect.any(Date),
      leaseUntil: null,
      leaseOwner: null,
    });
  });

  it("definitive con versione cambiata: rilascia solo il lease", async () => {
    const { persistActivateOutcome } = await import("./activateSend");
    findUnique.mockResolvedValue(row({ sourceVersion: 9, desiredStatus: "REVOKED" }));
    updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
    await persistActivateOutcome({
      targetId: "t1",
      classification: { kind: "definitive", code: "NOT_FOUND", alert: true },
      now: new Date(),
      sentVersion: 3,
    });
    expect(updateMany.mock.calls[0]?.[0].where).toEqual({
      id: "t1",
      sourceVersion: 3,
      desiredStatus: { in: ["ACTIVE", "NONE"] },
    });
    expect(updateMany.mock.calls[1]?.[0]).toEqual({
      where: { id: "t1" },
      data: { leaseUntil: null, leaseOwner: null },
    });
  });
});

describe("sendActivateForTarget SOURCE_VERSION_STALE", () => {
  beforeEach(() => {
    findUnique.mockReset();
    updateMany.mockReset();
    updateMany.mockResolvedValue({ count: 1 });
  });

  it("non ritenta /activate se nel frattempo revocato", async () => {
    const activate = vi.fn(async () => ({
      kind: "http" as const,
      status: 409,
      body: { error: { code: "SOURCE_VERSION_STALE" } },
    }));
    findUnique.mockResolvedValue(row({ desiredStatus: "REVOKED", sourceVersion: 8 }));
    const { sendActivateForTarget } = await import("./activateSend");
    const classification = await sendActivateForTarget({
      target: { id: "t1", externalUserId: "u1", editionId: "e1", category: "PLAYER", sourceVersion: 3 },
      client: { activate } as never,
      now: new Date(),
    });
    expect(activate).toHaveBeenCalledTimes(1);
    expect(classification).toMatchObject({ kind: "retry", code: "SOURCE_VERSION_STALE", immediate: true });
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: "t1" },
      data: { leaseUntil: null, leaseOwner: null },
    });
  });

  it("ritenta se ancora ACTIVE", async () => {
    const activate = vi
      .fn()
      .mockResolvedValueOnce({
        kind: "http" as const,
        status: 409,
        body: { error: { code: "SOURCE_VERSION_STALE" } },
      })
      .mockResolvedValueOnce({
        kind: "success" as const,
        status: 200,
        body: { created: true, passId: "p2", status: "ACTIVE" },
      });
    findUnique.mockResolvedValue(row({ sourceVersion: 4, desiredStatus: "ACTIVE" }));
    const { sendActivateForTarget } = await import("./activateSend");
    const classification = await sendActivateForTarget({
      target: { id: "t1", externalUserId: "u1", editionId: "e1", category: "PLAYER", sourceVersion: 3 },
      client: { activate } as never,
      now: new Date(),
    });
    expect(activate).toHaveBeenCalledTimes(2);
    expect(classification.kind).toBe("success");
  });
});
