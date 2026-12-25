import { Prisma } from "@generated/client";
import type { Prisma as PrismaTypes } from "@generated/client";
import { billingFill, type BillingSnapshot } from "@/features/payments/domain/billing";
import { centsToDecimalString, decimalToCents } from "@/features/payments/domain/fees";
import { webhookApplyDecision } from "@/features/payments/domain/integrity";
import { paymentProviderName } from "@/shared/config/drivers";
import { paymentScopeViolation } from "@/shared/domain/hierarchy";
import { prisma } from "@/shared/lib/prisma";

type PaymentWriter = PrismaTypes.TransactionClient | typeof prisma;

async function readPaymentScope(
  db: PaymentWriter,
  input: { editionId: string; registrationId?: string; teamId?: string },
) {
  const team = input.teamId
    ? await db.team.findUnique({ where: { id: input.teamId }, select: { editionId: true } })
    : null;
  const registration = input.registrationId
    ? await db.registration.findUnique({
        where: { id: input.registrationId },
        select: { editionId: true, teamId: true },
      })
    : null;

  return paymentScopeViolation({
    editionId: input.editionId,
    teamId: input.teamId,
    teamEditionId: team?.editionId,
    registrationId: input.registrationId,
    registrationEditionId: registration?.editionId,
    registrationTeamId: registration?.teamId,
  });
}

export async function createPendingPayment(input: {
  editionId: string;
  amountCents: number;
  currency: string;
  registrationId?: string;
  teamId?: string;
  payerUserId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const violation = await readPaymentScope(tx, input);
    if (violation) {
      throw new Error("PAYMENT_SCOPE_MISMATCH");
    }
    return tx.payment.create({
      data: {
        editionId: input.editionId,
        registrationId: input.registrationId,
        teamId: input.teamId,
        payerUserId: input.payerUserId,
        amount: new Prisma.Decimal(centsToDecimalString(input.amountCents)),
        currency: input.currency,
        status: "PENDING",
        provider: paymentProviderName(),
      },
    });
  });
}

export async function claimCheckoutPayment(input: {
  editionId: string;
  amountCents: number;
  currency: string;
  payerUserId: string;
  registrationId?: string;
  teamId?: string;
}) {
  const where = input.registrationId
    ? { registrationId: input.registrationId }
    : { teamId: input.teamId, registrationId: null };
  const individualWhere = { ...where, batchId: null };

  return prisma.$transaction(async (tx) => {
    let teamId = input.teamId;
    if (!teamId && input.registrationId) {
      const registration = await tx.registration.findUnique({
        where: { id: input.registrationId },
        select: { teamId: true },
      });
      teamId = registration?.teamId;
    }
    if (teamId) {
      await tx.$queryRaw`SELECT id FROM "Team" WHERE id = ${teamId} FOR UPDATE`;
    }
    const violation = await readPaymentScope(tx, input);
    if (violation) {
      return { ok: false as const, reason: "scope" as const, payment: null };
    }
    const succeeded = await tx.payment.findFirst({
      where: { ...where, status: "SUCCEEDED" },
    });
    if (succeeded) {
      return { ok: false as const, reason: "covered" as const, payment: succeeded };
    }
    if (input.registrationId) {
      const batchPending = await tx.payment.findFirst({
        where: {
          registrationId: input.registrationId,
          status: "PENDING",
          batchId: { not: null },
          batch: { status: "OPEN" },
        },
        select: { id: true },
      });
      if (batchPending) {
        return { ok: false as const, reason: "batch_open" as const, payment: null };
      }
    }
    const pending = await tx.payment.findFirst({
      where: { ...individualWhere, status: "PENDING" },
      orderBy: { createdAt: "desc" },
    });
    if (pending) {
      if (decimalToCents(pending.amount) === input.amountCents) {
        return { ok: true as const, reused: true, payment: pending };
      }
      await tx.payment.updateMany({
        where: { ...individualWhere, status: "PENDING" },
        data: { amount: new Prisma.Decimal(centsToDecimalString(input.amountCents)) },
      });
      const latest = await tx.payment.findFirst({
        where: { ...individualWhere, status: "PENDING" },
        orderBy: { createdAt: "desc" },
      });
      if (latest) {
        return { ok: true as const, reused: true, payment: latest };
      }
      const covered = await tx.payment.findFirst({
        where: { ...where, status: "SUCCEEDED" },
      });
      if (covered) {
        return { ok: false as const, reason: "covered" as const, payment: covered };
      }
    }
    const payment = await tx.payment.create({
      data: {
        editionId: input.editionId,
        registrationId: input.registrationId,
        teamId: input.teamId,
        payerUserId: input.payerUserId,
        amount: new Prisma.Decimal(centsToDecimalString(input.amountCents)),
        currency: input.currency,
        status: "PENDING",
        provider: paymentProviderName(),
      },
    });
    return { ok: true as const, reused: false, payment };
  });
}

