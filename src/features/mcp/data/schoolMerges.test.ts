import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashAiConfirmationCode } from "@/features/mcp/ops/confirm";

const {
  schoolFindUnique,
  teamFindMany,
  draftCreate,
  draftUpdate,
  draftFindUnique,
  actionCreate,
  writeAuditLog,
  transaction,
} = vi.hoisted(() => ({
  schoolFindUnique: vi.fn(),
  teamFindMany: vi.fn(),
  draftCreate: vi.fn(),
  draftUpdate: vi.fn(),
  draftFindUnique: vi.fn(),
  actionCreate: vi.fn(),
  writeAuditLog: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@/shared/lib/prisma", () => ({
  prisma: {
    school: { findUnique: schoolFindUnique },
    team: { findMany: teamFindMany },
    aiSchoolMergeDraft: { create: draftCreate, update: draftUpdate, findUnique: draftFindUnique },
    aiAction: { create: actionCreate },
    $transaction: transaction,
  },
}));

vi.mock("@/shared/lib/audit", () => ({
  writeAuditLog,
}));

import { executeSchoolMerge, prepareSchoolMerge } from "./schoolMerges";

const SECRET = "mcp-merge-test-secret";

function school(id: string, name: string) {
  return { id, name, status: "ACTIVE", mergedIntoId: null };
}

function registration(id: string, playerId: string, userId: string, email: string) {
  return {
    id,
    status: "IN_PROGRESS",
    category: "PLAYER" as const,
    playerProfileId: playerId,
    playerProfile: {
      id: playerId,
      firstName: "Anna",
      lastName: "Rossi",
      birthDate: new Date("2008-05-01T00:00:00.000Z"),
      userId,
      user: { id: userId, email },
    },
    documents: [],
    consentRecords: [],
    payments: [{ status: "PENDING" }],
  };
}

function team(input: {
  id: string;
  schoolId: string;
  schoolName: string;
  editionId?: string;
  registrations?: ReturnType<typeof registration>[];
  representative?: { id: string; name: string; email: string } | null;
  payments?: unknown[];
  bankTransfers?: unknown[];
}) {
  const editionId = input.editionId ?? "ed_1";
  return {
    id: input.id,
    name: input.schoolName,
    editionId,
    schoolId: input.schoolId,
    representativeUserId: input.representative?.id ?? null,
    coachRegistrationId: null,
    playerFeeCents: null,
    staffFeeCents: null,
    teamFeeCents: null,
    status: "ACTIVE",
    representative: input.representative ?? null,
    edition: { id: editionId, name: "2026" },
    school: { id: input.schoolId, name: input.schoolName, status: "ACTIVE", mergedIntoId: null },
    userRoles: [],
    memberships: [],
    registrations: input.registrations ?? [],
    payments: input.payments ?? [],
    bankTransfers: input.bankTransfers ?? [],
  };
}

