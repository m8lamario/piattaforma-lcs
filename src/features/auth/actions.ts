"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { AuthError } from "next-auth";
import { auth, signIn, signOut } from "@/auth";
import { loginSchema } from "@/features/auth/schemas/login";
import {
  changePasswordSchema,
  changeUnverifiedEmailSchema,
  requestResetSchema,
  resetPasswordSchema,
} from "@/features/auth/schemas/account";
import { hashPassword, verifyPassword } from "@/features/auth/domain/password";
import { createInviteToken, isWellFormedInviteToken } from "@/features/teams/domain/token";
import { fail, failValidation, type ActionFailure, type ActionState } from "@/shared/errors";
import {
  consumePasswordResetToken,
  createPasswordResetToken,
  findPasswordResetByToken,
} from "@/features/auth/data/passwordReset";
import {
  changeUnverifiedEmail,
  confirmEmailVerificationCode,
  sendEmailVerification,
} from "@/features/auth/data/emailVerification";
import {
  emailVerificationPath,
  normalizeEmailVerifyCode,
  landingPathForRoles,
  pathAfterEmailVerification,
  safeInternalPath,
} from "@/features/auth/domain/verify";
import { dispatchOutboundEmail } from "@/features/emails/data/dispatch";
import { userEmailResendIdempotencyKey } from "@/features/emails/domain/delivery";
import {
  failUserEmailResend,
  loadPasswordResetAttemptView,
  loadUserEmailDelivery,
  recordPasswordResetAttempt,
  serializeEmailDelivery,
  USER_EMAIL_OPS,
} from "@/features/emails/data/userDelivery";
import { prisma } from "@/shared/lib/prisma";
import { writeAuditLog } from "@/shared/lib/audit";
import { RATE_LIMITS, clientKey, consumeRateLimit } from "@/shared/lib/request-guard";
import { TEAM_COOKIE, appOrigin } from "@/shared/config/app";
import { clearTeamCookieOptions, shouldUseSecureCookie } from "@/shared/cookies/options";
import { viewWriteDenial } from "@/shared/lib/readOnlyGuard";
import { clearAdminViewOnLogout } from "@/features/admin-view/actions";

export async function loginAction(_prev: ActionFailure | undefined, formData: FormData) {
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    return failValidation(parsed.error.issues[0]?.message);
  }

  const loginKey = await clientKey("login");
  if (!(await consumeRateLimit(loginKey, RATE_LIMITS.login.limit, RATE_LIMITS.login.windowMs))) {
    return fail("AUTH_RATE_LIMITED");
  }

  const requested = safeInternalPath(String(formData.get("next") ?? "/area"));
  const account = await prisma.user.findUnique({
    where: { email: parsed.data.email.toLowerCase() },
    select: {
      emailVerified: true,
      passwordHash: true,
      lifecycleStatus: true,
      roles: { select: { role: true } },
    },
  });
  const home = landingPathForRoles(
    requested,
    account?.roles.map((role) => role.role) ?? [],
  );
  const destination =
    account?.passwordHash && account.lifecycleStatus === "ACTIVE" && !account.emailVerified
      ? emailVerificationPath(home)
      : home;

  try {
    await signIn("credentials", {
      email: parsed.data.email.toLowerCase(),
      password: parsed.data.password,
      redirectTo: destination,
    });
    return {};
  } catch (error) {
    if (error instanceof AuthError) {
      return fail("AUTH_INVALID_CREDENTIALS");
    }
    throw error;
  }
}

export async function logoutAction(formData?: FormData) {
  const next = String(formData?.get("next") ?? "/");
  const redirectTo = next.startsWith("/") && !next.startsWith("//") ? next : "/";
  const session = await auth();
  if (session?.user?.id) {
    await clearAdminViewOnLogout(session.user.id);
  }
  const headerList = await headers();
  const jar = await cookies();
  jar.set(TEAM_COOKIE, "", clearTeamCookieOptions(shouldUseSecureCookie(headerList.get("x-forwarded-proto"))));
  await signOut({ redirectTo });
}

export async function changePasswordAction(
  _prev: ActionState<{ ok?: boolean }> | undefined,
  formData: FormData,
): Promise<ActionState<{ ok?: boolean }>> {
  const denied = await viewWriteDenial();
  if (denied) return denied;
  const session = await auth();
  if (!session?.user?.id) redirect("/accedi?next=/area/account");
  const parsed = changePasswordSchema.safeParse({
    currentPassword: formData.get("currentPassword"),
    newPassword: formData.get("newPassword"),
    confirmPassword: formData.get("confirmPassword"),
  });
  if (!parsed.success) {
    return failValidation(parsed.error.issues[0]?.message);
  }
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, passwordHash: true },
  });
  if (!user?.passwordHash) return fail("AUTH_NO_LOCAL_PASSWORD");
  const matches = await verifyPassword(parsed.data.currentPassword, user.passwordHash);
  if (!matches) return fail("AUTH_CURRENT_PASSWORD_MISMATCH");
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(parsed.data.newPassword) },
  });
  await writeAuditLog({
    actorUserId: user.id,
    action: "PASSWORD_CHANGE",
    entityType: "User",
    entityId: user.id,
  });
  return { ok: true };
}

