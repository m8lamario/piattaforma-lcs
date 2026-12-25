import type { RequestTrace } from "@/features/documents/data/aiReview";
import { recordAiAction } from "@/features/mcp/data/actions";
import { resolveEditionIds } from "@/features/mcp/data/editions";
import { clampOpsListLimit, decodeOpsCursor, encodeOpsCursor } from "@/features/mcp/ops/cursor";
import {
  filterPaymentRows,
  listedFeeFromSource,
  parsePaymentId,
  paymentRowsForRegistration,
  sortPaymentRows,
  summarizePaymentRows,
  type PaymentSheetMethod,
  type PaymentSheetRole,
  type PaymentSheetRow,
  type PaymentSheetStatus,
  type PersonPaymentRecord,
  type RegistrationPaymentSource,
  type TeamPaymentRecord,
} from "@/features/mcp/ops/payments";
import { prisma } from "@/shared/lib/prisma";

const INACTIVE: Array<"WITHDRAWN" | "REMOVED"> = ["WITHDRAWN", "REMOVED"];

function toPersonPayment(row: {
  id: string;
  status: string;
  provider: string;
  amount: { toString(): string };
  currency: string;
  paidAt: Date | null;
  updatedAt: Date;
  providerPaymentId: string | null;
  billingName: string | null;
  billingLine1: string | null;
  billingLine2: string | null;
  billingPostalCode: string | null;
  billingCity: string | null;
  billingState: string | null;
  billingCountry: string | null;
    bankTransfer: { reference: string } | null;
    batchId?: string | null;
}): PersonPaymentRecord {
  const fromBatch = Boolean(row.batchId);
  return {
    id: row.id,
    status: row.status,
    provider: row.provider,
    amount: row.amount,
    currency: row.currency,
    paidAt: row.paidAt,
    updatedAt: row.updatedAt,
    providerPaymentId: row.providerPaymentId,
    billingName: fromBatch ? null : row.billingName,
    billingLine1: fromBatch ? null : row.billingLine1,
    billingLine2: fromBatch ? null : row.billingLine2,
    billingPostalCode: fromBatch ? null : row.billingPostalCode,
    billingCity: fromBatch ? null : row.billingCity,
    billingState: fromBatch ? null : row.billingState,
    billingCountry: fromBatch ? null : row.billingCountry,
    bankTransferReference: row.bankTransfer?.reference ?? null,
    batchId: row.batchId ?? null,
  };
}

function toTeamPayment(row: {
  id: string;
  status: string;
  provider: string;
  paidAt: Date | null;
  updatedAt: Date;
  providerPaymentId: string | null;
  bankTransfer: { reference: string } | null;
}): TeamPaymentRecord {
  return {
    id: row.id,
    status: row.status,
    provider: row.provider,
    paidAt: row.paidAt,
    updatedAt: row.updatedAt,
    providerPaymentId: row.providerPaymentId,
    bankTransferReference: row.bankTransfer?.reference ?? null,
  };
}

async function loadPaymentSources(editionIds: string[]): Promise<PaymentSheetRow[]> {
  if (editionIds.length === 0) return [];
  const registrations = await prisma.registration.findMany({
    where: { editionId: { in: editionIds }, status: { notIn: [...INACTIVE] } },
    select: {
      id: true,
      category: true,
      updatedAt: true,
      playerProfileId: true,
      playerProfile: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          fiscalCode: true,
          user: { select: { email: true } },
        },
      },
      team: {
        select: {
          id: true,
          playerFeeCents: true,
          staffFeeCents: true,
          schoolId: true,
          school: { select: { name: true } },
          edition: {
            select: {
              playerFeeAmount: true,
              staffFeeAmount: true,
            },
          },
        },
      },
      payments: {
        select: {
          id: true,
          status: true,
          provider: true,
          amount: true,
          currency: true,
          paidAt: true,
          updatedAt: true,
          providerPaymentId: true,
          billingName: true,
          billingLine1: true,
          billingLine2: true,
          billingPostalCode: true,
          billingCity: true,
          billingState: true,
          billingCountry: true,
          bankTransfer: { select: { reference: true } },
          batchId: true,
        },
      },
    },
  });
  const teamPayments = await prisma.payment.findMany({
    where: { editionId: { in: editionIds }, registrationId: null },
    select: {
      id: true,
      teamId: true,
      status: true,
      provider: true,
      paidAt: true,
      updatedAt: true,
      providerPaymentId: true,
      bankTransfer: { select: { reference: true } },
    },
  });
  const teamByTeamId = new Map<string, TeamPaymentRecord>();
  for (const payment of teamPayments) {
    if (!payment.teamId) continue;
    const mapped = toTeamPayment(payment);
    const current = teamByTeamId.get(payment.teamId);
    if (!current || (mapped.status === "SUCCEEDED" && current.status !== "SUCCEEDED")) {
      teamByTeamId.set(payment.teamId, mapped);
    } else if (mapped.status === "REFUNDED" && current.status !== "SUCCEEDED") {
      teamByTeamId.set(payment.teamId, mapped);
    }
  }
  const sources: RegistrationPaymentSource[] = registrations.map((row) => ({
    registrationId: row.id,
    playerId: row.playerProfile.id,
    schoolId: row.team.schoolId,
    schoolName: row.team.school.name,
    firstName: row.playerProfile.firstName,
    lastName: row.playerProfile.lastName,
    email: row.playerProfile.user.email,
    taxCode: row.playerProfile.fiscalCode,
    category: row.category,
    registrationUpdatedAt: row.updatedAt,
    listedFee: listedFeeFromSource({
      category: row.category,
      teamPlayerFeeCents: row.team.playerFeeCents,
      teamStaffFeeCents: row.team.staffFeeCents,
      editionPlayerFee: row.team.edition.playerFeeAmount,
      editionStaffFee: row.team.edition.staffFeeAmount,
    }),
    personPayments: row.payments.map(toPersonPayment),
    teamPayment: teamByTeamId.get(row.team.id) ?? null,
  }));
  return sortPaymentRows(sources.flatMap(paymentRowsForRegistration));
}

