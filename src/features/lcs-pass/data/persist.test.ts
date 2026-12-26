import { beforeEach, describe, expect, it, vi } from "vitest";

const { updateMany } = vi.hoisted(() => ({
  updateMany: vi.fn(),
}));

vi.mock("@/shared/lib/prisma", () => ({
  prisma: { passSyncTarget: { updateMany } },
}));

describe("persist condizionato a leaseOwner e sourceVersion", () => {
  beforeEach(() => {
    updateMany.mockReset();
  });

  it("ritiro in volo: versione cambiata resta dirty e conserva lastSent*", async () => {
    const { persistAlignedSuccess } = await import("./persist");
    updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 1 });
    const result = await persistAlignedSuccess({
      id: "t1",
      owner: "worker:aa",
      sentVersion: 3,
      now: new Date("2026-03-01T10:00:00.000Z"),
      lastSentStatus: "ACTIVE",
      lastSentFingerprint: "fp",
      lastSentPassId: "pass-1",
      lastSyncN: 1,
      lastStatusN: 1,
      lastEraseN: 0,
    });
    expect(result).toBe("changed");
    expect(updateMany.mock.calls[0]?.[0].where).toEqual({
      id: "t1",
      leaseOwner: "worker:aa",
      sourceVersion: 3,
    });
    expect(updateMany.mock.calls[0]?.[0].data.dirtyAt).toBeNull();
    expect(updateMany.mock.calls[1]?.[0].where).toEqual({ id: "t1", leaseOwner: "worker:aa" });
    expect(updateMany.mock.calls[1]?.[0].data).toMatchObject({
      lastSentStatus: "ACTIVE",
      lastSentPassId: "pass-1",
    });
    expect(updateMany.mock.calls[1]?.[0].data.dirtyAt).toBeUndefined();
  });

  it("erase azzera queuedPayload con DbNull", async () => {
    const { persistAlignedSuccess } = await import("./persist");
    const { Prisma } = await import("@generated/client");
    updateMany.mockResolvedValueOnce({ count: 1 });
    await persistAlignedSuccess({
      id: "t1",
      owner: "worker:aa",
      sentVersion: 4,
      now: new Date(),
      lastSentStatus: "ERASED",
      lastSentFingerprint: "fp",
      lastSentPassId: null,
      lastSyncN: 1,
      lastStatusN: 1,
      lastEraseN: 1,
      clearPayload: true,
    });
    expect(updateMany.mock.calls[0]?.[0].data.queuedPayload).toBe(Prisma.DbNull);
    expect(updateMany.mock.calls[0]?.[0].data.blockedReason).toBeNull();
  });
});
