"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { appendBoxSet, appendConsentChoice } from "@/features/consents/data/choices";
import { notifyMediaRevocation } from "@/features/consents/data/guardianAuth";
import { it } from "@/shared/i18n/it";
import { consentClauseText } from "@/features/documents/domain/medicalRequirement";
import { ensureC1Sent, ensureMarketingOptIn } from "@/features/consents/data/followup";
import { getCurrentLegalVersions, recordConsent } from "@/features/consents/data/legal";
import { isPartnerBoxVisible } from "@/features/consents/data/partners";
import { dispatchConsentReceiptIfComplete } from "@/features/consents/data/receipt";
import { findValidConsentToken, markTokenUsed } from "@/features/consents/data/tokens";
import {
  isConsentBoxCode,
  mediaFormBoxes,
  privacyExtraBoxes,
  requiredPrivacyBoxes,
  revocableCodes,
  submittedBoxesFrom,
  type ConsentBoxCode,
} from "@/features/consents/domain/boxes";
import {
  isMediaRevocationCode,
  majorityReviewOptionalBoxes,
  majorityReviewRequiredBoxes,
} from "@/features/consents/domain/majority";
import { MEDIA_RELEASE_SLUG, privacySlugsFor } from "@/features/consents/domain/pack";
import { isMinor } from "@/features/players/domain/age";
import {
  loadPlayerWorkspace,
  persistRegistrationStatus,
} from "@/features/registrations/data/workspace";
import { nextStepAfter } from "@/features/registrations/domain/wizard";
import { workspaceWriteCode } from "@/features/registrations/domain/writeGate";
import { fail, type ActionFailure } from "@/shared/errors";
import { viewWriteDenial } from "@/shared/lib/readOnlyGuard";
import { authorize } from "@/shared/authz/authorize";
import { getActorByUserId } from "@/shared/authz/getActor";
import { writeAuditLog } from "@/shared/lib/audit";
import { prisma } from "@/shared/lib/prisma";
import {
  RATE_LIMITS,
  clientKey,
  consumeRateLimit,
  userAgentAndIp,
} from "@/shared/lib/request-guard";

async function requireConsentAccount(nextPath = "/area/consensi") {
  const denied = await viewWriteDenial();
  if (denied) return { ok: false as const, error: denied };
  const session = await auth();
  if (!session?.user?.id) redirect(`/accedi?next=${nextPath}`);
  const actor = await getActorByUserId(session.user.id);
  if (!actor) redirect("/accedi");
  const workspace = await loadPlayerWorkspace(session.user.id);
  if (!workspace) {
    return { ok: false as const, error: fail("REGISTRATION_NOT_FOUND") };
  }
  const allowed = authorize(actor, "registration:write", {
    ownerUserId: session.user.id,
    teamId: workspace.registration.teamId,
  });
  if (!allowed.allow) {
    return { ok: false as const, error: fail("FORBIDDEN_REGISTRATION_WRITE") };
  }
  if (workspace.registration.status === "WITHDRAWN") {
    return { ok: false as const, error: fail("REGISTRATION_WITHDRAWN") };
  }
  if (workspace.registration.status === "REMOVED") {
    return { ok: false as const, error: fail("LIFECYCLE_REGISTRATION_REMOVED") };
  }
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { emailVerified: true },
  });
  if (!user?.emailVerified) {
    return { ok: false as const, error: fail("AUTH_EMAIL_NOT_VERIFIED") };
  }
  return { ok: true as const, session, workspace };
}

async function requireWritable(nextPath = "/area/registrazione/privacy") {
  const denied = await viewWriteDenial();
  if (denied) return { ok: false as const, error: denied };
  const session = await auth();
  if (!session?.user?.id) redirect(`/accedi?next=${nextPath}`);
  const actor = await getActorByUserId(session.user.id);
  if (!actor) redirect("/accedi");
  const workspace = await loadPlayerWorkspace(session.user.id);
  if (!workspace) {
    return { ok: false as const, error: fail("REGISTRATION_NOT_FOUND") };
  }

  const allowed = authorize(actor, "registration:write", {
    ownerUserId: session.user.id,
    teamId: workspace.registration.teamId,
  });
  if (!allowed.allow) {
    return { ok: false as const, error: fail("FORBIDDEN_REGISTRATION_WRITE") };
  }
  const windowCode = workspaceWriteCode(workspace.registration);
  if (windowCode) {
    return { ok: false as const, error: fail(windowCode) };
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { emailVerified: true },
  });
  if (!user?.emailVerified) {
    return { ok: false as const, error: fail("AUTH_EMAIL_NOT_VERIFIED") };
  }

  return { ok: true as const, session, workspace };
}

