import { Prisma } from "@generated/client";
import { paymentAdapter } from "@/shared/adapters";
import { applyProviderResult } from "@/features/payments/data/payments";
import { isActiveForBankTransfer } from "@/features/payments/domain/bank-transfer";
import { billingFill, type BillingSnapshot } from "@/features/payments/domain/billing";
import { centsToDecimalString, decimalToCents, resolveParticipantFee } from "@/features/payments/domain/fees";
import {
  currenciesMatch,
  evaluateTeamBatchPerson,
  sameRegistrationSet,
  summarizeTeamBatch,
  teamBatchAvailable,
  teamBatchExpiresAt,
  type TeamBatchPersonView,
} from "@/features/payments/domain/team-batch";
import { webhookBatchApplyDecision, type TeamBatchWebhookStatus } from "@/features/payments/domain/integrity";
import { paymentProviderName } from "@/shared/config/drivers";
import { prisma } from "@/shared/lib/prisma";

type Db = Prisma.TransactionClient | typeof prisma;

const OPEN = "OPEN" as const;

async function lockTeam(tx: Prisma.TransactionClient, teamId: string) {
  await tx.$queryRaw`SELECT id FROM "Team" WHERE id = ${teamId} FOR UPDATE`;
}

const teamSelect = {
  id: true,
  name: true,
  editionId: true,
  representativeUserId: true,
  playerFeeCents: true,
  staffFeeCents: true,
  teamFeeCents: true,
  school: { select: { name: true, city: true } },
  edition: {
    select: {
      id: true,
      name: true,
      paymentMode: true,
      currency: true,
      isActive: true,
      registrationOpensAt: true,
      registrationClosesAt: true,
      playerFeeAmount: true,
      staffFeeAmount: true,
      teamFeeAmount: true,
      competition: { select: { id: true, name: true } },
    },
  },
  payments: {
    where: { registrationId: null, status: "SUCCEEDED" as const },
    select: { id: true },
    take: 1,
  },
  registrations: {
    select: {
      id: true,
      status: true,
      category: true,
      playerProfile: { select: { userId: true, firstName: true, lastName: true } },
      payments: {
        where: { status: { in: ["SUCCEEDED", "PENDING"] } },
        select: { id: true, status: true, batchId: true, providerSessionId: true, provider: true, amount: true },
        orderBy: { createdAt: "desc" as const },
      },
    },
  },
} satisfies Prisma.TeamSelect;

async function loadTeam(db: Db, teamId: string) {
  return db.team.findUnique({ where: { id: teamId }, select: teamSelect });
}

type LoadedTeam = NonNullable<Awaited<ReturnType<typeof loadTeam>>>;

function teamSucceeded(team: LoadedTeam) {
  return team.payments.length > 0;
}

function peopleFromTeam(team: LoadedTeam, openBatchRegistrationIds: Set<string>): TeamBatchPersonView[] {
  return team.registrations.map((registration) =>
    evaluateTeamBatchPerson(
      {
        registrationId: registration.id,
        userId: registration.playerProfile.userId,
        category: registration.category,
        firstName: registration.playerProfile.firstName,
        lastName: registration.playerProfile.lastName,
        status: registration.status,
        playerSucceeded: registration.payments.some((payment) => payment.status === "SUCCEEDED"),
        inOpenBatch: registration.payments.some(
          (payment) => payment.status === "PENDING" && payment.batchId && openBatchRegistrationIds.has(registration.id),
        ),
        fee: resolveParticipantFee({
          category: registration.category,
          paymentMode: team.edition.paymentMode,
          teamPlayerFeeCents: team.playerFeeCents,
          teamStaffFeeCents: team.staffFeeCents,
          editionPlayerFee: team.edition.playerFeeAmount,
          editionStaffFee: team.edition.staffFeeAmount,
        }),
      },
      { paymentMode: team.edition.paymentMode, teamSucceeded: teamSucceeded(team) },
    ),
  );
}

function individualPendingToExpire(team: LoadedTeam, registrationIds: Set<string>) {
  const rows: { paymentId: string; providerSessionId: string }[] = [];
  for (const registration of team.registrations) {
    if (!registrationIds.has(registration.id)) continue;
    for (const payment of registration.payments) {
      if (payment.status !== "PENDING" || payment.batchId || !payment.providerSessionId) continue;
      rows.push({ paymentId: payment.id, providerSessionId: payment.providerSessionId });
    }
  }
  return rows;
}

