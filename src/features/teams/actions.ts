"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { AuthError } from "next-auth";
import { auth, signIn } from "@/auth";
import { authorize } from "@/shared/authz/authorize";
import { getActorByUserId, representativeTeamIds } from "@/shared/authz/getActor";
import { writeAuditLog } from "@/shared/lib/audit";
import { logger } from "@/shared/lib/logger";
import { dispatchOutboundEmail } from "@/features/emails/data/dispatch";
import { failUserEmailResend, loadUserEmailDelivery, USER_EMAIL_OPS } from "@/features/emails/data/userDelivery";
import { userEmailResendIdempotencyKey } from "@/features/emails/domain/delivery";
import { BULK_INVITE_MAX, TEAM_COOKIE, appOrigin } from "@/shared/config/app";
import { shouldUseSecureCookie, teamCookieOptions } from "@/shared/cookies/options";
import {
  RATE_LIMITS,
  clientKey,
  consumeRateLimit,
  userAgentAndIp,
} from "@/shared/lib/request-guard";
import {
  decideRedeemPath,
  decideTeamJoinPath,
  inviteCreateBlocker,
  inviteCreateBlockerCode,
  inviteOutcomeCode,
  redeemPathCode,
} from "@/features/teams/domain/invite";
import { fail, failValidation, userMessage, type ActionFailure, type ActionState } from "@/shared/errors";
import { prisma } from "@/shared/lib/prisma";
import { viewWriteDenial } from "@/shared/lib/readOnlyGuard";
import { parseBulkInviteCsv } from "@/features/teams/domain/bulk";
import { registrationReminder } from "@/features/teams/domain/reminder";
import { extractInviteToken, isWellFormedInviteToken } from "@/features/teams/domain/token";
import { ensureEmailVerification } from "@/features/auth/data/emailVerification";
import { emailVerificationPath } from "@/features/auth/domain/verify";
import { isRegistrationWindowOpen } from "@/features/registrations/domain/window";
import { loadPlayerWorkspace, refreshProjectedRegistrationStatus } from "@/features/registrations/data/workspace";
import { createNotification } from "@/features/notifications/data/notifications";
import {
  attachExistingUserToInvite,
  attachExistingUserToTeamLink,
  createAccountFromInvite,
  createAccountFromTeamLink,
  designateTeamCoach,
  enrollRepresentativeOnTeam,
  isConstraintError,
  createPlayerInvite,
  findInviteByPlainToken,
  findTeamByRegistrationToken,
  getPlayerInviteForTeam,
  getTeamForActor,
  loadRedeemContext,
  revokePlayerInvite,
} from "@/features/teams/data/invites";
import { updateMembershipRoster } from "@/features/teams/data/roster";
import { confirmTeamRoster, teamHasRosterLock } from "@/features/teams/data/rosterConfirmation";
import {
  createInviteSchema,
  joinTeamSchema,
  participantCategorySchema,
  redeemInviteSchema,
  representativeJoinSchema,
} from "@/features/teams/schemas/invite";
import { confirmRosterSchema } from "@/features/teams/schemas/rosterConfirmation";
import { removePlayerFromTeam } from "@/features/admin/data/lifecycle";
import { removePlayerSchema } from "@/features/admin/schemas/lifecycle";

function joinFailureCode(reason: string) {
  switch (reason) {
    case "roster_locked":
      return "TEAM_ROSTER_LOCKED" as const;
    case "staff_limit":
      return "TEAM_STAFF_LIMIT" as const;
    case "category_conflict":
      return "TEAM_STAFF_CATEGORY_CONFLICT" as const;
    case "already_on_team":
      return "INVITE_ALREADY_ON_TEAM" as const;
    case "edition_conflict":
      return "INVITE_EDITION_CONFLICT" as const;
    case "identity_conflict":
      return "TEAM_STAFF_CATEGORY_CONFLICT" as const;
    case "login_required":
      return "INVITE_LOGIN_REQUIRED" as const;
    case "wrong_session_email":
      return "INVITE_WRONG_SESSION" as const;
    default:
      return inviteOutcomeCode(reason);
  }
}