describe("unione scuole MCP", () => {
  beforeEach(() => {
    process.env.AUTH_SECRET = SECRET;
    schoolFindUnique.mockReset();
    teamFindMany.mockReset();
    draftCreate.mockReset();
    draftUpdate.mockReset();
    draftFindUnique.mockReset();
    actionCreate.mockReset();
    writeAuditLog.mockReset();
    transaction.mockReset();
    actionCreate.mockResolvedValue({ id: "act_1" });
    writeAuditLog.mockResolvedValue(undefined);
    draftCreate.mockResolvedValue({ id: "merge_1" });
    draftUpdate.mockResolvedValue({});
  });

  it("prepara l’unione senza modificare le iscrizioni", async () => {
    schoolFindUnique.mockImplementation(({ where }: { where: { id: string } }) =>
      Promise.resolve(where.id === "sch_s" ? school("sch_s", "LICEO BRERA") : school("sch_t", "Liceo Gianni Brera")),
    );
    teamFindMany.mockImplementation(({ where }: { where: { schoolId: string } }) =>
      Promise.resolve(
        where.schoolId === "sch_s"
          ? [
              team({
                id: "team_s",
                schoolId: "sch_s",
                schoolName: "LICEO BRERA",
                registrations: [registration("reg_1", "pl_1", "u_1", "anna@example.test")],
                representative: { id: "u_r", name: "Mario", email: "mario@example.test" },
              }),
            ]
          : [team({ id: "team_t", schoolId: "sch_t", schoolName: "Liceo Gianni Brera" })],
      ),
    );
    const result = await prepareSchoolMerge({ sourceSchoolId: "sch_s", targetSchoolId: "sch_t" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.merge_id).toBe("merge_1");
      expect(result.confirmation_code).toMatch(/^\d{6}$/);
      expect(result.da_spostare).toHaveLength(1);
      expect(result.da_spostare[0]?.player_id).toBe("pl_1");
      expect(result.conflitti.some((row) => row.tipo === "referenti_source")).toBe(true);
    }
    expect(transaction).not.toHaveBeenCalled();
  });

  it("rifiuta scuole di edizioni diverse", async () => {
    schoolFindUnique.mockImplementation(({ where }: { where: { id: string } }) =>
      Promise.resolve(where.id === "sch_s" ? school("sch_s", "A") : school("sch_t", "B")),
    );
    teamFindMany.mockImplementation(({ where }: { where: { schoolId: string } }) =>
      Promise.resolve(
        where.schoolId === "sch_s"
          ? [team({ id: "team_s", schoolId: "sch_s", schoolName: "A", editionId: "ed_1" })]
          : [team({ id: "team_t", schoolId: "sch_t", schoolName: "B", editionId: "ed_2" })],
      ),
    );
    const result = await prepareSchoolMerge({ sourceSchoolId: "sch_s", targetSchoolId: "sch_t" });
    expect(result).toEqual({ ok: false, reason: "different_editions" });
    expect(draftCreate).not.toHaveBeenCalled();
  });

  it("rifiuta codice sbagliato o scaduto", async () => {
    const id = "merge_1";
    draftFindUnique.mockResolvedValue({
      id,
      status: "PENDING",
      confirmationCodeHash: hashAiConfirmationCode({ code: "123456", purpose: "school_merge", id, secret: SECRET }),
      codeAttempts: 0,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      sourceSchoolId: "sch_s",
      targetSchoolId: "sch_t",
      editionId: "ed_1",
      sourceTeamId: "team_s",
      targetTeamId: "team_t",
    });
    const mismatch = await executeSchoolMerge({ mergeId: id, confirmationCode: "000000" });
    expect(mismatch).toEqual({ ok: false, reason: "code_mismatch" });
    expect(transaction).not.toHaveBeenCalled();

    draftFindUnique.mockResolvedValue({
      id,
      status: "PENDING",
      confirmationCodeHash: hashAiConfirmationCode({ code: "123456", purpose: "school_merge", id, secret: SECRET }),
      codeAttempts: 0,
      expiresAt: new Date("2020-01-01T00:00:00.000Z"),
      sourceSchoolId: "sch_s",
      targetSchoolId: "sch_t",
      editionId: "ed_1",
      sourceTeamId: "team_s",
      targetTeamId: "team_t",
    });
    const expired = await executeSchoolMerge({ mergeId: id, confirmationCode: "123456" });
    expect(expired).toEqual({ ok: false, reason: "expired" });
    expect(transaction).not.toHaveBeenCalled();
  });

  it("il secondo execute è idempotente", async () => {
    draftFindUnique.mockResolvedValue({
      id: "merge_1",
      status: "APPLIED",
      movedRegistrationIds: ["reg_1"],
    });
    const result = await executeSchoolMerge({ mergeId: "merge_1", confirmationCode: "123456" });
    expect(result).toEqual({
      ok: true,
      merge_id: "merge_1",
      status: "eseguito",
      idempotent: true,
      n_spostati: 1,
    });
    expect(transaction).not.toHaveBeenCalled();
  });

  it("annulla la transazione se un passaggio fallisce", async () => {
    const id = "merge_1";
    draftFindUnique.mockResolvedValue({
      id,
      status: "PENDING",
      confirmationCodeHash: hashAiConfirmationCode({ code: "123456", purpose: "school_merge", id, secret: SECRET }),
      codeAttempts: 0,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      sourceSchoolId: "sch_s",
      targetSchoolId: "sch_t",
      editionId: "ed_1",
      sourceTeamId: "team_s",
      targetTeamId: "team_t",
      movedRegistrationIds: null,
    });
    schoolFindUnique.mockImplementation(({ where }: { where: { id: string } }) =>
      Promise.resolve(where.id === "sch_s" ? school("sch_s", "A") : school("sch_t", "B")),
    );
    teamFindMany.mockImplementation(({ where }: { where: { schoolId: string } }) =>
      Promise.resolve(
        where.schoolId === "sch_s"
          ? [
              team({
                id: "team_s",
                schoolId: "sch_s",
                schoolName: "A",
                registrations: [registration("reg_1", "pl_1", "u_1", "anna@example.test")],
              }),
            ]
          : [team({ id: "team_t", schoolId: "sch_t", schoolName: "B" })],
      ),
    );
    transaction.mockRejectedValue(new Error("STAFF_LIMIT_REACHED"));
    const result = await executeSchoolMerge({ mergeId: id, confirmationCode: "123456" });
    expect(result).toEqual({ ok: false, reason: "transaction_failed" });
    expect(draftUpdate.mock.calls.some((call) => call[0]?.data?.status === "APPLIED")).toBe(false);
  });

  it("esegue l’unione in transazione", async () => {
    const id = "merge_1";
    draftFindUnique.mockResolvedValue({
      id,
      status: "PENDING",
      confirmationCodeHash: hashAiConfirmationCode({ code: "123456", purpose: "school_merge", id, secret: SECRET }),
      codeAttempts: 0,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      sourceSchoolId: "sch_s",
      targetSchoolId: "sch_t",
      editionId: "ed_1",
      sourceTeamId: "team_s",
      targetTeamId: "team_t",
      movedRegistrationIds: null,
    });
    schoolFindUnique.mockImplementation(({ where }: { where: { id: string } }) =>
      Promise.resolve(where.id === "sch_s" ? school("sch_s", "A") : school("sch_t", "B")),
    );
    teamFindMany.mockImplementation(({ where }: { where: { schoolId: string } }) =>
      Promise.resolve(
        where.schoolId === "sch_s"
          ? [
              team({
                id: "team_s",
                schoolId: "sch_s",
                schoolName: "A",
                registrations: [registration("reg_1", "pl_1", "u_1", "anna@example.test")],
              }),
            ]
          : [team({ id: "team_t", schoolId: "sch_t", schoolName: "B" })],
      ),
    );
    const tx = {
      $queryRaw: vi.fn(),
      team: { update: vi.fn(), count: vi.fn().mockResolvedValue(0), findUnique: vi.fn() },
      registration: { updateMany: vi.fn() },
      teamMembership: { findMany: vi.fn().mockResolvedValue([]), upsert: vi.fn(), deleteMany: vi.fn() },
      userRole: { findFirst: vi.fn(), create: vi.fn() },
      playerInvite: { updateMany: vi.fn() },
      staffInvite: { updateMany: vi.fn() },
      payment: { updateMany: vi.fn() },
      teamBankTransfer: { updateMany: vi.fn() },
      schoolRegistrationRequest: { updateMany: vi.fn() },
      school: { update: vi.fn() },
      aiSchoolMergeDraft: { update: vi.fn() },
    };
    transaction.mockImplementation(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx));
    const result = await executeSchoolMerge({ mergeId: id, confirmationCode: "123456" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.idempotent).toBe(false);
      expect(result.n_spostati).toBe(1);
      expect(result.spostati).toEqual(["reg_1"]);
    }
    expect(tx.registration.updateMany).toHaveBeenCalled();
    expect(tx.team.update).toHaveBeenCalled();
    expect(tx.school.update).toHaveBeenCalled();
    expect(tx.aiSchoolMergeDraft.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "APPLIED" }) }),
    );
  });
});