export async function requestPasswordResetAction(
  _prev:
    | {
        error?: string;
        sent?: boolean;
        remainingResends?: number;
        resendAvailableAt?: string | null;
        exhausted?: boolean;
        cooldown?: boolean;
      }
    | undefined,
  formData: FormData,
) {
  const parsed = requestResetSchema.safeParse({ email: formData.get("email") });
  const generic = (extra: {
    remainingResends?: number;
    resendAvailableAt?: string | null;
    exhausted?: boolean;
    cooldown?: boolean;
  } = {}) => ({
    sent: true as const,
    remainingResends: extra.remainingResends ?? 3,
    resendAvailableAt: extra.resendAvailableAt ?? null,
    exhausted: extra.exhausted ?? false,
    cooldown: extra.cooldown ?? false,
  });
  if (!parsed.success) return generic();
  const attempts = await loadPasswordResetAttemptView(parsed.data.email);
  if (!attempts.decision.allow) {
    return generic({
      remainingResends: attempts.remainingResends,
      resendAvailableAt: attempts.resendAvailableAt?.toISOString() ?? null,
      exhausted: attempts.decision.reason === "exhausted",
      cooldown: attempts.decision.reason === "cooldown",
    });
  }
  const rateKey = await clientKey(`reset:${parsed.data.email}`);
  if (!(await consumeRateLimit(rateKey, RATE_LIMITS.passwordReset.limit, RATE_LIMITS.passwordReset.windowMs))) {
    return generic({
      remainingResends: attempts.remainingResends,
      resendAvailableAt: attempts.resendAvailableAt?.toISOString() ?? null,
      cooldown: true,
    });
  }
  await recordPasswordResetAttempt(parsed.data.email);
  const remaining = Math.max(0, attempts.remainingResends - (attempts.totalSends === 0 ? 0 : 1));
  const user = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  if (user?.passwordHash) {
    const token = createInviteToken();
    await createPasswordResetToken(parsed.data.email, token);
    const resetUrl = `${appOrigin()}/recupera-password/${token}`;
    const nonce = createInviteToken();
    await dispatchOutboundEmail({
      idempotencyKey:
        attempts.totalSends === 0
          ? `password-reset:${user.id}:${nonce}`
          : userEmailResendIdempotencyKey(`password-reset:${user.id}:${nonce}`),
      purpose: "password-reset",
      templateKey: "password-reset",
      to: parsed.data.email,
      userId: user.id,
      recipientKind: "USER",
      variables: { resetUrl, title: "Reimposta la password" },
      sourceEntityType: "User",
      sourceEntityId: user.id,
    });
  }
  const nextRemaining = attempts.totalSends === 0 ? attempts.remainingResends : remaining;
  return generic({
    remainingResends: nextRemaining,
    resendAvailableAt: new Date(Date.now() + 60 * 1000).toISOString(),
  });
}

export async function resetPasswordAction(
  _prev: ActionFailure | undefined,
  formData: FormData,
) {
  const parsed = resetPasswordSchema.safeParse({
    token: formData.get("token"),
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
  });
  if (!parsed.success) {
    return failValidation(parsed.error.issues[0]?.message);
  }
  if (!isWellFormedInviteToken(parsed.data.token)) {
    return fail("AUTH_RESET_TOKEN_INVALID");
  }
  const found = await findPasswordResetByToken(parsed.data.token);
  if (!found) {
    return fail("AUTH_RESET_TOKEN_INVALID");
  }
  const consumed = await consumePasswordResetToken(found.email, parsed.data.token);
  if (!consumed.ok) {
    return fail("AUTH_RESET_TOKEN_INVALID");
  }
  const user = await prisma.user.findUnique({ where: { email: found.email } });
  if (!user) {
    return fail("AUTH_RESET_TOKEN_INVALID");
  }
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(parsed.data.password) },
  });
  await writeAuditLog({
    actorUserId: user.id,
    action: "PASSWORD_RESET",
    entityType: "User",
    entityId: user.id,
  });
  redirect("/accedi");
}