export async function createInviteAction(
  _prev: ActionState<{ redeemUrl?: string }> | undefined,
  formData: FormData,
): Promise<ActionState<{ redeemUrl?: string }>> {
  const denied = await viewWriteDenial();
  if (denied) return denied;
  const session = await auth();
  if (!session?.user?.id) {
    return fail("AUTH_SESSION_REQUIRED");
  }

  const actor = await getActorByUserId(session.user.id);
  if (!actor) return fail("AUTH_ACCOUNT_MISSING");

  const parsed = createInviteSchema.safeParse({
    teamId: formData.get("teamId"),
    email: formData.get("email"),
    firstName: formData.get("firstName") || undefined,
    lastName: formData.get("lastName") || undefined,
  });
  if (!parsed.success) {
    return failValidation(parsed.error.issues[0]?.message);
  }

  const decision = authorize(actor, "team:invite", { teamId: parsed.data.teamId });
  if (!decision.allow) {
    return fail("FORBIDDEN_TEAM_INVITE");
  }

  const team = await getTeamForActor(parsed.data.teamId);
  if (!team) {
    return fail("TEAM_NOT_FOUND");
  }
  if (
    !authorize(actor, "team:invite", {
      teamId: team.id,
      competitionId: team.edition.competitionId,
    }).allow
  ) {
    return fail("FORBIDDEN_TEAM_INVITE");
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

  const context = await loadRedeemContext(parsed.data.email);
  const blocker = inviteCreateBlocker(
    parsed.data.teamId,
    team.editionId,
    context.existingRegistrations,
  );
  if (blocker) {
    return fail(inviteCreateBlockerCode(blocker));
  }
  if (await teamHasRosterLock(team.id)) {
    return fail("TEAM_ROSTER_LOCKED");
  }

  const rateKey = await clientKey(`invite:${session.user.id}`);
  if (!(await consumeRateLimit(rateKey, RATE_LIMITS.inviteCreate.limit, RATE_LIMITS.inviteCreate.windowMs))) {
    return fail("INVITE_RATE_LIMITED");
  }

  const { invite, redeemUrl } = await createPlayerInvite({
    ...parsed.data,
    invitedByUserId: session.user.id,
    origin: appOrigin(),
  });

  await dispatchOutboundEmail({
    idempotencyKey: `invite:${invite.id}:create`,
    purpose: "player-invite",
    templateKey: "player-invite",
    to: parsed.data.email,
    recipientKind: "USER",
    variables: {
      teamName: invite.team.name,
      nome_squadra: invite.team.name,
      redeemUrl,
    },
    sourceEntityType: "TeamPlayerInvite",
    sourceEntityId: invite.teamId,
    actorUserId: session.user.id,
  });

  const trace = await userAgentAndIp();
  await writeAuditLog({
    actorUserId: session.user.id,
    action: "INVITE_CREATE",
    entityType: "PlayerInvite",
    entityId: invite.id,
    metadata: { teamId: invite.teamId },
    ...trace,
  });

  logger.info("invite.created", { teamId: invite.teamId, userId: session.user.id });
  revalidatePath("/squadra");
  revalidatePath("/squadra/inviti");
  return { redeemUrl };
}

export async function revokeInviteAction(formData: FormData) {
  if (await viewWriteDenial()) redirect("/squadra/inviti");
  const session = await auth();
  if (!session?.user?.id) redirect("/accedi");

  const actor = await getActorByUserId(session.user.id);
  if (!actor) redirect("/accedi");

  const teamId = String(formData.get("teamId") ?? "");
  const inviteId = String(formData.get("inviteId") ?? "");
  if (!teamId || !inviteId) return;

  const decision = authorize(actor, "team:invite", { teamId });
  if (!decision.allow) return;

  const team = await getTeamForActor(teamId);
  if (!team || !authorize(actor, "team:invite", { teamId: team.id, competitionId: team.edition.competitionId }).allow) {
    return;
  }

  const revoked = await revokePlayerInvite(inviteId, team.id);
  if (revoked) {
    const trace = await userAgentAndIp();
    await writeAuditLog({
      actorUserId: session.user.id,
      action: "INVITE_REVOKE",
      entityType: "PlayerInvite",
      entityId: inviteId,
      metadata: { teamId },
      ...trace,
    });
    revalidatePath("/squadra");
    revalidatePath("/squadra/inviti");
  }
}

export async function submitInviteTokenAction(
  _prev: ActionFailure | undefined,
  formData: FormData,
) {
  const denied = await viewWriteDenial();
  if (denied) return denied;
  const token = extractInviteToken(String(formData.get("token") ?? ""));
  if (!token) {
    return fail("INVITE_TOKEN_MALFORMED");
  }
  redirect(`/invito/${token}`);
}

export async function redeemInviteAction(
  _prev: ActionFailure | undefined,
  formData: FormData,
) {
  const denied = await viewWriteDenial();
  if (denied) return denied;
  const parsed = redeemInviteSchema.safeParse({
    token: formData.get("token"),
    firstName: formData.get("firstName"),
    lastName: formData.get("lastName"),
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
  });
  if (!parsed.success) {
    return failValidation(parsed.error.issues[0]?.message);
  }
  if (!isWellFormedInviteToken(parsed.data.token)) {
    return fail("INVITE_INVALID");
  }

  const rateKey = await clientKey("redeem");
  if (!(await consumeRateLimit(rateKey, RATE_LIMITS.inviteRedeem.limit, RATE_LIMITS.inviteRedeem.windowMs))) {
    return fail("INVITE_RATE_LIMITED");
  }

  const found = await findInviteByPlainToken(parsed.data.token);
  if (!found || found.inspection.outcome !== "redeemable") {
    return fail(inviteOutcomeCode(found?.inspection.outcome ?? "invalid"));
  }

  const session = await auth();
  const context = await loadRedeemContext(found.inspection.email);
  const path = decideRedeemPath({
    inspection: found.inspection,
    existingUser: context.existingUser,
    session: session?.user?.id
      ? { userId: session.user.id, email: session.user.email ?? "" }
      : null,
    existingRegistrations: context.existingRegistrations,
  });

  if (path.path !== "create_account") {
    return fail(redeemPathCode(path.path));
  }

  try {
    const result = await createAccountFromInvite(parsed.data);
    if (!result.ok) {
      return fail(inviteOutcomeCode(result.reason));
    }

    const trace = await userAgentAndIp();
    await writeAuditLog({
      actorUserId: result.user.id,
      action: "INVITE_REDEEM",
      entityType: "User",
      entityId: result.user.id,
      metadata: { teamName: result.teamName },
      ...trace,
    });

    const status = await ensureEmailVerification({ userId: result.user.id, email: result.user.email });
    const destination = status.verified ? "/area" : emailVerificationPath("/area");

    await signIn("credentials", {
      email: result.user.email,
      password: parsed.data.password,
      redirectTo: destination,
    });
    return {};
  } catch (error) {
    if (error instanceof Error && error.message === "INVITE_RACE") {
      return fail("INVITE_ALREADY_USED");
    }
    if (error instanceof AuthError) {
      return fail("AUTH_ACCOUNT_CREATED_LOGIN_FAILED");
    }
    throw error;
  }
}

export async function attachInviteAction(formData: FormData) {
  if (await viewWriteDenial()) redirect("/area");
  const token = String(formData.get("token") ?? "");
  const session = await auth();
  if (!session?.user?.id || !session.user.email) {
    redirect(`/accedi?next=${encodeURIComponent(`/invito/${token}`)}`);
  }

  if (!isWellFormedInviteToken(token)) {
    return fail("INVITE_INVALID");
  }

  const found = await findInviteByPlainToken(token);
  if (!found || found.inspection.outcome !== "redeemable") {
    return fail(inviteOutcomeCode(found?.inspection.outcome ?? "invalid"));
  }

  const context = await loadRedeemContext(found.inspection.email);
  const path = decideRedeemPath({
    inspection: found.inspection,
    existingUser: context.existingUser,
    session: { userId: session.user.id, email: session.user.email },
    existingRegistrations: context.existingRegistrations,
  });

  if (path.path === "already_on_team") {
    const status = await ensureEmailVerification({ userId: session.user.id, email: session.user.email });
    redirect(status.verified ? "/area" : emailVerificationPath("/area"));
  }
  if (path.path !== "attach_existing") {
    return fail(redeemPathCode(path.path));
  }

  try {
    const result = await attachExistingUserToInvite({
      token,
      userId: session.user.id,
      email: session.user.email,
    });
    if (!result.ok) {
      return fail(inviteOutcomeCode(result.reason));
    }
    const trace = await userAgentAndIp();
    await writeAuditLog({
      actorUserId: session.user.id,
      action: "INVITE_ATTACH",
      entityType: "PlayerInvite",
      entityId: found.invite.id,
      ...trace,
    });
    const status = await ensureEmailVerification({ userId: session.user.id, email: session.user.email });
    redirect(status.verified ? "/area" : emailVerificationPath("/area"));
  } catch (error) {
    if (error instanceof Error && error.message === "INVITE_RACE") {
      return fail("INVITE_ALREADY_USED");
    }
    throw error;
  }
}

export async function joinTeamAction(
  _prev: ActionFailure | undefined,
  formData: FormData,
) {
  const denied = await viewWriteDenial();
  if (denied) return denied;
  const categoryRaw = formData.get("category");
  // #region agent log
  fetch("http://127.0.0.1:7693/ingest/5c6b6d7d-171d-41fc-8f12-2fa6a7b3b82d", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Debug-Session-Id": "3862ef" },
    body: JSON.stringify({
      sessionId: "3862ef",
      runId: "pre-fix",
      hypothesisId: "A",
      location: "src/features/teams/actions.ts:joinTeamAction",
      message: "joinTeamAction received form fields",
      data: {
        hasCategory: typeof categoryRaw === "string" && categoryRaw.length > 0,
        category: typeof categoryRaw === "string" ? categoryRaw : String(categoryRaw),
        hasEmail: Boolean(formData.get("email")),
        hasToken: Boolean(formData.get("token")),
      },
      timestamp: Date.now(),
    }),
  }).catch(() => undefined);
  // #endregion
  const parsed = joinTeamSchema.safeParse({
    token: formData.get("token"),
    email: formData.get("email"),
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
    category: formData.get("category"),
  });
  if (!parsed.success) {
    const categoryIssue = parsed.error.issues.some((issue) => issue.path.includes("category"));
    // #region agent log
    fetch("http://127.0.0.1:7693/ingest/5c6b6d7d-171d-41fc-8f12-2fa6a7b3b82d", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Debug-Session-Id": "3862ef" },
      body: JSON.stringify({
        sessionId: "3862ef",
        runId: "pre-fix",
        hypothesisId: "A",
        location: "src/features/teams/actions.ts:joinTeamAction:parseFail",
        message: "joinTeamSchema rejected input",
        data: {
          categoryIssue,
          issuePaths: parsed.error.issues.map((issue) => issue.path.join(".")),
        },
        timestamp: Date.now(),
      }),
    }).catch(() => undefined);
    // #endregion
    return failValidation(
      categoryIssue
        ? "Scegli se partecipi come giocatore o come staff tecnico."
        : parsed.error.issues[0]?.message,
    );
  }
  if (!isWellFormedInviteToken(parsed.data.token)) {
    return fail("INVITE_INVALID");
  }

  const rateKey = await clientKey("redeem");
  if (!(await consumeRateLimit(rateKey, RATE_LIMITS.inviteRedeem.limit, RATE_LIMITS.inviteRedeem.windowMs))) {
    return fail("INVITE_RATE_LIMITED");
  }

  const team = await findTeamByRegistrationToken(parsed.data.token);
  if (!team) return fail("INVITE_INVALID");
  if (
    !isRegistrationWindowOpen({
      isActive: team.edition.isActive,
      registrationOpensAt: team.edition.registrationOpensAt,
      registrationClosesAt: team.edition.registrationClosesAt,
    })
  ) {
    return fail("REGISTRATION_WINDOW_CLOSED");
  }
  if (parsed.data.category === "PLAYER" && team.rosterConfirmedAt) {
    return fail("TEAM_ROSTER_LOCKED");
  }

  const session = await auth();
  const context = await loadRedeemContext(parsed.data.email);
  const path = decideTeamJoinPath({
    email: parsed.data.email,
    teamId: team.id,
    editionId: team.editionId,
    existingUser: context.existingUser,
    session: session?.user?.id
      ? { userId: session.user.id, email: session.user.email ?? "" }
      : null,
    existingRegistrations: context.existingRegistrations,
  });
  if (path.path !== "create_account") {
    return fail(redeemPathCode(path.path));
  }

  try {
    const result = await createAccountFromTeamLink(parsed.data);
    if (!result.ok) return fail(joinFailureCode(result.reason));

    const trace = await userAgentAndIp();
    await writeAuditLog({
      actorUserId: result.user.id,
      action: "TEAM_LINK_JOIN",
      entityType: "Team",
      entityId: result.teamId,
      metadata: { teamName: result.teamName, category: parsed.data.category },
      ...trace,
    });

    const status = await ensureEmailVerification({ userId: result.user.id, email: result.user.email });
    const destination = status.verified ? "/area" : emailVerificationPath("/area");
    // #region agent log
    fetch("http://127.0.0.1:7693/ingest/5c6b6d7d-171d-41fc-8f12-2fa6a7b3b82d", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Debug-Session-Id": "3862ef" },
      body: JSON.stringify({
        sessionId: "3862ef",
        runId: "pre-fix",
        hypothesisId: "D",
        location: "src/features/teams/actions.ts:joinTeamAction:signIn",
        message: "joinTeamAction about to signIn",
        data: {
          destinationHasVerify: destination.includes("verifica-email"),
          category: parsed.data.category,
        },
        timestamp: Date.now(),
      }),
    }).catch(() => undefined);
    // #endregion

    await signIn("credentials", {
      email: result.user.email,
      password: parsed.data.password,
      redirectTo: destination,
    });
    return {};
  } catch (error) {
    if (isConstraintError(error, "STAFF_LIMIT_REACHED")) return fail("TEAM_STAFF_LIMIT");
    if (error instanceof AuthError) {
      return fail("AUTH_ACCOUNT_CREATED_LOGIN_FAILED");
    }
    throw error;
  }
}

