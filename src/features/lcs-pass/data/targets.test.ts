import { beforeEach, describe, expect, it, vi } from "vitest";
import type { QueuedSyncPayload } from "../domain/types";

const { findUnique, update, create, updateMany } = vi.hoisted(() => ({
  findUnique: vi.fn(),
  update: vi.fn(),
  create: vi.fn(),
  updateMany: vi.fn(),
}));

vi.mock("@/shared/lib/prisma", () => ({
  prisma: {
    passSyncTarget: { findUnique, update, create, updateMany },
    registration: { findMany: vi.fn() },
  },
}));

vi.mock("./sequence", () => ({
  nextSourceVersion: vi.fn(async () => 7),
}));

const key = { externalUserId: "u1", editionId: "e1", category: "PLAYER" as const };

const payload: QueuedSyncPayload = {
  displayName: "Marco R.",
  teamName: "A",
  schoolName: "S",
  editionLabel: "Cup",
  editionEndsAt: "2026-06-01T22:00:00.000Z",
  eligibility: "APPROVED",
  userLifecycle: "ACTIVE",
};

function existing(over: Record<string, unknown> = {}) {
  return {
    id: "t1",
    ...key,
    desiredStatus: "ACTIVE",
    fingerprint: "fp",
    sourceVersion: 3,
    versionedAt: new Date("2026-01-01T00:00:00.000Z"),
    queuedPayload: payload,
    lastSentStatus: "ACTIVE",
    lastSentFingerprint: "fp",
    lastSentVersion: 3,
    lastSentPassId: "p1",
    firstAttemptAt: new Date("2026-01-01T00:00:00.000Z"),
    attemptCount: 0,
    nextAttemptAt: null,
    lastErrorCode: null,
    blockedReason: null,
    lastSyncN: 1,
    lastStatusN: 1,
    lastEraseN: 0,
    explicitEvent: false,
    dirtyAt: null,
    pendingDesiredStatus: null,
    pendingAt: null,
    ...over,
  };
}