export async function listPaymentsForAi(input: {
  from?: string;
  to?: string;
  updatedSince?: string;
  schoolId?: string;
  stato?: PaymentSheetStatus;
  metodo?: PaymentSheetMethod;
  ruolo?: PaymentSheetRole;
  edizione?: string;
  cursor?: string;
  limit?: number;
  trace?: RequestTrace;
}) {
  const editions = await resolveEditionIds(input.edizione);
  if (!editions.ok) return { ok: false as const, reason: editions.reason };
  if (input.cursor && !decodeOpsCursor(input.cursor, 1)) {
    return { ok: false as const, reason: "invalid_cursor" as const };
  }
  const updatedSince = input.updatedSince ? new Date(input.updatedSince) : undefined;
  if (input.updatedSince && (!updatedSince || Number.isNaN(updatedSince.getTime()))) {
    return { ok: false as const, reason: "invalid_cursor" as const };
  }
  const rows = filterPaymentRows(await loadPaymentSources(editions.ids), {
    schoolId: input.schoolId,
    stato: input.stato,
    metodo: input.metodo,
    ruolo: input.ruolo,
    from: input.from,
    to: input.to,
    updatedSince,
  });
  const cursor = input.cursor ? decodeOpsCursor(input.cursor, 1)?.[0] : null;
  const start = cursor ? rows.findIndex((row) => row.payment_id === cursor) + 1 : 0;
  const take = clampOpsListLimit(input.limit);
  const page = start < 0 ? [] : rows.slice(start, start + take);
  const next = start >= 0 ? rows[start + take] : undefined;
  await recordAiAction({
    toolName: "list_payments",
    isRead: true,
    outcome: "ok",
    entityType: "Payment",
    entityId: page[0]?.payment_id ?? "queue",
    schoolId: input.schoolId ?? null,
    editionId: input.edizione ?? null,
    metadata: { count: page.length },
    trace: input.trace,
  });
  return { ok: true as const, payments: page, next_cursor: next ? encodeOpsCursor([next.payment_id]) : null };
}

export async function getPaymentForAi(input: { paymentId: string; trace?: RequestTrace }) {
  const parsed = parsePaymentId(input.paymentId);
  if (!parsed) return { ok: false as const, reason: "not_found" as const };
  const editions = await resolveEditionIds();
  if (!editions.ok) return { ok: false as const, reason: editions.reason };
  const rows = await loadPaymentSources(editions.ids);
  const row = rows.find((item) => item.payment_id === input.paymentId);
  if (!row) return { ok: false as const, reason: "not_found" as const };
  await recordAiAction({
    toolName: "get_payment",
    isRead: true,
    outcome: "ok",
    entityType: "Payment",
    entityId: row.payment_id,
    schoolId: row.school_id,
    trace: input.trace,
  });
  return { ok: true as const, payment: row };
}

export async function getPaymentsSummaryForAi(input: {
  from?: string;
  to?: string;
  edizione?: string;
  trace?: RequestTrace;
}) {
  const editions = await resolveEditionIds(input.edizione);
  if (!editions.ok) return { ok: false as const, reason: editions.reason };
  const rows = filterPaymentRows(await loadPaymentSources(editions.ids), {
    from: input.from,
    to: input.to,
  });
  const summary = summarizePaymentRows(rows);
  await recordAiAction({
    toolName: "get_payments_summary",
    isRead: true,
    outcome: "ok",
    entityType: "Payment",
    entityId: "summary",
    editionId: input.edizione ?? null,
    metadata: { righe: summary.righe, totale: summary.totale },
    trace: input.trace,
  });
  return { ok: true as const, summary };
}