export async function attachTeamLinkAction(formData: FormData) {
  if (await viewWriteDenial()) redirect("/area");
  const token = String(formData.get("token") ?? "");
  const session = await auth();
  if (!session?.user?.id || !session.user.email) {
    redirect(`/accedi?next=${encodeURIComponent(`/iscrizione/${token}`)}`);
  }
  if (!isWellFormedInviteToken(token)) return fail("INVITE_INVALID");

  const rateKey = await clientKey("redeem");
  if (!(await consumeRateLimit(rateKey, RATE_LIMITS.inviteRedeem.limit, RATE_LIMITS.inviteRedeem.windowMs))) {
    return fail("INVITE_RATE_LIMITED");
  }

  const team = await findTeamByRegistrationToken(token);
  if (!team) return fail("INVITE_INVALID");
  if (
    !isRegistrationWindowOpen({
      isActive: team.edition.isActive,
      registrationOpensAt: team.edition.registrationOpensAt,
      registrationClosesAt: team.edition.registrationClosesAt,
    })
  ) {
    return fail("REGISTRATION_WINDOW_CLOSED");
  }

  const context = await loadRedeemContext(session.user.email);
  const path = decideTeamJoinPath({
    email: session.user.email,
    teamId: team.id,
    editionId: team.editionId,
    existingUser: context.existingUser,
    session: { userId: session.user.id, email: session.user.email },
    existingRegistrations: context.existingRegistrations,
  });
  if (path.path === "already_on_team") {
    const status = await ensureEmailVerification({ userId: session.user.id, email: session.user.email });
    redirect(status.verified ? "/area" : emailVerificationPath("/area"));
  }
  if (path.path !== "attach_existing") return fail(redeemPathCode(path.path));

  const category = participantCategorySchema.safeParse(formData.get("category"));
  if (!category.success) {
    return failValidation("Scegli se partecipi come giocatore o come staff tecnico.");
  }
  if (category.data === "PLAYER" && team.rosterConfirmedAt) {
    return fail("TEAM_ROSTER_LOCKED");
  }

  let result: Awaited<ReturnType<typeof attachExistingUserToTeamLink>>;
  try {
    result = await attachExistingUserToTeamLink({
      token,
      userId: session.user.id,
      email: session.user.email,
      category: category.data,
    });
  } catch (error) {
    if (isConstraintError(error, "STAFF_LIMIT_REACHED")) return fail("TEAM_STAFF_LIMIT");
    throw error;
  }
  if (!result.ok) return fail(joinFailureCode(result.reason));

  const trace = await userAgentAndIp();
  await writeAuditLog({
    actorUserId: session.user.id,
    action: "TEAM_LINK_JOIN",
    entityType: "Team",
    entityId: result.teamId,
    metadata: { teamName: result.teamName, category: category.data },
    ...trace,
  });
  const status = await ensureEmailVerification({ userId: session.user.id, email: session.user.email });
  redirect(status.verified ? "/area" : emailVerificationPath("/area"));
}

