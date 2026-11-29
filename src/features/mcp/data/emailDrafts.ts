import type { RequestTrace } from "@/features/documents/data/aiReview";
import { dispatchOutboundEmail } from "@/features/emails/data/dispatch";
import { recordAiAction } from "@/features/mcp/data/actions";
import { loadEnrolledPlayerIds, loadIncompletePlayerIds } from "@/features/mcp/data/schools";
import { maskEmailAddress } from "@/features/auth/domain/verify";
import { prisma } from "@/shared/lib/prisma";
import {
  AI_CONFIRM_MAX_ATTEMPTS,
  AI_EMAIL_PREVIEW_SAMPLE,
  AI_EMAIL_SEND_BATCH,
  clipAiText,
  confirmationExpiresAt,
  createAiConfirmationCode,
  hashAiConfirmationCode,
  judgeAiConfirmation,
  normalizeAiConfirmationCode,
} from "@/features/mcp/ops/confirm";
import {
  AI_EMAIL_TEMPLATE_KEYS,
  assembleAiEmail,
  chunkAiEmailItems,
  finalizeEmailRecipients,
  isAiEmailTemplateId,
  isPlatformEmailUser,
  segmentTypeForTemplate,
  templateIdFromKey,
  type AiEmailTemplateId,
} from "@/features/mcp/ops/email";
import type { IncompletePlayerType } from "@/features/mcp/ops/schools";

export type EmailDestinationInput = {
  tipo: "player" | "school_referent" | "segment" | "all_players";
  ids?: string[];
  filtro?: { school_id?: string; tipo_mancanza?: IncompletePlayerType; days?: number; edizione?: string };
};

type ResolvedRecipient = {
  userId: string;
  kind: "PLAYER" | "SCHOOL_REFERENT";
  playerProfileId: string | null;
  schoolId: string | null;
  email: string;
  firstName: string;
  lastName: string;
  schoolName: string;
};

type StoredDraftVars = {
  oggetto: string;
  corpo: string;
  summary: string;
};

function storedDraftVars(raw: unknown): StoredDraftVars {
  if (!raw || typeof raw !== "object") return { oggetto: "", corpo: "", summary: "" };
  const row = raw as Record<string, unknown>;
  const str = (key: string) => (typeof row[key] === "string" ? (row[key] as string) : "");
  return {
    oggetto: str("oggetto") || str("title"),
    corpo: str("corpo") || str("body"),
    summary: str("summary"),
  };
}

function publicRecipient(row: ResolvedRecipient) {
  return {
    player_id: row.playerProfileId,
    user_id: row.userId,
    kind: row.kind === "PLAYER" ? "player" : "school_referent",
    nome: [row.firstName, row.lastName].filter(Boolean).join(" ").trim(),
    email_masked: maskEmailAddress(row.email),
  };
}

function splitPersonName(name: string | null | undefined) {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  return { firstName: parts[0] ?? "", lastName: parts.slice(1).join(" ") };
}

async function resolvePlayerRecipients(ids: string[]): Promise<ResolvedRecipient[]> {
  const uniqueIds = [...new Set(ids.filter(Boolean))];
  if (uniqueIds.length === 0) return [];
  const rows = await prisma.playerProfile.findMany({
    where: { OR: [{ id: { in: uniqueIds } }, { userId: { in: uniqueIds } }] },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      user: { select: { id: true, email: true, lifecycleStatus: true } },
      registrations: {
        take: 1,
        orderBy: { createdAt: "desc" },
        select: { team: { select: { schoolId: true, school: { select: { name: true } } } } },
      },
    },
  });
  return rows
    .filter((row) => isPlatformEmailUser(row.user))
    .map((row) => ({
      userId: row.user.id,
      kind: "PLAYER" as const,
      playerProfileId: row.id,
      schoolId: row.registrations[0]?.team.schoolId ?? null,
      email: row.user.email,
      firstName: row.firstName,
      lastName: row.lastName,
      schoolName: row.registrations[0]?.team.school.name ?? "",
    }));
}

