"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { paymentAdapter } from "@/shared/adapters";
import { applyCompletedIndividualCheckout } from "@/features/payments/data/team-batch";
import { finalizeIndividualPaymentSuccess } from "@/features/payments/data/complete";
import { claimCheckoutPayment, rememberStripeCustomer } from "@/features/payments/data/payments";
import {
  abortTeamPaymentBatch,
  closeOpenTeamPaymentBatch,
  createTeamPaymentBatch,
  expireIndividualCheckouts,
  getOpenTeamPaymentBatch,
  getTeamPaymentBatchById,
  lazyExpireOpenTeamPaymentBatch,
  prepareTeamBatchStart,
  registrationHasOpenTeamBatch,
  saveTeamPaymentBatchCheckout,
} from "@/features/payments/data/team-batch";
import { checkoutCustomerPrefill } from "@/features/payments/domain/billing";
import { decimalToCents, resolveParticipantFee, resolveTeamFee } from "@/features/payments/domain/fees";
import { feeCheckoutBlocker, shouldExpireOpenCheckout } from "@/features/payments/domain/integrity";
import {
  actorIsTeamRepresentative,
  teamBatchIdempotencyKey,
  teamBatchLineItemName,
} from "@/features/payments/domain/team-batch";
import { loadPlayerWorkspace } from "@/features/registrations/data/workspace";
import { isPaymentCovered } from "@/features/registrations/domain/requirements";
import { isRegistrationWindowOpen } from "@/features/registrations/domain/window";
import { workspaceWriteCode } from "@/features/registrations/domain/writeGate";
import { authorize } from "@/shared/authz/authorize";
import { getActorByUserId } from "@/shared/authz/getActor";
import { fail, type ActionFailure } from "@/shared/errors";
import { viewWriteDenial } from "@/shared/lib/readOnlyGuard";
import { writeAuditLog } from "@/shared/lib/audit";
import { getTeamForActor } from "@/features/teams/data/invites";
import { prisma } from "@/shared/lib/prisma";
import { userAgentAndIp } from "@/shared/lib/request-guard";
import { appOrigin } from "@/shared/config/app";

async function expireStaleCheckoutSessions(input: {
  registrationId?: string;
  teamId?: string;
  liveCents: number;
}) {
  const where = input.registrationId
    ? { registrationId: input.registrationId, status: "PENDING" as const, batchId: null }
    : { teamId: input.teamId, registrationId: null, status: "PENDING" as const, batchId: null };
  const pendings = await prisma.payment.findMany({
    where,
    orderBy: { createdAt: "desc" },
    select: { id: true, amount: true, provider: true, providerSessionId: true },
  });
  for (const pending of pendings) {
    const sessionId = pending.providerSessionId;
    if (
      !sessionId ||
      !shouldExpireOpenCheckout({
        pendingCents: decimalToCents(pending.amount),
        liveCents: input.liveCents,
        provider: pending.provider,
        sessionId,
      })
    ) {
      continue;
    }
    const expired = await paymentAdapter.expireCheckout(sessionId);
    if (expired.status === "completed") {
      redirect(`/area/pagamento/esito?paymentId=${pending.id}`);
    }
  }
}