async function requireTeamAction(
  teamId: string,
  action: "team:invite" | "team:update_roster" | "team:read" | "team:remove_player",
) {
  const denied = await viewWriteDenial();
  if (denied) return denied;
  const session = await auth();
  if (!session?.user?.id) return fail("AUTH_SESSION_REQUIRED");
  const actor = await getActorByUserId(session.user.id);
  if (!actor) return fail("AUTH_ACCOUNT_MISSING");
  const team = await getTeamForActor(teamId);
  if (!team) return fail("TEAM_NOT_FOUND");
  if (
    !authorize(actor, action, {
      teamId: team.id,
      competitionId: team.edition.competitionId,
    }).allow
  ) {
    return fail("FORBIDDEN_TEAM_MANAGE");
  }
  return { session, actor };
}

export async function requireRepresentativeTeamId() {
  const { getRequestIdentity } = await import("@/shared/authz/requestIdentity");
  const identity = await getRequestIdentity();
  if (!identity) redirect("/accedi?next=/squadra");
  const session = { user: { id: identity.sessionUserId, email: identity.sessionEmail } };
  const actor = identity.subjectActor;
  const teamIds = representativeTeamIds(actor);
  if (teamIds.length === 0 && !actor.roles.some((role) => role.role === "ORGANIZATION_ADMIN" || role.role === "SUPER_ADMIN")) {
    redirect("/area");
  }
  return { actor, session, teamIds };
}