async function resolveReferentRecipients(input: {
  schoolIds?: string[];
  schoolIdFilter?: string;
  edizione?: string;
}): Promise<ResolvedRecipient[]> {
  const schoolIds = [...new Set((input.schoolIds ?? []).filter(Boolean))];
  const schoolWhere =
    schoolIds.length > 0
      ? { schoolId: { in: schoolIds } }
      : input.schoolIdFilter
        ? { schoolId: input.schoolIdFilter }
        : {};
  const rows = await prisma.team.findMany({
    where: {
      ...schoolWhere,
      ...(input.edizione ? { editionId: input.edizione } : { edition: { isActive: true } }),
      representativeUserId: { not: null },
    },
    select: {
      schoolId: true,
      school: { select: { name: true } },
      representative: { select: { id: true, email: true, name: true, lifecycleStatus: true } },
    },
  });
  const unique = new Map<string, ResolvedRecipient>();
  for (const row of rows) {
    const user = row.representative;
    if (!isPlatformEmailUser(user)) continue;
    const name = splitPersonName(user.name);
    unique.set(user.id, {
      userId: user.id,
      kind: "SCHOOL_REFERENT",
      playerProfileId: null,
      schoolId: row.schoolId,
      email: user.email,
      firstName: name.firstName || "Referente",
      lastName: name.lastName,
      schoolName: row.school.name,
    });
  }
  return [...unique.values()];
}

async function resolveDestinations(
  input: EmailDestinationInput,
  templateId: AiEmailTemplateId,
): Promise<{ ok: true; recipients: ResolvedRecipient[] } | { ok: false; reason: "too_many" | "no_recipients" | "edition_not_found" }> {
  let recipients: ResolvedRecipient[] = [];
  if (input.tipo === "player") {
    recipients = await resolvePlayerRecipients(input.ids ?? []);
  } else if (input.tipo === "school_referent") {
    recipients = await resolveReferentRecipients({
      schoolIds: input.ids,
      schoolIdFilter: input.filtro?.school_id,
      edizione: input.filtro?.edizione,
    });
  } else if (input.tipo === "all_players" || (input.tipo === "segment" && !input.filtro?.tipo_mancanza)) {
    const listed = await loadEnrolledPlayerIds({
      schoolId: input.filtro?.school_id,
      edizione: input.filtro?.edizione,
    });
    if (!listed.ok) return { ok: false, reason: listed.reason };
    recipients = await resolvePlayerRecipients(listed.playerIds);
  } else {
    const tipo = input.filtro?.tipo_mancanza ?? segmentTypeForTemplate(templateId) ?? undefined;
    const listed = await loadIncompletePlayerIds({
      schoolId: input.filtro?.school_id,
      tipo,
      days: input.filtro?.days,
      edizione: input.filtro?.edizione,
    });
    if (!listed.ok) return { ok: false, reason: listed.reason };
    recipients = await resolvePlayerRecipients(listed.playerIds);
  }
  return finalizeEmailRecipients(recipients);
}

function renderForRecipient(
  templateId: AiEmailTemplateId,
  recipient: Pick<ResolvedRecipient, "firstName" | "lastName" | "schoolName">,
  vars: StoredDraftVars,
) {
  return assembleAiEmail({
    templateId,
    oggetto: vars.oggetto || undefined,
    corpo: vars.corpo || undefined,
    recipient: {
      firstName: recipient.firstName,
      lastName: recipient.lastName,
      schoolName: recipient.schoolName,
    },
    extra: { summary: vars.summary },
  });
}

