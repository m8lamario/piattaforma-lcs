import { NextResponse } from "next/server";
import { paymentAdapter } from "@/shared/adapters";
import { InvalidWebhookSignatureError } from "@/shared/adapters/live/stripe";
import { applyProviderResult, getPaymentById } from "@/features/payments/data/payments";
import { finalizeIndividualPaymentSuccess } from "@/features/payments/data/complete";
import { handleTeamBatchWebhook } from "@/features/payments/data/team-batch-webhook";
import { refreshProjectedRegistrationStatus } from "@/features/registrations/data/workspace";
import { prisma } from "@/shared/lib/prisma";
import { writeAuditLog } from "@/shared/lib/audit";
import { ERROR_CATALOG } from "@/shared/errors";

export async function POST(request: Request) {
  const rawBody = await request.text();
  let event;
  try {
    event = await paymentAdapter.parseWebhook({
      headers: request.headers,
      rawBody,
    });
  } catch (error) {
    if (error instanceof InvalidWebhookSignatureError) {
      return NextResponse.json({ ok: false, code: "PAYMENT_WEBHOOK_INVALID" }, { status: ERROR_CATALOG.PAYMENT_WEBHOOK_INVALID.httpStatus });
    }
    return NextResponse.json({ ok: false, code: "PAYMENT_WEBHOOK_INVALID" }, { status: ERROR_CATALOG.PAYMENT_WEBHOOK_INVALID.httpStatus });
  }

  if (event.providerPaymentId === "stub") {
    return NextResponse.json({ ok: true, ignored: true });
  }

  const batchResult = await handleTeamBatchWebhook(event);
  if (batchResult?.handled) {
    if ("ignored" in batchResult && batchResult.ignored) {
      return NextResponse.json({ ok: true, ignored: true });
    }
    if ("applied" in batchResult && batchResult.applied && !batchResult.applied.ok) {
      const code = batchResult.applied.reason === "duplicate" ? "PAYMENT_WEBHOOK_DUPLICATE" : "PAYMENT_WEBHOOK_CONFLICT";
      return NextResponse.json({ ok: false, code }, { status: ERROR_CATALOG[code].httpStatus });
    }
    const idempotent = "applied" in batchResult && batchResult.applied && batchResult.applied.ok ? batchResult.applied.idempotent : false;
    return NextResponse.json({ ok: true, idempotent });
  }

  if (event.status === "PENDING") {
    return NextResponse.json({ ok: true, ignored: true });
  }

  const providerRefs = [
    event.providerPaymentId,
    ...(event.providerSessionId ? [event.providerSessionId] : []),
  ].filter((value, index, rows) => Boolean(value) && rows.indexOf(value) === index);
  const foundId =
    (event.paymentId ? await getPaymentById(event.paymentId) : null)?.id ??
    (
      await prisma.payment.findFirst({
        where: {
          provider: event.provider,
          batchId: null,
          OR: [{ providerPaymentId: { in: providerRefs } }, { providerSessionId: { in: providerRefs } }],
        },
        select: { id: true },
      })
    )?.id;
  const payment = foundId ? await getPaymentById(foundId) : null;
  if (!payment) {
    return NextResponse.json({ ok: false, code: "PAYMENT_WEBHOOK_UNKNOWN" }, { status: ERROR_CATALOG.PAYMENT_WEBHOOK_UNKNOWN.httpStatus });
  }

  if (event.status === "EXPIRED") {
    return NextResponse.json({ ok: true, ignored: true });
  }

  const applied = await applyProviderResult({
    paymentId: payment.id,
    providerPaymentId: event.providerPaymentId,
    status: event.status,
    billing: event.billing,
  });
  if (!applied.ok) {
    const code = applied.reason === "duplicate" ? "PAYMENT_WEBHOOK_DUPLICATE" : "PAYMENT_WEBHOOK_CONFLICT";
    return NextResponse.json({ ok: false, code }, { status: ERROR_CATALOG[code].httpStatus });
  }
  if (event.status === "SUCCEEDED") {
    await finalizeIndividualPaymentSuccess(payment.id);
  } else if (event.status === "REFUNDED") {
    const userId = payment.registration?.playerProfile?.userId;
    if (userId) await refreshProjectedRegistrationStatus([userId]);
    else if (payment.teamId && !payment.registrationId) {
      const members = await prisma.registration.findMany({
        where: { teamId: payment.teamId },
        select: { playerProfile: { select: { userId: true } } },
      });
      await refreshProjectedRegistrationStatus([...new Set(members.map((row) => row.playerProfile.userId))]);
    }
  }
  await writeAuditLog({
    action: "PAYMENT_WEBHOOK",
    entityType: "Payment",
    entityId: payment.id,
    metadata: { type: event.type, status: event.status, idempotent: applied.idempotent },
  });
  return NextResponse.json({ ok: true, idempotent: applied.idempotent });
}