function isDenied(
  access: ActionFailure | { session: { user?: { id?: string | null } | null } },
): access is ActionFailure {
  return "code" in access;
}

export async function selectTeamAction(formData: FormData) {
  const teamId = String(formData.get("teamId") ?? "");
  const access = await requireTeamAction(teamId, "team:read");
  if (isDenied(access)) return;
  const jar = await cookies();
  const headerList = await headers();
  jar.set(TEAM_COOKIE, teamId, teamCookieOptions(shouldUseSecureCookie(headerList.get("x-forwarded-proto"))));
  revalidatePath("/squadra");
  revalidatePath("/squadra/inviti");
  revalidatePath("/squadra/scuola");
  revalidatePath("/squadra/conferma");
  revalidatePath("/squadra/pagamenti");
  revalidatePath("/area");
}

export async function resendInviteAction(
  _prev: ActionState<{ redeemUrl?: string }> | undefined,
  formData: FormData,
): Promise<ActionState<{ redeemUrl?: string }>> {
  const teamId = String(formData.get("teamId") ?? "");
  const inviteId = String(formData.get("inviteId") ?? "");
  const access = await requireTeamAction(teamId, "team:invite");
  if (isDenied(access)) return access;
  const team = await getTeamForActor(teamId);
  if (!team) return fail("TEAM_NOT_FOUND");
  if (
    !isRegistrationWindowOpen({
      isActive: team.edition.isActive,
      registrationOpensAt: team.edition.registrationOpensAt,
      registrationClosesAt: team.edition.registrationClosesAt,
    })
  ) {
    return fail("REGISTRATION_WINDOW_CLOSED");
  }
  if (await teamHasRosterLock(team.id)) {
    return fail("TEAM_ROSTER_LOCKED");
  }
  const existing = await getPlayerInviteForTeam(inviteId, teamId);
  if (!existing) return fail("INVITE_NOT_FOUND");
  const delivery = await loadUserEmailDelivery(USER_EMAIL_OPS.playerInvite(teamId, existing.email));
  if (!delivery.decision.allow) return failUserEmailResend(delivery.decision.reason);
  const rateKey = await clientKey(`invite:${access.session!.user!.id}`);
  if (!(await consumeRateLimit(rateKey, RATE_LIMITS.inviteCreate.limit, RATE_LIMITS.inviteCreate.windowMs))) {
    return fail("INVITE_RATE_LIMITED");
  }
  const { invite, redeemUrl } = await createPlayerInvite({
    teamId,
    email: existing.email,
    firstName: existing.firstName ?? undefined,
    lastName: existing.lastName ?? undefined,
    invitedByUserId: access.session!.user!.id,
    origin: appOrigin(),
  });
  const dispatched = await dispatchOutboundEmail({
    idempotencyKey: userEmailResendIdempotencyKey(`invite:${teamId}:${existing.email}:${invite.id}`),
    purpose: "player-invite",
    templateKey: "player-invite",
    to: existing.email,
    recipientKind: "USER",
    variables: { teamName: invite.team.name, nome_squadra: invite.team.name, redeemUrl },
    sourceEntityType: "TeamPlayerInvite",
    sourceEntityId: teamId,
    actorUserId: access.session!.user!.id,
  });
  if (dispatched.status === "FAILED") return fail("EMAIL_SEND_FAILED");
  await writeAuditLog({
    actorUserId: access.session!.user!.id,
    action: "INVITE_RESEND",
    entityType: "PlayerInvite",
    entityId: invite.id,
    metadata: { teamId, previousInviteId: inviteId },
  });
  revalidatePath("/squadra");
  revalidatePath("/squadra/inviti");
  return { redeemUrl };
}

