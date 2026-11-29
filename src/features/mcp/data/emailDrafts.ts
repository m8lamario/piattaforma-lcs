import type { RequestTrace } from "@/features/documents/data/aiReview";
import { dispatchOutboundEmail } from "@/features/emails/data/dispatch";
import { defaultEmailTemplates, renderEmailContent } from "@/features/emails/domain/templates";
import { recordAiAction } from "@/features/mcp/data/actions";
import { loadIncompletePlayerIds } from "@/features/mcp/data/schools";
import { maskEmailAddress } from "@/features/auth/domain/verify";
import { appOrigin } from "@/shared/config/app";
import { prisma } from "@/shared/lib/prisma";
import {
  AI_CONFIRM_MAX_ATTEMPTS,
  clipAiText,
  confirmationExpiresAt,
  createAiConfirmationCode,
  hashAiConfirmationCode,
  judgeAiConfirmation,
  normalizeAiConfirmationCode,
} from "@/features/mcp/ops/confirm";
import {
  AI_EMAIL_TEMPLATE_KEYS,
  defaultEmailBody,
  finalizeEmailRecipients,
  isAiEmailTemplateId,
  isPlatformEmailUser,
  segmentTypeForTemplate,
  templateIdFromKey,
  type AiEmailTemplateId,
} from "@/features/mcp/ops/email";
import type { IncompletePlayerType } from "@/features/mcp/ops/schools";

export type EmailDestinationInput = {
  tipo: "player" | "school_referent" | "segment";
  ids?: string[];
  filtro?: { school_id?: string; tipo_mancanza?: IncompletePlayerType; days?: number; edizione?: string };
};

type ResolvedRecipient = {
  userId: string;
  kind: "PLAYER" | "SCHOOL_REFERENT";
  playerProfileId: string | null;
  schoolId: string | null;
  email: string;
  nome: string;
};

async function resolvePlayerRecipients(playerIds: string[]): Promise<ResolvedRecipient[]> {
  if (playerIds.length === 0) return [];
  const rows = await prisma.playerProfile.findMany({
    where: { id: { in: playerIds } },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      user: { select: { id: true, email: true, lifecycleStatus: true } },
      registrations: {
        take: 1,
        orderBy: { createdAt: "desc" },
        select: { team: { select: { schoolId: true } } },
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
      nome: row.firstName,
    }));
}

