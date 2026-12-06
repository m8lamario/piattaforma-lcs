"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { authorize } from "@/shared/authz/authorize";
import { getActorByUserId } from "@/shared/authz/getActor";
import { dispatchOutboundEmail } from "@/features/emails/data/dispatch";
import { failUserEmailResend, loadUserEmailDelivery, USER_EMAIL_OPS } from "@/features/emails/data/userDelivery";
import { userEmailResendIdempotencyKey } from "@/features/emails/domain/delivery";
import {
  activateSchoolAccessAccount,
  approveSchoolAccessRequest,
  createSchoolAccessRequest,
  findSchoolAccessByActivationToken,
  getSchoolAccessRequest,
  getSchoolAccessRequestForEdition,
  inspectSchoolAccessActivation,
  issueActivationToken,
  rejectSchoolAccessRequest,
} from "@/features/school-access/data/requests";
import {
  dispatchSchoolAccessActivationEmail,
  notifyLeagueSupervisorsOfSchoolAccessRequest,
  notifyStaffOfSchoolAccessRequest,
} from "@/features/school-access/data/notify";
import { persistSchoolAccessCookie, readSchoolAccessCookieRequestId } from "@/features/school-access/data/cookie";
import { activationErrorCode } from "@/features/school-access/domain/activation";
import {
  activateSchoolAccessSchema,
  rejectSchoolAccessSchema,
  schoolAccessRequestSchema,
} from "@/features/school-access/schemas/request";
import { writeAuditLog } from "@/shared/lib/audit";
import { viewWriteDenial } from "@/shared/lib/readOnlyGuard";
import { RATE_LIMITS, clientKey, consumeRateLimit, userAgentAndIp } from "@/shared/lib/request-guard";
import { isWellFormedInviteToken } from "@/features/teams/domain/token";
import { deliverEmailVerification } from "@/features/auth/data/emailVerification";
import { emailVerificationPath } from "@/features/auth/domain/verify";
import { fail, failValidation, type ActionFailure } from "@/shared/errors";
import { it } from "@/shared/i18n/it";
import { appOrigin } from "@/shared/config/app";

function formatExpiry(value: Date) {
  return value.toLocaleString("it-IT", { dateStyle: "long", timeStyle: "short" });
}

async function requireAdminActor() {
  if (await viewWriteDenial()) redirect("/admin/richieste");
  const session = await auth();
  if (!session?.user?.id) redirect("/accedi?next=/admin/richieste");
  const actor = await getActorByUserId(session.user.id);
  if (!actor || !authorize(actor, "admin:manage").allow) redirect("/area");
  return { session, actor };
}

async function requireLeagueReview(id: string) {
  const denied = await viewWriteDenial();
  if (denied) return { ok: false as const, failure: denied };
  const session = await auth();
  if (!session?.user?.id) redirect("/accedi?next=/lega/richieste");
  const actor = await getActorByUserId(session.user.id);
  const editionId = actor?.leagueEditionId;
  if (!actor || !editionId || !authorize(actor, "school_access:review", { editionId }).allow) {
    redirect("/lega");
  }
  const request = id ? await getSchoolAccessRequestForEdition(id, editionId) : null;
  if (!request) return { ok: false as const, failure: fail("SCHOOL_ACCESS_NOT_FOUND") };
  return { ok: true as const, session, editionId };
}

export async function submitSchoolAccessAction(_prev: ActionFailure | undefined, formData: FormData) {
  const denied = await viewWriteDenial();
  if (denied) return denied;
  const parsed = schoolAccessRequestSchema.safeParse({
    firstName: formData.get("firstName"),
    lastName: formData.get("lastName"),
    email: formData.get("email"),
    phone: formData.get("phone"),
    schoolName: formData.get("schoolName"),
    city: formData.get("city"),
    requesterRole: formData.get("requesterRole"),
    institutionalEmail: formData.get("institutionalEmail") ?? "",
    editionId: formData.get("editionId"),
  });
  if (!parsed.success) {
    return failValidation(parsed.error.issues[0]?.message);
  }

  const rateKey = await clientKey("school-access-request");
  if (!(await consumeRateLimit(rateKey, RATE_LIMITS.schoolAccessRequest.limit, RATE_LIMITS.schoolAccessRequest.windowMs))) {
    return fail("SCHOOL_ACCESS_RATE_LIMITED");
  }

  const created = await createSchoolAccessRequest(parsed.data);
  if (!created.ok) return fail(created.code);

  const origin = appOrigin();
  const trace = await userAgentAndIp();
  await writeAuditLog({
    actorKind: "SYSTEM",
    action: "SCHOOL_ACCESS_SUBMIT",
    entityType: "SchoolRegistrationRequest",
    entityId: created.request.id,
    metadata: { editionId: parsed.data.editionId },
    ...trace,
  });
  await persistSchoolAccessCookie(created.request.id);
  await notifyStaffOfSchoolAccessRequest({
    requestId: created.request.id,
    schoolName: parsed.data.schoolName,
    city: parsed.data.city,
    origin,
  });
  await notifyLeagueSupervisorsOfSchoolAccessRequest({
    requestId: created.request.id,
    editionId: parsed.data.editionId,
    schoolName: parsed.data.schoolName,
    city: parsed.data.city,
    origin,
  });
  redirect("/richiedi-accesso/inviata");
}

