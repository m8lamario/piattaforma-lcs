import type { McpServer } from "@modelcontextprotocol/server";
import type { RequestTrace } from "@/features/documents/data/aiReview";
import { recordAiAction } from "@/features/mcp/data/actions";
import {
  getRegistrationStatsForAi,
  getSchoolStatusForAi,
  listIncompletePlayersForAi,
  listSchoolsForAi,
} from "@/features/mcp/data/schools";
import {
  getPaymentForAi,
  getPaymentsSummaryForAi,
  listPaymentsForAi,
} from "@/features/mcp/data/payments";
import {
  cancelEmailDraft,
  findPlayersForAi,
  getEmailDraftForAi,
  listEmailDraftsForAi,
  prepareEmailForAi,
  sendEmailDraft,
} from "@/features/mcp/data/emailDrafts";
import {
  applyPlayerFix,
  cancelPlayerFixProposal,
  listPlayerFixProposals,
  proposePlayerFix,
} from "@/features/mcp/data/playerFixes";
import { executeSchoolMerge, prepareSchoolMerge } from "@/features/mcp/data/schoolMerges";
import { executeAddSchoolReferent, prepareAddSchoolReferent } from "@/features/mcp/data/schoolReferents";
import { schoolPayloadHasSensitiveKeys } from "@/features/mcp/ops/schools";
import { RATE_LIMITS, consumeRateLimit } from "@/shared/lib/request-guard";
import {
  addSchoolReferentSchema,
  applyPlayerFixSchema,
  draftIdSchema,
  emptyOpsSchema,
  executeAddSchoolReferentSchema,
  executeSchoolMergeSchema,
  findPlayerSchema,
  getPaymentSchema,
  getSchoolStatusSchema,
  listIncompletePlayersSchema,
  listPaymentsSchema,
  listSchoolsSchema,
  paymentsSummarySchema,
  prepareEmailSchema,
  prepareSchoolMergeSchema,
  proposalIdSchema,
  proposePlayerFixSchema,
  registrationStatsSchema,
  sendEmailSchema,
} from "./schemas";

function jsonResult(data: Record<string, unknown>, isError = false) {
  return {
    isError,
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
    structuredContent: data,
  };
}

function errorResult(code: string, message: string, extra?: Record<string, string>) {
  return jsonResult({ error: code, message, ...extra }, true);
}

