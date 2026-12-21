"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { parseDateOnly } from "@/features/players/domain/dates";
import { guardianSchema } from "@/features/players/schemas/guardian";
import { personalDataSchema, staffPersonalDataSchema, type PersonalDataInput } from "@/features/players/schemas/personal";
import { loadPlayerWorkspace, persistRegistrationStatus, saveGuardianProfile, savePersonalProfile } from "@/features/registrations/data/workspace";
import {
  latestEnrollmentAuthorization,
  latestPublicationAuthorization,
  requestEnrollmentAuthorization,
  resendEnrollmentAuthorization,
  resendPublicationAuthorization,
  sendPublicationAuthorization,
} from "@/features/consents/data/guardianAuth";
import { decideSecondaryGuardianSend } from "@/features/consents/domain/secondaryGuardianSend";
import type { UserEmailDeliveryState } from "@/features/emails/domain/delivery";
import {
  failUserEmailResend,
  loadUserEmailDelivery,
  serializeEmailDelivery,
  USER_EMAIL_OPS,
} from "@/features/emails/data/userDelivery";
import { selfAsGuardianReason } from "@/features/consents/domain/guardianAuth";
import { nextStepAfter } from "@/features/registrations/domain/wizard";
import { workspaceWriteCode } from "@/features/registrations/domain/writeGate";
import { authorize } from "@/shared/authz/authorize";
import { getActorByUserId } from "@/shared/authz/getActor";
import { fail, failValidation, type ActionFailure } from "@/shared/errors";
import { userHasPlayerRosterLock } from "@/features/teams/data/rosterConfirmation";
import { viewWriteDenial } from "@/shared/lib/readOnlyGuard";
import { writeAuditLog } from "@/shared/lib/audit";
import { prisma } from "@/shared/lib/prisma";
import {
  RATE_LIMITS,
  clientKey,
  consumeRateLimit,
  userAgentAndIp,
} from "@/shared/lib/request-guard";

function redirectAfterSave(intent: "continue" | "exit", current: "dati" | "tutore", checklist: Parameters<typeof nextStepAfter>[1]): never {
  if (intent === "exit") redirect("/area");
  const next = nextStepAfter(current, checklist);
  redirect(next === "area" ? "/area" : `/area/registrazione/${next}`);
}

async function requireWritableRegistration() {
  const session = await auth();
  if (!session?.user?.id) redirect("/accedi?next=/area");
  const actor = await getActorByUserId(session.user.id);
  if (!actor) redirect("/accedi");
  const denied = await viewWriteDenial();
  if (denied) return { failure: denied, session, actor, workspace: null };
  const workspace = await loadPlayerWorkspace(session.user.id);
  if (!workspace) {
    return { failure: fail("REGISTRATION_NOT_FOUND"), session, actor, workspace: null };
  }
  const decision = authorize(actor, "registration:write", {
    ownerUserId: session.user.id,
    teamId: workspace.registration.teamId,
  });
  if (!decision.allow) {
    return { failure: fail("FORBIDDEN_REGISTRATION_WRITE"), session, actor, workspace: null };
  }
  const windowCode = workspaceWriteCode(workspace.registration);
  if (windowCode) {
    return { failure: fail(windowCode), session, actor, workspace: null };
  }
  if (workspace.registration.category === "PLAYER" && (await userHasPlayerRosterLock(session.user.id))) {
    return { failure: fail("TEAM_ROSTER_LOCKED"), session, actor, workspace };
  }
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { emailVerified: true },
  });
  if (!user?.emailVerified) {
    return { failure: fail("AUTH_EMAIL_NOT_VERIFIED"), session, actor, workspace: null };
  }
  return { failure: undefined as ActionFailure | undefined, session, actor, workspace };
}