export async function approveSchoolAccessAction(_prev: ActionFailure | undefined, formData: FormData) {
  const { session } = await requireAdminActor();
  const id = String(formData.get("id") ?? "");
  if (!id) return fail("SCHOOL_ACCESS_NOT_FOUND");

  const origin = appOrigin();
  const result = await approveSchoolAccessRequest({
    id,
    reviewedByUserId: session.user.id,
    origin,
  });
  if (!result.ok) return fail(result.code);

  await dispatchSchoolAccessActivationEmail({
    request: result.request,
    activateUrl: result.activateUrl,
    expiresAt: result.expiresAt,
    actorUserId: session.user.id,
  });
  const trace = await userAgentAndIp();
  await writeAuditLog({
    actorUserId: session.user.id,
    action: "SCHOOL_ACCESS_APPROVE",
    entityType: "SchoolRegistrationRequest",
    entityId: result.request.id,
    metadata: { schoolName: result.request.schoolName },
    ...trace,
  });
  revalidatePath("/admin/richieste");
  revalidatePath(`/admin/richieste/${id}`);
  revalidatePath("/admin/squadre");
  redirect(`/admin/richieste/${id}`);
}

export async function rejectSchoolAccessAction(_prev: ActionFailure | undefined, formData: FormData) {
  const { session } = await requireAdminActor();
  const parsed = rejectSchoolAccessSchema.safeParse({
    id: formData.get("id"),
    rejectionReason: formData.get("rejectionReason") ?? "",
  });
  if (!parsed.success) return failValidation(parsed.error.issues[0]?.message);

  const result = await rejectSchoolAccessRequest({
    id: parsed.data.id,
    reviewedByUserId: session.user.id,
    rejectionReason: parsed.data.rejectionReason,
  });
  if (!result.ok) return fail(result.code);

  await dispatchOutboundEmail({
    idempotencyKey: `school-access:${result.request.id}:rejected`,
    purpose: "SCHOOL_ACCESS_REJECTED",
    templateKey: "SCHOOL_ACCESS_REJECTED",
    to: result.request.email,
    recipientKind: "USER",
    variables: {
      nome: result.request.firstName,
      firstName: result.request.firstName,
      schoolName: result.request.schoolName,
      summary: result.request.rejectionReason ?? it.emailSchoolAccessRejectedFallback,
    },
    sourceEntityType: "SchoolRegistrationRequest",
    sourceEntityId: result.request.id,
    actorUserId: session.user.id,
  });
  const trace = await userAgentAndIp();
  await writeAuditLog({
    actorUserId: session.user.id,
    action: "SCHOOL_ACCESS_REJECT",
    entityType: "SchoolRegistrationRequest",
    entityId: result.request.id,
    ...trace,
  });
  revalidatePath("/admin/richieste");
  revalidatePath(`/admin/richieste/${parsed.data.id}`);
  redirect(`/admin/richieste/${parsed.data.id}`);
}

export async function resendSchoolAccessActivationAction(_prev: ActionFailure | undefined, formData: FormData) {
  const { session } = await requireAdminActor();
  const id = String(formData.get("id") ?? "");
  if (!id) return fail("SCHOOL_ACCESS_NOT_FOUND");

  const rateKey = await clientKey(`school-access-resend:${session.user.id}`);
  if (!(await consumeRateLimit(rateKey, RATE_LIMITS.emailSend.limit, RATE_LIMITS.emailSend.windowMs))) {
    return fail("SCHOOL_ACCESS_RATE_LIMITED");
  }

  const result = await issueActivationToken({ id, origin: appOrigin() });
  if (!result.ok) return fail(result.code);

  await dispatchOutboundEmail({
    idempotencyKey: `school-access:${result.request.id}:resend:${result.expiresAt.getTime()}`,
    purpose: "SCHOOL_ACCESS_APPROVED",
    templateKey: "SCHOOL_ACCESS_APPROVED",
    to: result.request.email,
    recipientKind: "USER",
    variables: {
      nome: result.request.firstName,
      firstName: result.request.firstName,
      schoolName: result.request.schoolName,
      activateUrl: result.activateUrl,
      scadenza: formatExpiry(result.expiresAt),
    },
    sourceEntityType: "SchoolRegistrationRequest",
    sourceEntityId: result.request.id,
    actorUserId: session.user.id,
  });
  await writeAuditLog({
    actorUserId: session.user.id,
    action: "SCHOOL_ACCESS_RESEND",
    entityType: "SchoolRegistrationRequest",
    entityId: result.request.id,
  });
  revalidatePath(`/admin/richieste/${id}`);
  return {};
}