export async function bulkInviteAction(
  _prev: ActionState<{ created?: number; errors?: { line: number; message: string }[] }> | undefined,
  formData: FormData,
): Promise<ActionState<{ created?: number; errors?: { line: number; message: string }[] }>> {
  const teamId = String(formData.get("teamId") ?? "");
  const csv = String(formData.get("csv") ?? "");
  const access = await requireTeamAction(teamId, "team:invite");
  if (isDenied(access)) return access;
  const team = await getTeamForActor(teamId);
  if (!team) return fail("TEAM_NOT_FOUND");
  if (
    !isRegistrationWindowOpen({
      isActive: team.edition.isActive,
      registrationOpensAt: team.edition.registrationOpensAt,
      registrationClosesAt: team.edition.registrationClosesAt,
    })
  ) {
    return fail("REGISTRATION_WINDOW_CLOSED");
  }
  if (await teamHasRosterLock(team.id)) {
    return fail("TEAM_ROSTER_LOCKED");
  }
  const rateKey = await clientKey(`bulk-invite:${access.session!.user!.id}`);
  if (!(await consumeRateLimit(rateKey, RATE_LIMITS.bulkInvite.limit, RATE_LIMITS.bulkInvite.windowMs))) {
    return fail("TEAM_BULK_RATE_LIMITED");
  }
  const parsed = parseBulkInviteCsv(csv, BULK_INVITE_MAX);
  const origin = appOrigin();
  let created = 0;
  const errors = [...parsed.errors];
  for (const row of parsed.rows) {
    const context = await loadRedeemContext(row.email);
    const blocker = inviteCreateBlocker(teamId, team.editionId, context.existingRegistrations);
    if (blocker) {
      errors.push({
        line: 0,
        message: `${row.email}: ${blocker === "already_on_team" ? userMessage("TEAM_PLAYER_ALREADY_ON_TEAM") : userMessage("TEAM_EDITION_CONFLICT")}`,
      });
      continue;
    }
    const { invite, redeemUrl } = await createPlayerInvite({
      teamId,
      email: row.email,
      firstName: row.firstName,
      lastName: row.lastName,
      invitedByUserId: access.session!.user!.id,
      origin,
    });
    await dispatchOutboundEmail({
      idempotencyKey: `invite:${invite.id}:create`,
      purpose: "player-invite",
      templateKey: "player-invite",
      to: row.email,
      recipientKind: "USER",
      variables: { teamName: invite.team.name, nome_squadra: invite.team.name, redeemUrl },
      sourceEntityType: "TeamPlayerInvite",
      sourceEntityId: teamId,
      actorUserId: access.session!.user!.id,
    });
    created += 1;
  }
  await writeAuditLog({
    actorUserId: access.session!.user!.id,
    action: "INVITE_BULK",
    entityType: "Team",
    entityId: teamId,
    metadata: { created, errors: errors.length },
  });
  revalidatePath("/squadra");
  revalidatePath("/squadra/inviti");
  return { created, errors };
}

