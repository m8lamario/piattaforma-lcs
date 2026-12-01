import type { RequestTrace } from "@/features/documents/data/aiReview";
import { maskEmailAddress } from "@/features/auth/domain/verify";
import { recordAiAction } from "@/features/mcp/data/actions";
import {
  confirmationExpiresAt,
  createAiConfirmationCode,
  hashAiConfirmationCode,
  judgeAiConfirmation,
  normalizeAiConfirmationCode,
} from "@/features/mcp/ops/confirm";
import { prisma } from "@/shared/lib/prisma";

function normalizeEmail(value: string) {
  return value.trim().toLowerCase();
}

async function resolveTeamForSchool(schoolId: string, edizione?: string) {
  const school = await prisma.school.findUnique({
    where: { id: schoolId },
    select: { id: true, name: true, status: true },
  });
  if (!school || school.status === "ARCHIVED") return { ok: false as const, reason: "not_found" as const };
  const teams = await prisma.team.findMany({
    where: {
      schoolId,
      status: "ACTIVE",
      ...(edizione ? { editionId: edizione } : {}),
    },
    select: {
      id: true,
      editionId: true,
      representativeUserId: true,
      edition: { select: { name: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  if (teams.length === 0) return { ok: false as const, reason: "not_found" as const };
  if (!edizione && teams.length > 1) return { ok: false as const, reason: "edition_ambiguous" as const };
  return { ok: true as const, school, team: teams[0]! };
}

export async function prepareAddSchoolReferent(input: {
  schoolId: string;
  email: string;
  edizione?: string;
  trace?: RequestTrace;
}) {
  const email = normalizeEmail(input.email);
  if (!email.includes("@")) return { ok: false as const, reason: "invalid_email" as const };
  const resolved = await resolveTeamForSchool(input.schoolId, input.edizione);
  if (!resolved.ok) return resolved;
  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, email: true, name: true, lifecycleStatus: true },
  });
  if (!user || user.lifecycleStatus !== "ACTIVE") return { ok: false as const, reason: "user_not_found" as const };
  const already = await prisma.userRole.findFirst({
    where: { userId: user.id, role: "TEAM_REPRESENTATIVE", teamId: resolved.team.id },
  });
  if (already || resolved.team.representativeUserId === user.id) {
    return { ok: false as const, reason: "already_referent" as const };
  }
  const code = createAiConfirmationCode();
  const expiresAt = confirmationExpiresAt();
  const draft = await prisma.aiSchoolReferentDraft.create({
    data: {
      schoolId: resolved.school.id,
      teamId: resolved.team.id,
      email,
      userId: user.id,
      confirmationCodeHash: "pending",
      expiresAt,
    },
  });
  await prisma.aiSchoolReferentDraft.update({
    where: { id: draft.id },
    data: { confirmationCodeHash: hashAiConfirmationCode({ code, purpose: "school_referent", id: draft.id }) },
  });
  await recordAiAction({
    toolName: "prepare_add_school_referent",
    isRead: false,
    outcome: "ok",
    entityType: "AiSchoolReferentDraft",
    entityId: draft.id,
    schoolId: resolved.school.id,
    editionId: resolved.team.editionId,
    metadata: { user_id: user.id },
    trace: input.trace,
  });
  return {
    ok: true as const,
    draft_id: draft.id,
    school_id: resolved.school.id,
    scuola: resolved.school.name,
    edizione: resolved.team.edition.name,
    referente: { user_id: user.id, nome: user.name, email_masked: maskEmailAddress(user.email) },
    confirmation_code: code,
    expires_at: expiresAt.toISOString(),
  };
}

export async function executeAddSchoolReferent(input: {
  draftId: string;
  confirmationCode?: string;
  actorUserId?: string;
  skipCode?: boolean;
  trace?: RequestTrace;
}) {
  const draft = await prisma.aiSchoolReferentDraft.findUnique({ where: { id: input.draftId } });
  if (!draft) return { ok: false as const, reason: "not_found" as const };
  if (draft.status === "APPLIED") {
    return { ok: true as const, draft_id: draft.id, status: "eseguito" as const, idempotent: true };
  }
  const presented = input.skipCode
    ? draft.confirmationCodeHash
    : input.confirmationCode
      ? hashAiConfirmationCode({
          code: normalizeAiConfirmationCode(input.confirmationCode) ?? "",
          purpose: "school_referent",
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
    await prisma.aiSchoolReferentDraft.update({
      where: { id: draft.id },
      data: { codeAttempts: { increment: 1 } },
    });
  }
  if (judgement !== "ok") return { ok: false as const, reason: judgement };

  try {
    await prisma.$transaction(async (tx) => {
      const existing = await tx.userRole.findFirst({
        where: { userId: draft.userId, role: "TEAM_REPRESENTATIVE", teamId: draft.teamId },
      });
      if (!existing) {
        await tx.userRole.create({
          data: { userId: draft.userId, role: "TEAM_REPRESENTATIVE", teamId: draft.teamId },
        });
      }
      await tx.teamMembership.upsert({
        where: { teamId_userId: { teamId: draft.teamId, userId: draft.userId } },
        update: { role: "REPRESENTATIVE" },
        create: { teamId: draft.teamId, userId: draft.userId, role: "REPRESENTATIVE" },
      });
      const team = await tx.team.findUnique({
        where: { id: draft.teamId },
        select: { representativeUserId: true },
      });
      if (team && !team.representativeUserId) {
        await tx.team.update({
          where: { id: draft.teamId },
          data: { representativeUserId: draft.userId, contactEmail: draft.email },
        });
      }
      await tx.aiSchoolReferentDraft.update({
        where: { id: draft.id },
        data: {
          status: "APPLIED",
          appliedAt: new Date(),
          confirmedById: input.actorUserId ?? null,
        },
      });
    });
  } catch {
    return { ok: false as const, reason: "transaction_failed" as const };
  }

  await recordAiAction({
    toolName: "execute_add_school_referent",
    isRead: false,
    outcome: "ok",
    entityType: "AiSchoolReferentDraft",
    entityId: draft.id,
    schoolId: draft.schoolId,
    confirmedById: input.actorUserId ?? null,
    actorUserId: input.actorUserId ?? null,
    metadata: { user_id: draft.userId },
    trace: input.trace,
  });
  return { ok: true as const, draft_id: draft.id, status: "eseguito" as const, idempotent: false };
}