describe("upsertTargetState", () => {
  beforeEach(() => {
    findUnique.mockReset();
    update.mockReset();
    create.mockReset();
    updateMany.mockReset();
  });

  it("proiezione live: retrocessione in sospeso, senza sporcare", async () => {
    const { upsertTargetState } = await import("./targets");
    const row = existing();
    findUnique.mockResolvedValueOnce(row).mockResolvedValueOnce({ ...row, pendingDesiredStatus: "SUSPENDED" });
    updateMany.mockResolvedValue({ count: 1 });
    await upsertTargetState({
      key,
      desiredStatus: "SUSPENDED",
      payload,
      blockedReason: null,
      freezeDisplayName: false,
      holdDemotion: true,
    });
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "t1", sourceVersion: 3 },
        data: expect.objectContaining({
          pendingDesiredStatus: "SUSPENDED",
        }),
      }),
    );
    expect(updateMany.mock.calls[0]?.[0].data.desiredStatus).toBeUndefined();
    expect(updateMany.mock.calls[0]?.[0].data.dirtyAt).toBeUndefined();
  });

  it("dati memorizzati: retrocessione immediata anche senza hold", async () => {
    const { upsertTargetState } = await import("./targets");
    const row = existing();
    findUnique.mockResolvedValueOnce(row).mockResolvedValueOnce({ ...row, desiredStatus: "REVOKED" });
    updateMany.mockResolvedValue({ count: 1 });
    await upsertTargetState({
      key,
      desiredStatus: "REVOKED",
      payload: null,
      blockedReason: null,
      freezeDisplayName: true,
      holdDemotion: false,
    });
    expect(updateMany.mock.calls[0]?.[0].where).toEqual({ id: "t1", sourceVersion: 3 });
    expect(updateMany.mock.calls[0]?.[0].data.desiredStatus).toBe("REVOKED");
    expect(updateMany.mock.calls[0]?.[0].data.pendingDesiredStatus).toBeNull();
  });

  it("mai inviato né tentato: retrocessione immediata, niente pass nuovo", async () => {
    const { upsertTargetState } = await import("./targets");
    const row = existing({
      lastSentStatus: null,
      lastSentVersion: null,
      lastSentPassId: null,
      firstAttemptAt: null,
      lastSentFingerprint: null,
    });
    findUnique.mockResolvedValueOnce(row).mockResolvedValueOnce({ ...row, desiredStatus: "NONE" });
    updateMany.mockResolvedValue({ count: 1 });
    await upsertTargetState({
      key,
      desiredStatus: "NONE",
      payload: null,
      blockedReason: null,
      freezeDisplayName: false,
      holdDemotion: false,
    });
    expect(updateMany.mock.calls[0]?.[0].data.desiredStatus).toBe("NONE");
    expect(updateMany.mock.calls[0]?.[0].data.pendingDesiredStatus).toBeNull();
  });

  it("update condizionato a sourceVersion: conflitto se la riga è più recente", async () => {
    const { upsertTargetState, UpsertVersionConflict } = await import("./targets");
    const row = existing();
    findUnique.mockResolvedValue(row);
    updateMany.mockResolvedValue({ count: 0 });
    await expect(
      upsertTargetState({
        key,
        desiredStatus: "ACTIVE",
        payload,
        blockedReason: null,
        freezeDisplayName: false,
      }),
    ).rejects.toBeInstanceOf(UpsertVersionConflict);
    expect(updateMany.mock.calls[0]?.[0].where).toEqual({ id: "t1", sourceVersion: 3 });
  });

  it("create concorrente P2002: conflitto da ricalcolare", async () => {
    const { upsertTargetState, UpsertVersionConflict } = await import("./targets");
    const { Prisma } = await import("@generated/client");
    findUnique.mockResolvedValue(null);
    create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
        code: "P2002",
        clientVersion: "7.0.0",
      }),
    );
    await expect(
      upsertTargetState({
        key,
        desiredStatus: "ACTIVE",
        payload,
        blockedReason: null,
        freezeDisplayName: false,
      }),
    ).rejects.toBeInstanceOf(UpsertVersionConflict);
  });

  it("retryVersionedUpsert: dopo il conflitto ritenta, poi legge dal DB", async () => {
    const { retryVersionedUpsert, UpsertVersionConflict, UPSERT_RETRY_LIMIT } = await import("./targets");
    let calls = 0;
    findUnique.mockResolvedValue(existing({ sourceVersion: 4, desiredStatus: "REVOKED" }));
    const result = await retryVersionedUpsert(key, async () => {
      calls += 1;
      if (calls < 3) throw new UpsertVersionConflict();
      return existing({ sourceVersion: 5, desiredStatus: "REVOKED" });
    });
    expect(calls).toBe(3);
    expect(result).toMatchObject({ sourceVersion: 5, desiredStatus: "REVOKED" });

    calls = 0;
    const exhausted = await retryVersionedUpsert(key, async () => {
      calls += 1;
      throw new UpsertVersionConflict();
    });
    expect(calls).toBe(UPSERT_RETRY_LIMIT);
    expect(exhausted).toMatchObject({ sourceVersion: 4 });
  });

  it("non sovrascrive AUTH / PASS_TOMBSTONED", async () => {
    const { upsertTargetState } = await import("./targets");
    const row = existing({ blockedReason: "AUTH", lastSentVersion: null, lastSentStatus: null, dirtyAt: new Date() });
    findUnique.mockResolvedValueOnce(row).mockResolvedValueOnce(row);
    updateMany.mockResolvedValue({ count: 1 });
    await upsertTargetState({
      key,
      desiredStatus: "ACTIVE",
      payload,
      blockedReason: null,
      freezeDisplayName: false,
    });
    expect(updateMany.mock.calls[0]?.[0].data.blockedReason).toBe("AUTH");
  });

  it("ERASED su PASS_TOMBSTONED: tiene il blocco e sporca per l'invio", async () => {
    const { upsertTargetState } = await import("./targets");
    const row = existing({
      blockedReason: "PASS_TOMBSTONED",
      desiredStatus: "ACTIVE",
      dirtyAt: null,
      nextAttemptAt: new Date("2099-01-01T00:00:00.000Z"),
    });
    findUnique.mockResolvedValueOnce(row).mockResolvedValueOnce({ ...row, desiredStatus: "ERASED" });
    updateMany.mockResolvedValue({ count: 1 });
    await upsertTargetState({
      key,
      desiredStatus: "ERASED",
      payload: null,
      blockedReason: null,
      freezeDisplayName: true,
    });
    expect(updateMany.mock.calls[0]?.[0].data.blockedReason).toBe("PASS_TOMBSTONED");
    expect(updateMany.mock.calls[0]?.[0].data.desiredStatus).toBe("ERASED");
    expect(updateMany.mock.calls[0]?.[0].data.dirtyAt).toBeInstanceOf(Date);
    expect(updateMany.mock.calls[0]?.[0].data.nextAttemptAt).toBeInstanceOf(Date);
  });

  it("PRIVACY su REVOKED: non è protetto, si può azzerare", async () => {
    const { upsertTargetState } = await import("./targets");
    const row = existing({
      blockedReason: "PRIVACY",
      desiredStatus: "ACTIVE",
      dirtyAt: null,
    });
    findUnique.mockResolvedValueOnce(row).mockResolvedValueOnce({ ...row, desiredStatus: "REVOKED", blockedReason: null });
    updateMany.mockResolvedValue({ count: 1 });
    await upsertTargetState({
      key,
      desiredStatus: "REVOKED",
      payload: null,
      blockedReason: null,
      freezeDisplayName: true,
    });
    expect(updateMany.mock.calls[0]?.[0].data.blockedReason).toBeNull();
    expect(updateMany.mock.calls[0]?.[0].data.desiredStatus).toBe("REVOKED");
    expect(updateMany.mock.calls[0]?.[0].data.dirtyAt).toBeInstanceOf(Date);
  });

  it("fingerprint e stato invariati già inviati: non sporca", async () => {
    const { fingerprintOf } = await import("../domain/fingerprint");
    const { upsertTargetState } = await import("./targets");
    const fp = fingerprintOf({ desiredStatus: "ACTIVE", payload, blockedReason: null });
    const row = existing({ fingerprint: fp, lastSentFingerprint: fp });
    findUnique.mockResolvedValue(row);
    const result = await upsertTargetState({
      key,
      desiredStatus: "ACTIVE",
      payload,
      blockedReason: null,
      freezeDisplayName: false,
    });
    expect(updateMany).not.toHaveBeenCalled();
    expect(result?.id).toBe("t1");
  });
});