export async function getPaymentById(id: string) {
  return prisma.payment.findUnique({
    where: { id },
    select: {
      id: true,
      payerUserId: true,
      registrationId: true,
      teamId: true,
      batchId: true,
      status: true,
      providerPaymentId: true,
      registration: {
        select: {
          teamId: true,
          playerProfile: { select: { userId: true } },
        },
      },
    },
  });
}

export async function rememberStripeCustomer(userId: string, stripeCustomerId: string | null | undefined) {
  if (!stripeCustomerId) return;
  await prisma.user.updateMany({
    where: { id: userId, stripeCustomerId: null },
    data: { stripeCustomerId },
  });
}

function shouldAdoptProviderPaymentId(
  current: { providerPaymentId: string | null; providerSessionId: string | null } | null,
  incoming: string,
) {
  if (!current || !incoming || current.providerPaymentId === incoming) return false;
  return (
    current.providerPaymentId == null ||
    (current.providerSessionId != null && current.providerPaymentId === current.providerSessionId)
  );
}

export async function applyProviderResult(input: {
  paymentId: string;
  providerPaymentId: string;
  status: "PENDING" | "SUCCEEDED" | "FAILED" | "REFUNDED";
  receiptUrl?: string | null;
  billing?: BillingSnapshot | null;
}) {
  return prisma.$transaction(async (tx) => {
    const current = await tx.payment.findUnique({ where: { id: input.paymentId } });
    const other = await tx.payment.findFirst({
      where: {
        providerPaymentId: input.providerPaymentId,
        status: "SUCCEEDED",
        NOT: { id: input.paymentId },
      },
      select: { id: true },
    });
    const decision = webhookApplyDecision({
      current: current ? { id: current.id, status: current.status } : null,
      incomingStatus: input.status,
      otherSucceededWithSameProviderId: Boolean(other),
    });
    if (decision === "duplicate") return { ok: false as const, reason: "duplicate" as const };
    if (decision === "not_found" || decision === "conflict") {
      return { ok: false as const, reason: "conflict" as const };
    }

    const patch = billingFill(current, input.billing);
    if (decision === "idempotent") {
      const data = {
        ...patch,
        ...(shouldAdoptProviderPaymentId(current, input.providerPaymentId)
          ? { providerPaymentId: input.providerPaymentId }
          : {}),
      };
      if (Object.keys(data).length > 0) {
        await tx.payment.update({ where: { id: input.paymentId }, data });
      }
      return { ok: true as const, idempotent: true };
    }

    const updated = await tx.payment.updateMany({
      where: {
        id: input.paymentId,
        status: input.status === "REFUNDED" ? "SUCCEEDED" : { in: ["PENDING", "FAILED"] },
      },
      data: {
        status: input.status,
        providerPaymentId: input.providerPaymentId,
        ...(input.status === "SUCCEEDED" ? { paidAt: new Date() } : {}),
        ...(input.status === "FAILED" ? { paidAt: null } : {}),
        receiptUrl: input.receiptUrl ?? null,
        ...patch,
      },
    });
    if (updated.count === 0) {
      const latest = await tx.payment.findUnique({ where: { id: input.paymentId } });
      if (latest?.status === input.status) {
        const latePatch = {
          ...billingFill(latest, input.billing),
          ...(shouldAdoptProviderPaymentId(latest, input.providerPaymentId)
            ? { providerPaymentId: input.providerPaymentId }
            : {}),
        };
        if (Object.keys(latePatch).length > 0) {
          await tx.payment.update({ where: { id: input.paymentId }, data: latePatch });
        }
        return { ok: true as const, idempotent: true };
      }
      return { ok: false as const, reason: "conflict" as const };
    }
    return { ok: true as const, idempotent: false };
  });
}