export async function verifyEmailCodeAction(
  _prev: ActionFailure | undefined,
  formData: FormData,
): Promise<ActionFailure | undefined> {
  const denied = await viewWriteDenial();
  if (denied) return denied;
  const session = await auth();
  const destination = pathAfterEmailVerification(String(formData.get("next") ?? ""));
  if (!session?.user?.id) {
    redirect(`/accedi?next=${encodeURIComponent(emailVerificationPath(destination))}`);
  }
  if (!normalizeEmailVerifyCode(String(formData.get("code") ?? ""))) {
    return fail("AUTH_EMAIL_CODE_INVALID");
  }

  const rateKey = await clientKey(`email-verify:${session.user.id}`);
  if (!(await consumeRateLimit(rateKey, RATE_LIMITS.emailVerify.limit, RATE_LIMITS.emailVerify.windowMs))) {
    return fail("AUTH_RATE_LIMITED");
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, email: true, emailVerified: true, roles: { select: { role: true } } },
  });
  if (!user) return fail("AUTH_ACCOUNT_MISSING");
  const home = landingPathForRoles(
    destination,
    user.roles.map((role) => role.role),
  );
  if (user.emailVerified) redirect(home);

  const confirmed = await confirmEmailVerificationCode({
    userId: user.id,
    email: user.email,
    code: String(formData.get("code") ?? ""),
  });
  if (!confirmed.ok) {
    if (confirmed.reason === "expired") return fail("AUTH_EMAIL_CODE_EXPIRED");
    if (confirmed.reason === "locked") return fail("AUTH_EMAIL_CODE_LOCKED");
    return fail("AUTH_EMAIL_CODE_INVALID");
  }

  await writeAuditLog({
    actorUserId: confirmed.userId,
    action: "EMAIL_VERIFY",
    entityType: "User",
    entityId: confirmed.userId,
  });
  redirect(home);
}

export async function resendEmailVerificationAction(): Promise<
  ActionFailure | { sent: true; delivery: ReturnType<typeof serializeEmailDelivery> }
> {
  const denied = await viewWriteDenial();
  if (denied) return denied;
  const session = await auth();
  if (!session?.user?.id) redirect("/accedi?next=/verifica-email");
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, email: true, emailVerified: true },
  });
  if (!user) return fail("AUTH_ACCOUNT_MISSING");
  const emptyDelivery = {
    state: "accepted" as const,
    remainingResends: 3,
    resendAvailableAt: null,
    contactSupport: false,
  };
  if (user.emailVerified) return { sent: true, delivery: emptyDelivery };
  const delivery = await loadUserEmailDelivery(USER_EMAIL_OPS.verify(user.id, user.email));
  if (!delivery.decision.allow) return failUserEmailResend(delivery.decision.reason);
  const rateKey = await clientKey(`email-verify-resend:${user.id}`);
  if (
    !(await consumeRateLimit(rateKey, RATE_LIMITS.emailVerifyResend.limit, RATE_LIMITS.emailVerifyResend.windowMs))
  ) {
    return fail("AUTH_RATE_LIMITED");
  }
  const sent = await sendEmailVerification({
    userId: user.id,
    email: user.email,
    userResend: delivery.totalSends > 0,
  });
  if (!sent.sent && sent.reason === "cooldown") return fail("AUTH_EMAIL_CODE_COOLDOWN");
  if (!sent.sent) return fail("EMAIL_SEND_FAILED");
  const next = await loadUserEmailDelivery(USER_EMAIL_OPS.verify(user.id, user.email));
  return { sent: true, delivery: serializeEmailDelivery(next) };
}

export async function changeUnverifiedEmailAction(
  _prev: ActionFailure | { changed?: true; unchanged?: true } | undefined,
  formData: FormData,
): Promise<ActionFailure | { changed: true } | { unchanged: true }> {
  const denied = await viewWriteDenial();
  if (denied) return denied;
  const session = await auth();
  if (!session?.user?.id) redirect("/accedi?next=/verifica-email");

  const parsed = changeUnverifiedEmailSchema.safeParse({ email: formData.get("email") });
  if (!parsed.success) return failValidation(parsed.error.issues[0]?.message);

  const rateKey = await clientKey(`email-change:${session.user.id}`);
  if (!(await consumeRateLimit(rateKey, RATE_LIMITS.emailChange.limit, RATE_LIMITS.emailChange.windowMs))) {
    return fail("AUTH_RATE_LIMITED");
  }

  try {
    const result = await changeUnverifiedEmail({ userId: session.user.id, nextEmail: parsed.data.email });
    if (!result.ok) {
      if (result.reason === "verified") return fail("AUTH_EMAIL_CHANGE_FORBIDDEN");
      if (result.reason === "missing") return fail("AUTH_ACCOUNT_MISSING");
      return fail("AUTH_EMAIL_CHANGE_UNAVAILABLE");
    }
    if (result.unchanged) return { unchanged: true };
    await writeAuditLog({
      actorUserId: session.user.id,
      action: "EMAIL_CHANGE",
      entityType: "User",
      entityId: session.user.id,
    });
    return { changed: true };
  } catch {
    return fail("SYSTEM_UNEXPECTED");
  }
}