export async function lazyExpireOpenTeamPaymentBatch(teamId: string) {
  const open = await prisma.teamPaymentBatch.findFirst({
    where: { teamId, status: OPEN },
    select: {
      id: true,
      expiresAt: true,
      providerSessionId: true,
      providerPaymentId: true,
    },
  });
  if (!open) return { expired: false as const, completed: false as const, batchId: null };
  if (open.expiresAt.getTime() > Date.now()) {
    return { expired: false as const, completed: false as const, batchId: open.id };
  }
  let completed = false;
  if (open.providerSessionId) {
    const outcome = await paymentAdapter.expireCheckout(open.providerSessionId);
    if (outcome.status === "completed") completed = true;
  }
  if (completed) {
    return { expired: false as const, completed: true as const, batchId: open.id };
  }
  await closeOpenTeamPaymentBatch({ batchId: open.id, teamId, status: "EXPIRED" });
  return { expired: true as const, completed: false as const, batchId: open.id };
}

export async function closeOpenTeamPaymentBatch(input: {
  batchId: string;
  teamId: string;
  status: "EXPIRED" | "CANCELLED" | "FAILED";
  failureCode?: string | null;
}) {
  return prisma.$transaction(async (tx) => {
    await lockTeam(tx, input.teamId);
    const current = await tx.teamPaymentBatch.findUnique({
      where: { id: input.batchId },
      select: { id: true, status: true, teamId: true },
    });
    if (!current || current.teamId !== input.teamId || current.status !== OPEN) {
      return { ok: false as const, reason: "conflict" as const };
    }
    await tx.teamPaymentBatch.update({
      where: { id: input.batchId },
      data: {
        status: input.status,
        checkoutUrl: null,
        failureCode: input.failureCode ?? input.status,
        cancelledAt: input.status === "CANCELLED" ? new Date() : undefined,
      },
    });
    await tx.payment.updateMany({
      where: { batchId: input.batchId, status: "PENDING" },
      data: { status: "FAILED", paidAt: null, failureCode: input.failureCode ?? input.status },
    });
    return { ok: true as const };
  });
}

export async function loadTeamBatchCheckout(teamId: string) {
  const [team, openBatch, history] = await Promise.all([
    loadTeam(prisma, teamId),
    prisma.teamPaymentBatch.findFirst({
      where: { teamId, status: OPEN },
      select: {
        id: true,
        status: true,
        amount: true,
        currency: true,
        checkoutUrl: true,
        expiresAt: true,
        createdAt: true,
        payments: { select: { registrationId: true, status: true } },
      },
    }),
    prisma.teamPaymentBatch.findMany({
      where: { teamId },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: {
        id: true,
        status: true,
        amount: true,
        currency: true,
        expiresAt: true,
        paidAt: true,
        cancelledAt: true,
        checkoutUrl: true,
        createdAt: true,
        payments: {
          select: {
            id: true,
            status: true,
            registrationId: true,
            amount: true,
            registration: {
              select: {
                category: true,
                playerProfile: { select: { firstName: true, lastName: true } },
              },
            },
          },
        },
      },
    }),
  ]);
  if (!team) return null;
  const openIds = new Set(
    openBatch?.payments.filter((row) => row.registrationId).map((row) => row.registrationId as string) ?? [],
  );
  const people = peopleFromTeam(team, openIds);
  return {
    team: {
      id: team.id,
      name: team.name,
      editionId: team.editionId,
      representativeUserId: team.representativeUserId,
      schoolName: team.school.name,
      schoolCity: team.school.city,
      edition: team.edition,
      teamSucceeded: teamSucceeded(team),
    },
    people,
    summary: summarizeTeamBatch(people),
    openBatch,
    history,
  };
}