export async function nudgeRegistrationAction(
  _prev: ActionFailure | undefined,
  formData: FormData,
): Promise<ActionFailure | { ok: true }> {
  const teamId = String(formData.get("teamId") ?? "");
  const userId = String(formData.get("userId") ?? "");
  const access = await requireTeamAction(teamId, "team:invite");
  if (isDenied(access)) return access;
  const rateKey = await clientKey(`nudge:${access.session.user!.id}`);
  if (!(await consumeRateLimit(rateKey, RATE_LIMITS.registrationNudge.limit, RATE_LIMITS.registrationNudge.windowMs))) {
    return fail("RATE_LIMITED");
  }
  const workspace = await loadPlayerWorkspace(userId);
  if (!workspace || workspace.registration.teamId !== teamId) return fail("FORBIDDEN_TEAM_MANAGE");
  const pending = workspace.checklist
    .filter((item) => item.status === "todo" || item.status === "attention")
    .map((item) => item.code);
  const message = registrationReminder(pending);
  await createNotification({
    userId,
    type: message.type,
    title: message.title,
    body: message.body,
  });
  await writeAuditLog({
    actorUserId: access.session!.user!.id,
    action: "REGISTRATION_REMINDER",
    entityType: "User",
    entityId: userId,
    metadata: { teamId },
  });
  revalidatePath("/squadra");
  return { ok: true as const };
}

export async function updateRosterRowAction(formData: FormData) {
  const teamId = String(formData.get("teamId") ?? "");
  const membershipId = String(formData.get("membershipId") ?? "");
  const jerseyNumber = String(formData.get("jerseyNumber") ?? "").trim() || null;
  const rosterRole = String(formData.get("rosterRole") ?? "").trim() || null;
  const access = await requireTeamAction(teamId, "team:update_roster");
  if (isDenied(access)) return;
  if (!membershipId) return;
  if (await teamHasRosterLock(teamId)) return;
  await updateMembershipRoster({ membershipId, teamId, jerseyNumber, rosterRole });
  revalidatePath("/squadra");
  revalidatePath("/area/squadra");
}

export async function removePlayerAction(
  _prev: ActionFailure | { ok: true } | undefined,
  formData: FormData,
): Promise<ActionFailure | { ok: true }> {
  const parsed = removePlayerSchema.safeParse({
    teamId: formData.get("teamId"),
    membershipId: formData.get("membershipId"),
    confirm: formData.get("confirm"),
  });
  if (!parsed.success) {
    return failValidation(parsed.error.issues[0]?.message);
  }
  const access = await requireTeamAction(parsed.data.teamId, "team:remove_player");
  if (isDenied(access)) {
    if (access.code === "FORBIDDEN_TEAM_MANAGE") return fail("LIFECYCLE_REMOVE_FORBIDDEN");
    return access;
  }
  if (await teamHasRosterLock(parsed.data.teamId)) {
    const membership = await prisma.teamMembership.findFirst({
      where: { id: parsed.data.membershipId, teamId: parsed.data.teamId },
      select: { role: true },
    });
    if (membership?.role !== "STAFF") return fail("TEAM_ROSTER_LOCKED");
  }
  const rateKey = await clientKey(`lifecycle:${access.session.user!.id}`);
  if (!(await consumeRateLimit(rateKey, RATE_LIMITS.lifecycle.limit, RATE_LIMITS.lifecycle.windowMs))) {
    return fail("RATE_LIMITED");
  }
  const result = await removePlayerFromTeam({
    teamId: parsed.data.teamId,
    membershipId: parsed.data.membershipId,
    confirm: parsed.data.confirm,
    actorUserId: access.session.user!.id,
  });
  if (!result.ok) {
    return fail(result.code);
  }
  await refreshProjectedRegistrationStatus(
    result.touchedUserIds.filter((userId) => userId !== result.plan.userId),
  );
  revalidatePath("/squadra");
  revalidatePath("/squadra/inviti");
  revalidatePath("/area");
  revalidatePath("/area/squadra");
  revalidatePath("/admin/registrazioni");
  return { ok: true as const };
}