export async function startPlayerCheckoutAction(): Promise<ActionFailure | void> {
  const denied = await viewWriteDenial();
  if (denied) return denied;
  const session = await auth();
  if (!session?.user?.id) redirect("/accedi?next=/area/registrazione/pagamento");
  const actor = await getActorByUserId(session.user.id);
  if (!actor) redirect("/accedi");
  const workspace = await loadPlayerWorkspace(session.user.id);
  if (!workspace) return fail("REGISTRATION_NOT_FOUND");

  const allowed = authorize(actor, "payment:create_player", {
    ownerUserId: session.user.id,
    teamId: workspace.registration.teamId,
  });
  if (!allowed.allow) return fail("FORBIDDEN_PAYMENT_PLAYER");
  const windowCode = workspaceWriteCode(workspace.registration);
  if (windowCode) return fail(windowCode);

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { email: true, emailVerified: true, stripeCustomerId: true },
  });
  if (!user?.emailVerified) return fail("AUTH_EMAIL_NOT_VERIFIED");
  if (workspace.evidence.isMinor && workspace.evidence.guardianAuthorization !== "authorized") {
    return fail("PAYMENT_GUARDIAN_REQUIRED");
  }

  const registration = await prisma.registration.findUnique({
    where: { id: workspace.registration.id },
    select: {
      id: true,
      editionId: true,
      category: true,
      team: {
        select: {
          editionId: true,
          playerFeeCents: true,
          staffFeeCents: true,
          edition: {
            select: {
              paymentMode: true,
              currency: true,
              playerFeeAmount: true,
              staffFeeAmount: true,
            },
          },
        },
      },
    },
  });
  if (!registration || registration.team.editionId !== registration.editionId) {
    return fail("PAYMENT_SCOPE_MISMATCH");
  }
  const presented = resolveParticipantFee({
    category: registration.category,
    paymentMode: registration.team.edition.paymentMode,
    teamPlayerFeeCents: registration.team.playerFeeCents,
    teamStaffFeeCents: registration.team.staffFeeCents,
    editionPlayerFee: registration.team.edition.playerFeeAmount,
    editionStaffFee: registration.team.edition.staffFeeAmount,
  });
  const blocked = feeCheckoutBlocker({
    covered: isPaymentCovered(workspace.evidence.payment),
    fee: presented,
    channel: "player",
  });
  if (blocked) return fail(blocked);
  if (presented.status !== "ready") return fail("PAYMENT_FEE_MISSING");

  const teamId = workspace.registration.teamId;
  await lazyExpireOpenTeamPaymentBatch(teamId);
  if (await registrationHasOpenTeamBatch(registration.id)) {
    return fail("PAYMENT_TEAM_BATCH_OPEN");
  }

  await expireStaleCheckoutSessions({
    registrationId: registration.id,
    liveCents: presented.cents,
  });
  const claimed = await claimCheckoutPayment({
    editionId: registration.editionId,
    registrationId: registration.id,
    teamId,
    payerUserId: session.user.id,
    amountCents: presented.cents,
    currency: registration.team.edition.currency,
  });
  if (!claimed.ok) {
    if (claimed.reason === "batch_open") return fail("PAYMENT_TEAM_BATCH_OPEN");
    return fail(claimed.reason === "scope" ? "PAYMENT_SCOPE_MISMATCH" : "PAYMENT_ALREADY_COMPLETED");
  }
  const chargeCents = decimalToCents(claimed.payment.amount);
  if (chargeCents === null) return fail("PAYMENT_FEE_MISSING");

  const prefill = checkoutCustomerPrefill({
    email: user.email,
    firstName: workspace.profile.firstName,
    lastName: workspace.profile.lastName,
  });
  const checkout = await paymentAdapter.createCheckout({
    amount: chargeCents,
    currency: registration.team.edition.currency,
    reference: claimed.payment.id,
    successUrl: `${appOrigin()}/area/pagamento/esito?paymentId=${claimed.payment.id}`,
    cancelUrl: `${appOrigin()}/area/registrazione/pagamento`,
    customer: { ...prefill, stripeCustomerId: user.stripeCustomerId },
  });
  await rememberStripeCustomer(session.user.id, checkout.stripeCustomerId);

  await prisma.payment.update({
    where: { id: claimed.payment.id },
    data: { providerSessionId: checkout.providerRef },
  });

  const trace = await userAgentAndIp();
  await writeAuditLog({
    actorUserId: session.user.id,
    action: "PAYMENT_CHECKOUT",
    entityType: "Payment",
    entityId: claimed.payment.id,
    metadata: {
      amountCents: chargeCents,
      currency: registration.team.edition.currency,
      category: workspace.registration.category,
      reused: claimed.reused,
    },
    ...trace,
  });

  redirect(checkout.redirectUrl);
}