const REASON_COPY: Record<string, { code: string; message: string }> = {
  invalid_cursor: { code: "INVALID_CURSOR", message: "Il cursore non è valido. Riparti senza cursor." },
  edition_not_found: { code: "EDITION_NOT_FOUND", message: "Edizione non trovata." },
  not_found: { code: "NOT_FOUND", message: "Risorsa non trovata." },
  invalid_template: { code: "INVALID_TEMPLATE", message: "Template email non valido." },
  text_required: { code: "TEXT_REQUIRED", message: "Oggetto e corpo sono obbligatori per la comunicazione generale." },
  too_many: { code: "TOO_MANY_RECIPIENTS", message: "Massimo 2000 destinatari per bozza." },
  query_too_short: { code: "TEXT_REQUIRED", message: "Indica almeno due caratteri (email o nome)." },
  no_recipients: { code: "NO_RECIPIENTS", message: "Nessun destinatario in piattaforma per questo filtro." },
  expired: { code: "EXPIRED", message: "La bozza o la proposta è scaduta. Preparane una nuova." },
  already_done: { code: "ALREADY_DONE", message: "Operazione già completata." },
  cancelled: { code: "CANCELLED", message: "Bozza o proposta annullata." },
  code_required: { code: "CODE_REQUIRED", message: "Serve il confirmation_code restituito in preparazione." },
  code_mismatch: { code: "CODE_MISMATCH", message: "Il codice di conferma non coincide." },
  locked: { code: "LOCKED", message: "Troppi tentativi. Prepara una nuova bozza." },
  roster_locked: {
    code: "ROSTER_LOCKED",
    message: "La rosa è confermata: nome e cognome non si modificano. Il Super Admin può riaprire la squadra.",
  },
  forbidden_field: { code: "FORBIDDEN_FIELD", message: "Si possono proporre solo nome e cognome." },
  name_required: { code: "NAME_REQUIRED", message: "Indica almeno nome o cognome." },
  name_too_long: { code: "NAME_TOO_LONG", message: "Nome o cognome troppo lunghi." },
  unchanged: { code: "UNCHANGED", message: "I valori proposti coincidono con quelli attuali." },
  empty: { code: "TEXT_REQUIRED", message: "Motivo obbligatorio." },
  too_long: { code: "TEXT_TOO_LONG", message: "Testo troppo lungo." },
  rate_limited: { code: "RATE_LIMITED", message: "Troppe operazioni. Riprova più tardi." },
  same_school: { code: "SAME_SCHOOL", message: "Source e target devono essere due scuole diverse." },
  different_editions: { code: "DIFFERENT_EDITIONS", message: "Le due scuole non appartengono alla stessa edizione." },
  edition_ambiguous: { code: "EDITION_AMBIGUOUS", message: "Indica l’edizione: le scuole hanno più edizioni in comune." },
  already_merged: { code: "ALREADY_MERGED", message: "La scuola source è già unita o archiviata." },
  merge_conflict: { code: "MERGE_CONFLICT", message: "Ci sono conflitti bloccanti. Risolvili prima di eseguire l’unione." },
  transaction_failed: { code: "TRANSACTION_FAILED", message: "Un passaggio è fallito: l’unione è stata annullata per intero." },
  invalid_email: { code: "INVALID_EMAIL", message: "Indirizzo email non valido." },
  user_not_found: { code: "USER_NOT_FOUND", message: "Nessun account in piattaforma con questa email." },
  already_referent: { code: "ALREADY_REFERENT", message: "Questa persona è già referente della scuola." },
};

function fromReason(reason: string, extra?: { step?: string; detail?: string }) {
  const copy = REASON_COPY[reason] ?? { code: "NOT_FOUND", message: "Operazione non consentita." };
  if (reason === "transaction_failed" && extra?.step) {
    return errorResult(
      copy.code,
      `Il passaggio “${extra.step}” è fallito (${extra.detail ?? "errore di database"}). L’unione è stata annullata per intero.`,
      { step: extra.step, detail: extra.detail ?? "" },
    );
  }
  return errorResult(copy.code, copy.message);
}

async function fail(
  toolName: string,
  reason: string,
  trace?: RequestTrace,
  extra?: { entityId?: string; step?: string; detail?: string },
) {
  await recordAiAction({
    toolName,
    isRead: false,
    outcome: "error",
    errorCode: REASON_COPY[reason]?.code ?? reason,
    entityType: "McpTool",
    entityId: extra?.entityId ?? toolName,
    metadata:
      extra?.step || extra?.detail
        ? { step: extra.step ?? null, detail: extra.detail ?? null }
        : undefined,
    trace,
  });
  return fromReason(reason, extra);
}