export async function prepareTeamBatchStart(input: { teamId: string; registrationIds: readonly string[] }) {
  const uniqueIds = [...new Set(input.registrationIds)];
  return prisma.$transaction(async (tx) => {
    await lockTeam(tx, input.teamId);
    const team = await loadTeam(tx, input.teamId);
    if (!team) return { ok: false as const, reason: "missing" as const };
    if (!teamBatchAvailable(team.edition.paymentMode)) {
      return { ok: false as const, reason: "unavailable" as const };
    }
    if (team.edition.paymentMode === "BOTH" && teamSucceeded(team)) {
      return { ok: false as const, reason: "covered" as const };
    }
    const open = await tx.teamPaymentBatch.findFirst({
      where: { teamId: input.teamId, status: OPEN },
      select: {
        id: true,
        checkoutUrl: true,
        expiresAt: true,
        payments: { select: { registrationId: true } },
      },
    });
    if (open && open.expiresAt.getTime() > Date.now()) {
      const openIds = open.payments.map((row) => row.registrationId).filter((id): id is string => Boolean(id));
      if (sameRegistrationSet(openIds, uniqueIds) && open.checkoutUrl) {
        return { ok: false as const, reason: "resume" as const, checkoutUrl: open.checkoutUrl, batchId: open.id };
      }
      return { ok: false as const, reason: "open" as const, batchId: open.id };
    }
    const known = new Set(team.registrations.map((row) => row.id));
    if (uniqueIds.some((id) => !known.has(id))) {
      return { ok: false as const, reason: "scope" as const };
    }
    const people = peopleFromTeam(team, new Set());
    const byId = new Map(people.map((person) => [person.registrationId, person]));
    const selected = uniqueIds.map((id) => byId.get(id)).filter((row): row is TeamBatchPersonView => Boolean(row));
    const payable = selected.filter((row) => row.payable);
    if (payable.length === 0) return { ok: false as const, reason: "empty" as const };
    return {
      ok: true as const,
      toExpire: individualPendingToExpire(team, new Set(payable.map((row) => row.registrationId))),
      payableIds: payable.map((row) => row.registrationId),
    };
  });
}

export async function expireIndividualCheckouts(
  sessions: readonly { paymentId: string; providerSessionId: string }[],
) {
  const completed: string[] = [];
  for (const row of sessions) {
    const outcome = await paymentAdapter.expireCheckout(row.providerSessionId);
    if (outcome.status === "completed") completed.push(row.paymentId);
  }
  return completed;
}

export async function applyCompletedIndividualCheckout(paymentId: string) {
  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
    select: { id: true, providerPaymentId: true, providerSessionId: true, batchId: true },
  });
  if (!payment || payment.batchId) return { ok: false as const };
  const providerPaymentId = payment.providerPaymentId ?? payment.providerSessionId;
  if (!providerPaymentId) return { ok: false as const };
  return applyProviderResult({
    paymentId: payment.id,
    providerPaymentId,
    status: "SUCCEEDED",
  });
}

export async function createTeamPaymentBatch(input: {
  teamId: string;
  payerUserId: string;
  registrationIds: readonly string[];
}) {
  const uniqueIds = [...new Set(input.registrationIds)];
  return prisma.$transaction(async (tx) => {
    await lockTeam(tx, input.teamId);
    const team = await loadTeam(tx, input.teamId);
    if (!team) return { ok: false as const, reason: "missing" as const };
    if (!teamBatchAvailable(team.edition.paymentMode)) {
      return { ok: false as const, reason: "unavailable" as const };
    }
    if (team.edition.paymentMode === "BOTH" && teamSucceeded(team)) {
      return { ok: false as const, reason: "covered" as const };
    }
    const open = await tx.teamPaymentBatch.findFirst({
      where: { teamId: input.teamId, status: OPEN },
      select: { id: true },
    });
    if (open) return { ok: false as const, reason: "open" as const, batchId: open.id };
    const known = new Set(team.registrations.map((row) => row.id));
    if (uniqueIds.some((id) => !known.has(id))) {
      return { ok: false as const, reason: "scope" as const };
    }
    const people = peopleFromTeam(team, new Set());
    const byId = new Map(people.map((person) => [person.registrationId, person]));
    const payable = uniqueIds
      .map((id) => byId.get(id))
      .filter((row): row is TeamBatchPersonView => Boolean(row && row.payable));
    if (payable.length === 0) return { ok: false as const, reason: "empty" as const };

    const amountCents = payable.reduce((sum, person) => sum + person.cents, 0);
    const expiresAt = teamBatchExpiresAt();
    const batch = await tx.teamPaymentBatch.create({
      data: {
        editionId: team.editionId,
        teamId: team.id,
        payerUserId: input.payerUserId,
        amount: new Prisma.Decimal(centsToDecimalString(amountCents)),
        currency: team.edition.currency,
        status: OPEN,
        provider: paymentProviderName(),
        expiresAt,
      },
    });
    await tx.payment.createMany({
      data: payable.map((person) => ({
        editionId: team.editionId,
        teamId: team.id,
        registrationId: person.registrationId,
        payerUserId: input.payerUserId,
        amount: new Prisma.Decimal(centsToDecimalString(person.cents)),
        currency: team.edition.currency,
        status: "PENDING" as const,
        provider: paymentProviderName(),
        batchId: batch.id,
      })),
    });
    return {
      ok: true as const,
      batch: {
        id: batch.id,
        amountCents,
        currency: team.edition.currency,
        expiresAt,
        people: payable.length,
        players: payable.filter((row) => row.category === "PLAYER").length,
        staff: payable.filter((row) => row.category === "STAFF").length,
      },
    };
  });
}

