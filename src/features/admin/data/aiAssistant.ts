import { startOfRomeDay, startOfRomeWeek } from "@/features/mcp/ops/rome";
import { prisma } from "@/shared/lib/prisma";

export type AiAssistantFilters = {
  toolName?: string;
  from?: string;
  to?: string;
  schoolId?: string;
  outcome?: string;
  includeReads?: boolean;
  confirmedBy?: string;
  confirmedById?: string;
};

function dateRange(filters: AiAssistantFilters) {
  const createdAt: { gte?: Date; lt?: Date } = {};
  if (filters.from) createdAt.gte = new Date(`${filters.from}T00:00:00.000Z`);
  if (filters.to) {
    const end = new Date(`${filters.to}T00:00:00.000Z`);
    end.setUTCDate(end.getUTCDate() + 1);
    createdAt.lt = end;
  }
  return Object.keys(createdAt).length > 0 ? createdAt : undefined;
}

export async function listAiAssistantFeed(filters: AiAssistantFilters) {
  return prisma.aiAction.findMany({
    where: {
      ...(filters.includeReads ? {} : { isRead: false }),
      ...(filters.toolName ? { toolName: filters.toolName } : {}),
      ...(filters.schoolId ? { schoolId: filters.schoolId } : {}),
      ...(filters.outcome ? { outcome: filters.outcome } : {}),
      ...(filters.confirmedById ? { confirmedById: filters.confirmedById } : {}),
      ...(filters.confirmedBy
        ? {
            confirmedBy: {
              email: { contains: filters.confirmedBy, mode: "insensitive" as const },
            },
          }
        : {}),
      ...(dateRange(filters) ? { createdAt: dateRange(filters) } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: {
      id: true,
      toolName: true,
      isRead: true,
      outcome: true,
      errorCode: true,
      entityType: true,
      entityId: true,
      schoolId: true,
      editionId: true,
      confirmedById: true,
      actorUserId: true,
      createdAt: true,
      school: { select: { name: true } },
      confirmedBy: { select: { name: true, email: true } },
      actor: { select: { name: true, email: true } },
    },
  });
}

export async function aiAssistantCounters(now = new Date()) {
  const today = startOfRomeDay(now);
  const week = startOfRomeWeek(now);
  const [approvedToday, approvedWeek, approvedTotal, flaggedToday, flaggedWeek, flaggedTotal, emailsSent, openProposals, errorsToday] =
    await Promise.all([
      prisma.aiAction.count({ where: { toolName: "approve_certificate", outcome: "ok", createdAt: { gte: today } } }),
      prisma.aiAction.count({ where: { toolName: "approve_certificate", outcome: "ok", createdAt: { gte: week } } }),
      prisma.aiAction.count({ where: { toolName: "approve_certificate", outcome: "ok" } }),
      prisma.aiAction.count({ where: { toolName: "flag_certificate", outcome: "ok", createdAt: { gte: today } } }),
      prisma.aiAction.count({ where: { toolName: "flag_certificate", outcome: "ok", createdAt: { gte: week } } }),
      prisma.aiAction.count({ where: { toolName: "flag_certificate", outcome: "ok" } }),
      prisma.aiAction.count({ where: { toolName: "send_email", outcome: "ok" } }),
      prisma.aiPlayerFixProposal.count({ where: { status: "PENDING", expiresAt: { gt: now } } }),
      prisma.aiAction.count({ where: { outcome: "error", createdAt: { gte: today } } }),
    ]);
  return {
    approvedToday,
    approvedWeek,
    approvedTotal,
    flaggedToday,
    flaggedWeek,
    flaggedTotal,
    emailsSent,
    openProposals,
    errorsToday,
  };
}

export async function listPendingAiDrafts() {
  return prisma.aiEmailDraft.findMany({
    where: { status: "PENDING", expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: {
      id: true,
      subject: true,
      templateKey: true,
      recipientCount: true,
      expiresAt: true,
      previewText: true,
    },
  });
}

export async function listPendingAiFixes() {
  return prisma.aiPlayerFixProposal.findMany({
    where: { status: "PENDING", expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: {
      id: true,
      playerProfileId: true,
      beforeFirstName: true,
      beforeLastName: true,
      afterFirstName: true,
      afterLastName: true,
      motivo: true,
      expiresAt: true,
      playerProfile: { select: { firstName: true, lastName: true } },
    },
  });
}

export async function listAppliedAiFixes() {
  return prisma.aiPlayerFixProposal.findMany({
    where: { status: "APPLIED" },
    orderBy: { appliedAt: "desc" },
    take: 20,
    select: {
      id: true,
      beforeFirstName: true,
      beforeLastName: true,
      afterFirstName: true,
      afterLastName: true,
      playerProfile: { select: { firstName: true, lastName: true } },
    },
  });
}

export async function listSchoolsForAssistantFilter() {
  return prisma.school.findMany({
    orderBy: { name: "asc" },
    select: { id: true, name: true },
    take: 300,
  });
}

export function buildAiAssistantCsv(
  rows: Awaited<ReturnType<typeof listAiAssistantFeed>>,
) {
  const header = [
    "createdAt",
    "toolName",
    "isRead",
    "outcome",
    "errorCode",
    "entityType",
    "entityId",
    "schoolId",
    "editionId",
    "confirmedBy",
  ];
  const lines = [
    header.join(";"),
    ...rows.map((row) =>
      [
        row.createdAt.toISOString(),
        row.toolName,
        row.isRead ? "1" : "0",
        row.outcome,
        row.errorCode ?? "",
        row.entityType ?? "",
        row.entityId ?? "",
        row.schoolId ?? "",
        row.editionId ?? "",
        row.confirmedBy?.email ?? "",
      ]
        .map((value) => `"${String(value).replaceAll('"', '""')}"`)
        .join(";"),
    ),
  ];
  return `\uFEFF${lines.join("\n")}`;
}