export function registerOpsTools(server: McpServer, trace: RequestTrace = {}) {
  const rateKey = `mcp-ops:${trace.ipAddress ?? "unknown"}`;

  server.registerTool(
    "list_schools",
    {
      title: "Elenco scuole",
      description:
        "Elenca le scuole delle edizioni attive (o di una edizione). Solo nomi e conteggi: niente email, CF, telefono, indirizzo o dati sanitari.",
      inputSchema: listSchoolsSchema,
    },
    async ({ edizione, cursor, limit }) => {
      const result = await listSchoolsForAi({ edizione, cursor, limit, trace });
      if (!result.ok) return fail("list_schools", result.reason, trace);
      if (schoolPayloadHasSensitiveKeys(result.schools)) {
        return fail("list_schools", "not_found", trace);
      }
      return jsonResult({ schools: result.schools, next_cursor: result.next_cursor });
    },
  );

  server.registerTool(
    "get_school_status",
    {
      title: "Stato scuola",
      description:
        "Riepilogo di una scuola e elenco giocatori/staff con stato certificato e liberatoria. Nessun CF, email o file.",
      inputSchema: getSchoolStatusSchema,
    },
    async ({ school_id, edizione }) => {
      const result = await getSchoolStatusForAi({ schoolId: school_id, edizione, trace });
      if (!result.ok) return fail("get_school_status", result.reason, trace, { entityId: school_id });
      if (schoolPayloadHasSensitiveKeys(result.scuole)) return fail("get_school_status", "not_found", trace);
      return jsonResult({ scuole: result.scuole });
    },
  );

  server.registerTool(
    "list_incomplete_players",
    {
      title: "Iscritti incompleti",
      description:
        "Elenca giocatori con certificato mancante, scaduto, segnalato, in scadenza (default 30 giorni) o liberatoria mancante.",
      inputSchema: listIncompletePlayersSchema,
    },
    async ({ school_id, tipo_mancanza, days, edizione, cursor, limit }) => {
      const result = await listIncompletePlayersForAi({
        schoolId: school_id,
        tipo: tipo_mancanza,
        days,
        edizione,
        cursor,
        limit,
        trace,
      });
      if (!result.ok) return fail("list_incomplete_players", result.reason, trace);
      if (schoolPayloadHasSensitiveKeys(result.players)) return fail("list_incomplete_players", "not_found", trace);
      return jsonResult({ players: result.players, next_cursor: result.next_cursor });
    },
  );

  server.registerTool(
    "get_registration_stats",
    {
      title: "Statistiche iscrizioni",
      description: "Totali per dashboard: iscritti, certificati, liberatorie, scuole complete o con problemi.",
      inputSchema: registrationStatsSchema,
    },
    async ({ edizione }) => {
      const result = await getRegistrationStatsForAi({ edizione, trace });
      if (!result.ok) return fail("get_registration_stats", result.reason, trace);
      return jsonResult(result.stats);
    },
  );

  server.registerTool(
    "list_payments",
    {
      title: "Elenco pagamenti",
      description:
        "Una riga per iscritto (giocatore o staff), con payment_id stabile per l’upsert in colonna U del foglio. Include email, CF e fatturazione. Non scrivere il foglio da qui. updated_since è supportato.",
      inputSchema: listPaymentsSchema,
    },
    async (args) => {
      const result = await listPaymentsForAi({
        from: args.from,
        to: args.to,
        updatedSince: args.updated_since,
        schoolId: args.school_id,
        stato: args.stato,
        metodo: args.metodo,
        ruolo: args.ruolo,
        edizione: args.edizione,
        cursor: args.cursor,
        limit: args.limit,
        trace,
      });
      if (!result.ok) return fail("list_payments", result.reason, trace);
      return jsonResult({ payments: result.payments, next_cursor: result.next_cursor });
    },
  );

  server.registerTool(
    "get_payment",
    {
      title: "Dettaglio pagamento",
      description: "Legge una riga per payment_id (cuid, pending:{registrationId} o teamcov:{paymentId}:{registrationId}).",
      inputSchema: getPaymentSchema,
    },
    async ({ payment_id }) => {
      const result = await getPaymentForAi({ paymentId: payment_id, trace });
      if (!result.ok) return fail("get_payment", result.reason, trace, { entityId: payment_id });
      return jsonResult(result.payment);
    },
  );

  server.registerTool(
    "get_payments_summary",
    {
      title: "Riepilogo pagamenti",
      description:
        "Aggregati equivalenti alle formule S:T del foglio (totale, pagato, in attesa, rimborsato, per ruolo e metodo) più breakdown per scuola. Non scrive le formule.",
      inputSchema: paymentsSummarySchema,
    },
    async ({ from, to, edizione }) => {
      const result = await getPaymentsSummaryForAi({ from, to, edizione, trace });
      if (!result.ok) return fail("get_payments_summary", result.reason, trace);
      return jsonResult(result.summary);
    },
  );

  server.registerTool(
    "prepare_email",
    {
      title: "Prepara email",
      description:
        "Crea una bozza. Non invia. Restituisce draft_id, n_destinatari, campione, anteprima (segnaposto già sostituiti sul primo destinatario) e confirmation_code (24h). destinatari.ids con tipo player: PlayerProfile.id o User.id, senza duplicati. tipo school_referent: school_id, oppure ometti ids per tutti i referenti dell’edizione attiva (o filtro.school_id). tipo all_players: tutti gli iscritti (edizione opzionale). tipo segment senza tipo_mancanza: tutti gli iscritti del filtro scuola/edizione; con tipo_mancanza: solo incompleti. test_recipient_player_id: bozza identica a un solo iscritto. Massimo 2000. Segnaposto in oggetto/corpo: {{nome}} {{cognome}} {{scuola}} {{link_area}} (anche {nome}). Se passi corpo, sostituisce interamente il testo del template (restano layout, firma e link area).",
      inputSchema: prepareEmailSchema,
    },
    async (args) => {
      const allowed = await consumeRateLimit(`${rateKey}:prepare`, RATE_LIMITS.mcpOpsPrepare.limit, RATE_LIMITS.mcpOpsPrepare.windowMs);
      if (!allowed) return fail("prepare_email", "rate_limited", trace);
      const result = await prepareEmailForAi({
        destinatari: args.destinatari,
        templateId: args.template_id,
        oggetto: args.oggetto,
        corpo: args.corpo,
        variabili: args.variabili,
        testRecipientPlayerId: args.test_recipient_player_id,
        trace,
      });
      if (!result.ok) return fail("prepare_email", result.reason, trace);
      return jsonResult(result);
    },
  );

  server.registerTool(
    "send_email",
    {
      title: "Invia email",
      description: "Invia una bozza solo con confirmation_code corretto, non scaduta e non già inviata. Idempotente.",
      inputSchema: sendEmailSchema,
    },
    async ({ draft_id, confirmation_code }) => {
      const allowed = await consumeRateLimit(`${rateKey}:send`, RATE_LIMITS.mcpOpsSend.limit, RATE_LIMITS.mcpOpsSend.windowMs);
      if (!allowed) return fail("send_email", "rate_limited", trace);
      const result = await sendEmailDraft({ draftId: draft_id, confirmationCode: confirmation_code, trace });
      if (!result.ok) return fail("send_email", result.reason, trace, { entityId: draft_id });
      return jsonResult({
        draft_id: result.draft_id,
        status: result.status,
        idempotent: result.idempotent,
        n_destinatari: result.n_destinatari,
        n_inviati: result.n_inviati,
        n_falliti: result.n_falliti,
      });
    },
  );

  server.registerTool(
    "find_player",
    {
      title: "Cerca iscritto",
      description:
        "Cerca un iscritto per email o nome. Restituisce player_id, user_id, nome, scuola e email mascherata. Nessun CF o telefono. Serve per gli invii di prova.",
      inputSchema: findPlayerSchema,
    },
    async ({ query }) => {
      const result = await findPlayersForAi({ query, trace });
      if (!result.ok) return fail("find_player", result.reason, trace);
      return jsonResult({ players: result.players });
    },
  );

  server.registerTool(
    "list_email_drafts",
    {
      title: "Elenco bozze email",
      description: "Elenca le ultime bozze email dell’assistente, senza confirmation_code.",
      inputSchema: emptyOpsSchema,
    },
    async () => {
      const result = await listEmailDraftsForAi({ trace });
      return jsonResult({ drafts: result.drafts });
    },
  );

  server.registerTool(
    "get_email_draft",
    {
      title: "Dettaglio bozza email",
      description: "Anteprima e destinatari (email mascherata) di una bozza.",
      inputSchema: draftIdSchema,
    },
    async ({ draft_id }) => {
      const result = await getEmailDraftForAi({ draftId: draft_id, trace });
      if (!result.ok) return fail("get_email_draft", result.reason, trace, { entityId: draft_id });
      return jsonResult(result.draft);
    },
  );

  server.registerTool(
    "cancel_email_draft",
    {
      title: "Annulla bozza email",
      description: "Annulla una bozza non ancora inviata.",
      inputSchema: draftIdSchema,
    },
    async ({ draft_id }) => {
      const result = await cancelEmailDraft({ draftId: draft_id, trace });
      if (!result.ok) return fail("cancel_email_draft", result.reason, trace, { entityId: draft_id });
      return jsonResult({ draft_id: result.draft_id, status: result.status });
    },
  );

  server.registerTool(
    "propose_player_fix",
    {
      title: "Proponi correzione anagrafica",
      description:
        "Proposta su first_name e last_name. Vietato CF, nascita, telefono, email, pagamenti, documenti. Non modifica nulla.",
      inputSchema: proposePlayerFixSchema,
    },
    async ({ player_id, fields, motivo }) => {
      const allowed = await consumeRateLimit(`${rateKey}:fix`, RATE_LIMITS.mcpOpsFix.limit, RATE_LIMITS.mcpOpsFix.windowMs);
      if (!allowed) return fail("propose_player_fix", "rate_limited", trace);
      const result = await proposePlayerFix({ playerId: player_id, fields, motivo, trace });
      if (!result.ok) return fail("propose_player_fix", result.reason, trace, { entityId: player_id });
      return jsonResult(result);
    },
  );

  server.registerTool(
    "apply_player_fix",
    {
      title: "Applica correzione anagrafica",
      description: "Applica una proposta con confirmation_code. Idempotente. Aggiorna anche User.name.",
      inputSchema: applyPlayerFixSchema,
    },
    async ({ proposal_id, confirmation_code }) => {
      const allowed = await consumeRateLimit(`${rateKey}:fix`, RATE_LIMITS.mcpOpsFix.limit, RATE_LIMITS.mcpOpsFix.windowMs);
      if (!allowed) return fail("apply_player_fix", "rate_limited", trace);
      const result = await applyPlayerFix({ proposalId: proposal_id, confirmationCode: confirmation_code, trace });
      if (!result.ok) return fail("apply_player_fix", result.reason, trace, { entityId: proposal_id });
      return jsonResult({ proposal_id: result.proposal_id, status: result.status, idempotent: result.idempotent });
    },
  );

  server.registerTool(
    "list_player_fix_proposals",
    {
      title: "Elenco proposte anagrafiche",
      description: "Ultime proposte di correzione nome e cognome.",
      inputSchema: emptyOpsSchema,
    },
    async () => {
      const result = await listPlayerFixProposals({ trace });
      return jsonResult({ proposals: result.proposals });
    },
  );

  server.registerTool(
    "cancel_player_fix_proposal",
    {
      title: "Annulla proposta anagrafica",
      description: "Annulla una proposta non ancora applicata.",
      inputSchema: proposalIdSchema,
    },
    async ({ proposal_id }) => {
      const result = await cancelPlayerFixProposal({ proposalId: proposal_id, trace });
      if (!result.ok) return fail("cancel_player_fix_proposal", result.reason, trace, { entityId: proposal_id });
      return jsonResult({ proposal_id: result.proposal_id, status: result.status });
    },
  );

  server.registerTool(
    "prepare_school_merge",
    {
      title: "Prepara unione scuole",
      description:
        "Anteprima per unire source_school_id nella target_school_id della stessa edizione. Non modifica nulla. Restituisce merge_id, confirmation_code (24h), dati delle due scuole, elenco di chi verrebbe spostato e i conflitti (persone duplicate, pagamenti di squadra, inviti in attesa, squadre distinte, referenti source). I duplicati non si fondono in automatico.",
      inputSchema: prepareSchoolMergeSchema,
    },
    async ({ source_school_id, target_school_id, edizione }) => {
      const allowed = await consumeRateLimit(`${rateKey}:prepare`, RATE_LIMITS.mcpOpsPrepare.limit, RATE_LIMITS.mcpOpsPrepare.windowMs);
      if (!allowed) return fail("prepare_school_merge", "rate_limited", trace);
      const result = await prepareSchoolMerge({
        sourceSchoolId: source_school_id,
        targetSchoolId: target_school_id,
        edizione,
        trace,
      });
      if (!result.ok) return fail("prepare_school_merge", result.reason, trace, { entityId: source_school_id });
      if (schoolPayloadHasSensitiveKeys(result)) return fail("prepare_school_merge", "not_found", trace);
      return jsonResult(result);
    },
  );

  server.registerTool(
    "execute_school_merge",
    {
      title: "Esegui unione scuole",
      description:
        "Esegue l’unione con confirmation_code, in un’unica transazione. Sposta iscritti (pagamenti, certificati, liberatorie) senza cambiarne lo stato, aggiunge i referenti source come extra, reindirizza il vecchio link di iscrizione, archivia la source con merged_into. Idempotente. Non fonde account duplicati. Se un passaggio fallisce, l’errore indica quale e perché, senza dati sensibili.",
      inputSchema: executeSchoolMergeSchema,
    },
    async ({ merge_id, confirmation_code }) => {
      const allowed = await consumeRateLimit(`${rateKey}:send`, RATE_LIMITS.mcpOpsSend.limit, RATE_LIMITS.mcpOpsSend.windowMs);
      if (!allowed) return fail("execute_school_merge", "rate_limited", trace);
      const result = await executeSchoolMerge({ mergeId: merge_id, confirmationCode: confirmation_code, trace });
      if (!result.ok) {
        return fail("execute_school_merge", result.reason, trace, {
          entityId: merge_id,
          step: "step" in result ? result.step : undefined,
          detail: "detail" in result ? result.detail : undefined,
        });
      }
      return jsonResult(result);
    },
  );

  server.registerTool(
    "add_school_referent",
    {
      title: "Prepara aggiunta referente",
      description:
        "Prepara l’aggiunta di un referente già in piattaforma (email) a una scuola, senza togliere i referenti esistenti. Non modifica nulla. Restituisce draft_id e confirmation_code (24h).",
      inputSchema: addSchoolReferentSchema,
    },
    async ({ school_id, email, edizione }) => {
      const allowed = await consumeRateLimit(`${rateKey}:prepare`, RATE_LIMITS.mcpOpsPrepare.limit, RATE_LIMITS.mcpOpsPrepare.windowMs);
      if (!allowed) return fail("add_school_referent", "rate_limited", trace);
      const result = await prepareAddSchoolReferent({ schoolId: school_id, email, edizione, trace });
      if (!result.ok) return fail("add_school_referent", result.reason, trace, { entityId: school_id });
      return jsonResult(result);
    },
  );

  server.registerTool(
    "execute_add_school_referent",
    {
      title: "Esegui aggiunta referente",
      description: "Aggiunge il referente con confirmation_code. Idempotente. Non sostituisce il referente principale se già presente.",
      inputSchema: executeAddSchoolReferentSchema,
    },
    async ({ draft_id, confirmation_code }) => {
      const allowed = await consumeRateLimit(`${rateKey}:send`, RATE_LIMITS.mcpOpsSend.limit, RATE_LIMITS.mcpOpsSend.windowMs);
      if (!allowed) return fail("execute_add_school_referent", "rate_limited", trace);
      const result = await executeAddSchoolReferent({ draftId: draft_id, confirmationCode: confirmation_code, trace });
      if (!result.ok) return fail("execute_add_school_referent", result.reason, trace, { entityId: draft_id });
      return jsonResult(result);
    },
  );

}