async function persistAndRedirect(
  userId: string,
  current: "privacy" | "liberatorie",
  intent: string,
  checklistFallback: Parameters<typeof nextStepAfter>[1],
) {
  const updated = await loadPlayerWorkspace(userId);
  if (updated) {
    await persistRegistrationStatus(
      updated.registration.id,
      updated.projectedStatus,
      undefined,
      updated.majorityState,
    );
  }
  revalidatePath("/area");
  revalidatePath("/area/consensi");
  revalidatePath("/area/registrazione/privacy");
  revalidatePath("/area/registrazione/liberatorie");
  if (intent === "exit") redirect("/area");
  const next = nextStepAfter(current, updated?.checklist ?? checklistFallback);
  redirect(next === "area" ? "/area" : `/area/registrazione/${next}`);
}

export async function savePrivacyConsentsAction(
  _prev: ActionFailure | undefined,
  formData: FormData,
) {
  const access = await requireWritable("/area/registrazione/privacy");
  if (!access.ok) return access.error;

  const { session, workspace } = access;
  if (workspace.evidence.isMinor) {
    return fail("CONSENT_GUARDIAN_REQUIRED");
  }
  const rateKey = await clientKey(`consent:${session.user!.id}`);
  if (!(await consumeRateLimit(rateKey, RATE_LIMITS.consentWrite.limit, RATE_LIMITS.consentWrite.windowMs))) {
    return fail("CONSENT_RATE_LIMITED");
  }

  const requiredSlugs = privacySlugsFor(workspace.evidence.isMinor);
  const partnersPublished = await isPartnerBoxVisible();
  const extra = privacyExtraBoxes(
    workspace.evidence.isMinor,
    partnersPublished,
    workspace.registration.category,
  );
  const extraSubmitted = submittedBoxesFrom(
    formData,
    extra.map((box) => box.code),
  );
  const termsAccepted = formData.get("accept:terms") === "on";
  const privacyDocs = requiredSlugs.filter((slug) => slug !== "terms");
  const packRead = privacyDocs.every((slug) => formData.get(`accept:${slug}`) === "on");
  const acknowledgement: ConsentBoxCode = workspace.evidence.isMinor ? "G2" : "M2";
  const boxes = [
    { code: "T1" as const, accepted: termsAccepted },
    { code: acknowledgement, accepted: packRead },
    ...extraSubmitted,
  ];

  const requiredCodes = new Set(
    requiredPrivacyBoxes(
      workspace.evidence.isMinor,
      partnersPublished,
      workspace.registration.category,
    ).map((box) => box.code),
  );
  const acceptedByCode = new Map(boxes.map((box) => [box.code, box.accepted]));
  if ([...requiredCodes].some((code) => !acceptedByCode.get(code))) {
    return fail("CONSENT_BOX_REQUIRED");
  }

  const trace = await userAgentAndIp();
  const mediaItem = workspace.checklist.find((item) => item.code === "MEDIA_RELEASE");

  for (const slug of requiredSlugs) {
    const versionId = String(formData.get(`version:${slug}`) ?? "");
    const accepted = formData.get(`accept:${slug}`) === "on";
    if (!accepted || !versionId) {
      return fail("CONSENT_REQUIRED_UNCHECKED");
    }
    const stored = await recordConsent({
      userId: session.user!.id,
      registrationId: workspace.registration.id,
      versionId,
      consentType: "REQUIRED",
      accepted: true,
      ...trace,
    });
    if (!stored.ok) {
      return fail("CONSENT_VERSION_STALE");
    }
    await writeAuditLog({
      actorUserId: session.user!.id,
      action: "CONSENT_ACCEPT",
      entityType: "ConsentRecord",
      entityId: stored.record.id,
      metadata: { slug: stored.slug, versionId, version: stored.version },
      ...trace,
    });
  }

  const termsVersionId = String(formData.get("version:terms") ?? "") || null;
  await appendBoxSet({
    userId: session.user!.id,
    registrationId: workspace.registration.id,
    legalDocumentVersionId: termsVersionId,
    actorKind: "USER",
    actorRole: "PLAYER",
    boxes: boxes.map((box) => ({
      ...box,
      clauseText: consentClauseText(box.code, workspace.registration.medicalCertificateKind),
    })),
    ...trace,
  });

  await ensureMarketingOptIn(workspace.registration.id);
  await ensureC1Sent(workspace.registration.id);

  await dispatchConsentReceiptIfComplete({
    userId: session.user!.id,
    registrationId: workspace.registration.id,
    isMinor: workspace.evidence.isMinor,
    mediaApplies: mediaItem != null && mediaItem.status !== "not_applicable",
    mediaRequired: mediaItem?.required ?? false,
  });

  await persistAndRedirect(
    session.user!.id,
    "privacy",
    String(formData.get("intent") || "continue"),
    workspace.checklist,
  );
}