export async function savePersonalDataAction(
  _prev: ActionFailure | undefined,
  formData: FormData,
) {
  const access = await requireWritableRegistration();
  if (access.failure || !access.workspace) {
    return access.failure ?? fail("FORBIDDEN_REGISTRATION_WRITE");
  }

  const isStaff = access.workspace.registration.category === "STAFF";
  const parsed = (isStaff ? staffPersonalDataSchema : personalDataSchema).safeParse({
    firstName: formData.get("firstName"),
    lastName: formData.get("lastName"),
    birthDate: formData.get("birthDate"),
    fiscalCode: formData.get("fiscalCode"),
    phone: formData.get("phone"),
    shirtSize: formData.get("shirtSize"),
    intent: formData.get("intent") || "continue",
  });
  if (!parsed.success) {
    return failValidation(parsed.error.issues[0]?.message);
  }

  const rateKey = await clientKey(`profile:${access.session.user!.id}`);
  if (!(await consumeRateLimit(rateKey, RATE_LIMITS.profileWrite.limit, RATE_LIMITS.profileWrite.windowMs))) {
    return fail("RATE_LIMITED");
  }

  const birthDate = parseDateOnly(parsed.data.birthDate);
  if (!birthDate) {
    return fail("VALIDATION_BIRTH_DATE_INVALID");
  }

  const saved = await savePersonalProfile(access.session.user!.id, {
    firstName: parsed.data.firstName,
    lastName: parsed.data.lastName,
    birthDate,
    fiscalCode: parsed.data.fiscalCode,
    phone: parsed.data.phone,
    shirtSize: isStaff ? undefined : (parsed.data as PersonalDataInput).shirtSize,
  });
  if (!saved.ok) {
    if (saved.reason === "identity_conflict") {
      const trace = await userAgentAndIp();
      await writeAuditLog({
        actorUserId: access.session.user!.id,
        action: "IDENTITY_CONFLICT",
        entityType: "PlayerProfile",
        entityId: access.workspace.profile.id,
        metadata: {
          conflictKind: saved.classification.kind === "foreign_identity" ? saved.classification.primary : saved.publicCode,
        },
        ...trace,
      });
      return fail(saved.publicCode);
    }
    return fail("REGISTRATION_NOT_FOUND");
  }

  const updated = await loadPlayerWorkspace(access.session.user!.id);
  if (updated) {
    await persistRegistrationStatus(
      updated.registration.id,
      updated.projectedStatus,
      undefined,
      updated.majorityState,
    );
  }

  const trace = await userAgentAndIp();
  await writeAuditLog({
    actorUserId: access.session.user!.id,
    action: "PROFILE_UPDATE",
    entityType: "PlayerProfile",
    entityId: access.workspace.registration.id,
    ...trace,
  });

  revalidatePath("/area");
  revalidatePath("/area/registrazione");
  redirectAfterSave(parsed.data.intent, "dati", updated?.checklist ?? access.workspace.checklist);
}

export type SaveGuardianResult =
  | ActionFailure
  | { sent: true; email: string; delivery: ReturnType<typeof serializeEmailDelivery> }
  | { saved: true };

