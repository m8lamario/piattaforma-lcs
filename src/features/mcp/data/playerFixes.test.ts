import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashAiConfirmationCode } from "@/features/mcp/ops/confirm";

const {
  profileFindUnique,
  profileUpdate,
  proposalCreate,
  proposalUpdate,
  proposalFindUnique,
  userUpdate,
  actionCreate,
  writeAuditLog,
  transaction,
  playerProfileHasRosterLock,
} = vi.hoisted(() => ({
  profileFindUnique: vi.fn(),
  profileUpdate: vi.fn(),
  proposalCreate: vi.fn(),
  proposalUpdate: vi.fn(),
  proposalFindUnique: vi.fn(),
  userUpdate: vi.fn(),
  actionCreate: vi.fn(),
  writeAuditLog: vi.fn(),
  transaction: vi.fn(),
  playerProfileHasRosterLock: vi.fn(),
}));

vi.mock("@/shared/lib/prisma", () => ({
  prisma: {
    playerProfile: { findUnique: profileFindUnique, update: profileUpdate },
    aiPlayerFixProposal: {
      create: proposalCreate,
      update: proposalUpdate,
      findUnique: proposalFindUnique,
      findMany: vi.fn(),
    },
    user: { update: userUpdate },
    aiAction: { create: actionCreate },
    $transaction: transaction,
  },
}));

vi.mock("@/shared/lib/audit", () => ({
  writeAuditLog,
}));

vi.mock("@/features/teams/data/rosterConfirmation", () => ({
  playerProfileHasRosterLock,
}));

import { applyPlayerFix, proposePlayerFix, revertPlayerFix } from "./playerFixes";

const SECRET = "mcp-ops-test-secret";

function pendingProposal(overrides: Record<string, unknown> = {}) {
  const id = "prop_1";
  return {
    id,
    playerProfileId: "pl_1",
    beforeFirstName: "Anna",
    beforeLastName: "Rossi",
    afterFirstName: "Anna",
    afterLastName: "Bianchi",
    motivo: "Cognome errato",
    confirmationCodeHash: hashAiConfirmationCode({ code: "654321", purpose: "player_fix", id, secret: SECRET }),
    codeAttempts: 0,
    status: "PENDING",
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    playerProfile: { id: "pl_1", firstName: "Anna", lastName: "Rossi", userId: "user_1" },
    ...overrides,
  };
}

describe("correzioni anagrafiche MCP", () => {
  beforeEach(() => {
    process.env.AUTH_SECRET = SECRET;
    profileFindUnique.mockReset();
    profileUpdate.mockReset();
    proposalCreate.mockReset();
    proposalUpdate.mockReset();
    proposalFindUnique.mockReset();
    userUpdate.mockReset();
    actionCreate.mockReset();
    writeAuditLog.mockReset();
    transaction.mockReset();
    playerProfileHasRosterLock.mockReset();
    playerProfileHasRosterLock.mockResolvedValue(false);
    actionCreate.mockResolvedValue({ id: "act_1" });
    writeAuditLog.mockResolvedValue(undefined);
    proposalCreate.mockResolvedValue({ id: "prop_1" });
    proposalUpdate.mockResolvedValue({});
    transaction.mockImplementation(async (fn: (tx: object) => Promise<unknown>) =>
      fn({
        playerProfile: { update: profileUpdate },
        user: { update: userUpdate },
        aiPlayerFixProposal: { update: proposalUpdate },
      }),
    );
  });

  it("la proposta non scrive il profilo", async () => {
    profileFindUnique.mockResolvedValue({
      id: "pl_1",
      firstName: "Anna",
      lastName: "Rossi",
      userId: "user_1",
    });
    const result = await proposePlayerFix({
      playerId: "pl_1",
      fields: { last_name: "Bianchi" },
      motivo: "Cognome errato in iscrizione",
    });
    expect(result.ok).toBe(true);
    expect(profileUpdate).not.toHaveBeenCalled();
    expect(userUpdate).not.toHaveBeenCalled();
    expect(proposalCreate).toHaveBeenCalled();
  });

  it("rifiuta il codice fiscale senza scrivere", async () => {
    const result = await proposePlayerFix({
      playerId: "pl_1",
      fields: { fiscalCode: "RSSNNA00A41H501X" },
      motivo: "Correggi CF",
    });
    expect(result).toEqual({ ok: false, reason: "forbidden_field" });
    expect(profileFindUnique).not.toHaveBeenCalled();
    expect(proposalCreate).not.toHaveBeenCalled();
    expect(profileUpdate).not.toHaveBeenCalled();
  });

  it("apply è idempotente", async () => {
    proposalFindUnique.mockResolvedValueOnce(pendingProposal());
    const first = await applyPlayerFix({ proposalId: "prop_1", confirmationCode: "654321" });
    expect(first).toEqual({ ok: true, proposal_id: "prop_1", status: "applicata", idempotent: false });
    expect(profileUpdate).toHaveBeenCalledWith({
      where: { id: "pl_1" },
      data: { firstName: "Anna", lastName: "Bianchi" },
    });
    expect(userUpdate).toHaveBeenCalledWith({
      where: { id: "user_1" },
      data: { name: "Anna Bianchi" },
    });

    proposalFindUnique.mockResolvedValueOnce(pendingProposal({ status: "APPLIED" }));
    const second = await applyPlayerFix({ proposalId: "prop_1", confirmationCode: "654321" });
    expect(second).toEqual({ ok: true, proposal_id: "prop_1", status: "applicata", idempotent: true });
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it("undo ripristina User.name se i valori sono ancora quelli applicati", async () => {
    proposalFindUnique.mockResolvedValue(
      pendingProposal({
        status: "APPLIED",
        playerProfile: { id: "pl_1", firstName: "Anna", lastName: "Bianchi", userId: "user_1" },
      }),
    );
    const result = await revertPlayerFix({ proposalId: "prop_1", actorUserId: "admin_1" });
    expect(result).toEqual({ ok: true, proposal_id: "prop_1", status: "annullata" });
    expect(profileUpdate).toHaveBeenCalledWith({
      where: { id: "pl_1" },
      data: { firstName: "Anna", lastName: "Rossi" },
    });
    expect(userUpdate).toHaveBeenCalledWith({
      where: { id: "user_1" },
      data: { name: "Anna Rossi" },
    });
  });
});
