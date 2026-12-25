import { createNotification, hasNotification } from "@/features/notifications/data/notifications";
import { refreshProjectedRegistrationStatus } from "@/features/registrations/data/workspace";
import { appOrigin } from "@/shared/config/app";
import { it } from "@/shared/i18n/it";
import { formatEuro } from "@/features/payments/domain/fees";

export async function notifyCoveredUsers(input: {
  userIds: readonly string[];
  paymentId?: string;
  batchId?: string;
  fromRepresentative?: boolean;
}) {
  const key = input.batchId ? "batchId" : "paymentId";
  const value = input.batchId ?? input.paymentId;
  if (!value) return;
  for (const userId of input.userIds) {
    if (await hasNotification({ userId, type: "PAYMENT_SUCCEEDED", key, value })) continue;
    await createNotification({
      userId,
      type: "PAYMENT_SUCCEEDED",
      title: it.notificationPaymentSucceededTitle,
      body: input.fromRepresentative ? it.notificationPaymentCoveredByRep : it.notificationPaymentSucceededBody,
      metadata: { [key]: value },
    });
  }
}

export async function notifyTeamBatchSucceeded(input: {
  payerUserId: string | null;
  batchId: string;
  teamName: string;
  people: number;
  amountCents: number;
}) {
  if (!input.payerUserId) return;
  if (
    await hasNotification({
      userId: input.payerUserId,
      type: "TEAM_PAYMENT_BATCH_SUCCEEDED",
      key: "batchId",
      value: input.batchId,
    })
  ) {
    return;
  }
  const paymentsUrl = `${appOrigin()}/squadra/pagamenti`;
  await createNotification({
    userId: input.payerUserId,
    type: "TEAM_PAYMENT_BATCH_SUCCEEDED",
    title: it.notificationTeamBatchSucceededTitle,
    body: it.notificationTeamBatchSucceededBody
      .replace("{count}", String(input.people))
      .replace("{total}", formatEuro(input.amountCents))
      .replace("{team}", input.teamName),
    metadata: { batchId: input.batchId },
    emailVariables: {
      teamName: input.teamName,
      summary: it.notificationTeamBatchSucceededSummary
        .replace("{count}", String(input.people))
        .replace("{total}", formatEuro(input.amountCents)),
      areaUrl: paymentsUrl,
      link: paymentsUrl,
    },
  });
}

export async function refreshAndNotifyCovered(input: {
  userIds: readonly string[];
  paymentId?: string;
  batchId?: string;
  fromRepresentative?: boolean;
}) {
  if (input.userIds.length > 0) {
    await refreshProjectedRegistrationStatus(input.userIds);
  }
  await notifyCoveredUsers(input);
}