export async function saveMediaConsentAction(
  _prev: ActionFailure | undefined,
  formData: FormData,
) {
  const access = await requireWritable("/area/registrazione/liberatorie");
  if (!access.ok) return access.error;

  const { session, workspace } = access;
  const rateKey = await clientKey(`consent:${session.user!.id}`);
  if (!(await consumeRateLimit(rateKey, RATE_LIMITS.consentWrite.limit, RATE_LIMITS.consentWrite.windowMs))) {
    return fail("CONSENT_RATE_LIMITED");
  }

  if (workspace.evidence.isMinor) {
    const g14 = submittedBoxesFrom(formData, ["G14"]);
    const trace = await userAgentAndIp();
    await appendBoxSet({
      userId: session.user!.id,
      registrationId: workspace.registration.id,
      actorKind: "USER",
      actorRole: "PLAYER",
      boxes: g14.map((box) => ({ ...box, clauseText: it.boxG14 })),
      ...trace,
    });
    await persistAndRedirect(
      session.user!.id,
      "liberatorie",
      String(formData.get("intent") || "continue"),
      workspace.checklist,
    );
    return;
  }

  const versionId = String(formData.get("versionId") ?? "");
  if (!versionId) return fail("CONSENT_VERSION_MISSING");

  const formBoxes = mediaFormBoxes(workspace.evidence.isMinor, workspace.needsMediaAgreement);
  const boxes = submittedBoxesFrom(
    formData,
    formBoxes.map((box) => box.code),
  );

  const trace = await userAgentAndIp();
  const anyUse = boxes.some((box) => box.accepted && box.code !== "G14");
  const stored = await recordConsent({
    userId: session.user!.id,
    registrationId: workspace.registration.id,
    versionId,
    consentType: "OPTIONAL",
    accepted: anyUse,
    ...trace,
  });
  if (!stored.ok) {
    return fail("CONSENT_VERSION_STALE");
  }

  await appendBoxSet({
    userId: session.user!.id,
    registrationId: workspace.registration.id,
    legalDocumentVersionId: versionId,
    actorKind: "USER",
    actorRole: "PLAYER",
    boxes: boxes.map((box) => ({ ...box, clauseText: it[`box${box.code}`] })),
    ...trace,
  });

  await writeAuditLog({
    actorUserId: session.user!.id,
    action: anyUse ? "CONSENT_ACCEPT" : "CONSENT_REFUSE",
    entityType: "ConsentRecord",
    entityId: stored.record.id,
    metadata: { slug: stored.slug, versionId, version: stored.version, accepted: anyUse },
    ...trace,
  });

  await ensureC1Sent(workspace.registration.id);

  await dispatchConsentReceiptIfComplete({
    userId: session.user!.id,
    registrationId: workspace.registration.id,
    isMinor: workspace.evidence.isMinor,
    mediaApplies: true,
    mediaRequired: workspace.checklist.find((item) => item.code === "MEDIA_RELEASE")?.required ?? false,
  });

  await persistAndRedirect(
    session.user!.id,
    "liberatorie",
    String(formData.get("intent") || "continue"),
    workspace.checklist,
  );
}

