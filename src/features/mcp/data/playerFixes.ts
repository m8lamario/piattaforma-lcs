import type { RequestTrace } from "@/features/documents/data/aiReview";
import { recordAiAction } from "@/features/mcp/data/actions";
import {
  clipAiText,
  confirmationExpiresAt,
  createAiConfirmationCode,
  hashAiConfirmationCode,
  judgeAiConfirmation,
  normalizeAiConfirmationCode,
} from "@/features/mcp/ops/confirm";
import { canRevertPlayerFix, displayName, normalizePlayerFixFields, playerFixFieldError } from "@/features/mcp/ops/playerFix";
import { prisma } from "@/shared/lib/prisma";
import { writeAuditLog } from "@/shared/lib/audit";
import { playerProfileHasRosterLock } from "@/features/teams/data/rosterConfirmation";

export async function proposePlayerFix(input: {
  playerId: string;
  fields: Record<string, unknown>;
  motivo: string;
  trace?: RequestTrace;
}) {
  const motivo = clipAiText(input.motivo);
  if (!motivo.ok) return { ok: false as const, reason: motivo.reason };
  const fieldError = playerFixFieldError(input.fields);
  if (fieldError) return { ok: false as const, reason: fieldError };
  const profile = await prisma.playerProfile.findUnique({
    where: { id: input.playerId },
    select: { id: true, firstName: true, lastName: true, userId: true },
  });
  if (!profile) return { ok: false as const, reason: "not_found" as const };
  if (await playerProfileHasRosterLock(profile.id)) {
    return { ok: false as const, reason: "roster_locked" as const };
  }
  const normalized = normalizePlayerFixFields({
    currentFirst: profile.firstName,
    currentLast: profile.lastName,
    fields: {
      first_name: typeof input.fields.first_name === "string" ? input.fields.first_name : undefined,
      last_name: typeof input.fields.last_name === "string" ? input.fields.last_name : undefined,
    },
  });
  if (normalized.unchanged) return { ok: false as const, reason: "unchanged" as const };
  const code = createAiConfirmationCode();
  const expiresAt = confirmationExpiresAt();
  const proposal = await prisma.aiPlayerFixProposal.create({
    data: {
      playerProfileId: profile.id,
      beforeFirstName: normalized.beforeFirstName,
      beforeLastName: normalized.beforeLastName,
      afterFirstName: normalized.afterFirstName,
      afterLastName: normalized.afterLastName,
      motivo: motivo.text,
      confirmationCodeHash: "pending",
      expiresAt,
    },
  });
  await prisma.aiPlayerFixProposal.update({
    where: { id: proposal.id },
    data: { confirmationCodeHash: hashAiConfirmationCode({ code, purpose: "player_fix", id: proposal.id }) },
  });
  await recordAiAction({
    toolName: "propose_player_fix",
    isRead: false,
    outcome: "ok",
    entityType: "AiPlayerFixProposal",
    entityId: proposal.id,
    metadata: { player_id: profile.id },
    trace: input.trace,
  });
  return {
    ok: true as const,
    proposal_id: proposal.id,
    player_id: profile.id,
    attuale: { first_name: normalized.beforeFirstName, last_name: normalized.beforeLastName },
    proposto: { first_name: normalized.afterFirstName, last_name: normalized.afterLastName },
    motivo: motivo.text,
    confirmation_code: code,
    expires_at: expiresAt.toISOString(),
  };
}

export async function applyPlayerFix(input: {
  proposalId: string;
  confirmationCode?: string;
  actorUserId?: string;
  skipCode?: boolean;
  trace?: RequestTrace;
}) {
  const proposal = await prisma.aiPlayerFixProposal.findUnique({
    where: { id: input.proposalId },
    include: { playerProfile: { select: { id: true, firstName: true, lastName: true, userId: true } } },
  });
  if (!proposal) return { ok: false as const, reason: "not_found" as const };
  if (proposal.status === "APPLIED") {
    return { ok: true as const, proposal_id: proposal.id, status: "applicata" as const, idempotent: true };
  }
  const presented = input.skipCode
    ? proposal.confirmationCodeHash
    : input.confirmationCode
      ? hashAiConfirmationCode({
          code: normalizeAiConfirmationCode(input.confirmationCode) ?? "",
          purpose: "player_fix",
          id: proposal.id,
        })
      : null;
  const judgement = judgeAiConfirmation({
    status: proposal.status,
    expiresAt: proposal.expiresAt,
    attempts: proposal.codeAttempts,
    hash: proposal.confirmationCodeHash,
    presentedHash: presented,
    skipCode: input.skipCode,
  });
  if (judgement === "code_mismatch" || judgement === "locked") {
    await prisma.aiPlayerFixProposal.update({
      where: { id: proposal.id },
      data: { codeAttempts: { increment: 1 } },
    });
  }
  if (judgement !== "ok") return { ok: false as const, reason: judgement };
  if (await playerProfileHasRosterLock(proposal.playerProfileId)) {
    return { ok: false as const, reason: "roster_locked" as const };
  }

  await prisma.$transaction(async (tx) => {
    await tx.playerProfile.update({
      where: { id: proposal.playerProfileId },
      data: { firstName: proposal.afterFirstName, lastName: proposal.afterLastName },
    });
    await tx.user.update({
      where: { id: proposal.playerProfile.userId },
      data: { name: displayName(proposal.afterFirstName, proposal.afterLastName) },
    });
    await tx.aiPlayerFixProposal.update({
      where: { id: proposal.id },
      data: {
        status: "APPLIED",
        appliedAt: new Date(),
        appliedById: input.actorUserId ?? null,
      },
    });
  });
  await writeAuditLog({
    actorUserId: input.actorUserId ?? null,
    actorKind: input.actorUserId ? "USER" : "SYSTEM",
    actorRole: input.actorUserId ? "SUPER_ADMIN" : "MCP_REVIEW",
    action: "PROFILE_AI_FIX_APPLIED",
    entityType: "PlayerProfile",
    entityId: proposal.playerProfileId,
    metadata: { proposal_id: proposal.id },
    ipAddress: input.trace?.ipAddress,
    userAgent: input.trace?.userAgent,
  });
  await recordAiAction({
    toolName: "apply_player_fix",
    isRead: false,
    outcome: "ok",
    entityType: "AiPlayerFixProposal",
    entityId: proposal.id,
    confirmedById: input.actorUserId ?? null,
    actorUserId: input.actorUserId ?? null,
    metadata: { player_id: proposal.playerProfileId },
    trace: input.trace,
  });
  try {
    const { hookUserPassSync } = await import("@/features/lcs-pass/data/hooks");
    await hookUserPassSync(proposal.playerProfile.userId);
  } catch {
    // il cron copre il retry
  }
  return { ok: true as const, proposal_id: proposal.id, status: "applicata" as const, idempotent: false };
}

