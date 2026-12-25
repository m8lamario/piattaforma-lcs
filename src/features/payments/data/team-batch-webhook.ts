import { applyTeamBatchWebhookResult, findTeamPaymentBatchForEvent } from "@/features/payments/data/team-batch";
import { notifyTeamBatchSucceeded, refreshAndNotifyCovered } from "@/features/payments/data/notify";
import { decimalToCents } from "@/features/payments/domain/fees";
import { refreshProjectedRegistrationStatus } from "@/features/registrations/data/workspace";
import type { PaymentWebhookEvent } from "@/shared/adapters/types";
import { prisma } from "@/shared/lib/prisma";
import { writeAuditLog } from "@/shared/lib/audit";

export async function handleTeamBatchWebhook(event: PaymentWebhookEvent) {
  const batch = await findTeamPaymentBatchForEvent({
    batchId: event.batchId,
    provider: event.provider,
    providerPaymentId: event.providerPaymentId,
    providerSessionId: event.providerSessionId,
  });
  if (!batch) return null;

  if (event.status === "PENDING") {
    return { handled: true as const, ignored: true as const };
  }
  if (event.status !== "SUCCEEDED" && event.status !== "FAILED" && event.status !== "REFUNDED" && event.status !== "EXPIRED") {
    return { handled: true as const, ignored: true as const };
  }

  const applied = await applyTeamBatchWebhookResult({
    batchId: batch.id,
    providerPaymentId: event.providerPaymentId,
    providerSessionId: event.providerSessionId,
    status: event.status,
    billing: event.billing,
    amountCents: event.amountCents,
    currency: event.currency,
  });
  if (!applied.ok) {
    return { handled: true as const, applied };
  }

  if (event.status === "SUCCEEDED") {
    const team = await prisma.team.findUnique({ where: { id: batch.teamId }, select: { name: true } });
    await refreshAndNotifyCovered({
      userIds: applied.userIds,
      batchId: batch.id,
      fromRepresentative: true,
    });
    await notifyTeamBatchSucceeded({
      payerUserId: applied.payerUserId,
      batchId: batch.id,
      teamName: team?.name ?? "",
      people: applied.userIds.length,
      amountCents: decimalToCents(batch.amount) ?? 0,
    });
  }
  if (event.status === "REFUNDED") {
    if (applied.userIds.length > 0) await refreshProjectedRegistrationStatus(applied.userIds);
  }

  await writeAuditLog({
    action: "PAYMENT_WEBHOOK",
    entityType: "TeamPaymentBatch",
    entityId: batch.id,
    metadata: {
      type: event.type,
      status: event.status,
      idempotent: applied.idempotent,
      childConflicts: applied.childConflicts.length,
    },
  });
  return { handled: true as const, applied };
}