export async function startTeamCheckoutAction(teamId: string): Promise<ActionFailure | void> {
  const denied = await viewWriteDenial();
  if (denied) return denied;
  const session = await auth();
  if (!session?.user?.id) redirect("/accedi?next=/squadra");
  const actor = await getActorByUserId(session.user.id);
  if (!actor) redirect("/accedi");

  const team = await getTeamForActor(teamId);
  if (!team) return fail("TEAM_NOT_FOUND");
  if (
    !authorize(actor, "payment:create_team", {
      teamId: team.id,
      competitionId: team.edition.competitionId,
    }).allow
  ) {
    return fail("FORBIDDEN_PAYMENT_TEAM");
  }
  if (
    !isRegistrationWindowOpen({
      isActive: team.edition.isActive,
      registrationOpensAt: team.edition.registrationOpensAt,
      registrationClosesAt: team.edition.registrationClosesAt,
    })
  ) {
    return fail("REGISTRATION_WINDOW_CLOSED");
  }

  const already = await prisma.payment.findFirst({
    where: { teamId: team.id, registrationId: null, status: "SUCCEEDED" },
    select: { id: true },
  });
  const presented = resolveTeamFee({
    paymentMode: team.edition.paymentMode,
    teamFeeCents: team.teamFeeCents,
    editionTeamFee: team.edition.teamFeeAmount,
  });
  const blocked = feeCheckoutBlocker({
    covered: Boolean(already),
    fee: presented,
    channel: "team",
  });
  if (blocked) return fail(blocked);
  if (presented.status !== "ready") return fail("PAYMENT_FEE_MISSING");

  await expireStaleCheckoutSessions({
    teamId: team.id,
    liveCents: presented.cents,
  });
  const claimed = await claimCheckoutPayment({
    editionId: team.editionId,
    teamId: team.id,
    payerUserId: session.user.id,
    amountCents: presented.cents,
    currency: team.edition.currency,
  });
  if (!claimed.ok) {
    return fail(claimed.reason === "scope" ? "PAYMENT_SCOPE_MISMATCH" : "PAYMENT_ALREADY_COMPLETED");
  }
  const chargeCents = decimalToCents(claimed.payment.amount);
  if (chargeCents === null) return fail("PAYMENT_FEE_MISSING");

  const payer = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { email: true, stripeCustomerId: true, playerProfile: { select: { firstName: true, lastName: true } } },
  });
  const teamPrefill = checkoutCustomerPrefill({
    email: payer?.email,
    firstName: payer?.playerProfile?.firstName,
    lastName: payer?.playerProfile?.lastName,
  });
  const checkout = await paymentAdapter.createCheckout({
    amount: chargeCents,
    currency: team.edition.currency,
    reference: claimed.payment.id,
    successUrl: `${appOrigin()}/area/pagamento/esito?paymentId=${claimed.payment.id}`,
    cancelUrl: `${appOrigin()}/squadra`,
    customer: { ...teamPrefill, stripeCustomerId: payer?.stripeCustomerId },
  });
  await rememberStripeCustomer(session.user.id, checkout.stripeCustomerId);

  await prisma.payment.update({
    where: { id: claimed.payment.id },
    data: { providerSessionId: checkout.providerRef },
  });

  const trace = await userAgentAndIp();
  await writeAuditLog({
    actorUserId: session.user.id,
    action: "PAYMENT_CHECKOUT",
    entityType: "Payment",
    entityId: claimed.payment.id,
    metadata: { amountCents: chargeCents, team: true, reused: claimed.reused },
    ...trace,
  });

  redirect(checkout.redirectUrl);
}

