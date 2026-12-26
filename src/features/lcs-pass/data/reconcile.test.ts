import { beforeEach, describe, expect, it, vi } from "vitest";

const control = {
  id: "global",
  massHaltAt: null as Date | null,
  massHaltCount: null as number | null,
  massHaltActiveCount: null as number | null,
  confirmedAt: null as Date | null,
  confirmedByUserId: null as string | null,
  reconcileEditionId: null as string | null,
  reconcileRegistrationCursor: null as string | null,
  reconcileOrphanCursor: null as string | null,
  reconcilePhase: null as string | null,
  reconcilePendingCount: 0,
  pendingApplyAt: null as Date | null,
};

const pendingRows = {
  items: [] as Array<{ id: string; pendingDesiredStatus: string | null }>,
};

vi.mock("@/shared/lib/prisma", () => ({
  prisma: {
    lcsPassSyncControl: {
      upsert: vi.fn(async () => control),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        Object.assign(control, data);
        return control;
      }),
      findUnique: vi.fn(async () => control),
    },
    passSyncTarget: {
      count: vi.fn(async ({ where }: { where: { lastSentStatus?: string; pendingDesiredStatus?: unknown } }) => {
        if (where.lastSentStatus === "ACTIVE") return 12;
        if (where.pendingDesiredStatus) return pendingRows.items.filter((row) => row.pendingDesiredStatus).length;
        return 0;
      }),
      findMany: vi.fn(async () => pendingRows.items),
      update: vi.fn(),
    },
    registration: { findMany: vi.fn(async () => []), findFirst: vi.fn(async () => null) },
    edition: {
      findMany: vi.fn(async () => [{ id: "ed-a" }]),
      findUnique: vi.fn(async () => ({
        id: "ed-a",
        name: "Cup",
        year: 2026,
        endsAt: new Date("2026-06-01T22:00:00.000Z"),
        passSyncStartedAt: new Date(),
        startsAt: null,
        registrationClosesAt: null,
        competition: { name: "Cup" },
      })),
    },
    user: { findUnique: vi.fn() },
  },
}));

vi.mock("./project", () => ({
  listStartedEditionIds: vi.fn(async () => ["ed-a"]),
  loadStartedEdition: vi.fn(async () => ({
    id: "ed-a",
    name: "Cup",
    year: 2026,
    endsAt: new Date("2026-06-01T22:00:00.000Z"),
    passSyncStartedAt: new Date(),
    startsAt: null,
    registrationClosesAt: null,
    competition: { name: "Cup" },
  })),
  applyWorkspaceToTarget: vi.fn(),
  applyOrphanTarget: vi.fn(),
  projectWorkspaceDesired: vi.fn(),
  projectOrphanDesired: vi.fn(),
  userLifecycleOf: vi.fn(async () => "ACTIVE"),
}));

describe("riconciliazione cursore e conferma halt", () => {
  beforeEach(() => {
    Object.assign(control, {
      massHaltAt: null,
      massHaltCount: null,
      massHaltActiveCount: null,
      confirmedAt: null,
      confirmedByUserId: null,
      reconcileEditionId: null,
      reconcileRegistrationCursor: null,
      reconcileOrphanCursor: null,
      reconcilePhase: null,
      reconcilePendingCount: 0,
      pendingApplyAt: null,
    });
    pendingRows.items = [];
  });

  it("con budget 0 persiste il cursore e non chiude il giro", async () => {
    const { reconcilePassSync } = await import("./reconcile");
    const result = await reconcilePassSync({ budgetMs: 0 });
    expect(result.cycleComplete).toBe(false);
    expect(result.halted).toBe(false);
  });

  it("conferma solo con halt attivo; applica le sospese ricontrollandole", async () => {
    const { confirmMassProtection } = await import("./reconcile");
    const denied = await confirmMassProtection("admin-1");
    expect(denied).toEqual({ ok: false, reason: "NO_HALT" });

    control.massHaltAt = new Date();
    pendingRows.items = [];
    const ok = await confirmMassProtection("admin-1");
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.complete).toBe(true);
    expect(control.massHaltAt).toBeNull();
    expect(control.confirmedAt).toBeInstanceOf(Date);
  });
});