function revalidateLeagueRequest(id: string) {
  revalidatePath("/lega");
  revalidatePath("/lega/richieste");
  revalidatePath(`/lega/richieste/${id}`);
  revalidatePath("/lega/scuole");
  revalidatePath("/admin/richieste");
  revalidatePath(`/admin/richieste/${id}`);
  revalidatePath("/admin/squadre");
}

export async function approveLeagueSchoolAccessAction(_prev: ActionFailure | undefined, formData: FormData) {
  const id = String(formData.get("id") ?? "");
  const gate = await requireLeagueReview(id);
  if (!gate.ok) return gate.failure;

  const origin = appOrigin();
  const result = await approveSchoolAccessRequest({
    id,
    reviewedByUserId: gate.session.user.id,
    origin,
  });
  if (!result.ok) return fail(result.code);

  await dispatchSchoolAccessActivationEmail({
    request: result.request,
    activateUrl: result.activateUrl,
    expiresAt: result.expiresAt,
    actorUserId: gate.session.user.id,
  });
  const trace = await userAgentAndIp();
  await writeAuditLog({
    actorUserId: gate.session.user.id,
    action: "SCHOOL_ACCESS_APPROVE",
    entityType: "SchoolRegistrationRequest",
    entityId: result.request.id,
    metadata: { schoolName: result.request.schoolName, editionId: gate.editionId },
    ...trace,
  });
  revalidateLeagueRequest(id);
  redirect(`/lega/richieste/${id}`);
}

export async function rejectLeagueSchoolAccessAction(_prev: ActionFailure | undefined, formData: FormData) {
  const id = String(formData.get("id") ?? "");
  const gate = await requireLeagueReview(id);
  if (!gate.ok) return gate.failure;

  const parsed = rejectSchoolAccessSchema.safeParse({
    id,
    rejectionReason: formData.get("rejectionReason") ?? "",
  });
  if (!parsed.success) return failValidation(parsed.error.issues[0]?.message);

  const result = await rejectSchoolAccessRequest({
    id: parsed.data.id,
    reviewedByUserId: gate.session.user.id,
    rejectionReason: parsed.data.rejectionReason,
  });
  if (!result.ok) return fail(result.code);

  await dispatchOutboundEmail({
    idempotencyKey: `school-access:${result.request.id}:rejected`,
    purpose: "SCHOOL_ACCESS_REJECTED",
    templateKey: "SCHOOL_ACCESS_REJECTED",
    to: result.request.email,
    recipientKind: "USER",
    variables: {
      nome: result.request.firstName,
      firstName: result.request.firstName,
      schoolName: result.request.schoolName,
      summary: result.request.rejectionReason ?? it.emailSchoolAccessRejectedFallback,
    },
    sourceEntityType: "SchoolRegistrationRequest",
    sourceEntityId: result.request.id,
    actorUserId: gate.session.user.id,
  });
  const trace = await userAgentAndIp();
  await writeAuditLog({
    actorUserId: gate.session.user.id,
    action: "SCHOOL_ACCESS_REJECT",
    entityType: "SchoolRegistrationRequest",
    entityId: result.request.id,
    metadata: { editionId: gate.editionId },
    ...trace,
  });
  revalidateLeagueRequest(parsed.data.id);
  redirect(`/lega/richieste/${parsed.data.id}`);
}

export async function resendLeagueSchoolAccessActivationAction(
  _prev: ActionFailure | undefined,
  formData: FormData,
) {
  const id = String(formData.get("id") ?? "");
  const gate = await requireLeagueReview(id);
  if (!gate.ok) return gate.failure;

  const rateKey = await clientKey(`school-access-resend:${gate.session.user.id}`);
  if (!(await consumeRateLimit(rateKey, RATE_LIMITS.emailSend.limit, RATE_LIMITS.emailSend.windowMs))) {
    return fail("SCHOOL_ACCESS_RATE_LIMITED");
  }

  const result = await issueActivationToken({ id, origin: appOrigin() });
  if (!result.ok) return fail(result.code);

  await dispatchOutboundEmail({
    idempotencyKey: `school-access:${result.request.id}:resend:${result.expiresAt.getTime()}`,
    purpose: "SCHOOL_ACCESS_APPROVED",
    templateKey: "SCHOOL_ACCESS_APPROVED",
    to: result.request.email,
    recipientKind: "USER",
    variables: {
      nome: result.request.firstName,
      firstName: result.request.firstName,
      schoolName: result.request.schoolName,
      activateUrl: result.activateUrl,
      scadenza: formatExpiry(result.expiresAt),
    },
    sourceEntityType: "SchoolRegistrationRequest",
    sourceEntityId: result.request.id,
    actorUserId: gate.session.user.id,
  });
  await writeAuditLog({
    actorUserId: gate.session.user.id,
    action: "SCHOOL_ACCESS_RESEND",
    entityType: "SchoolRegistrationRequest",
    entityId: result.request.id,
    metadata: { editionId: gate.editionId },
  });
  revalidateLeagueRequest(id);
  return {};
}