async function requireTeamBatchActor(teamId: string) {
  const denied = await viewWriteDenial();
  if (denied) return denied;
  const session = await auth();
  if (!session?.user?.id) redirect("/accedi?next=/squadra/pagamenti");
  const actor = await getActorByUserId(session.user.id);
  if (!actor) redirect("/accedi");
  const team = await getTeamForActor(teamId);
  if (!team) return fail("TEAM_NOT_FOUND");
  if (
    !actorIsTeamRepresentative(actor, {
      id: team.id,
      representativeUserId: team.representativeUserId,
    })
  ) {
    return fail("FORBIDDEN_PAYMENT_TEAM");
  }
  return { session, actor, team };
}

function isBatchDenied(
  access: ActionFailure | { session: { user: { id: string } }; team: { id: string } },
): access is ActionFailure {
  return "code" in access;
}

export async function startTeamBatchCheckoutAction(formData: FormData): Promise<ActionFailure | void> {
  const teamId = String(formData.get("teamId") ?? "");
  const registrationIds = formData.getAll("registrationId").map(String).filter(Boolean);
  const access = await requireTeamBatchActor(teamId);
  if (isBatchDenied(access)) return access;
  const { session, team } = access;

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: {
      email: true,
      emailVerified: true,
      stripeCustomerId: true,
      playerProfile: { select: { firstName: true, lastName: true } },
    },
  });
  if (!user?.emailVerified) return fail("AUTH_EMAIL_NOT_VERIFIED");

  const lazy = await lazyExpireOpenTeamPaymentBatch(team.id);
  if (lazy.completed && lazy.batchId) {
    redirect(`/squadra/pagamenti?batchId=${lazy.batchId}&esito=ok`);
  }

  const prepared = await prepareTeamBatchStart({ teamId: team.id, registrationIds });
  if (!prepared.ok) {
    if (prepared.reason === "resume" && prepared.checkoutUrl) redirect(prepared.checkoutUrl);
    if (prepared.reason === "open") return fail("PAYMENT_TEAM_BATCH_OPEN");
    if (prepared.reason === "unavailable") return fail("PAYMENT_TEAM_BATCH_UNAVAILABLE");
    if (prepared.reason === "scope") return fail("PAYMENT_SCOPE_MISMATCH");
    if (prepared.reason === "missing") return fail("TEAM_NOT_FOUND");
    return fail("PAYMENT_ALREADY_COMPLETED");
  }

  const completedIds = await expireIndividualCheckouts(prepared.toExpire);
  for (const paymentId of completedIds) {
    const applied = await applyCompletedIndividualCheckout(paymentId);
    if (applied.ok) await finalizeIndividualPaymentSuccess(paymentId);
  }

  const created = await createTeamPaymentBatch({
    teamId: team.id,
    payerUserId: session.user.id,
    registrationIds: prepared.payableIds,
  });
  if (!created.ok) {
    if (created.reason === "open") return fail("PAYMENT_TEAM_BATCH_OPEN");
    if (created.reason === "unavailable") return fail("PAYMENT_TEAM_BATCH_UNAVAILABLE");
    if (created.reason === "scope") return fail("PAYMENT_SCOPE_MISMATCH");
    if (created.reason === "missing") return fail("TEAM_NOT_FOUND");
    return fail("PAYMENT_ALREADY_COMPLETED");
  }

  const successUrl = `${appOrigin()}/squadra/pagamenti?batchId=${created.batch.id}&esito=ok`;
  const cancelUrl = `${appOrigin()}/squadra/pagamenti?batchId=${created.batch.id}&esito=annulla`;
  let checkout: Awaited<ReturnType<typeof paymentAdapter.createCheckout>>;
  try {
    checkout = await paymentAdapter.createCheckout({
      amount: created.batch.amountCents,
      currency: created.batch.currency,
      reference: created.batch.id,
      kind: "batch",
      successUrl,
      cancelUrl,
      expiresAt: created.batch.expiresAt,
      idempotencyKey: teamBatchIdempotencyKey(created.batch.id),
      lineItemName: teamBatchLineItemName(created.batch.people),
      customer: {
        ...checkoutCustomerPrefill({
          email: user.email,
          firstName: user.playerProfile?.firstName,
          lastName: user.playerProfile?.lastName,
        }),
        stripeCustomerId: user.stripeCustomerId,
      },
    });
  } catch {
    await abortTeamPaymentBatch({ batchId: created.batch.id, teamId: team.id });
    return fail("SYSTEM_UNEXPECTED");
  }
  await rememberStripeCustomer(session.user.id, checkout.stripeCustomerId);
  await saveTeamPaymentBatchCheckout({
    batchId: created.batch.id,
    providerSessionId: checkout.providerRef,
    providerPaymentId: checkout.providerPaymentId,
    checkoutUrl: checkout.redirectUrl,
  });
  const batchTrace = await userAgentAndIp();
  await writeAuditLog({
    actorUserId: session.user.id,
    action: "PAYMENT_CHECKOUT",
    entityType: "TeamPaymentBatch",
    entityId: created.batch.id,
    metadata: {
      amountCents: created.batch.amountCents,
      people: created.batch.people,
      players: created.batch.players,
      staff: created.batch.staff,
    },
    ...batchTrace,
  });
  revalidatePath("/squadra");
  revalidatePath("/squadra/pagamenti");
  redirect(checkout.redirectUrl);
}

