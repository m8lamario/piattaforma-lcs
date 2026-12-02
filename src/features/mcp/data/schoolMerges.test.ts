import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashAiConfirmationCode } from "@/features/mcp/ops/confirm";

const {
  schoolFindUnique,
  teamFindMany,
  playerInviteFindMany,
  draftCreate,
  draftUpdate,
  draftFindUnique,
  actionCreate,
  writeAuditLog,
  transaction,
} = vi.hoisted(() => ({
  schoolFindUnique: vi.fn(),
  teamFindMany: vi.fn(),
  playerInviteFindMany: vi.fn(),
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
    playerInvite: { findMany: playerInviteFindMany },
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

function registration(
  id: string,
  playerId: string,
  userId: string,
  email: string,
  extra?: { category?: "PLAYER" | "STAFF"; status?: string; firstName?: string; lastName?: string },
) {
  return {
    id,
    status: extra?.status ?? "IN_PROGRESS",
    category: extra?.category ?? ("PLAYER" as const),
    playerProfileId: playerId,
    playerProfile: {
      id: playerId,
      firstName: extra?.firstName ?? "Anna",
      lastName: extra?.lastName ?? "Rossi",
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

function pendingDraft() {
  const id = "merge_1";
  return {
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
  };
}

function mergeTx(overrides: Record<string, unknown> = {}) {
  return {
    $queryRaw: vi.fn(),
    team: { update: vi.fn(), count: vi.fn().mockResolvedValue(0), findUnique: vi.fn() },
    registration: { updateMany: vi.fn() },
    teamMembership: {
      findMany: vi.fn().mockResolvedValue([]),
      createMany: vi.fn(),
      upsert: vi.fn(),
      deleteMany: vi.fn(),
    },
    userRole: {
      findFirst: vi.fn(),
      create: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      delete: vi.fn(),
      update: vi.fn(),
    },
    playerInvite: { findMany: vi.fn().mockResolvedValue([]), updateMany: vi.fn() },
    staffInvite: { updateMany: vi.fn() },
    payment: { updateMany: vi.fn() },
    teamBankTransfer: { updateMany: vi.fn() },
    schoolRegistrationRequest: { updateMany: vi.fn() },
    school: { update: vi.fn() },
    aiSchoolMergeDraft: { update: vi.fn() },
    ...overrides,
  };
}

function mockPair(source: ReturnType<typeof team>, target: ReturnType<typeof team>) {
  schoolFindUnique.mockImplementation(({ where }: { where: { id: string } }) =>
    Promise.resolve(where.id === source.schoolId ? school(source.schoolId, source.school.name) : school(target.schoolId, target.school.name)),
  );
  teamFindMany.mockImplementation(({ where }: { where: { schoolId: string } }) =>
    Promise.resolve(where.schoolId === source.schoolId ? [source] : [target]),
  );
}

describe("unione scuole MCP", () => {
  beforeEach(() => {
    process.env.AUTH_SECRET = SECRET;
    schoolFindUnique.mockReset();
    teamFindMany.mockReset();
    playerInviteFindMany.mockReset();
    playerInviteFindMany.mockResolvedValue([]);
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
    expect(result).toEqual({
      ok: false,
      reason: "transaction_failed",
      step: "transazione",
      detail: "lo staff tecnico unito supererebbe il limite di 5",
    });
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
    const tx = mergeTx();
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

  it("unisce il caso Brera in batch (14 tessere, staff ACCOUNT_CREATED, invito in attesa)", async () => {
    draftFindUnique.mockResolvedValue(pendingDraft());
    const sourceRegs = [
      ...Array.from({ length: 12 }, (_, index) =>
        registration(`reg_${index}`, `pl_${index}`, `u_${index}`, `p${index}@example.test`, {
          firstName: `Giocatore${index}`,
          lastName: `Source`,
        }),
      ),
      registration("reg_staff_acc", "pl_staff_acc", "u_staff_acc", "staff-acc@example.test", {
        category: "STAFF",
        status: "ACCOUNT_CREATED",
        firstName: "Nicola",
        lastName: "Barbaglio",
      }),
      registration("reg_staff", "pl_staff", "u_staff", "staff@example.test", {
        category: "STAFF",
        status: "IN_PROGRESS",
        firstName: "Davide",
        lastName: "Di Marzio",
      }),
    ];
    mockPair(
      team({
        id: "team_s",
        schoolId: "sch_s",
        schoolName: "LICEO BRERA",
        registrations: sourceRegs,
        representative: { id: "u_staff_acc", name: "Nicola", email: "staff-acc@example.test" },
      }),
      team({
        id: "team_t",
        schoolId: "sch_t",
        schoolName: "Liceo Gianni Brera",
        registrations: Array.from({ length: 12 }, (_, index) =>
          registration(`treg_${index}`, `tpl_${index}`, `tu_${index}`, `t${index}@example.test`, {
            firstName: `Giocatore${index}`,
            lastName: `Target`,
          }),
        ),
        representative: { id: "u_target_rep", name: "Marta", email: "marta@example.test" },
        bankTransfers: [{ id: "bt_1", reference: "Pagamento Brera" }],
      }),
    );
    const memberships = sourceRegs.map((row) => ({
      userId: row.playerProfile.userId,
      role: row.category === "STAFF" ? "STAFF" : "PLAYER",
      jerseyNumber: null,
      rosterRole: null,
    }));
    const tx = mergeTx();
    tx.teamMembership.findMany.mockResolvedValue(memberships);
    tx.playerInvite.findMany.mockResolvedValueOnce([{ id: "inv_1", email: "pending@example.test" }]).mockResolvedValueOnce([]);
    transaction.mockImplementation(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx));

    const result = await executeSchoolMerge({ mergeId: "merge_1", confirmationCode: "123456" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.n_spostati).toBe(14);
      expect(result.spostati).toHaveLength(14);
    }
    expect(tx.teamMembership.createMany).toHaveBeenCalledTimes(1);
    expect(tx.teamMembership.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skipDuplicates: true,
        data: expect.arrayContaining([expect.objectContaining({ userId: "u_staff_acc" })]),
      }),
    );
    expect(tx.teamMembership.createMany.mock.calls[0]?.[0]?.data).toHaveLength(14);
    expect(tx.teamMembership.upsert).toHaveBeenCalledTimes(1);
    expect(tx.playerInvite.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { teamId: "team_t" } }),
    );
    expect(tx.schoolRegistrationRequest.updateMany).toHaveBeenCalled();
  });

  it("indica il passaggio se la transazione scade durante lo spostamento", async () => {
    draftFindUnique.mockResolvedValue(pendingDraft());
    mockPair(
      team({
        id: "team_s",
        schoolId: "sch_s",
        schoolName: "A",
        registrations: [registration("reg_1", "pl_1", "u_1", "anna@example.test")],
      }),
      team({ id: "team_t", schoolId: "sch_t", schoolName: "B" }),
    );
    const tx = mergeTx();
    tx.registration.updateMany.mockRejectedValue(
      Object.assign(new Error("Transaction already closed: The timeout for this transaction was 5000 ms."), {
        code: "P2028",
      }),
    );
    transaction.mockImplementation(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx));
    const result = await executeSchoolMerge({ mergeId: "merge_1", confirmationCode: "123456" });
    expect(result).toEqual({
      ok: false,
      reason: "transaction_failed",
      step: "spostamento iscrizioni",
      detail: "la transazione è scaduta prima di completare tutti i passaggi",
    });
  });

  it("scade gli inviti in attesa duplicati senza fondere le email", async () => {
    draftFindUnique.mockResolvedValue(pendingDraft());
    mockPair(
      team({
        id: "team_s",
        schoolId: "sch_s",
        schoolName: "A",
        registrations: [registration("reg_1", "pl_1", "u_1", "anna@example.test")],
      }),
      team({ id: "team_t", schoolId: "sch_t", schoolName: "B" }),
    );
    const tx = mergeTx();
    tx.playerInvite.findMany
      .mockResolvedValueOnce([{ id: "inv_s", email: "Shared@example.test" }])
      .mockResolvedValueOnce([{ email: "shared@example.test" }]);
    transaction.mockImplementation(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx));
    const result = await executeSchoolMerge({ mergeId: "merge_1", confirmationCode: "123456" });
    expect(result.ok).toBe(true);
    expect(tx.playerInvite.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["inv_s"] } },
      data: { status: "EXPIRED" },
    });
    expect(tx.playerInvite.updateMany).toHaveBeenCalledWith({
      where: { teamId: "team_s", id: { notIn: ["inv_s"] } },
      data: { teamId: "team_t" },
    });
  });

  it("sposta i ruoli referente sulla squadra tenuta e toglie quelli della source", async () => {
    draftFindUnique.mockResolvedValue(pendingDraft());
    mockPair(
      team({
        id: "team_s",
        schoolId: "sch_s",
        schoolName: "A",
        registrations: [registration("reg_1", "pl_1", "u_1", "anna@example.test")],
        representative: { id: "u_r", name: "Nicola", email: "nicola@example.test" },
      }),
      team({
        id: "team_t",
        schoolId: "sch_t",
        schoolName: "B",
        representative: { id: "u_t", name: "Marta", email: "marta@example.test" },
      }),
    );
    const tx = mergeTx();
    tx.userRole.findFirst.mockResolvedValue({ id: "role_t" });
    tx.userRole.findMany.mockResolvedValue([{ id: "role_s", userId: "u_r", role: "TEAM_REPRESENTATIVE" }]);
    transaction.mockImplementation(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx));
    const result = await executeSchoolMerge({ mergeId: "merge_1", confirmationCode: "123456" });
    expect(result.ok).toBe(true);
    expect(tx.userRole.create).not.toHaveBeenCalled();
    expect(tx.teamMembership.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { teamId_userId: { teamId: "team_t", userId: "u_r" } },
        update: { role: "REPRESENTATIVE" },
      }),
    );
    expect(tx.userRole.delete).toHaveBeenCalledWith({ where: { id: "role_s" } });
  });
});
