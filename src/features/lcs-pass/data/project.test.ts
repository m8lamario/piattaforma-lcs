import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PlayerWorkspace } from "@/features/registrations/data/workspace";
import { UpsertVersionConflict } from "./targets";

const { findTarget, upsertTargetState } = vi.hoisted(() => ({
  findTarget: vi.fn(),
  upsertTargetState: vi.fn(),
}));

const { loadRegistrationWorkspace } = vi.hoisted(() => ({
  loadRegistrationWorkspace: vi.fn(),
}));

vi.mock("@/shared/lib/prisma", () => ({
  prisma: {
    registration: { findUnique: vi.fn(), findFirst: vi.fn() },
    edition: { findUnique: vi.fn(), findMany: vi.fn() },
    user: { findUnique: vi.fn() },
    passSyncTarget: { findUnique: vi.fn() },
  },
}));

vi.mock("@/features/registrations/data/workspace", () => ({
  loadRegistrationWorkspace,
}));

vi.mock("./targets", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./targets")>();
  return {
    ...actual,
    findTarget,
    upsertTargetState,
  };
});

const now = new Date("2026-04-01T10:00:00.000Z");
const endsAt = new Date("2026-06-01T22:00:00.000Z");

function workspace(over: { status?: string; projectedStatus?: string } = {}): PlayerWorkspace {
  const status = over.status ?? "APPROVED";
  return {
    user: { id: "u1", email: "a@b.c", emailVerified: true, lifecycleStatus: "ACTIVE" },
    profile: {
      id: "p1",
      firstName: "Marco",
      lastName: "Rossi",
      birthDate: null,
      fiscalCode: null,
      phone: null,
      shirtSize: null,
    },
    registration: {
      id: "r1",
      status,
      teamId: "t1",
      teamName: "A",
      schoolName: "S",
      editionId: "e1",
      editionName: "Cup",
      editionYear: 2026,
      endsAt,
      passSyncStartedAt: now,
      category: "PLAYER",
    },
    projectedStatus: over.projectedStatus ?? status,
    majorityState: "adult",
  } as unknown as PlayerWorkspace;
}

const existing = {
  id: "tgt1",
  externalUserId: "u1",
  editionId: "e1",
  category: "PLAYER",
  desiredStatus: "ACTIVE",
  fingerprint: "fp",
  sourceVersion: 3,
  versionedAt: now,
  queuedPayload: null,
  lastSentStatus: "ACTIVE",
  lastSentFingerprint: "fp",
  lastSentVersion: 3,
  lastSentPassId: "p1",
  firstAttemptAt: now,
  pendingDesiredStatus: null,
  pendingAt: null,
};

describe("applyWorkspaceToTarget", () => {
  beforeEach(() => {
    findTarget.mockReset();
    upsertTargetState.mockReset();
    loadRegistrationWorkspace.mockReset();
  });

  it("proiezione live su riga PRIVACY: holdDemotion comunque", async () => {
    findTarget.mockResolvedValue({ ...existing, blockedReason: "PRIVACY" });
    upsertTargetState.mockResolvedValue({ ...existing, blockedReason: "PRIVACY", pendingDesiredStatus: "SUSPENDED" });
    const { applyWorkspaceToTarget } = await import("./project");
    await applyWorkspaceToTarget({
      workspace: workspace({ status: "APPROVED", projectedStatus: "IN_PROGRESS" }),
      now,
    });
    expect(upsertTargetState.mock.calls[0]?.[0].holdDemotion).toBe(true);
    expect(upsertTargetState.mock.calls[0]?.[0].desiredStatus).toBe("SUSPENDED");
  });

  it("proiezione live con APPROVED memorizzato: holdDemotion", async () => {
    findTarget.mockResolvedValue(existing);
    upsertTargetState.mockResolvedValue({ ...existing, pendingDesiredStatus: "SUSPENDED" });
    const { applyWorkspaceToTarget } = await import("./project");
    await applyWorkspaceToTarget({
      workspace: workspace({ status: "APPROVED", projectedStatus: "IN_PROGRESS" }),
      now,
    });
    expect(upsertTargetState.mock.calls[0]?.[0].holdDemotion).toBe(true);
    expect(upsertTargetState.mock.calls[0]?.[0].desiredStatus).toBe("SUSPENDED");
  });

  it("status già persistito (hook persistRegistrationStatus): applica subito", async () => {
    findTarget.mockResolvedValue(existing);
    upsertTargetState.mockResolvedValue({ ...existing, desiredStatus: "SUSPENDED" });
    const { applyWorkspaceToTarget } = await import("./project");
    await applyWorkspaceToTarget({
      workspace: workspace({ status: "IN_PROGRESS", projectedStatus: "IN_PROGRESS" }),
      now,
    });
    expect(upsertTargetState.mock.calls[0]?.[0].holdDemotion).toBe(false);
    expect(upsertTargetState.mock.calls[0]?.[0].desiredStatus).toBe("SUSPENDED");
  });

  it("mai tentato: nessuna emissione a chi la proiezione dice non idoneo", async () => {
    findTarget.mockResolvedValue({
      ...existing,
      firstAttemptAt: null,
      lastSentStatus: null,
      lastSentVersion: null,
      lastSentPassId: null,
    });
    upsertTargetState.mockResolvedValue({ ...existing, desiredStatus: "NONE" });
    const { applyWorkspaceToTarget } = await import("./project");
    await applyWorkspaceToTarget({
      workspace: workspace({ status: "APPROVED", projectedStatus: "IN_PROGRESS" }),
      now,
    });
    expect(upsertTargetState.mock.calls[0]?.[0].holdDemotion).toBe(false);
    expect(upsertTargetState.mock.calls[0]?.[0].desiredStatus).toBe("NONE");
  });

  it("dopo upsert fallito ricarica dal DB e non applica i dati vecchi", async () => {
    findTarget.mockResolvedValue(existing);
    upsertTargetState
      .mockRejectedValueOnce(new UpsertVersionConflict())
      .mockResolvedValueOnce({ ...existing, desiredStatus: "REVOKED", sourceVersion: 5 });
    loadRegistrationWorkspace.mockResolvedValue(workspace({ status: "WITHDRAWN", projectedStatus: "WITHDRAWN" }));

    const { applyWorkspaceToTarget } = await import("./project");
    const result = await applyWorkspaceToTarget({
      workspace: workspace({ status: "APPROVED", projectedStatus: "APPROVED" }),
      now,
    });

    expect(loadRegistrationWorkspace).toHaveBeenCalledWith("r1");
    expect(upsertTargetState).toHaveBeenCalledTimes(2);
    expect(upsertTargetState.mock.calls[1]?.[0].desiredStatus).toBe("REVOKED");
    expect(upsertTargetState.mock.calls[1]?.[0].holdDemotion).toBe(false);
    expect(result).toMatchObject({ desiredStatus: "REVOKED", sourceVersion: 5 });
  });
});