export async function saveTeamPaymentBatchCheckout(input: {
  batchId: string;
  providerSessionId: string;
  providerPaymentId?: string | null;
  checkoutUrl: string;
}) {
  await prisma.teamPaymentBatch.update({
    where: { id: input.batchId },
    data: {
      providerSessionId: input.providerSessionId,
      providerPaymentId: input.providerPaymentId ?? undefined,
      checkoutUrl: input.checkoutUrl,
    },
  });
}

export async function abortTeamPaymentBatch(input: { batchId: string; teamId: string }) {
  return closeOpenTeamPaymentBatch({
    batchId: input.batchId,
    teamId: input.teamId,
    status: "CANCELLED",
    failureCode: "CHECKOUT_CREATE_FAILED",
  });
}

export async function getOpenTeamPaymentBatch(teamId: string) {
  return prisma.teamPaymentBatch.findFirst({
    where: { teamId, status: OPEN },
    select: {
      id: true,
      checkoutUrl: true,
      expiresAt: true,
      providerSessionId: true,
      payments: { select: { registrationId: true } },
    },
  });
}

export async function getTeamPaymentBatchById(batchId: string) {
  return prisma.teamPaymentBatch.findUnique({
    where: { id: batchId },
    select: {
      id: true,
      teamId: true,
      editionId: true,
      payerUserId: true,
      amount: true,
      currency: true,
      status: true,
      provider: true,
      providerSessionId: true,
      providerPaymentId: true,
      checkoutUrl: true,
      expiresAt: true,
      paidAt: true,
      billingName: true,
      billingEmail: true,
      billingLine1: true,
      billingLine2: true,
      billingPostalCode: true,
      billingCity: true,
      billingState: true,
      billingCountry: true,
      payments: {
        select: {
          id: true,
          status: true,
          registrationId: true,
          registration: { select: { playerProfile: { select: { userId: true } } } },
        },
      },
    },
  });
}

export async function findTeamPaymentBatchForEvent(input: {
  batchId?: string;
  provider: string;
  providerPaymentId: string;
  providerSessionId?: string;
}) {
  if (input.batchId) {
    const byId = await getTeamPaymentBatchById(input.batchId);
    if (byId) return byId;
  }
  if (input.providerSessionId) {
    const bySession = await prisma.teamPaymentBatch.findUnique({
      where: { providerSessionId: input.providerSessionId },
    });
    if (bySession) return getTeamPaymentBatchById(bySession.id);
  }
  const byPayment = await prisma.teamPaymentBatch.findFirst({
    where: {
      provider: input.provider,
      OR: [{ providerPaymentId: input.providerPaymentId }, { providerSessionId: input.providerPaymentId }],
    },
    select: { id: true },
  });
  if (byPayment) return getTeamPaymentBatchById(byPayment.id);
  return null;
}

export async function registrationHasOpenTeamBatch(registrationId: string) {
  const pending = await prisma.payment.findFirst({
    where: {
      registrationId,
      status: "PENDING",
      batchId: { not: null },
      batch: { status: OPEN },
    },
    select: { id: true, batchId: true },
  });
  return pending;
}

export function isActiveBatchMember(status: string) {
  return isActiveForBankTransfer(status);
}

export type ApplyTeamBatchResult =
  | {
      ok: true;
      idempotent: boolean;
      userIds: string[];
      payerUserId: string | null;
      childConflicts: string[];
    }
  | { ok: false; reason: "conflict" | "duplicate" | "not_found" };