export async function prepareEmailForAi(input: {
  destinatari: EmailDestinationInput;
  templateId?: string;
  oggetto?: string;
  corpo?: string;
  variabili?: Record<string, string>;
  testRecipientPlayerId?: string;
  trace?: RequestTrace;
}) {
  const templateId = input.templateId ?? (input.oggetto ? "comunicazione_generale" : "");
  if (!isAiEmailTemplateId(templateId)) return { ok: false as const, reason: "invalid_template" as const };
  if (templateId === "comunicazione_generale") {
    const subject = clipAiText(input.oggetto ?? "", 180);
    const body = clipAiText(input.corpo ?? "", 4000);
    if (!subject.ok || !body.ok) return { ok: false as const, reason: "text_required" as const };
  }
  let resolved: Awaited<ReturnType<typeof resolveDestinations>>;
  if (input.testRecipientPlayerId) {
    resolved = finalizeEmailRecipients(await resolvePlayerRecipients([input.testRecipientPlayerId]));
  } else {
    resolved = await resolveDestinations(input.destinatari, templateId);
  }
  if (!resolved.ok) return { ok: false as const, reason: resolved.reason };
  const variables: Record<string, string> = {
    oggetto: input.oggetto ?? "",
    corpo: input.corpo ?? "",
    summary: input.variabili?.summary ?? input.variabili?.motivo ?? "",
  };
  if (templateId === "certificato_segnalato" && !variables.summary) {
    const flagged = await prisma.document.findFirst({
      where: {
        playerProfileId: resolved.recipients[0]?.playerProfileId ?? undefined,
        aiReviewState: "FLAGGED",
      },
      select: { aiFlagReason: true },
      orderBy: { uploadedAt: "desc" },
    });
    if (flagged?.aiFlagReason) variables.summary = flagged.aiFlagReason.slice(0, 200);
  }
  const preview = renderForRecipient(templateId, resolved.recipients[0]!, storedDraftVars(variables));
  const code = createAiConfirmationCode();
  const expiresAt = confirmationExpiresAt();
  const draft = await prisma.aiEmailDraft.create({
    data: {
      templateKey: AI_EMAIL_TEMPLATE_KEYS[templateId],
      subject: preview.subject,
      textBody: preview.text,
      confirmationCodeHash: "pending",
      status: "PENDING",
      expiresAt,
      recipientCount: resolved.recipients.length,
      previewText: preview.text.slice(0, 500),
      variables,
    },
  });
  for (const batch of chunkAiEmailItems(resolved.recipients, 200)) {
    await prisma.aiEmailDraftRecipient.createMany({
      data: batch.map((row) => ({
        draftId: draft.id,
        userId: row.userId,
        kind: row.kind,
        playerProfileId: row.playerProfileId,
        schoolId: row.schoolId,
      })),
    });
  }
  const confirmationCodeHash = hashAiConfirmationCode({ code, purpose: "email", id: draft.id });
  await prisma.aiEmailDraft.update({ where: { id: draft.id }, data: { confirmationCodeHash } });
  await recordAiAction({
    toolName: "prepare_email",
    isRead: false,
    outcome: "ok",
    entityType: "AiEmailDraft",
    entityId: draft.id,
    schoolId: resolved.recipients[0]?.schoolId ?? null,
    metadata: { recipients: resolved.recipients.length, template: templateId },
    trace: input.trace,
  });
  return {
    ok: true as const,
    draft_id: draft.id,
    template_id: templateId,
    subject: preview.subject,
    preview: preview.text,
    n_destinatari: resolved.recipients.length,
    destinatari: resolved.recipients.slice(0, AI_EMAIL_PREVIEW_SAMPLE).map(publicRecipient),
    confirmation_code: code,
    expires_at: expiresAt.toISOString(),
  };
}

async function loadDraft(id: string) {
  return prisma.aiEmailDraft.findUnique({
    where: { id },
    include: {
      recipients: {
        select: {
          id: true,
          userId: true,
          kind: true,
          playerProfileId: true,
          schoolId: true,
          emailMessageId: true,
          sendStatus: true,
          sendError: true,
          user: {
            select: {
              email: true,
              name: true,
              playerProfile: { select: { firstName: true, lastName: true } },
            },
          },
        },
      },
    },
  });
}