export async function joinRepresentativeAsParticipantAction(
  _prev: ActionFailure | { done: true } | undefined,
  formData: FormData,
): Promise<ActionFailure | { done: true }> {
  const parsed = representativeJoinSchema.safeParse({
    teamId: formData.get("teamId"),
    category: formData.get("category"),
  });
  if (!parsed.success) {
    return failValidation(parsed.error.issues[0]?.message);
  }
  const access = await requireTeamAction(parsed.data.teamId, "team:update_roster");
  if (isDenied(access)) return access;
  const team = await getTeamForActor(parsed.data.teamId);
  if (!team) return fail("TEAM_NOT_FOUND");
  if (
    !isRegistrationWindowOpen({
      isActive: team.edition.isActive,
      registrationOpensAt: team.edition.registrationOpensAt,
      registrationClosesAt: team.edition.registrationClosesAt,
    })
  ) {
    return fail("REGISTRATION_WINDOW_CLOSED");
  }
  if (parsed.data.category === "PLAYER" && team.rosterConfirmedAt) {
    return fail("TEAM_ROSTER_LOCKED");
  }

  try {
    const result = await enrollRepresentativeOnTeam({
      userId: access.session.user!.id,
      teamId: team.id,
      category: parsed.data.category,
    });
    if (!result.ok) {
      if (result.reason === "not_found") return fail("TEAM_NOT_FOUND");
      if (result.reason === "invalid") return fail("AUTH_ACCOUNT_MISSING");
      return fail(joinFailureCode(result.reason));
    }
  } catch (error) {
    if (isConstraintError(error, "STAFF_LIMIT_REACHED")) return fail("TEAM_STAFF_LIMIT");
    throw error;
  }

  const trace = await userAgentAndIp();
  await writeAuditLog({
    actorUserId: access.session.user!.id,
    action: parsed.data.category === "STAFF" ? "STAFF_SELF_JOIN" : "PLAYER_SELF_JOIN",
    entityType: "Team",
    entityId: team.id,
    metadata: { category: parsed.data.category },
    ...trace,
  });
  revalidatePath("/area");
  revalidatePath("/area/consensi");
  revalidatePath("/squadra");
  revalidatePath("/admin/registrazioni");
  return { done: true };
}

export async function designateCoachAction(
  _prev: ActionFailure | { done: true } | undefined,
  formData: FormData,
): Promise<ActionFailure | { done: true }> {
  const teamId = String(formData.get("teamId") ?? "");
  const registrationId = String(formData.get("registrationId") ?? "");
  if (!registrationId) return fail("TEAM_COACH_INVALID");
  const access = await requireTeamAction(teamId, "team:update_roster");
  if (isDenied(access)) return access;

  try {
    const result = await designateTeamCoach({ teamId, registrationId });
    if (!result.ok) return fail("TEAM_COACH_INVALID");
  } catch (error) {
    if (isConstraintError(error, "COACH_INVALID")) return fail("TEAM_COACH_INVALID");
    throw error;
  }

  const trace = await userAgentAndIp();
  await writeAuditLog({
    actorUserId: access.session.user!.id,
    action: "COACH_DESIGNATE",
    entityType: "Team",
    entityId: teamId,
    metadata: { registrationId },
    ...trace,
  });
  revalidatePath("/area");
  revalidatePath("/squadra");
  return { done: true };
}

export async function confirmRosterAction(
  _prev: ActionFailure | { ok: true } | undefined,
  formData: FormData,
): Promise<ActionFailure | { ok: true }> {
  const parsed = confirmRosterSchema.safeParse({
    teamId: formData.get("teamId"),
    fingerprint: formData.get("fingerprint"),
    reviewedIds: formData.getAll("reviewedId").map(String),
    lockConfirm: formData.get("lockConfirm") === "on" ? "on" : "",
  });
  if (!parsed.success) {
    return fail("TEAM_ROSTER_REVIEW_INCOMPLETE");
  }
  const access = await requireTeamAction(parsed.data.teamId, "team:update_roster");
  if (isDenied(access)) return access;
  const rateKey = await clientKey(`roster-confirm:${access.session.user!.id}`);
  if (!(await consumeRateLimit(rateKey, RATE_LIMITS.rosterConfirm.limit, RATE_LIMITS.rosterConfirm.windowMs))) {
    return fail("RATE_LIMITED");
  }
  const result = await confirmTeamRoster({
    teamId: parsed.data.teamId,
    actorUserId: access.session.user!.id,
    fingerprint: parsed.data.fingerprint,
    reviewedIds: parsed.data.reviewedIds,
  });
  if (!result.ok) {
    if (result.reason === "not_found") return fail("TEAM_NOT_FOUND");
    if (result.reason === "not_ready") return fail("TEAM_ROSTER_NOT_READY");
    if (result.reason === "stale") return fail("TEAM_ROSTER_STALE");
    return fail("TEAM_ROSTER_REVIEW_INCOMPLETE");
  }
  if (!result.already) {
    const trace = await userAgentAndIp();
    await writeAuditLog({
      actorUserId: access.session.user!.id,
      action: "ROSTER_CONFIRMED",
      entityType: "Team",
      entityId: parsed.data.teamId,
      metadata: { players: result.playerCount },
      ...trace,
    });
  }
  revalidatePath("/area");
  revalidatePath("/squadra");
  revalidatePath("/squadra/conferma");
  revalidatePath("/squadra/inviti");
  revalidatePath("/area/squadra");
  return { ok: true as const };
}
