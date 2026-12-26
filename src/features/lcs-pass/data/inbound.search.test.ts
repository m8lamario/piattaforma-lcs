import { beforeEach, describe, expect, it, vi } from "vitest";
import { LCS_PASS_SEARCH_BUDGET_MS } from "../config";

const { findMany, findUnique } = vi.hoisted(() => ({
  findMany: vi.fn(),
  findUnique: vi.fn(),
}));

const { findTarget } = vi.hoisted(() => ({
  findTarget: vi.fn(),
}));

vi.mock("@/shared/lib/prisma", () => ({
  prisma: {
    edition: { findUnique },
    registration: { findMany },
    passSyncTarget: { findUnique: vi.fn(), update: vi.fn() },
  },
}));

vi.mock("./targets", () => ({
  findTarget,
  keepSnapshotQueued: vi.fn(),
}));

vi.mock("./project", () => ({
  editionLabelOf: (name: string, year: number) => `${name} ${year}`.trim(),
  applyWorkspaceToTarget: vi.fn(),
  isEditionPassReady: vi.fn(),
  payloadFromWorkspace: vi.fn(),
}));

vi.mock("@/shared/lib/audit", () => ({
  writeAuditLog: vi.fn(async () => undefined),
}));

vi.mock("../config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../config")>();
  return { ...actual, lcsPassS2sReadEnabled: () => true };
});

type Row = {
  id: string;
  eligible: boolean;
  firstName?: string;
  lastName?: string;
};

function registration(row: Row) {
  return {
    id: row.id,
    category: "PLAYER" as const,
    editionId: "ed-1",
    playerProfile: {
      id: `p-${row.id}`,
      firstName: row.firstName ?? "Marco",
      lastName: row.lastName ?? "Rossi",
      userId: `u-${row.id}`,
    },
    team: { name: "A", school: { name: "S" } },
  };
}

describe("searchEligibleMembers cursore", () => {
  const catalog: Row[] = [
    { id: "r01", eligible: true },
    { id: "r02", eligible: false },
    { id: "r03", eligible: true },
    { id: "r04", eligible: false },
    { id: "r05", eligible: true },
  ];

  beforeEach(() => {
    findMany.mockReset();
    findUnique.mockReset();
    findTarget.mockReset();
    findUnique.mockResolvedValue({
      id: "ed-1",
      endsAt: new Date("2026-06-01T22:00:00.000Z"),
      passSyncStartedAt: new Date("2026-01-01T00:00:00.000Z"),
      name: "Cup",
      year: 2026,
    });
    findMany.mockImplementation(async ({ where, take }: { where: { id?: { gt?: string } }; take: number }) => {
      const after = where.id?.gt;
      const slice = catalog.filter((row) => !after || row.id > after);
      return slice.slice(0, take).map(registration);
    });
    findTarget.mockImplementation(async ({ externalUserId }: { externalUserId: string }) => {
      const row = catalog.find((item) => `u-${item.id}` === externalUserId);
      if (!row || row.eligible) return null;
      return { blockedReason: "PRIVACY", desiredStatus: "ACTIVE", sourceVersion: 1, versionedAt: new Date() };
    });
  });

  it("non salta la riga extra di remaining+1 e non duplica", async () => {
    const { searchEligibleMembers } = await import("./inbound");
    const first = await searchEligibleMembers({
      editionId: "ed-1",
      category: "PLAYER",
      q: null,
      externalUserId: null,
      eslMemberId: null,
      limit: "2",
      cursor: null,
    });
    expect(first.ok).toBe(true);
    if (!first.ok || !("members" in first)) return;
    expect(first.members.map((row) => row.sourceRegistrationId)).toEqual(["r01", "r03"]);
    expect(first.nextCursor).not.toBeNull();

    const second = await searchEligibleMembers({
      editionId: "ed-1",
      category: "PLAYER",
      q: null,
      externalUserId: null,
      eslMemberId: null,
      limit: "2",
      cursor: first.nextCursor,
    });
    expect(second.ok).toBe(true);
    if (!second.ok || !("members" in second)) return;
    expect(second.members.map((row) => row.sourceRegistrationId)).toEqual(["r05"]);
    expect(second.nextCursor).toBeNull();

    const all = [...first.members, ...second.members].map((row) => row.sourceRegistrationId);
    expect(all).toEqual(["r01", "r03", "r05"]);
    expect(new Set(all).size).toBe(all.length);
  });

  it("batch interamente filtrato: il cursore avanza sulle righe esaminate", async () => {
    const { searchEligibleMembers } = await import("./inbound");
    const first = await searchEligibleMembers({
      editionId: "ed-1",
      category: "PLAYER",
      q: null,
      externalUserId: null,
      eslMemberId: null,
      limit: "1",
      cursor: Buffer.from(JSON.stringify({ id: "r01" }), "utf8").toString("base64url"),
    });
    expect(first.ok).toBe(true);
    if (!first.ok || !("members" in first)) return;
    expect(first.members.map((row) => row.sourceRegistrationId)).toEqual(["r03"]);
  });

  it("budget scaduto: nextCursor resta valorizzato anche senza membri in pagina", async () => {
    const t0 = 1_000_000;
    let now = t0;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => now);
    findMany.mockImplementation(async ({ where, take }: { where: { id?: { gt?: string } }; take: number }) => {
      const after = where.id?.gt;
      const slice = catalog.filter((row) => !after || row.id > after);
      now = t0 + LCS_PASS_SEARCH_BUDGET_MS + 1;
      return slice.slice(0, take).map(registration);
    });
    findTarget.mockResolvedValue({
      blockedReason: "PRIVACY",
      desiredStatus: "ACTIVE",
      sourceVersion: 1,
      versionedAt: new Date(),
    });
    try {
      const { searchEligibleMembers } = await import("./inbound");
      const result = await searchEligibleMembers({
        editionId: "ed-1",
        category: "PLAYER",
        q: null,
        externalUserId: null,
        eslMemberId: null,
        limit: "2",
        cursor: null,
      });
      expect(result.ok).toBe(true);
      if (!result.ok || !("members" in result)) return;
      expect(result.members).toEqual([]);
      expect(result.nextCursor).not.toBeNull();
    } finally {
      nowSpy.mockRestore();
    }
  });
});
