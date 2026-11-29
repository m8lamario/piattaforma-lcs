import type { RequestTrace } from "@/features/documents/data/aiReview";
import { writeAuditLog } from "@/shared/lib/audit";
import { prisma } from "@/shared/lib/prisma";

export type AiActionInput = {
  toolName: string;
  isRead: boolean;
  outcome: "ok" | "error";
  errorCode?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  schoolId?: string | null;
  editionId?: string | null;
  confirmedById?: string | null;
  actorUserId?: string | null;
  metadata?: Record<string, string | number | boolean | null>;
  trace?: RequestTrace;
};

export async function recordAiAction(input: AiActionInput) {
  await prisma.aiAction.create({
    data: {
      toolName: input.toolName,
      isRead: input.isRead,
      outcome: input.outcome,
      errorCode: input.errorCode ?? null,
      entityType: input.entityType ?? null,
      entityId: input.entityId ?? null,
      schoolId: input.schoolId ?? null,
      editionId: input.editionId ?? null,
      confirmedById: input.confirmedById ?? null,
      actorUserId: input.actorUserId ?? null,
      metadata: input.metadata ?? undefined,
    },
  });
  await writeAuditLog({
    actorUserId: input.actorUserId ?? null,
    actorKind: input.actorUserId ? "USER" : "SYSTEM",
    actorRole: input.actorUserId ? "SUPER_ADMIN" : "MCP_REVIEW",
    action: `MCP_${input.toolName.toUpperCase()}`,
    entityType: input.entityType ?? "McpTool",
    entityId: input.entityId ?? input.toolName,
    metadata: {
      outcome: input.outcome,
      errorCode: input.errorCode ?? null,
      schoolId: input.schoolId ?? null,
      editionId: input.editionId ?? null,
    },
    ipAddress: input.trace?.ipAddress,
    userAgent: input.trace?.userAgent,
  });
}