export async function revokeConsentBoxAction(
  _prev: ActionFailure | undefined,
  formData: FormData,
) {
  const access = await requireConsentAccount("/area/consensi");
  if (!access.ok) return access.error;

  const { session, workspace } = access;
  const rateKey = await clientKey(`consent:${session.user!.id}`);
  if (!(await consumeRateLimit(rateKey, RATE_LIMITS.consentWrite.limit, RATE_LIMITS.consentWrite.windowMs))) {
    return fail("CONSENT_RATE_LIMITED");
  }

  const code = String(formData.get("code") ?? "");
  if (!isConsentBoxCode(code)) return fail("CONSENT_REVOKE_FORBIDDEN");
  if (workspace.majorityState === "majority_review_pending") {
    return fail("CONSENT_MAJORITY_REVIEW_REQUIRED");
  }
  if (workspace.evidence.isMinor && code !== "G14") {
    return fail("CONSENT_REVOKE_FORBIDDEN");
  }
  const allowed = revocableCodes(
    workspace.evidence.isMinor,
    workspace.partnersPublished,
    false,
  );
  if (!allowed.some((box) => box.code === code)) {
    return fail("CONSENT_REVOKE_FORBIDDEN");
  }

  const trace = await userAgentAndIp();
  const record = await appendConsentChoice({
    userId: session.user!.id,
    registrationId: workspace.registration.id,
    code,
    accepted: false,
    clauseText: it[`box${code}`],
    actorKind: "USER",
    actorRole: "PLAYER",
    ...trace,
  });
  await writeAuditLog({
    actorUserId: session.user!.id,
    action: "CONSENT_REVOKE",
    entityType: "ConsentChoice",
    entityId: record.id,
    metadata: { code },
    ...trace,
  });
  if (isMediaRevocationCode(code)) {
    await notifyMediaRevocation({
      registrationId: workspace.registration.id,
      playerUserId: session.user!.id,
      playerName: `${workspace.profile.firstName} ${workspace.profile.lastName}`.trim(),
      codes: [code],
    });
  }
  try {
    const { hookConsentEcosystem } = await import("@/features/lcs-ecosystem/data/hooks");
    await hookConsentEcosystem(workspace.registration.id);
  } catch {
    /* retry orario */
  }

  revalidatePath("/area");
  revalidatePath("/area/consensi");
  return undefined;
}

export async function requestErasureAction(
  _prev: ActionFailure | undefined,
  formData: FormData,
) {
  const access = await requireConsentAccount("/area/consensi");
  if (!access.ok) return access.error;
  const { session, workspace } = access;
  const rateKey = await clientKey(`erasure:${session.user!.id}`);
  if (!(await consumeRateLimit(rateKey, RATE_LIMITS.consentWrite.limit, RATE_LIMITS.consentWrite.windowMs))) {
    return fail("CONSENT_RATE_LIMITED");
  }
  const trace = await userAgentAndIp();
  await writeAuditLog({
    actorUserId: session.user!.id,
    action: "ERASURE_REQUEST",
    entityType: "User",
    entityId: session.user!.id,
    metadata: { registrationId: workspace.registration.id, confirm: String(formData.get("confirm") ?? "") },
    ...trace,
  });
  revalidatePath("/area/consensi");
  return { done: true as const };
}

export async function confirmC1Action(_prev: ActionFailure | undefined, formData: FormData) {
  const token = String(formData.get("token") ?? "");
  const rateKey = await clientKey(`c1:${token.slice(0, 12)}`);
  if (!(await consumeRateLimit(rateKey, RATE_LIMITS.consentWrite.limit, RATE_LIMITS.consentWrite.windowMs))) {
    return fail("CONSENT_RATE_LIMITED");
  }
  const found = await findValidConsentToken(token, "C1");
  if (!found) return fail("CONSENT_TOKEN_INVALID");
  if (found.stale === "used") return fail("CONSENT_TOKEN_USED");
  if (found.stale) return fail("CONSENT_TOKEN_INVALID");
  const birthDate = found.registration.playerProfile.birthDate;
  if (birthDate && !isMinor(birthDate)) {
    await markTokenUsed(found.id);
    return fail("CONSENT_PLAYER_NOW_ADULT");
  }

  const trace = await userAgentAndIp();
  await appendConsentChoice({
    userId: found.registration.playerProfile.userId,
    registrationId: found.registrationId,
    code: "C1",
    accepted: true,
    source: "EMAIL",
    guardianId: found.guardianId,
    ...trace,
  });
  await markTokenUsed(found.id, trace.ipAddress, trace.userAgent);
  const workspace = await loadPlayerWorkspace(found.registration.playerProfile.userId);
  if (workspace) {
    await persistRegistrationStatus(
      workspace.registration.id,
      workspace.projectedStatus,
      undefined,
      workspace.majorityState,
    );
  }
  return { done: true as const };
}