async function resolveReferentRecipients(schoolIds: string[], edizione?: string): Promise<ResolvedRecipient[]> {
  const rows = await prisma.team.findMany({
    where: {
      schoolId: { in: schoolIds },
      ...(edizione ? { editionId: edizione } : { edition: { isActive: true } }),
      representativeUserId: { not: null },
    },
    select: {
      schoolId: true,
      representative: { select: { id: true, email: true, name: true, lifecycleStatus: true } },
    },
  });
  const unique = new Map<string, ResolvedRecipient>();
  for (const row of rows) {
    const user = row.representative;
    if (!isPlatformEmailUser(user)) continue;
    unique.set(user.id, {
      userId: user.id,
      kind: "SCHOOL_REFERENT",
      playerProfileId: null,
      schoolId: row.schoolId,
      email: user.email,
      nome: user.name?.split(" ")[0] || "Referente",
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
    recipients = await resolveReferentRecipients(input.ids ?? [], input.filtro?.edizione);
  } else {
    const tipo = input.filtro?.tipo_mancanza ?? segmentTypeForTemplate(templateId) ?? undefined;
    const listed = await loadIncompletePlayerIds({
      schoolId: input.filtro?.school_id,
      tipo,
      days: input.filtro?.days,
      edizione: input.filtro?.edizione,
    });
    if (!listed.ok) return { ok: false, reason: "edition_not_found" };
    recipients = await resolvePlayerRecipients(listed.playerIds);
  }
  return finalizeEmailRecipients(recipients);
}

function renderFor(templateId: AiEmailTemplateId, recipient: ResolvedRecipient, variables: Record<string, string>) {
  const template = defaultEmailTemplates()[AI_EMAIL_TEMPLATE_KEYS[templateId]];
  return renderEmailContent({
    template,
    variables: {
      nome: recipient.nome,
      firstName: recipient.nome,
      areaUrl: `${appOrigin()}/area`,
      body: defaultEmailBody(templateId),
      ...variables,
    },
  });
}

export async function prepareEmailForAi(input: {
  destinatari: EmailDestinationInput;
  templateId?: string;
  oggetto?: string;
  corpo?: string;
  variabili?: Record<string, string>;
  trace?: RequestTrace;
}) {
  const templateId = input.templateId ?? (input.oggetto ? "comunicazione_generale" : "");
  if (!isAiEmailTemplateId(templateId)) return { ok: false as const, reason: "invalid_template" as const };
  if (templateId === "comunicazione_generale") {
    const subject = clipAiText(input.oggetto ?? "", 180);
    const body = clipAiText(input.corpo ?? "", 4000);
    if (!subject.ok || !body.ok) return { ok: false as const, reason: "text_required" as const };
  }
  const resolved = await resolveDestinations(input.destinatari, templateId);
  if (!resolved.ok) return { ok: false as const, reason: resolved.reason };
  const variables: Record<string, string> = {
    ...(input.variabili ?? {}),
    ...(input.oggetto ? { title: input.oggetto } : {}),
    ...(input.corpo ? { body: input.corpo } : {}),
  };
  if (variables.motivo) {
    variables.summary = variables.motivo;
    delete variables.motivo;
  }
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
  const preview = renderFor(templateId, resolved.recipients[0]!, variables);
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
      recipients: {
        create: resolved.recipients.map((row) => ({
          userId: row.userId,
          kind: row.kind,
          playerProfileId: row.playerProfileId,
          schoolId: row.schoolId,
        })),
      },
    },
  });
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
    destinatari: resolved.recipients.map((row) => ({
      user_id: row.userId,
      kind: row.kind === "PLAYER" ? "player" : "school_referent",
      nome: row.nome,
      email_masked: maskEmailAddress(row.email),
    })),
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
          user: { select: { email: true, name: true } },
        },
      },
    },
  });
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
  if (draft.status === "SENT") {
    return { ok: true as const, draft_id: draft.id, status: "inviato" as const, idempotent: true };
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
  const users = await prisma.user.findMany({
    where: { id: { in: draft.recipients.map((row) => row.userId) } },
    select: { id: true, email: true, playerProfile: { select: { firstName: true } } },
  });
  const byId = new Map(users.map((user) => [user.id, user]));
  const templateId = templateIdFromKey(draft.templateKey) ?? "comunicazione_generale";
  for (const recipient of draft.recipients) {
    const user = byId.get(recipient.userId);
    if (!user?.email) continue;
    const storedVariables = (draft.variables as Record<string, string> | null) ?? {};
    const rendered = renderEmailContent({
      template: defaultEmailTemplates()[draft.templateKey as keyof ReturnType<typeof defaultEmailTemplates>],
      variables: {
        ...storedVariables,
        nome: user.playerProfile?.firstName || user.email,
        firstName: user.playerProfile?.firstName || "",
        areaUrl: `${appOrigin()}/area`,
        body: storedVariables.body || defaultEmailBody(templateId),
      },
    });
    const sent = await dispatchOutboundEmail({
      idempotencyKey: `ai-draft:${draft.id}:${recipient.userId}`,
      purpose: draft.templateKey,
      templateKey: draft.templateKey,
      to: user.email,
      userId: user.id,
      customSubject: rendered.subject,
      customText: rendered.text,
      sourceEntityType: "AiEmailDraft",
      sourceEntityId: draft.id,
      actorUserId: input.actorUserId ?? null,
      variables: { nome: user.playerProfile?.firstName || "", areaUrl: `${appOrigin()}/area` },
    });
    await prisma.aiEmailDraftRecipient.update({
      where: { id: recipient.id },
      data: { emailMessageId: sent.id },
    });
  }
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
    metadata: { recipients: draft.recipientCount, template: templateId },
    trace: input.trace,
  });
  return { ok: true as const, draft_id: draft.id, status: "inviato" as const, idempotent: false };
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
  return {
    ok: true as const,
    draft: {
      draft_id: draft.id,
      template_id: templateIdFromKey(draft.templateKey),
      subject: draft.subject,
      preview: draft.previewText,
      status: draft.status.toLowerCase(),
      expires_at: draft.expiresAt.toISOString(),
      destinatari: draft.recipients.map((row) => ({
        user_id: row.userId,
        kind: row.kind === "PLAYER" ? "player" : "school_referent",
        nome: row.user.name,
        email_masked: maskEmailAddress(row.user.email),
      })),
    },
  };
}

export { AI_CONFIRM_MAX_ATTEMPTS };