export async function resendOwnSchoolAccessActivationAction(
  _prev: ActionFailure | undefined,
  formData: FormData,
): Promise<ActionFailure | { sent: true }> {
  const denied = await viewWriteDenial();
  if (denied) return denied;

  const rateKey = await clientKey("school-access-user-resend");
  if (!(await consumeRateLimit(rateKey, RATE_LIMITS.schoolAccessActivate.limit, RATE_LIMITS.schoolAccessActivate.windowMs))) {
    return fail("SCHOOL_ACCESS_RATE_LIMITED");
  }

  const token = String(formData.get("token") ?? "");
  const fromToken = isWellFormedInviteToken(token) ? await findSchoolAccessByActivationToken(token) : null;
  const cookieId = fromToken ? null : await readSchoolAccessCookieRequestId();
  const request = fromToken ?? (cookieId ? await getSchoolAccessRequest(cookieId) : null);
  if (!request) return fail("SCHOOL_ACCESS_NOT_FOUND");

  const delivery = await loadUserEmailDelivery(USER_EMAIL_OPS.schoolActivate(request.id, request.email));
  if (!delivery.decision.allow) return failUserEmailResend(delivery.decision.reason);

  const result = await issueActivationToken({ id: request.id, origin: appOrigin() });
  if (!result.ok) return fail(result.code);

  const dispatched = await dispatchOutboundEmail({
    idempotencyKey: userEmailResendIdempotencyKey(`school-access:${result.request.id}:${result.expiresAt.getTime()}`),
    purpose: "SCHOOL_ACCESS_APPROVED",
    templateKey: "SCHOOL_ACCESS_APPROVED",
    to: result.request.email,
    recipientKind: "USER",
    variables: {
      nome: result.request.firstName,
      firstName: result.request.firstName,
      schoolName: result.request.schoolName,
      activateUrl: result.activateUrl,
      scadenza: formatExpiry(result.expiresAt),
    },
    sourceEntityType: "SchoolRegistrationRequest",
    sourceEntityId: result.request.id,
  });
  if (dispatched.status === "FAILED") return fail("EMAIL_SEND_FAILED");

  await writeAuditLog({
    actorKind: "SYSTEM",
    action: "SCHOOL_ACCESS_RESEND",
    entityType: "SchoolRegistrationRequest",
    entityId: result.request.id,
    metadata: { selfService: true },
  });
  return { sent: true as const };
}

export async function activateSchoolAccessAction(_prev: ActionFailure | undefined, formData: FormData) {
  const denied = await viewWriteDenial();
  if (denied) return denied;
  const parsed = activateSchoolAccessSchema.safeParse({
    token: formData.get("token"),
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
  });
  if (!parsed.success) return failValidation(parsed.error.issues[0]?.message);
  if (!isWellFormedInviteToken(parsed.data.token)) return fail("SCHOOL_ACCESS_TOKEN_INVALID");

  const rateKey = await clientKey("school-access-activate");
  if (!(await consumeRateLimit(rateKey, RATE_LIMITS.schoolAccessActivate.limit, RATE_LIMITS.schoolAccessActivate.windowMs))) {
    return fail("SCHOOL_ACCESS_RATE_LIMITED");
  }

  const found = await findSchoolAccessByActivationToken(parsed.data.token);
  const inspection = inspectSchoolAccessActivation(found);
  if (inspection !== "ok") return fail(activationErrorCode(inspection));

  const result = await activateSchoolAccessAccount(parsed.data);
  if (!result.ok) return fail(activationErrorCode(result.outcome));

  await writeAuditLog({
    actorUserId: result.userId,
    action: "SCHOOL_ACCESS_ACTIVATE",
    entityType: "SchoolRegistrationRequest",
    entityId: found?.id ?? result.userId,
  });
  await deliverEmailVerification({ userId: result.userId, email: result.email });
  redirect(`/accedi?next=${encodeURIComponent(emailVerificationPath("/area"))}`);
}