export async function confirmMarketingAction(_prev: ActionFailure | undefined, formData: FormData) {
  const token = String(formData.get("token") ?? "");
  const rateKey = await clientKey(`mkt:${token.slice(0, 12)}`);
  if (!(await consumeRateLimit(rateKey, RATE_LIMITS.consentWrite.limit, RATE_LIMITS.consentWrite.windowMs))) {
    return fail("CONSENT_RATE_LIMITED");
  }
  const found = await findValidConsentToken(token, "MARKETING");
  if (!found) return fail("CONSENT_TOKEN_INVALID");
  if (found.stale === "used") return fail("CONSENT_TOKEN_USED");
  if (found.stale) return fail("CONSENT_TOKEN_INVALID");

  const trace = await userAgentAndIp();
  await markTokenUsed(found.id, trace.ipAddress, trace.userAgent);
  const workspace = await loadPlayerWorkspace(found.registration.playerProfile.userId);
  if (workspace) {
    await persistRegistrationStatus(
      workspace.registration.id,
      workspace.projectedStatus,
      undefined,
      workspace.majorityState,
    );
  }
  return { done: true as const };
}

export async function setOptionalConsentAction(
  _prev: ActionFailure | undefined,
  formData: FormData,
) {
  const access = await requireConsentAccount("/area/consensi");
  if (!access.ok) return access.error;

  const { session, workspace } = access;
  if (workspace.evidence.isMinor) return fail("CONSENT_REVOKE_FORBIDDEN");
  if (workspace.majorityState === "majority_review_pending") {
    return fail("CONSENT_MAJORITY_REVIEW_REQUIRED");
  }

  const rateKey = await clientKey(`consent:${session.user!.id}`);
  if (!(await consumeRateLimit(rateKey, RATE_LIMITS.consentWrite.limit, RATE_LIMITS.consentWrite.windowMs))) {
    return fail("CONSENT_RATE_LIMITED");
  }

  const code = String(formData.get("code") ?? "");
  const accepted = String(formData.get("accepted") ?? "") === "true";
  if (!isConsentBoxCode(code)) return fail("CONSENT_REVOKE_FORBIDDEN");
  const allowed = new Set(majorityReviewOptionalBoxes(workspace.partnersPublished));
  if (!allowed.has(code)) return fail("CONSENT_REVOKE_FORBIDDEN");

  const trace = await userAgentAndIp();
  const record = await appendConsentChoice({
    userId: session.user!.id,
    registrationId: workspace.registration.id,
    code,
    accepted,
    clauseText: it[`box${code}`],
    actorKind: "USER",
    actorRole: "PLAYER",
    ...trace,
  });
  await writeAuditLog({
    actorUserId: session.user!.id,
    action: accepted ? "CONSENT_ACCEPT" : "CONSENT_REVOKE",
    entityType: "ConsentChoice",
    entityId: record.id,
    metadata: { code, accepted },
    ...trace,
  });
  if (code === "M4" && accepted) {
    await ensureMarketingOptIn(workspace.registration.id);
  }
  if (!accepted && isMediaRevocationCode(code)) {
    await notifyMediaRevocation({
      registrationId: workspace.registration.id,
      playerUserId: session.user!.id,
      playerName: `${workspace.profile.firstName} ${workspace.profile.lastName}`.trim(),
      codes: [code],
    });
  }
  try {
    const { hookConsentEcosystem } = await import("@/features/lcs-ecosystem/data/hooks");
    await hookConsentEcosystem(workspace.registration.id);
  } catch {
    /* retry orario */
  }

  revalidatePath("/area");
  revalidatePath("/area/consensi");
  return undefined;
}

