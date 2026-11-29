import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashAiConfirmationCode } from "@/features/mcp/ops/confirm";

const {
  playerFindMany,
  teamFindMany,
  schoolFindMany,
  editionFindMany,
  registrationFindMany,
  documentFindFirst,
  draftCreate,
  draftUpdate,
  draftFindUnique,
  recipientCreateMany,
  recipientUpdate,
  userFindMany,
  actionCreate,
  dispatchOutboundEmail,
  writeAuditLog,
} = vi.hoisted(() => ({
  playerFindMany: vi.fn(),
  teamFindMany: vi.fn(),
  schoolFindMany: vi.fn(),
  editionFindMany: vi.fn(),
  registrationFindMany: vi.fn(),
  documentFindFirst: vi.fn(),
  draftCreate: vi.fn(),
  draftUpdate: vi.fn(),
  draftFindUnique: vi.fn(),
  recipientCreateMany: vi.fn(),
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
    school: { findMany: schoolFindMany },
    edition: { findMany: editionFindMany, findUnique: vi.fn() },
    registration: { findMany: registrationFindMany },
    document: { findFirst: documentFindFirst },
    aiEmailDraft: { create: draftCreate, update: draftUpdate, findUnique: draftFindUnique, findMany: vi.fn() },
    aiEmailDraftRecipient: { createMany: recipientCreateMany, update: recipientUpdate },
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

import { findPlayersForAi, prepareEmailForAi, sendEmailDraft } from "./emailDrafts";

const SECRET = "mcp-ops-test-secret";

function activePlayer(id = "pl_1", userId = "user_1", email = "anna@example.test") {
  return {
    id,
    firstName: "Anna",
    lastName: "Rossi",
    user: { id: userId, email, lifecycleStatus: "ACTIVE" },
    registrations: [{ team: { schoolId: "sch_1", school: { name: "Liceo Test" } } }],
  };
}

function pendingRecipient(overrides: Record<string, unknown> = {}) {
  return {
    id: "rec_1",
    userId: "user_1",
    kind: "PLAYER",
    playerProfileId: "pl_1",
    schoolId: "sch_1",
    emailMessageId: null,
    sendStatus: "PENDING",
    sendError: null,
    user: {
      email: "anna@example.test",
      name: "Anna Rossi",
      playerProfile: { firstName: "Anna", lastName: "Rossi" },
    },
    ...overrides,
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
    variables: { oggetto: "", corpo: "Ciao {{nome}}, scuola {{scuola}}.", summary: "" },
    recipients: [pendingRecipient()],
    ...overrides,
  };
}

describe("bozze email MCP", () => {
  beforeEach(() => {
    process.env.AUTH_SECRET = SECRET;
    playerFindMany.mockReset();
    teamFindMany.mockReset();
    schoolFindMany.mockReset();
    editionFindMany.mockReset();
    registrationFindMany.mockReset();
    documentFindFirst.mockReset();
    draftCreate.mockReset();
    draftUpdate.mockReset();
    draftFindUnique.mockReset();
    recipientCreateMany.mockReset();
    recipientUpdate.mockReset();
    userFindMany.mockReset();
    actionCreate.mockReset();
    dispatchOutboundEmail.mockReset();
    writeAuditLog.mockReset();
    actionCreate.mockResolvedValue({ id: "act_1" });
    writeAuditLog.mockResolvedValue(undefined);
    draftCreate.mockResolvedValue({ id: "draft_1" });
    draftUpdate.mockResolvedValue({});
    recipientCreateMany.mockResolvedValue({ count: 1 });
    schoolFindMany.mockResolvedValue([{ id: "sch_1", name: "Liceo Test" }]);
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
      expect(result.n_destinatari).toBe(1);
      expect(result.destinatari[0]).toMatchObject({ player_id: "pl_1", user_id: "user_1" });
    }
    expect(dispatchOutboundEmail).not.toHaveBeenCalled();
    expect(draftCreate).toHaveBeenCalled();
    expect(recipientCreateMany).toHaveBeenCalled();
  });

  it("anteprima sostituisce i segnaposto del primo destinatario", async () => {
    playerFindMany.mockResolvedValue([activePlayer()]);
    const result = await prepareEmailForAi({
      destinatari: { tipo: "player", ids: ["pl_1"] },
      templateId: "comunicazione_generale",
      oggetto: "Ciao {{nome}}",
      corpo: "Ciao {{nome}} {{cognome}} di {{scuola}}",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.subject).toBe("Ciao Anna");
      expect(result.preview).toContain("Ciao Anna Rossi di Liceo Test");
      expect(result.preview).not.toContain("{{nome}}");
    }
  });

  it("il corpo sostituisce il testo di default del template", async () => {
    playerFindMany.mockResolvedValue([activePlayer()]);
    const result = await prepareEmailForAi({
      destinatari: { tipo: "player", ids: ["pl_1"] },
      templateId: "certificato_mancante",
      corpo: "Messaggio libero per {{nome}}.",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.preview).toContain("Messaggio libero per Anna.");
      expect(result.preview).not.toMatch(/manca ancora il certificato/i);
    }
  });

  it("accetta user_id come ids player senza duplicare la persona", async () => {
    playerFindMany.mockResolvedValue([activePlayer()]);
    const result = await prepareEmailForAi({
      destinatari: { tipo: "player", ids: ["pl_1", "user_1"] },
      templateId: "certificato_mancante",
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.n_destinatari).toBe(1);
    expect(playerFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { OR: [{ id: { in: ["pl_1", "user_1"] } }, { userId: { in: ["pl_1", "user_1"] } }] },
      }),
    );
  });

  it("school_referent senza ids prende i referenti dell’edizione attiva", async () => {
    teamFindMany.mockResolvedValue([
      {
        schoolId: "sch_1",
        school: { name: "Liceo Test" },
        representative: { id: "user_r", email: "ref@example.test", name: "Mario Bianchi", lifecycleStatus: "ACTIVE" },
      },
    ]);
    const result = await prepareEmailForAi({
      destinatari: { tipo: "school_referent" },
      templateId: "comunicazione_generale",
      oggetto: "Avviso scuole",
      corpo: "Ciao {{nome}}",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.n_destinatari).toBe(1);
      expect(result.destinatari[0]?.user_id).toBe("user_r");
    }
    expect(teamFindMany.mock.calls[0]?.[0]?.where?.schoolId).toBeUndefined();
    expect(teamFindMany.mock.calls[0]?.[0]?.where).toMatchObject({
      edition: { isActive: true },
      representativeUserId: { not: null },
    });
  });

  it("campagna oltre 200 destinatari restituisce totale e campione", async () => {
    playerFindMany.mockResolvedValue(
      Array.from({ length: 250 }, (_, index) =>
        activePlayer(`pl_${index}`, `user_${index}`, `u${index}@example.test`),
      ),
    );
    const result = await prepareEmailForAi({
      destinatari: { tipo: "player", ids: ["x"] },
      templateId: "certificato_mancante",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.n_destinatari).toBe(250);
      expect(result.destinatari).toHaveLength(20);
    }
    expect(draftCreate).toHaveBeenCalled();
  });

  it("rifiuta più di 2000 destinatari", async () => {
    playerFindMany.mockResolvedValue(
      Array.from({ length: 2001 }, (_, index) =>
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

  it("all_players e segment senza tipo_mancanza usano gli iscritti dell’edizione", async () => {
    editionFindMany.mockResolvedValue([{ id: "ed_1" }]);
    registrationFindMany.mockResolvedValue([{ playerProfileId: "pl_1" }]);
    playerFindMany.mockResolvedValue([activePlayer()]);
    const allPlayers = await prepareEmailForAi({
      destinatari: { tipo: "all_players" },
      templateId: "liberatorie_aggiornate",
    });
    expect(allPlayers.ok).toBe(true);
    if (allPlayers.ok) expect(allPlayers.n_destinatari).toBe(1);
    const segment = await prepareEmailForAi({
      destinatari: { tipo: "segment", filtro: { school_id: "sch_1" } },
      templateId: "comunicazione_generale",
      oggetto: "Avviso scuola",
      corpo: "Ciao {{scuola}}",
    });
    expect(segment.ok).toBe(true);
    expect(registrationFindMany).toHaveBeenCalled();
  });

  it("test_recipient_player_id crea la bozza per un solo iscritto", async () => {
    playerFindMany.mockResolvedValue([activePlayer("pl_test", "user_test", "prova@example.test")]);
    const result = await prepareEmailForAi({
      destinatari: { tipo: "all_players" },
      templateId: "liberatorie_aggiornate",
      testRecipientPlayerId: "pl_test",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.n_destinatari).toBe(1);
      expect(result.destinatari[0]?.player_id).toBe("pl_test");
      expect(result.preview).toContain("/area/consensi");
    }
  });

  it("find_player restituisce id mascherati senza PII extra", async () => {
    playerFindMany.mockResolvedValue([activePlayer()]);
    const result = await findPlayersForAi({ query: "anna" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.players[0]).toEqual({
        player_id: "pl_1",
        user_id: "user_1",
        nome: "Anna Rossi",
        scuola: "Liceo Test",
        email_masked: "a•••@example.test",
      });
    }
    expect(await findPlayersForAi({ query: "a" })).toEqual({ ok: false, reason: "query_too_short" });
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

  it("il secondo send non duplica l’invio e restituisce il riepilogo", async () => {
    dispatchOutboundEmail.mockResolvedValue({ id: "msg_1", status: "SENT" });
    recipientUpdate.mockResolvedValue({});
    const sentRecipient = pendingRecipient({ sendStatus: "SENT", emailMessageId: "msg_1" });
    draftFindUnique.mockResolvedValueOnce(pendingDraft()).mockResolvedValueOnce(
      pendingDraft({ recipients: [sentRecipient] }),
    );
    const first = await sendEmailDraft({ draftId: "draft_1", confirmationCode: "123456" });
    expect(first).toEqual({
      ok: true,
      draft_id: "draft_1",
      status: "inviato",
      idempotent: false,
      n_destinatari: 1,
      n_inviati: 1,
      n_falliti: 0,
    });
    expect(dispatchOutboundEmail).toHaveBeenCalledTimes(1);
    expect(dispatchOutboundEmail.mock.calls[0]?.[0]).toMatchObject({
      idempotencyKey: "ai-draft:draft_1:user_1",
    });
    expect(dispatchOutboundEmail.mock.calls[0]?.[0].customText).toContain("Ciao Anna, scuola Liceo Test.");

    draftFindUnique.mockResolvedValueOnce(pendingDraft({ status: "SENT", recipients: [sentRecipient] }));
    const second = await sendEmailDraft({ draftId: "draft_1", confirmationCode: "123456" });
    expect(second).toEqual({
      ok: true,
      draft_id: "draft_1",
      status: "inviato",
      idempotent: true,
      n_destinatari: 1,
      n_inviati: 1,
      n_falliti: 0,
    });
    expect(dispatchOutboundEmail).toHaveBeenCalledTimes(1);
  });
});