async function schoolNamesById(schoolIds: Array<string | null>) {
  const ids = [...new Set(schoolIds.filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return new Map<string, string>();
  const rows = await prisma.school.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
  return new Map(rows.map((row) => [row.id, row.name]));
}

function recipientSendStatus(row: { sendStatus?: string | null; emailMessageId?: string | null }) {
  if (row.sendStatus === "SENT" || row.sendStatus === "FAILED" || row.sendStatus === "PENDING") return row.sendStatus;
  return row.emailMessageId ? "SENT" : "PENDING";
}

function sendSummary(recipients: Array<{ sendStatus?: string | null; emailMessageId?: string | null }>) {
  const n_inviati = recipients.filter((row) => recipientSendStatus(row) === "SENT").length;
  const n_falliti = recipients.filter((row) => recipientSendStatus(row) === "FAILED").length;
  return { n_destinatari: recipients.length, n_inviati, n_falliti };
}

export async function sendEmailDraft(input: {
  draftId: string;
  confirmationCode?: string;
  actorUserId?: string;
  skipCode?: boolean;
  trace?: RequestTrace;
}) {
  const draft = await loadDraft(input.draftId);
  if (!draft) return { ok: false as const, reason: "not_found" as const };
  const alreadyAttempted =
    draft.recipients.length > 0 && draft.recipients.every((row) => recipientSendStatus(row) !== "PENDING");
  if (draft.status === "SENT" || alreadyAttempted) {
    return {
      ok: true as const,
      draft_id: draft.id,
      status: "inviato" as const,
      idempotent: true,
      ...sendSummary(draft.recipients),
    };
  }
  const presented = input.skipCode
    ? draft.confirmationCodeHash
    : input.confirmationCode
      ? hashAiConfirmationCode({
          code: normalizeAiConfirmationCode(input.confirmationCode) ?? "",
          purpose: "email",
          id: draft.id,
        })
      : null;
  const judgement = judgeAiConfirmation({
    status: draft.status,
    expiresAt: draft.expiresAt,
    attempts: draft.codeAttempts,
    hash: draft.confirmationCodeHash,
    presentedHash: presented,
    skipCode: input.skipCode,
  });
  if (judgement === "code_mismatch" || judgement === "locked") {
    await prisma.aiEmailDraft.update({
      where: { id: draft.id },
      data: { codeAttempts: { increment: 1 } },
    });
  }
  if (judgement !== "ok") return { ok: false as const, reason: judgement };
  const templateId = templateIdFromKey(draft.templateKey) ?? "comunicazione_generale";
  const vars = storedDraftVars(draft.variables);
  const schools = await schoolNamesById(draft.recipients.map((row) => row.schoolId));
  const pending = draft.recipients.filter((row) => recipientSendStatus(row) === "PENDING");
  for (const batch of chunkAiEmailItems(pending, AI_EMAIL_SEND_BATCH)) {
    await Promise.all(
      batch.map(async (recipient) => {
        const email = recipient.user.email;
        if (!email) {
          await prisma.aiEmailDraftRecipient.update({
            where: { id: recipient.id },
            data: { sendStatus: "FAILED", sendError: "Indirizzo mancante" },
          });
          return;
        }
        const profile = recipient.user.playerProfile;
        const fromName = splitPersonName(recipient.user.name);
        const rendered = renderForRecipient(
          templateId,
          {
            firstName: profile?.firstName || fromName.firstName,
            lastName: profile?.lastName || fromName.lastName,
            schoolName: (recipient.schoolId && schools.get(recipient.schoolId)) || "",
          },
          vars,
        );
        const sent = await dispatchOutboundEmail({
          idempotencyKey: `ai-draft:${draft.id}:${recipient.userId}`,
          purpose: draft.templateKey,
          templateKey: draft.templateKey,
          to: email,
          userId: recipient.userId,
          customSubject: rendered.subject,
          customText: rendered.text,
          sourceEntityType: "AiEmailDraft",
          sourceEntityId: draft.id,
          actorUserId: input.actorUserId ?? null,
          variables: {
            nome: profile?.firstName || fromName.firstName,
            cognome: profile?.lastName || fromName.lastName,
            areaUrl: rendered.variables.areaUrl || "",
          },
        });
        const failed = sent.status === "FAILED";
        await prisma.aiEmailDraftRecipient.update({
          where: { id: recipient.id },
          data: {
            emailMessageId: sent.id,
            sendStatus: failed ? "FAILED" : "SENT",
            sendError: failed ? "Invio non riuscito" : null,
          },
        });
      }),
    );
  }
  const after = await loadDraft(draft.id);
  const recipients = after?.recipients ?? draft.recipients;
  await prisma.aiEmailDraft.update({
    where: { id: draft.id },
    data: {
      status: "SENT",
      sentAt: new Date(),
      confirmedById: input.actorUserId ?? null,
    },
  });
  await recordAiAction({
    toolName: "send_email",
    isRead: false,
    outcome: "ok",
    entityType: "AiEmailDraft",
    entityId: draft.id,
    confirmedById: input.actorUserId ?? null,
    actorUserId: input.actorUserId ?? null,
    metadata: { recipients: draft.recipientCount, template: templateId, ...sendSummary(recipients) },
    trace: input.trace,
  });
  return {
    ok: true as const,
    draft_id: draft.id,
    status: "inviato" as const,
    idempotent: false,
    ...sendSummary(recipients),
  };
}

export async function cancelEmailDraft(input: {
  draftId: string;
  actorUserId?: string;
  trace?: RequestTrace;
}) {
  const draft = await prisma.aiEmailDraft.findUnique({ where: { id: input.draftId } });
  if (!draft) return { ok: false as const, reason: "not_found" as const };
  if (draft.status === "SENT") return { ok: false as const, reason: "already_done" as const };
  if (draft.status === "CANCELLED") return { ok: true as const, draft_id: draft.id, status: "annullata" as const };
  await prisma.aiEmailDraft.update({
    where: { id: draft.id },
    data: { status: "CANCELLED", cancelledAt: new Date(), cancelledById: input.actorUserId ?? null },
  });
  await recordAiAction({
    toolName: "cancel_email_draft",
    isRead: false,
    outcome: "ok",
    entityType: "AiEmailDraft",
    entityId: draft.id,
    actorUserId: input.actorUserId ?? null,
    trace: input.trace,
  });
  return { ok: true as const, draft_id: draft.id, status: "annullata" as const };
}

export async function listEmailDraftsForAi(input: { trace?: RequestTrace }) {
  const rows = await prisma.aiEmailDraft.findMany({
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true,
      templateKey: true,
      subject: true,
      status: true,
      expiresAt: true,
      recipientCount: true,
      createdAt: true,
    },
  });
  await recordAiAction({
    toolName: "list_email_drafts",
    isRead: true,
    outcome: "ok",
    entityType: "AiEmailDraft",
    entityId: rows[0]?.id ?? "queue",
    metadata: { count: rows.length },
    trace: input.trace,
  });
  return {
    ok: true as const,
    drafts: rows.map((row) => ({
      draft_id: row.id,
      template_id: templateIdFromKey(row.templateKey),
      subject: row.subject,
      status: row.status.toLowerCase(),
      expires_at: row.expiresAt.toISOString(),
      n_destinatari: row.recipientCount,
      created_at: row.createdAt.toISOString(),
    })),
  };
}

export async function getEmailDraftForAi(input: { draftId: string; trace?: RequestTrace }) {
  const draft = await loadDraft(input.draftId);
  if (!draft) return { ok: false as const, reason: "not_found" as const };
  await recordAiAction({
    toolName: "get_email_draft",
    isRead: true,
    outcome: "ok",
    entityType: "AiEmailDraft",
    entityId: draft.id,
    trace: input.trace,
  });
  const sample = draft.recipients.slice(0, AI_EMAIL_PREVIEW_SAMPLE);
  return {
    ok: true as const,
    draft: {
      draft_id: draft.id,
      template_id: templateIdFromKey(draft.templateKey),
      subject: draft.subject,
      preview: draft.previewText,
      status: draft.status.toLowerCase(),
      expires_at: draft.expiresAt.toISOString(),
      ...sendSummary(draft.recipients),
      destinatari: sample.map((row) => ({
        player_id: row.playerProfileId,
        user_id: row.userId,
        kind: row.kind === "PLAYER" ? "player" : "school_referent",
        nome: row.user.playerProfile
          ? `${row.user.playerProfile.firstName} ${row.user.playerProfile.lastName}`.trim()
          : row.user.name,
        email_masked: maskEmailAddress(row.user.email),
        stato: recipientSendStatus(row).toLowerCase(),
      })),
    },
  };
}

export async function findPlayersForAi(input: { query: string; trace?: RequestTrace }) {
  const query = input.query.trim();
  if (query.length < 2) return { ok: false as const, reason: "query_too_short" as const };
  const rows = await prisma.playerProfile.findMany({
    where: {
      OR: [
        { firstName: { contains: query, mode: "insensitive" } },
        { lastName: { contains: query, mode: "insensitive" } },
        { user: { email: { contains: query, mode: "insensitive" } } },
      ],
    },
    take: 20,
    orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
    select: {
      id: true,
      firstName: true,
      lastName: true,
      user: { select: { id: true, email: true, lifecycleStatus: true } },
      registrations: {
        take: 1,
        orderBy: { createdAt: "desc" },
        select: { team: { select: { school: { select: { name: true } } } } },
      },
    },
  });
  const players = rows.filter((row) => isPlatformEmailUser(row.user)).map((row) => ({
    player_id: row.id,
    user_id: row.user.id,
    nome: `${row.firstName} ${row.lastName}`.trim(),
    scuola: row.registrations[0]?.team.school.name ?? "",
    email_masked: maskEmailAddress(row.user.email),
  }));
  await recordAiAction({
    toolName: "find_player",
    isRead: true,
    outcome: "ok",
    entityType: "PlayerProfile",
    entityId: players[0]?.player_id ?? "search",
    metadata: { n: players.length },
    trace: input.trace,
  });
  return { ok: true as const, players };
}

export { AI_CONFIRM_MAX_ATTEMPTS };