export async function confirmMajorityConsentsAction(
  _prev: ActionFailure | undefined,
  formData: FormData,
) {
  const access = await requireConsentAccount("/area/consensi");
  if (!access.ok) return access.error;

  const { session, workspace } = access;
  if (workspace.majorityState === "majority_review_complete") {
    revalidatePath("/area");
    revalidatePath("/area/consensi");
    return { done: true as const };
  }
  if (workspace.majorityState !== "majority_review_pending") {
    return fail("CONSENT_MAJORITY_REVIEW_REQUIRED");
  }

  const rateKey = await clientKey(`consent:${session.user!.id}`);
  if (!(await consumeRateLimit(rateKey, RATE_LIMITS.consentWrite.limit, RATE_LIMITS.consentWrite.windowMs))) {
    return fail("CONSENT_RATE_LIMITED");
  }

  const required = majorityReviewRequiredBoxes(workspace.registration.category, workspace.partnersPublished);
  const optional = majorityReviewOptionalBoxes(workspace.partnersPublished);
  const codes = [...required, ...optional];
  const boxes = submittedBoxesFrom(formData, codes);
  const acceptedByCode = new Map(boxes.map((box) => [box.code, box.accepted]));
  if (required.some((code) => !acceptedByCode.get(code))) {
    return fail("CONSENT_BOX_REQUIRED");
  }

  const privacySlugs = privacySlugsFor(false);
  const slugs = [...privacySlugs, MEDIA_RELEASE_SLUG];
  const currentVersions = await getCurrentLegalVersions(slugs);
  const existing = await prisma.consentRecord.findMany({
    where: {
      registrationId: workspace.registration.id,
      actorKind: "USER",
      accepted: true,
      legalDocumentVersion: { isCurrent: true, legalDocument: { slug: { in: slugs } } },
    },
    select: { legalDocumentVersion: { select: { legalDocument: { select: { slug: true } } } } },
  });
  const recorded = new Set(existing.map((row) => row.legalDocumentVersion.legalDocument.slug));
  const trace = await userAgentAndIp();

  for (const slug of slugs) {
    const accepted = formData.get(`accept:${slug}`) === "on";
    const versionId = String(formData.get(`version:${slug}`) ?? "");
    if (!accepted || !versionId) return fail("CONSENT_REQUIRED_UNCHECKED");
    const current = currentVersions.find((row) => row.legalDocument.slug === slug);
    if (!current || current.id !== versionId) return fail("CONSENT_VERSION_STALE");
    if (recorded.has(slug)) continue;
    const stored = await recordConsent({
      userId: session.user!.id,
      registrationId: workspace.registration.id,
      versionId,
      consentType: slug === MEDIA_RELEASE_SLUG ? "OPTIONAL" : "REQUIRED",
      accepted: true,
      actorKind: "USER",
      actorRole: "PLAYER",
      ...trace,
    });
    if (!stored.ok) return fail("CONSENT_VERSION_STALE");
    await writeAuditLog({
      actorUserId: session.user!.id,
      action: "CONSENT_ACCEPT",
      entityType: "ConsentRecord",
      entityId: stored.record.id,
      metadata: { slug: stored.slug, versionId, version: stored.version },
      ...trace,
    });
  }

  const termsVersionId = String(formData.get("version:terms") ?? "") || null;
  const mediaVersionId = String(formData.get(`version:${MEDIA_RELEASE_SLUG}`) ?? "") || null;
  await appendBoxSet({
    userId: session.user!.id,
    registrationId: workspace.registration.id,
    legalDocumentVersionId: mediaVersionId ?? termsVersionId,
    actorKind: "USER",
    actorRole: "PLAYER",
    boxes: boxes.map((box) => ({
      ...box,
      clauseText: consentClauseText(box.code, workspace.registration.medicalCertificateKind),
    })),
    ...trace,
  });

  const inheritedMedia = ["M7", "M8", "M9", "M10", "M11", "M12", "M13"] as const;
  const revokedMedia = inheritedMedia.filter((code) => {
    const wasOn = workspace.inheritedDefaults[code] === true;
    return wasOn && acceptedByCode.get(code) === false;
  });
  if (revokedMedia.length > 0) {
    await notifyMediaRevocation({
      registrationId: workspace.registration.id,
      playerUserId: session.user!.id,
      playerName: `${workspace.profile.firstName} ${workspace.profile.lastName}`.trim(),
      codes: [...revokedMedia],
    });
  }

  if (acceptedByCode.get("M4")) {
    await ensureMarketingOptIn(workspace.registration.id);
  }

  await writeAuditLog({
    actorUserId: session.user!.id,
    action: "MAJORITY_CONSENT_REVIEW",
    entityType: "Registration",
    entityId: workspace.registration.id,
    metadata: { registrationId: workspace.registration.id, codes: codes.join(",") },
    ...trace,
  });

  const updated = await loadPlayerWorkspace(session.user!.id);
  if (updated) {
    await persistRegistrationStatus(
      updated.registration.id,
      updated.projectedStatus,
      undefined,
      updated.majorityState,
    );
    try {
      const { hookMajorityCompletedEcosystem } = await import("@/features/lcs-ecosystem/data/hooks");
      await hookMajorityCompletedEcosystem(updated.registration.id);
    } catch {
      /* retry orario */
    }
  }
  revalidatePath("/area");
  revalidatePath("/area/consensi");
  return { done: true as const };
}