export async function revertPlayerFix(input: {
  proposalId: string;
  actorUserId: string;
  trace?: RequestTrace;
}) {
  const proposal = await prisma.aiPlayerFixProposal.findUnique({
    where: { id: input.proposalId },
    include: { playerProfile: { select: { id: true, firstName: true, lastName: true, userId: true } } },
  });
  if (!proposal) return { ok: false as const, reason: "not_found" as const };
  if (proposal.status === "REVERTED") return { ok: true as const, proposal_id: proposal.id, status: "annullata" as const };
  if (proposal.status !== "APPLIED") return { ok: false as const, reason: "not_applied" as const };
  if (
    !canRevertPlayerFix({
      currentFirst: proposal.playerProfile.firstName,
      currentLast: proposal.playerProfile.lastName,
      afterFirstName: proposal.afterFirstName,
      afterLastName: proposal.afterLastName,
    })
  ) {
    return { ok: false as const, reason: "conflict" as const };
  }
  if (await playerProfileHasRosterLock(proposal.playerProfileId)) {
    return { ok: false as const, reason: "roster_locked" as const };
  }
  await prisma.$transaction(async (tx) => {
    await tx.playerProfile.update({
      where: { id: proposal.playerProfileId },
      data: { firstName: proposal.beforeFirstName, lastName: proposal.beforeLastName },
    });
    await tx.user.update({
      where: { id: proposal.playerProfile.userId },
      data: { name: displayName(proposal.beforeFirstName, proposal.beforeLastName) },
    });
    await tx.aiPlayerFixProposal.update({
      where: { id: proposal.id },
      data: { status: "REVERTED", revertedAt: new Date(), revertedById: input.actorUserId },
    });
  });
  await recordAiAction({
    toolName: "revert_player_fix",
    isRead: false,
    outcome: "ok",
    entityType: "AiPlayerFixProposal",
    entityId: proposal.id,
    actorUserId: input.actorUserId,
    confirmedById: input.actorUserId,
    metadata: { player_id: proposal.playerProfileId },
    trace: input.trace,
  });
  try {
    const { hookUserPassSync } = await import("@/features/lcs-pass/data/hooks");
    await hookUserPassSync(proposal.playerProfile.userId);
  } catch {
    // il cron copre il retry
  }
  return { ok: true as const, proposal_id: proposal.id, status: "annullata" as const };
}

export async function cancelPlayerFixProposal(input: {
  proposalId: string;
  actorUserId?: string;
  trace?: RequestTrace;
}) {
  const proposal = await prisma.aiPlayerFixProposal.findUnique({ where: { id: input.proposalId } });
  if (!proposal) return { ok: false as const, reason: "not_found" as const };
  if (proposal.status === "APPLIED") return { ok: false as const, reason: "already_done" as const };
  if (proposal.status === "CANCELLED" || proposal.status === "REVERTED") {
    return { ok: true as const, proposal_id: proposal.id, status: "annullata" as const };
  }
  await prisma.aiPlayerFixProposal.update({
    where: { id: proposal.id },
    data: { status: "CANCELLED" },
  });
  await recordAiAction({
    toolName: "cancel_player_fix_proposal",
    isRead: false,
    outcome: "ok",
    entityType: "AiPlayerFixProposal",
    entityId: proposal.id,
    actorUserId: input.actorUserId ?? null,
    trace: input.trace,
  });
  return { ok: true as const, proposal_id: proposal.id, status: "annullata" as const };
}

export async function listPlayerFixProposals(input: { trace?: RequestTrace }) {
  const rows = await prisma.aiPlayerFixProposal.findMany({
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true,
      playerProfileId: true,
      beforeFirstName: true,
      beforeLastName: true,
      afterFirstName: true,
      afterLastName: true,
      motivo: true,
      status: true,
      expiresAt: true,
      createdAt: true,
    },
  });
  await recordAiAction({
    toolName: "list_player_fix_proposals",
    isRead: true,
    outcome: "ok",
    entityType: "AiPlayerFixProposal",
    entityId: rows[0]?.id ?? "queue",
    metadata: { count: rows.length },
    trace: input.trace,
  });
  return {
    ok: true as const,
    proposals: rows.map((row) => ({
      proposal_id: row.id,
      player_id: row.playerProfileId,
      attuale: { first_name: row.beforeFirstName, last_name: row.beforeLastName },
      proposto: { first_name: row.afterFirstName, last_name: row.afterLastName },
      motivo: row.motivo,
      status: row.status.toLowerCase(),
      expires_at: row.expiresAt.toISOString(),
    })),
  };
}