export async function saveGuardianAction(
  _prev: SaveGuardianResult | undefined,
  formData: FormData,
): Promise<SaveGuardianResult> {
  const access = await requireWritableRegistration();
  if (access.failure || !access.workspace) {
    return access.failure ?? fail("FORBIDDEN_REGISTRATION_WRITE");
  }
  if (!access.workspace.evidence.isMinor) {
    return fail("REGISTRATION_STEP_NOT_REQUIRED");
  }

  const parsed = guardianSchema.safeParse({
    firstName: formData.get("firstName"),
    lastName: formData.get("lastName"),
    relationship: formData.get("relationship"),
    email: formData.get("email"),
    phone: formData.get("phone"),
    g3: formData.get("g3"),
    secondFirstName: formData.get("secondFirstName"),
    secondLastName: formData.get("secondLastName"),
    secondEmail: formData.get("secondEmail"),
    intent: formData.get("intent") || "continue",
  });
  if (!parsed.success) {
    return failValidation(parsed.error.issues[0]?.message);
  }

  const selfReason = selfAsGuardianReason({
    playerFirstName: access.workspace.profile.firstName,
    playerLastName: access.workspace.profile.lastName,
    playerEmail: access.workspace.user.email,
    guardianFirstName: parsed.data.firstName,
    guardianLastName: parsed.data.lastName,
    guardianEmail: parsed.data.email,
  });
  if (selfReason === "email") return fail("GUARDIAN_EMAIL_IS_PLAYER");
  if (selfReason === "name") return fail("GUARDIAN_SELF");

  const rateKey = await clientKey(`guardian:${access.session.user!.id}`);
  if (!(await consumeRateLimit(rateKey, RATE_LIMITS.profileWrite.limit, RATE_LIMITS.profileWrite.windowMs))) {
    return fail("RATE_LIMITED");
  }

  const trace = await userAgentAndIp();
  const previousSecondary = access.workspace.secondGuardian?.email?.trim().toLowerCase() ?? "";
  const nextSecondary = parsed.data.secondEmail?.trim().toLowerCase() ?? "";
  const previousPublication = await latestPublicationAuthorization(access.workspace.registration.id);
  let lastDeliveryState: UserEmailDeliveryState | null = null;
  if (previousPublication && previousSecondary) {
    const previousDelivery = await loadUserEmailDelivery(
      USER_EMAIL_OPS.guardianPublication(previousPublication.id, previousSecondary),
    );
    lastDeliveryState = previousDelivery.state;
  }
  let consumeSecondaryEmailCorrection = true;
  if (
    parsed.data.g3 === "OTHER_PARENT" &&
    previousSecondary &&
    nextSecondary &&
    previousSecondary !== nextSecondary
  ) {
    if (previousPublication) {
      consumeSecondaryEmailCorrection =
        lastDeliveryState === "accepted" || lastDeliveryState === "delivered";
    } else {
      consumeSecondaryEmailCorrection = false;
    }
  }
  const saved = await saveGuardianProfile(access.session.user!.id, {
    firstName: parsed.data.firstName,
    lastName: parsed.data.lastName,
    relationship: parsed.data.relationship,
    email: parsed.data.email,
    phone: parsed.data.phone,
    g3: parsed.data.g3,
    secondFirstName: parsed.data.secondFirstName,
    secondLastName: parsed.data.secondLastName,
    secondEmail: parsed.data.secondEmail,
    consumeSecondaryEmailCorrection,
    ...trace,
  });
  if (!saved.ok) {
    if (saved.reason === "second_email") return fail("GUARDIAN_SECOND_EMAIL");
    if (saved.reason === "same_email") return fail("GUARDIAN_SAME_EMAIL");
    if (saved.reason === "email_correction_used") return fail("GUARDIAN_EMAIL_CORRECTION_USED");
    return fail("GUARDIAN_SAVE_FAILED");
  }

  const updated = await loadPlayerWorkspace(access.session.user!.id);
  if (updated) {
    await persistRegistrationStatus(
      updated.registration.id,
      updated.projectedStatus,
      undefined,
      updated.majorityState,
    );
    const previousEmail = access.workspace.guardian?.email?.trim().toLowerCase() ?? "";
    const nextEmail = parsed.data.email.trim().toLowerCase();
    const openAuth = await latestEnrollmentAuthorization(updated.registration.id);
    const open = openAuth && (openAuth.status === "PENDING" || openAuth.status === "OPENED");
    if (!open || previousEmail !== nextEmail) {
      await requestEnrollmentAuthorization({
        registrationId: updated.registration.id,
        playerProfileId: updated.profile.id,
        playerUserId: access.session.user!.id,
        guardianId: saved.primaryId,
        guardianEmail: parsed.data.email,
        playerName: `${updated.profile.firstName} ${updated.profile.lastName}`.trim(),
        tournamentName: `${updated.registration.competitionName} — ${updated.registration.editionName}`,
      });
    }

    const publicationOpen =
      openAuth?.status === "AUTHORIZED" &&
      parsed.data.g3 === "OTHER_PARENT" &&
      previousPublication?.status !== "AUTHORIZED";
    const decision = decideSecondaryGuardianSend({
      publicationOpen,
      fieldEmail: nextSecondary,
      lastSentEmail: previousSecondary || null,
      lastDeliveryState,
      intent: parsed.data.intent,
    });
    if (decision === "reissue" || decision === "resend") {
      const sent = await sendPublicationAuthorization({
        registrationId: updated.registration.id,
        playerUserId: access.session.user!.id,
        mode: decision,
      });
      if (!sent.ok) {
        if (sent.reason === "not_found") return fail("GUARDIAN_AUTHORIZATION_REQUIRED");
        if (sent.reason === "failed") return fail("EMAIL_SEND_FAILED");
        if (
          sent.reason === "cooldown" ||
          sent.reason === "exhausted" ||
          sent.reason === "undeliverable" ||
          sent.reason === "sending" ||
          sent.reason === "blocked"
        ) {
          return failUserEmailResend(sent.reason);
        }
        return fail("SYSTEM_UNEXPECTED");
      }
      if (parsed.data.intent === "send_secondary") {
        await writeAuditLog({
          actorUserId: access.session.user!.id,
          action: "GUARDIAN_SAVE",
          entityType: "Guardian",
          entityId: access.workspace.registration.id,
          ...trace,
        });
        revalidatePath("/area");
        revalidatePath("/area/registrazione");
        revalidatePath("/area/registrazione/tutore");
        return { sent: true, email: nextSecondary, delivery: serializeEmailDelivery(sent.delivery) };
      }
    }
  }

  await writeAuditLog({
    actorUserId: access.session.user!.id,
    action: "GUARDIAN_SAVE",
    entityType: "Guardian",
    entityId: access.workspace.registration.id,
    ...trace,
  });

  revalidatePath("/area");
  revalidatePath("/area/registrazione");
  revalidatePath("/area/registrazione/tutore");
  if (parsed.data.intent === "send_secondary") {
    return { saved: true };
  }
  return redirectAfterSave(
    parsed.data.intent === "exit" ? "exit" : "continue",
    "tutore",
    updated?.checklist ?? access.workspace.checklist,
  );
}

