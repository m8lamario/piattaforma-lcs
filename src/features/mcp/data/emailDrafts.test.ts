import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashAiConfirmationCode } from "@/features/mcp/ops/confirm";

const {
  playerFindMany,
  teamFindMany,
  documentFindFirst,
  draftCreate,
  draftUpdate,
  draftFindUnique,
  recipientUpdate,
  userFindMany,
  actionCreate,
  dispatchOutboundEmail,
  writeAuditLog,
} = vi.hoisted(() => ({
  playerFindMany: vi.fn(),
  teamFindMany: vi.fn(),
  documentFindFirst: vi.fn(),
  draftCreate: vi.fn(),
  draftUpdate: vi.fn(),
  draftFindUnique: vi.fn(),
  recipientUpdate: vi.fn(),
  userFindMany: vi.fn(),
  actionCreate: vi.fn(),
  dispatchOutboundEmail: vi.fn(),
  writeAuditLog: vi.fn(),
}));

vi.mock("@/shared/lib/prisma", () => ({
  prisma: {
    playerProfile: { findMany: playerFindMany },
    team: { findMany: teamFindMany },
    document: { findFirst: documentFindFirst },
    aiEmailDraft: { create: draftCreate, update: draftUpdate, findUnique: draftFindUnique, findMany: vi.fn() },
    aiEmailDraftRecipient: { update: recipientUpdate },
    user: { findMany: userFindMany },
    aiAction: { create: actionCreate },
  },
}));

vi.mock("@/features/emails/data/dispatch", () => ({
  dispatchOutboundEmail,
}));

vi.mock("@/shared/lib/audit", () => ({
  writeAuditLog,
}));

import { prepareEmailForAi, sendEmailDraft } from "./emailDrafts";

const SECRET = "mcp-ops-test-secret";

function activePlayer(id = "pl_1", userId = "user_1", email = "anna@example.test") {
  return {
    id,
    firstName: "Anna",
    lastName: "Rossi",
    user: { id: userId, email, lifecycleStatus: "ACTIVE" },
    registrations: [{ team: { schoolId: "sch_1" } }],
  };
}

function pendingDraft(overrides: Record<string, unknown> = {}) {
  const id = "draft_1";
  const code = "123456";
  return {
    id,
    templateKey: "CERTIFICATO_MANCANTE",
    subject: "Certificato mancante",
    textBody: "Carica il certificato",
    confirmationCodeHash: hashAiConfirmationCode({ code, purpose: "email", id, secret: SECRET }),
    codeAttempts: 0,
    status: "PENDING",
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    recipientCount: 1,
    previewText: "preview",
    variables: {},
    recipients: [
      {
        id: "rec_1",
        userId: "user_1",
        kind: "PLAYER",
        playerProfileId: "pl_1",
        schoolId: "sch_1",
        emailMessageId: null,
        user: { email: "anna@example.test", name: "Anna Rossi" },
      },
    ],
    ...overrides,
  };
}

describe("bozze email MCP", () => {
  beforeEach(() => {
    process.env.AUTH_SECRET = SECRET;
    playerFindMany.mockReset();
    teamFindMany.mockReset();
    documentFindFirst.mockReset();
    draftCreate.mockReset();
    draftUpdate.mockReset();
    draftFindUnique.mockReset();
    recipientUpdate.mockReset();
    userFindMany.mockReset();
    actionCreate.mockReset();
    dispatchOutboundEmail.mockReset();
    writeAuditLog.mockReset();
    actionCreate.mockResolvedValue({ id: "act_1" });
    writeAuditLog.mockResolvedValue(undefined);
    draftCreate.mockResolvedValue({ id: "draft_1" });
    draftUpdate.mockResolvedValue({});
  });

  it("prepare non chiama l’adapter di invio", async () => {
    playerFindMany.mockResolvedValue([activePlayer()]);
    const result = await prepareEmailForAi({
      destinatari: { tipo: "player", ids: ["pl_1"] },
      templateId: "certificato_mancante",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.confirmation_code).toMatch(/^\d{6}$/);
      expect(result.draft_id).toBe("draft_1");
    }
    expect(dispatchOutboundEmail).not.toHaveBeenCalled();
    expect(draftCreate).toHaveBeenCalled();
  });

  it("esclude destinatari senza account in piattaforma", async () => {
    playerFindMany.mockResolvedValue([
      {
        ...activePlayer(),
        user: { id: "user_1", email: null, lifecycleStatus: "ACTIVE" },
      },
    ]);
    const result = await prepareEmailForAi({
      destinatari: { tipo: "player", ids: ["pl_1"] },
      templateId: "certificato_mancante",
    });
    expect(result).toEqual({ ok: false, reason: "no_recipients" });
    expect(draftCreate).not.toHaveBeenCalled();
    expect(dispatchOutboundEmail).not.toHaveBeenCalled();
  });

  it("rifiuta più di 200 destinatari", async () => {
    playerFindMany.mockResolvedValue(
      Array.from({ length: 201 }, (_, index) =>
        activePlayer(`pl_${index}`, `user_${index}`, `u${index}@example.test`),
      ),
    );
    const result = await prepareEmailForAi({
      destinatari: { tipo: "player", ids: ["x"] },
      templateId: "certificato_mancante",
    });
    expect(result).toEqual({ ok: false, reason: "too_many" });
    expect(draftCreate).not.toHaveBeenCalled();
    expect(dispatchOutboundEmail).not.toHaveBeenCalled();
  });

  it("non invia senza codice o con bozza scaduta", async () => {
    draftFindUnique.mockResolvedValue(pendingDraft());
    const missing = await sendEmailDraft({ draftId: "draft_1" });
    expect(missing).toEqual({ ok: false, reason: "code_required" });
    expect(dispatchOutboundEmail).not.toHaveBeenCalled();

    draftFindUnique.mockResolvedValue(pendingDraft({ expiresAt: new Date("2020-01-01T00:00:00.000Z") }));
    const expired = await sendEmailDraft({ draftId: "draft_1", confirmationCode: "123456" });
    expect(expired).toEqual({ ok: false, reason: "expired" });
    expect(dispatchOutboundEmail).not.toHaveBeenCalled();
  });

  it("il secondo send non duplica l’invio", async () => {
    userFindMany.mockResolvedValue([
      { id: "user_1", email: "anna@example.test", playerProfile: { firstName: "Anna" } },
    ]);
    dispatchOutboundEmail.mockResolvedValue({ id: "msg_1" });
    recipientUpdate.mockResolvedValue({});
    draftFindUnique.mockResolvedValueOnce(pendingDraft());
    const first = await sendEmailDraft({ draftId: "draft_1", confirmationCode: "123456" });
    expect(first).toEqual({ ok: true, draft_id: "draft_1", status: "inviato", idempotent: false });
    expect(dispatchOutboundEmail).toHaveBeenCalledTimes(1);
    expect(dispatchOutboundEmail.mock.calls[0]?.[0]).toMatchObject({
      idempotencyKey: "ai-draft:draft_1:user_1",
    });

    draftFindUnique.mockResolvedValueOnce(pendingDraft({ status: "SENT" }));
    const second = await sendEmailDraft({ draftId: "draft_1", confirmationCode: "123456" });
    expect(second).toEqual({ ok: true, draft_id: "draft_1", status: "inviato", idempotent: true });
    expect(dispatchOutboundEmail).toHaveBeenCalledTimes(1);
  });
});