export async function applyTeamBatchWebhookResult(input: {
  batchId: string;
  providerPaymentId: string;
  providerSessionId?: string;
  status: TeamBatchWebhookStatus;
  billing?: BillingSnapshot | null;
  amountCents?: number;
  currency?: string;
}): Promise<ApplyTeamBatchResult> {
  return prisma.$transaction(async (tx) => {
    const batch = await tx.teamPaymentBatch.findUnique({
      where: { id: input.batchId },
      include: {
        payments: {
          select: {
            id: true,
            status: true,
            registrationId: true,
            registration: { select: { playerProfile: { select: { userId: true } } } },
          },
        },
      },
    });
    const decision = webhookBatchApplyDecision({
      current: batch ? { id: batch.id, status: batch.status } : null,
      incomingStatus: input.status,
    });
    if (decision === "not_found") return { ok: false as const, reason: "not_found" as const };
    if (decision === "conflict") return { ok: false as const, reason: "conflict" as const };
    if (decision === "duplicate") return { ok: false as const, reason: "duplicate" as const };

    const userIds = [
      ...new Set(
        (batch?.payments ?? [])
          .map((row) => row.registration?.playerProfile.userId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const payerUserId = batch?.payerUserId ?? null;

    if (decision === "idempotent") {
      return { ok: true as const, idempotent: true, userIds, payerUserId, childConflicts: [] };
    }

    if (!batch) return { ok: false as const, reason: "not_found" as const };

    if (input.status === "SUCCEEDED") {
      const expected = decimalToCents(batch.amount);
      if (expected == null || input.amountCents !== expected || !currenciesMatch(input.currency, batch.currency)) {
        return { ok: false as const, reason: "conflict" as const };
      }
      const patch = billingFill(
        {
          billingName: batch.billingName,
          billingEmail: batch.billingEmail,
          billingLine1: batch.billingLine1,
          billingLine2: batch.billingLine2,
          billingPostalCode: batch.billingPostalCode,
          billingCity: batch.billingCity,
          billingState: batch.billingState,
          billingCountry: batch.billingCountry,
        },
        input.billing,
      );
      await tx.teamPaymentBatch.update({
        where: { id: batch.id },
        data: {
          status: "SUCCEEDED",
          providerPaymentId: input.providerPaymentId,
          ...(input.providerSessionId ? { providerSessionId: input.providerSessionId } : {}),
          paidAt: new Date(),
          checkoutUrl: null,
          ...patch,
        },
      });
      const childConflicts: string[] = [];
      const succeededUserIds: string[] = [];
      const paidAt = new Date();
      for (const child of batch.payments) {
        if (child.status !== "PENDING" && child.status !== "FAILED") continue;
        const other = child.registrationId
          ? await tx.payment.findFirst({
              where: {
                registrationId: child.registrationId,
                status: "SUCCEEDED",
                NOT: { id: child.id },
              },
              select: { id: true },
            })
          : null;
        if (other) {
          await tx.payment.update({
            where: { id: child.id },
            data: { status: "FAILED", failureCode: "COVERED_ELSEWHERE", providerPaymentId: input.providerPaymentId },
          });
          childConflicts.push(child.id);
          continue;
        }
        await tx.payment.update({
          where: { id: child.id },
          data: {
            status: "SUCCEEDED",
            providerPaymentId: input.providerPaymentId,
            paidAt,
          },
        });
        const userId = child.registration?.playerProfile.userId;
        if (userId) succeededUserIds.push(userId);
      }
      return {
        ok: true as const,
        idempotent: false,
        userIds: [...new Set(succeededUserIds)],
        payerUserId,
        childConflicts,
      };
    }

    if (input.status === "REFUNDED") {
      await tx.teamPaymentBatch.update({
        where: { id: batch.id },
        data: {
          status: "REFUNDED",
          providerPaymentId: input.providerPaymentId,
          refundedAt: new Date(),
          checkoutUrl: null,
        },
      });
      await tx.payment.updateMany({
        where: { batchId: batch.id, status: "SUCCEEDED" },
        data: { status: "REFUNDED" },
      });
      const refundedUserIds = [
        ...new Set(
          batch.payments
            .filter((row) => row.status === "SUCCEEDED")
            .map((row) => row.registration?.playerProfile.userId)
            .filter((id): id is string => Boolean(id)),
        ),
      ];
      return { ok: true as const, idempotent: false, userIds: refundedUserIds, payerUserId, childConflicts: [] };
    }

    await tx.teamPaymentBatch.update({
      where: { id: batch.id },
      data: {
        status: input.status === "EXPIRED" ? "EXPIRED" : "FAILED",
        providerPaymentId: input.providerPaymentId,
        checkoutUrl: null,
        failureCode: input.status,
      },
    });
    await tx.payment.updateMany({
      where: { batchId: batch.id, status: "PENDING" },
      data: { status: "FAILED", paidAt: null, failureCode: input.status },
    });
    return { ok: true as const, idempotent: false, userIds, payerUserId, childConflicts: [] };
  });
}