export async function resendGuardianAuthorizationAction(
  prev: ActionFailure | { sent: true; delivery: ReturnType<typeof serializeEmailDelivery> } | undefined,
  formData: FormData,
): Promise<ActionFailure | { sent: true; delivery: ReturnType<typeof serializeEmailDelivery> }> {
  void prev;
  const access = await requireWritableRegistration();
  if (access.failure || !access.workspace) {
    return access.failure ?? fail("FORBIDDEN_REGISTRATION_WRITE");
  }
  if (!access.workspace.evidence.isMinor) {
    return fail("REGISTRATION_STEP_NOT_REQUIRED");
  }
  const rateKey = await clientKey(`guardian-resend:${access.session.user!.id}`);
  if (!(await consumeRateLimit(rateKey, RATE_LIMITS.profileWrite.limit, RATE_LIMITS.profileWrite.windowMs))) {
    return fail("RATE_LIMITED");
  }
  const publication = String(formData?.get("kind") ?? "") === "publication";
  const result = publication
    ? await resendPublicationAuthorization({
        registrationId: access.workspace.registration.id,
        playerUserId: access.session.user!.id,
      })
    : await resendEnrollmentAuthorization({
        registrationId: access.workspace.registration.id,
        playerUserId: access.session.user!.id,
      });
  if (!result.ok) {
    if (result.reason === "not_found") return fail("GUARDIAN_AUTHORIZATION_REQUIRED");
    if (result.reason === "failed") return fail("EMAIL_SEND_FAILED");
    if (
      result.reason === "cooldown" ||
      result.reason === "exhausted" ||
      result.reason === "undeliverable" ||
      result.reason === "sending" ||
      result.reason === "blocked"
    ) {
      return failUserEmailResend(result.reason);
    }
    return fail("SYSTEM_UNEXPECTED");
  }
  revalidatePath("/area");
  revalidatePath("/area/registrazione/tutore");
  return { sent: true, delivery: serializeEmailDelivery(result.delivery) };
}