export async function cancelTeamBatchCheckoutAction(formData: FormData): Promise<ActionFailure | void> {
  const teamId = String(formData.get("teamId") ?? "");
  const batchId = String(formData.get("batchId") ?? "");
  const access = await requireTeamBatchActor(teamId);
  if (isBatchDenied(access)) return access;
  const { session, team } = access;
  const batch = await getTeamPaymentBatchById(batchId);
  if (!batch || batch.teamId !== team.id) return fail("PAYMENT_NOT_FOUND");
  if (batch.status !== "OPEN") return fail("PAYMENT_NOT_FOUND");

  if (batch.providerSessionId) {
    const outcome = await paymentAdapter.expireCheckout(batch.providerSessionId);
    if (outcome.status === "completed") {
      redirect(`/squadra/pagamenti?batchId=${batch.id}&esito=ok`);
    }
  }
  const closed = await closeOpenTeamPaymentBatch({
    batchId: batch.id,
    teamId: team.id,
    status: "CANCELLED",
  });
  if (!closed.ok) return fail("PAYMENT_WEBHOOK_CONFLICT");
  const trace = await userAgentAndIp();
  await writeAuditLog({
    actorUserId: session.user.id,
    action: "PAYMENT_CHECKOUT",
    entityType: "TeamPaymentBatch",
    entityId: batch.id,
    metadata: { cancelled: true },
    ...trace,
  });
  revalidatePath("/squadra");
  revalidatePath("/squadra/pagamenti");
  redirect("/squadra/pagamenti");
}

export async function resumeTeamBatchCheckoutAction(formData: FormData): Promise<ActionFailure | void> {
  const teamId = String(formData.get("teamId") ?? "");
  const access = await requireTeamBatchActor(teamId);
  if (isBatchDenied(access)) return access;
  const { team } = access;
  const lazy = await lazyExpireOpenTeamPaymentBatch(team.id);
  if (lazy.completed && lazy.batchId) {
    redirect(`/squadra/pagamenti?batchId=${lazy.batchId}&esito=ok`);
  }
  const open = await getOpenTeamPaymentBatch(team.id);
  if (!open?.checkoutUrl) return fail("PAYMENT_NOT_FOUND");
  redirect(open.checkoutUrl);
}

export async function resumeTeamBatchCheckoutForm(formData: FormData): Promise<void> {
  await resumeTeamBatchCheckoutAction(formData);
}

export async function cancelTeamBatchCheckoutForm(formData: FormData): Promise<void> {
  await cancelTeamBatchCheckoutAction(formData);
}
