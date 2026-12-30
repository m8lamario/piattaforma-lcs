import { createInviteToken, hashInviteToken, isWellFormedInviteToken } from "@/features/teams/domain/token";
import { appendBoxSet } from "@/features/consents/data/choices";
import { getCurrentLegalVersions, recordConsent } from "@/features/consents/data/legal";
import { privacySlugsFor, MEDIA_RELEASE_SLUG } from "@/features/consents/domain/pack";
import {
  changedGuardianDecisions,
  enrollmentNeedsG3,
  enrollmentRequiredCodes,
  enrollmentBoxCodes,
  canAdminResendGuardianAuthorization,
  inspectGuardianLink,
  isOpenAuthorizationStatus,
  latestGuardianDecisions,
  publicationBoxCodes,
  revokeBoxCodes,
  type GuardianLinkPurpose,
} from "@/features/consents/domain/guardianAuth";
import type { ConsentBoxCode, G3Value } from "@/features/consents/domain/boxes";
import { dispatchConsentReceiptIfComplete } from "@/features/consents/data/receipt";
import {
  loadPlayerWorkspace,
  persistRegistrationStatus,
} from "@/features/registrations/data/workspace";
import { isTerminalRegistrationStatus } from "@/features/registrations/domain/requirements";
import { isPartnerBoxVisible } from "@/features/consents/data/partners";
import { dispatchOutboundEmail } from "@/features/emails/data/dispatch";
import { userEmailResendIdempotencyKey } from "@/features/emails/domain/delivery";
import { loadUserEmailDelivery, USER_EMAIL_OPS } from "@/features/emails/data/userDelivery";
import { GUARDIAN_LINK_DAYS, GUARDIAN_REMINDER_DAYS, appOrigin } from "@/shared/config/app";
import { writeAuditLog } from "@/shared/lib/audit";
import { prisma } from "@/shared/lib/prisma";
import { it } from "@/shared/i18n/it";
import { guardianLinkBlockedByMajority } from "@/features/consents/domain/majority";
import type { ActorKind, GuardianAuthorizationType } from "@generated/client";

function daysFromNow(days: number) {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
}

function formatExpiry(date: Date) {
  return date.toISOString().replace("T", " ").slice(0, 16);
}

function clauseFor(code: ConsentBoxCode, kind?: "COMPETITIVE" | "NON_COMPETITIVE") {
  if ((code === "M3" || code === "G4") && kind) {
    return kind === "NON_COMPETITIVE" ? it[`box${code}NON_COMPETITIVE`] : it[`box${code}`];
  }
  return it[`box${code}`];
}

export function guardianAuthorizeUrl(token: string) {
  return `${appOrigin()}/autorizzazione-genitore/${encodeURIComponent(token)}`;
}

export function guardianRevokeUrl(token: string) {
  return `${appOrigin()}/revoca-genitore/${encodeURIComponent(token)}`;
}

async function invalidateUnusedTokens(input: {
  registrationId: string;
  purpose: GuardianLinkPurpose;
  guardianId?: string;
}) {
  await prisma.guardianLinkToken.updateMany({
    where: {
      registrationId: input.registrationId,
      purpose: input.purpose,
      usedAt: null,
      ...(input.guardianId ? { guardianId: input.guardianId } : {}),
    },
    data: { usedAt: new Date() },
  });
}

async function issueLinkToken(input: {
  purpose: GuardianLinkPurpose;
  guardianId: string;
  playerProfileId: string;
  registrationId: string;
  authorizationId: string;
}) {
  await invalidateUnusedTokens({
    registrationId: input.registrationId,
    purpose: input.purpose,
    guardianId: input.guardianId,
  });
  const token = createInviteToken();
  const row = await prisma.guardianLinkToken.create({
    data: {
      tokenHash: hashInviteToken(token),
      purpose: input.purpose,
      guardianId: input.guardianId,
      playerProfileId: input.playerProfileId,
      registrationId: input.registrationId,
      authorizationId: input.authorizationId,
      expiresAt: daysFromNow(GUARDIAN_LINK_DAYS),
    },
  });
  return { token, row };
}

export async function requestEnrollmentAuthorization(input: {
  registrationId: string;
  playerProfileId: string;
  playerUserId: string;
  guardianId: string;
  guardianEmail: string;
  playerName: string;
  tournamentName: string;
}) {
  const profile = await prisma.playerProfile.findUnique({
    where: { id: input.playerProfileId },
    select: { birthDate: true },
  });
  if (guardianLinkBlockedByMajority(profile?.birthDate)) {
    return { ok: false as const, reason: "majority" as const };
  }
  const current = await prisma.guardianAuthorization.findFirst({
    where: {
      registrationId: input.registrationId,
      guardianId: input.guardianId,
      authorizationType: "ENROLLMENT",
      status: { in: ["PENDING", "OPENED", "AUTHORIZED"] },
    },
    orderBy: { requestedAt: "desc" },
  });
  if (current?.status === "AUTHORIZED") {
    return { ok: true as const, authorizationId: current.id, reused: true as const };
  }

  await prisma.guardianAuthorization.updateMany({
    where: {
      registrationId: input.registrationId,
      authorizationType: "ENROLLMENT",
      status: { in: ["PENDING", "OPENED"] },
    },
    data: { status: "SUPERSEDED" },
  });

  const versions = await getCurrentLegalVersions([...privacySlugsFor(true), MEDIA_RELEASE_SLUG]);
  const terms = versions.find((row) => row.legalDocument.slug === "terms");

  const authorization = await prisma.guardianAuthorization.create({
    data: {
      guardianId: input.guardianId,
      playerProfileId: input.playerProfileId,
      registrationId: input.registrationId,
      authorizationType: "ENROLLMENT",
      status: "PENDING",
      legalDocumentVersionId: terms?.id ?? null,
    },
  });

  const issued = await issueLinkToken({
    purpose: "AUTHORIZE",
    guardianId: input.guardianId,
    playerProfileId: input.playerProfileId,
    registrationId: input.registrationId,
    authorizationId: authorization.id,
  });
  await prisma.guardianAuthorization.update({
    where: { id: authorization.id },
    data: { tokenId: issued.row.id },
  });

  const expires = formatExpiry(issued.row.expiresAt);
  await dispatchOutboundEmail({
    idempotencyKey: `guardian-authorize:${issued.row.id}`,
    purpose: "GUARDIAN_AUTHORIZE",
    templateKey: "GUARDIAN_AUTHORIZE",
    to: input.guardianEmail,
    userId: input.playerUserId,
    recipientKind: "GUARDIAN",
    variables: {
      title: it.emailGuardianAuthorizeSubject,
      playerName: input.playerName,
      teamName: input.tournamentName,
      confirmUrl: guardianAuthorizeUrl(issued.token),
      scadenza: expires,
      summary: it.emailGuardianAuthorizeSummary,
    },
    sourceEntityType: "GuardianAuthorization",
    sourceEntityId: authorization.id,
  });

  await writeAuditLog({
    actorKind: "SYSTEM",
    action: "GUARDIAN_REQUEST",
    entityType: "GuardianAuthorization",
    entityId: authorization.id,
    guardianId: input.guardianId,
    authorizationId: authorization.id,
    metadata: { type: "ENROLLMENT", playerUserId: input.playerUserId },
  });

  return { ok: true as const, authorizationId: authorization.id, reused: false as const };
}

export async function resendEnrollmentAuthorization(input: {
  registrationId: string;
  playerUserId: string;
}) {
  const authorization = await prisma.guardianAuthorization.findFirst({
    where: {
      registrationId: input.registrationId,
      authorizationType: "ENROLLMENT",
      status: { in: ["PENDING", "OPENED"] },
    },
    orderBy: { requestedAt: "desc" },
    include: { guardian: true },
  });
  if (!authorization?.guardian.email) {
    return { ok: false as const, reason: "not_found" as const };
  }

  const delivery = await loadUserEmailDelivery(
    USER_EMAIL_OPS.guardianAuthorize(authorization.id, authorization.guardian.email),
  );
  if (!delivery.decision.allow) {
    return { ok: false as const, reason: delivery.decision.reason, delivery };
  }

  const registration = await prisma.registration.findUnique({
    where: { id: input.registrationId },
    include: {
      playerProfile: { select: { firstName: true, lastName: true, userId: true } },
      team: { include: { edition: { include: { competition: true } } } },
    },
  });
  if (!registration) return { ok: false as const, reason: "not_found" as const };

  const issued = await issueLinkToken({
    purpose: "AUTHORIZE",
    guardianId: authorization.guardianId,
    playerProfileId: authorization.playerProfileId,
    registrationId: input.registrationId,
    authorizationId: authorization.id,
  });
  await prisma.guardianAuthorization.update({
    where: { id: authorization.id },
    data: { tokenId: issued.row.id },
  });
  const tokenPlain = issued.token;
  const tokenRow = issued.row;

  const nonce = tokenRow.id;
  const dispatched = await dispatchOutboundEmail({
    idempotencyKey: userEmailResendIdempotencyKey(`guardian-authorize:${nonce}`),
    purpose: "GUARDIAN_AUTHORIZE",
    templateKey: "GUARDIAN_AUTHORIZE",
    to: authorization.guardian.email,
    userId: input.playerUserId,
    recipientKind: "GUARDIAN",
    variables: {
      title: it.emailGuardianAuthorizeSubject,
      playerName: `${registration.playerProfile.firstName} ${registration.playerProfile.lastName}`.trim(),
      teamName: `${registration.team.edition.competition.name} — ${registration.team.edition.name}`,
      confirmUrl: guardianAuthorizeUrl(tokenPlain),
      scadenza: formatExpiry(tokenRow.expiresAt),
      summary: it.emailGuardianAuthorizeSummary,
    },
    sourceEntityType: "GuardianAuthorization",
    sourceEntityId: authorization.id,
    actorUserId: input.playerUserId,
  });
  if (dispatched.status === "FAILED") {
    return { ok: false as const, reason: "failed" as const, authorizationId: authorization.id };
  }
  const next = await loadUserEmailDelivery(
    USER_EMAIL_OPS.guardianAuthorize(authorization.id, authorization.guardian.email),
  );
  return { ok: true as const, authorizationId: authorization.id, delivery: next };
}

export async function requestPublicationAuthorization(input: {
  registrationId: string;
  playerProfileId: string;
  playerUserId: string;
  guardianId: string;
  guardianEmail: string;
  playerName: string;
  tournamentName: string;
}) {
  const profile = await prisma.playerProfile.findUnique({
    where: { id: input.playerProfileId },
    select: { birthDate: true },
  });
  if (guardianLinkBlockedByMajority(profile?.birthDate)) {
    return { ok: false as const, reason: "majority" as const };
  }
  const existing = await prisma.guardianAuthorization.findFirst({
    where: {
      registrationId: input.registrationId,
      guardianId: input.guardianId,
      authorizationType: "PUBLICATION",
      status: { in: ["PENDING", "OPENED", "AUTHORIZED"] },
    },
    orderBy: { requestedAt: "desc" },
  });
  if (existing?.status === "AUTHORIZED") {
    return { ok: true as const, authorizationId: existing.id };
  }
  if (existing && isOpenAuthorizationStatus(existing.status)) {
    const live = await prisma.guardianLinkToken.findFirst({
      where: {
        authorizationId: existing.id,
        purpose: "PUBLICATION",
        usedAt: null,
        expiresAt: { gt: new Date() },
      },
    });
    if (live) return { ok: true as const, authorizationId: existing.id };
  }

  await prisma.guardianAuthorization.updateMany({
    where: {
      registrationId: input.registrationId,
      guardianId: input.guardianId,
      authorizationType: "PUBLICATION",
      status: { in: ["PENDING", "OPENED"] },
    },
    data: { status: "SUPERSEDED" },
  });

  const versions = await getCurrentLegalVersions([MEDIA_RELEASE_SLUG]);
  const authorization = await prisma.guardianAuthorization.create({
    data: {
      guardianId: input.guardianId,
      playerProfileId: input.playerProfileId,
      registrationId: input.registrationId,
      authorizationType: "PUBLICATION",
      status: "PENDING",
      legalDocumentVersionId: versions[0]?.id ?? null,
    },
  });
  const issued = await issueLinkToken({
    purpose: "PUBLICATION",
    guardianId: input.guardianId,
    playerProfileId: input.playerProfileId,
    registrationId: input.registrationId,
    authorizationId: authorization.id,
  });
  await prisma.guardianAuthorization.update({
    where: { id: authorization.id },
    data: { tokenId: issued.row.id },
  });
  await dispatchOutboundEmail({
    idempotencyKey: `guardian-publication:${issued.row.id}`,
    purpose: "CONSENT_C1",
    templateKey: "CONSENT_C1",
    to: input.guardianEmail,
    userId: input.playerUserId,
    recipientKind: "GUARDIAN",
    variables: {
      title: it.emailC1Subject,
      playerName: input.playerName,
      confirmUrl: guardianAuthorizeUrl(issued.token),
      scadenza: formatExpiry(issued.row.expiresAt),
      summary: it.emailPublicationSummary,
    },
    sourceEntityType: "GuardianAuthorization",
    sourceEntityId: authorization.id,
  });
  return { ok: true as const, authorizationId: authorization.id };
}

export async function loadGuardianLink(token: string, purpose: GuardianLinkPurpose) {
  if (!isWellFormedInviteToken(token)) return null;
  const row = await prisma.guardianLinkToken.findUnique({
    where: { tokenHash: hashInviteToken(token) },
    include: {
      authorization: { include: { decisions: { orderBy: { createdAt: "asc" as const } } } },
      guardian: true,
      registration: {
        include: {
          team: { include: { edition: { include: { competition: true } } } },
          playerProfile: {
            include: {
              user: { select: { id: true, email: true } },
              guardians: {
                select: {
                  kind: true,
                  firstName: true,
                  lastName: true,
                  email: true,
                  soleResponsibility: true,
                },
              },
            },
          },
          consentChoices: {
            where: { code: "G3" },
            orderBy: { createdAt: "desc" as const },
            take: 5,
            select: { value: true, createdAt: true },
          },
        },
      },
    },
  });
  if (!row || row.purpose !== purpose) return null;
  const stale = inspectGuardianLink({
    purpose,
    usedAt: row.usedAt,
    expiresAt: row.expiresAt,
    authorization: row.authorization,
  });
  return { ...row, stale };
}

export async function markGuardianLinkOpened(tokenId: string, authorizationId: string, ip?: string | null, userAgent?: string | null) {
  const current = await prisma.guardianAuthorization.findUnique({ where: { id: authorizationId } });
  if (!current) return;
  if (current.status === "PENDING") {
    await prisma.guardianAuthorization.update({
      where: { id: authorizationId },
      data: { status: "OPENED", openedAt: new Date(), ipAddress: ip ?? current.ipAddress, userAgent: userAgent ?? current.userAgent },
    });
  }
  await prisma.guardianLinkToken.update({
    where: { id: tokenId },
    data: { ipAddress: ip ?? null, userAgent: userAgent ?? null },
  });
}

export async function submitGuardianAuthorization(input: {
  token: string;
  purpose: "AUTHORIZE" | "PUBLICATION";
  refuse: boolean;
  refuseConfirm?: boolean;
  g3?: G3Value | null;
  boxes: Array<{ code: ConsentBoxCode; accepted: boolean }>;
  versionIds: Record<string, string>;
  ipAddress?: string | null;
  userAgent?: string | null;
}) {
  const found = await loadGuardianLink(input.token, input.purpose);
  if (!found) return { ok: false as const, reason: "invalid" as const };
  if (found.stale === "used") return { ok: false as const, reason: "used" as const };
  if (found.stale) return { ok: false as const, reason: "invalid" as const };
  if (guardianLinkBlockedByMajority(found.registration.playerProfile.birthDate)) {
    return { ok: false as const, reason: "majority" as const };
  }
  const authorization = found.authorization;
  if (!authorization) return { ok: false as const, reason: "invalid" as const };

  const expectedType: GuardianAuthorizationType = input.purpose === "PUBLICATION" ? "PUBLICATION" : "ENROLLMENT";
  if (authorization.authorizationType !== expectedType) {
    return { ok: false as const, reason: "invalid" as const };
  }
  if (input.refuse && !input.refuseConfirm) {
    return { ok: false as const, reason: "confirm" as const };
  }

  const playerUserId = found.registration.playerProfile.userId;
  const medicalKind = found.registration.team.edition.medicalCertificateKind;
  const partnersPublished = await isPartnerBoxVisible();
  const category = found.registration.category;
  const allowedCodes = new Set(
    expectedType === "PUBLICATION"
      ? publicationBoxCodes(partnersPublished)
      : enrollmentBoxCodes(partnersPublished, category),
  );
  const submitted = input.boxes.filter((box) => allowedCodes.has(box.code));

  if (!input.refuse && expectedType === "ENROLLMENT") {
    if (enrollmentNeedsG3(input.g3)) {
      return { ok: false as const, reason: "g3" as const };
    }
    const accepted = new Map(submitted.map((box) => [box.code, box.accepted]));
    if (enrollmentRequiredCodes(category).some((code) => !accepted.get(code))) {
      return { ok: false as const, reason: "required" as const };
    }
  }

  const slugs = expectedType === "PUBLICATION" ? [MEDIA_RELEASE_SLUG] : [...privacySlugsFor(true), MEDIA_RELEASE_SLUG];
  const actorKind: ActorKind = "GUARDIAN_LINK";
  const actorRole = "GUARDIAN";
  const previousStatus = authorization.status;
  const submittedAt = new Date();
  const status = input.refuse ? "REFUSED" : "AUTHORIZED";
  const previous = latestGuardianDecisions(authorization.decisions);
  const g3Value = expectedType === "ENROLLMENT" ? input.g3 ?? null : null;
  const nextBoxes = submitted.map((box) => ({
    code: box.code,
    accepted: box.code === "G3" ? Boolean(g3Value) && !input.refuse : input.refuse ? false : box.accepted,
    value: box.code === "G3" ? g3Value : null,
    clauseText: clauseFor(box.code, medicalKind),
  }));
  if (g3Value && !nextBoxes.some((box) => box.code === "G3")) {
    nextBoxes.push({
      code: "G3",
      accepted: !input.refuse,
      value: g3Value,
      clauseText: clauseFor("G3"),
    });
  }
  const changed = changedGuardianDecisions(previous, nextBoxes);
  if (changed.length === 0 && previousStatus === status) {
    return {
      ok: true as const,
      registrationUserId: playerUserId,
      registrationId: found.registrationId,
      refused: input.refuse,
    };
  }

  if (!input.refuse && previousStatus !== "AUTHORIZED") {
    for (const slug of slugs) {
      const versionId = input.versionIds[slug];
      if (!versionId) continue;
      const stored = await recordConsent({
        userId: playerUserId,
        registrationId: found.registrationId,
        versionId,
        consentType: slug === MEDIA_RELEASE_SLUG ? "OPTIONAL" : "REQUIRED",
        accepted: true,
        guardianId: found.guardianId,
        actorKind,
        actorRole,
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
      });
      if (!stored.ok) return { ok: false as const, reason: "stale" as const };
      await writeAuditLog({
        actorKind,
        actorRole,
        guardianId: found.guardianId,
        authorizationId: authorization.id,
        legalDocumentVersionId: versionId,
        action: "CONSENT_ACCEPT",
        entityType: "ConsentRecord",
        entityId: stored.record.id,
        metadata: { slug: stored.slug, version: stored.version, via: "guardian_link" },
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
      });
    }
  }

  if (changed.length > 0) {
    await appendBoxSet({
      userId: playerUserId,
      registrationId: found.registrationId,
      guardianId: found.guardianId,
      source: "GUARDIAN_LINK",
      actorKind,
      actorRole,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      boxes: changed.map((box) => ({
        code: box.code as ConsentBoxCode,
        accepted: box.accepted,
        value: box.value,
        clauseText: clauseFor(box.code as ConsentBoxCode, medicalKind),
      })),
    });

    await prisma.guardianAuthorizationDecision.createMany({
      data: changed.map((box) => ({
        authorizationId: authorization.id,
        code: box.code,
        accepted: box.accepted,
        value: box.value ?? null,
        previousAccepted: box.previousAccepted,
        previousValue: box.previousValue,
        clauseText: clauseFor(box.code as ConsentBoxCode, medicalKind),
        legalDocumentVersionId: input.versionIds.terms ?? input.versionIds[MEDIA_RELEASE_SLUG] ?? null,
      })),
    });
  }

  await prisma.guardianAuthorization.update({
    where: { id: authorization.id },
    data: {
      status,
      authorizedAt: input.refuse ? null : submittedAt,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
    },
  });
  await prisma.guardianLinkToken.update({
    where: { id: found.id },
    data: { ipAddress: input.ipAddress ?? null, userAgent: input.userAgent ?? null },
  });

  const amending = !isOpenAuthorizationStatus(previousStatus);
  if (amending) {
    for (const box of changed) {
      await writeAuditLog({
        actorKind,
        actorRole,
        guardianId: found.guardianId,
        authorizationId: authorization.id,
        action: "GUARDIAN_AMEND",
        entityType: "GuardianAuthorization",
        entityId: authorization.id,
        metadata: {
          type: expectedType,
          code: box.code,
          previousAccepted: box.previousAccepted,
          accepted: box.accepted,
          previousValue: box.previousValue,
          value: box.value ?? null,
          previousStatus,
          status,
        },
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
      });
    }
  } else {
    await writeAuditLog({
      actorKind,
      actorRole,
      guardianId: found.guardianId,
      authorizationId: authorization.id,
      action: input.refuse ? "GUARDIAN_REFUSE" : "GUARDIAN_AUTHORIZE",
      entityType: "GuardianAuthorization",
      entityId: authorization.id,
      metadata: { type: expectedType, refused: input.refuse },
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
    });
  }

  const playerName = `${found.registration.playerProfile.firstName} ${found.registration.playerProfile.lastName}`.trim();
  const tournamentName = found.registration.team.edition.competition.name;
  const mediaRevoked = previousStatus === "AUTHORIZED" && status === "AUTHORIZED"
    ? changed
        .filter((box) => box.previousAccepted === true && box.accepted === false)
        .map((box) => box.code)
        .filter((code) => revokeBoxCodes(partnersPublished).includes(code as ConsentBoxCode))
    : [];

  if (status === "REFUSED" && previousStatus !== "REFUSED") {
    await invalidateUnusedTokens({
      registrationId: found.registrationId,
      purpose: "REVOKE",
      guardianId: found.guardianId,
    });
    await prisma.notification.create({
      data: {
        userId: playerUserId,
        type: "GUARDIAN_REFUSED",
        title: it.notifyGuardianRefusedTitle,
        body: it.notifyGuardianRefusedBody,
        metadata: { registrationId: found.registrationId },
      },
    });
    await dispatchOutboundEmail({
      idempotencyKey: `guardian-refused:${authorization.id}:${submittedAt.toISOString()}`,
      purpose: "GUARDIAN_REFUSED",
      templateKey: "GUARDIAN_REFUSED",
      to: found.registration.playerProfile.user.email,
      userId: playerUserId,
      recipientKind: "USER",
      variables: {
        title: it.emailGuardianRefusedSubject,
        playerName,
        summary: it.emailGuardianRefusedSummary,
      },
      sourceEntityType: "GuardianAuthorization",
      sourceEntityId: authorization.id,
    });
  } else if (status === "AUTHORIZED" && previousStatus !== "AUTHORIZED") {
    const revokeIssued = await issueLinkToken({
      purpose: "REVOKE",
      guardianId: found.guardianId,
      playerProfileId: found.playerProfileId,
      registrationId: found.registrationId,
      authorizationId: authorization.id,
    });
    await dispatchOutboundEmail({
      idempotencyKey: `guardian-authorized:${authorization.id}:${revokeIssued.row.id}`,
      purpose: "GUARDIAN_AUTHORIZED",
      templateKey: "GUARDIAN_AUTHORIZED",
      to: found.guardian.email,
      userId: playerUserId,
      recipientKind: "GUARDIAN",
      variables: {
        title: it.emailGuardianAuthorizedSubject,
        playerName,
        teamName: tournamentName,
        confirmUrl: guardianRevokeUrl(revokeIssued.token),
        summary: it.emailGuardianAuthorizedSummary,
      },
      sourceEntityType: "GuardianAuthorization",
      sourceEntityId: authorization.id,
    });
  }

  if (status === "AUTHORIZED") {
    if (expectedType === "ENROLLMENT" && g3Value === "OTHER_PARENT") {
      const secondary = await prisma.guardian.findFirst({
        where: { playerProfileId: found.playerProfileId, kind: "SECONDARY" },
      });
      if (secondary?.email) {
        await requestPublicationAuthorization({
          registrationId: found.registrationId,
          playerProfileId: found.playerProfileId,
          playerUserId,
          guardianId: secondary.id,
          guardianEmail: secondary.email,
          playerName,
          tournamentName,
        });
      }
    }
    if (expectedType === "ENROLLMENT" && g3Value === "SOLE") {
      await prisma.guardianLinkToken.updateMany({
        where: { registrationId: found.registrationId, purpose: "PUBLICATION", usedAt: null },
        data: { usedAt: new Date() },
      });
    }
  }

  if (mediaRevoked.length > 0) {
    await notifyMediaRevocation({
      registrationId: found.registrationId,
      playerUserId,
      playerName,
      codes: mediaRevoked,
    });
  }

  const workspace = await loadPlayerWorkspace(playerUserId);
  if (workspace) {
    await persistRegistrationStatus(
      workspace.registration.id,
      workspace.projectedStatus,
      undefined,
      workspace.majorityState,
    );
    try {
      const { hookConsentEcosystem } = await import("@/features/lcs-ecosystem/data/hooks");
      await hookConsentEcosystem(workspace.registration.id);
    } catch {
      /* retry orario */
    }
    if (!input.refuse) {
      await dispatchConsentReceiptIfComplete({
        userId: playerUserId,
        registrationId: found.registrationId,
        isMinor: true,
        mediaApplies: true,
        mediaRequired: workspace.checklist.find((item) => item.code === "MEDIA_RELEASE")?.required ?? false,
      });
    }
  }

  return { ok: true as const, registrationUserId: playerUserId, registrationId: found.registrationId, refused: input.refuse };
}

export async function submitGuardianRevocation(input: {
  token: string;
  codes: ConsentBoxCode[];
  ipAddress?: string | null;
  userAgent?: string | null;
}) {
  const found = await loadGuardianLink(input.token, "REVOKE");
  if (!found) return { ok: false as const, reason: "invalid" as const };
  if (found.stale === "used") return { ok: false as const, reason: "used" as const };
  if (found.stale) return { ok: false as const, reason: "invalid" as const };
  if (guardianLinkBlockedByMajority(found.registration.playerProfile.birthDate)) {
    return { ok: false as const, reason: "majority" as const };
  }
  const authorization = found.authorization;
  if (!authorization || authorization.status !== "AUTHORIZED") {
    return { ok: false as const, reason: "invalid" as const };
  }

  const partnersPublished = true;
  const allowed = new Set(revokeBoxCodes(partnersPublished));
  const codes = input.codes.filter((code) => allowed.has(code));
  if (codes.length === 0) return { ok: false as const, reason: "required" as const };

  const playerUserId = found.registration.playerProfile.userId;
  await appendBoxSet({
    userId: playerUserId,
    registrationId: found.registrationId,
    guardianId: found.guardianId,
    source: "REVOKE",
    actorKind: "GUARDIAN_LINK",
    actorRole: "GUARDIAN",
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
    boxes: codes.map((code) => ({
      code,
      accepted: false,
      clauseText: clauseFor(code),
    })),
  });
  await prisma.guardianAuthorizationDecision.createMany({
    data: codes.map((code) => ({
      authorizationId: authorization.id,
      code,
      accepted: false,
      clauseText: clauseFor(code),
    })),
  });
  await prisma.guardianAuthorization.update({
    where: { id: authorization.id },
    data: {
      status: "REVOKED",
      revokedAt: new Date(),
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
    },
  });
  await prisma.guardianLinkToken.update({
    where: { id: found.id },
    data: { usedAt: new Date(), ipAddress: input.ipAddress ?? null, userAgent: input.userAgent ?? null },
  });
  await writeAuditLog({
    actorKind: "GUARDIAN_LINK",
    actorRole: "GUARDIAN",
    guardianId: found.guardianId,
    authorizationId: authorization.id,
    action: "CONSENT_REVOKE",
    entityType: "GuardianAuthorization",
    entityId: authorization.id,
    metadata: { codes: codes.join(",") },
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
  });

  await notifyMediaRevocation({
    registrationId: found.registrationId,
    playerUserId,
    playerName: `${found.registration.playerProfile.firstName} ${found.registration.playerProfile.lastName}`.trim(),
    codes,
  });

  const workspace = await loadPlayerWorkspace(playerUserId);
  if (workspace) {
    await persistRegistrationStatus(
      workspace.registration.id,
      workspace.projectedStatus,
      undefined,
      workspace.majorityState,
    );
    try {
      const { hookConsentEcosystem } = await import("@/features/lcs-ecosystem/data/hooks");
      await hookConsentEcosystem(workspace.registration.id);
    } catch {
      /* retry orario */
    }
  }

  return { ok: true as const, registrationUserId: playerUserId, codes };
}

export async function notifyMediaRevocation(input: {
  registrationId: string;
  playerUserId: string;
  playerName: string;
  codes: string[];
}) {
  const channels = input.codes
    .map((code) => it[`box${code as ConsentBoxCode}`] ?? code)
    .join("; ");
  const staff = await prisma.userRole.findMany({
    where: { role: { in: ["ORGANIZATION_ADMIN", "SUPER_ADMIN"] } },
    select: { userId: true, user: { select: { email: true } } },
  });
  for (const row of staff) {
    await prisma.notification.create({
      data: {
        userId: row.userId,
        type: "MEDIA_REVOKE_INTERNAL",
        title: it.notifyMediaRevokeTitle,
        body: `${input.playerName}: ${channels}`,
        metadata: { registrationId: input.registrationId, codes: input.codes.join(",") },
      },
    });
    if (row.user.email) {
      await dispatchOutboundEmail({
        idempotencyKey: `media-revoke:${input.registrationId}:${row.userId}:${input.codes.join(",")}`,
        purpose: "MEDIA_REVOKE_INTERNAL",
        templateKey: "MEDIA_REVOKE_INTERNAL",
        to: row.user.email,
        userId: row.userId,
        recipientKind: "USER",
        variables: {
          title: it.emailMediaRevokeSubject,
          playerName: input.playerName,
          summary: channels,
        },
        sourceEntityType: "Registration",
        sourceEntityId: input.registrationId,
      });
    }
  }
}

export async function maybeSendGuardianReminder(registrationId: string) {
  const pending = await prisma.guardianLinkToken.findFirst({
    where: {
      registrationId,
      purpose: { in: ["AUTHORIZE", "PUBLICATION"] },
      usedAt: null,
      reminderSentAt: null,
      expiresAt: { gt: new Date() },
    },
    include: {
      guardian: true,
      authorization: true,
      registration: {
        include: {
          playerProfile: { select: { firstName: true, lastName: true, userId: true, birthDate: true } },
          team: { include: { edition: { include: { competition: true } } } },
        },
      },
    },
    orderBy: { createdAt: "desc" },
  });
  if (!pending?.authorization || !isOpenAuthorizationStatus(pending.authorization.status)) return;
  if (guardianLinkBlockedByMajority(pending.registration.playerProfile.birthDate)) return;
  const due = pending.createdAt.getTime() + GUARDIAN_REMINDER_DAYS * 24 * 60 * 60 * 1000;
  if (Date.now() < due) return;

  const issued = await issueLinkToken({
    purpose: pending.purpose as GuardianLinkPurpose,
    guardianId: pending.guardianId,
    playerProfileId: pending.playerProfileId,
    registrationId,
    authorizationId: pending.authorizationId!,
  });
  await prisma.guardianLinkToken.update({
    where: { id: pending.id },
    data: { reminderSentAt: new Date(), usedAt: new Date() },
  });
  await prisma.guardianAuthorization.update({
    where: { id: pending.authorizationId! },
    data: { tokenId: issued.row.id },
  });
  const playerName = `${pending.registration.playerProfile.firstName} ${pending.registration.playerProfile.lastName}`.trim();
  await dispatchOutboundEmail({
    idempotencyKey: `guardian-reminder:${issued.row.id}`,
    purpose: pending.purpose === "PUBLICATION" ? "CONSENT_C1_REMINDER" : "GUARDIAN_REMINDER",
    templateKey: pending.purpose === "PUBLICATION" ? "CONSENT_C1" : "GUARDIAN_AUTHORIZE",
    to: pending.guardian.email,
    userId: pending.registration.playerProfile.userId,
    recipientKind: "GUARDIAN",
    variables: {
      title: it.emailGuardianAuthorizeSubject,
      playerName,
      confirmUrl: guardianAuthorizeUrl(issued.token),
      scadenza: formatExpiry(issued.row.expiresAt),
      summary: it.emailGuardianReminderSummary,
    },
    sourceEntityType: "GuardianAuthorization",
    sourceEntityId: pending.authorizationId,
  });
}

export async function latestEnrollmentAuthorization(registrationId: string) {
  return prisma.guardianAuthorization.findFirst({
    where: { registrationId, authorizationType: "ENROLLMENT" },
    orderBy: { requestedAt: "desc" },
  });
}

export async function latestPublicationAuthorization(registrationId: string) {
  return prisma.guardianAuthorization.findFirst({
    where: { registrationId, authorizationType: "PUBLICATION" },
    orderBy: { requestedAt: "desc" },
  });
}

export async function sendPublicationAuthorization(input: {
  registrationId: string;
  playerUserId: string;
  mode: "reissue" | "resend";
}) {
  const authorization = await prisma.guardianAuthorization.findFirst({
    where: {
      registrationId: input.registrationId,
      authorizationType: "PUBLICATION",
      status: { in: ["PENDING", "OPENED"] },
    },
    orderBy: { requestedAt: "desc" },
    include: { guardian: true },
  });

  if (!authorization?.guardian.email) {
    if (input.mode !== "reissue") {
      return { ok: false as const, reason: "not_found" as const };
    }
    const latest = await latestPublicationAuthorization(input.registrationId);
    if (latest?.status === "AUTHORIZED") {
      return { ok: false as const, reason: "not_found" as const };
    }
    const registration = await prisma.registration.findUnique({
      where: { id: input.registrationId },
      include: {
        playerProfile: {
          include: { guardians: { where: { kind: "SECONDARY" } } },
        },
        team: { include: { edition: { include: { competition: true } } } },
      },
    });
    const secondary = registration?.playerProfile.guardians[0];
    if (!registration || !secondary?.email) {
      return { ok: false as const, reason: "not_found" as const };
    }
    const requested = await requestPublicationAuthorization({
      registrationId: input.registrationId,
      playerProfileId: registration.playerProfile.id,
      playerUserId: input.playerUserId,
      guardianId: secondary.id,
      guardianEmail: secondary.email,
      playerName: `${registration.playerProfile.firstName} ${registration.playerProfile.lastName}`.trim(),
      tournamentName: `${registration.team.edition.competition.name} — ${registration.team.edition.name}`,
    });
    if (!requested.ok) {
      return { ok: false as const, reason: requested.reason };
    }
    const next = await loadUserEmailDelivery(
      USER_EMAIL_OPS.guardianPublication(requested.authorizationId, secondary.email),
    );
    return { ok: true as const, authorizationId: requested.authorizationId, delivery: next };
  }

  if (input.mode === "resend") {
    const delivery = await loadUserEmailDelivery(
      USER_EMAIL_OPS.guardianPublication(authorization.id, authorization.guardian.email),
    );
    if (!delivery.decision.allow) {
      return { ok: false as const, reason: delivery.decision.reason, delivery };
    }
  }

  const registration = await prisma.registration.findUnique({
    where: { id: input.registrationId },
    include: {
      playerProfile: { select: { firstName: true, lastName: true, userId: true, birthDate: true } },
    },
  });
  if (!registration) return { ok: false as const, reason: "not_found" as const };
  if (guardianLinkBlockedByMajority(registration.playerProfile.birthDate)) {
    return { ok: false as const, reason: "majority" as const };
  }

  const issued = await issueLinkToken({
    purpose: "PUBLICATION",
    guardianId: authorization.guardianId,
    playerProfileId: authorization.playerProfileId,
    registrationId: input.registrationId,
    authorizationId: authorization.id,
  });
  await prisma.guardianAuthorization.update({
    where: { id: authorization.id },
    data: { tokenId: issued.row.id },
  });

  const dispatched = await dispatchOutboundEmail({
    idempotencyKey:
      input.mode === "resend"
        ? userEmailResendIdempotencyKey(`guardian-publication:${issued.row.id}`)
        : `guardian-publication:${issued.row.id}`,
    purpose: "CONSENT_C1",
    templateKey: "CONSENT_C1",
    to: authorization.guardian.email,
    userId: input.playerUserId,
    recipientKind: "GUARDIAN",
    variables: {
      title: it.emailC1Subject,
      playerName: `${registration.playerProfile.firstName} ${registration.playerProfile.lastName}`.trim(),
      confirmUrl: guardianAuthorizeUrl(issued.token),
      scadenza: formatExpiry(issued.row.expiresAt),
      summary: it.emailPublicationSummary,
    },
    sourceEntityType: "GuardianAuthorization",
    sourceEntityId: authorization.id,
    actorUserId: input.playerUserId,
  });
  if (dispatched.status === "FAILED") {
    return { ok: false as const, reason: "failed" as const, authorizationId: authorization.id };
  }
  const next = await loadUserEmailDelivery(
    USER_EMAIL_OPS.guardianPublication(authorization.id, authorization.guardian.email),
  );
  return { ok: true as const, authorizationId: authorization.id, delivery: next };
}

export async function resendPublicationAuthorization(input: {
  registrationId: string;
  playerUserId: string;
}) {
  return sendPublicationAuthorization({ ...input, mode: "resend" });
}

export async function adminResendGuardianLink(input: {
  registrationId: string;
  actorUserId: string;
  kind: "enrollment" | "publication";
  ipAddress?: string | null;
  userAgent?: string | null;
}) {
  const registration = await prisma.registration.findUnique({
    where: { id: input.registrationId },
    include: {
      playerProfile: {
        select: {
          id: true,
          userId: true,
          firstName: true,
          lastName: true,
          birthDate: true,
          guardians: true,
        },
      },
      team: { include: { edition: { include: { competition: true } } } },
    },
  });
  if (!registration) return { ok: false as const, reason: "not_found" as const };
  if (isTerminalRegistrationStatus(registration.status)) {
    return { ok: false as const, reason: "withdrawn" as const };
  }
  if (guardianLinkBlockedByMajority(registration.playerProfile.birthDate)) {
    return { ok: false as const, reason: "majority" as const };
  }

  const playerName = `${registration.playerProfile.firstName} ${registration.playerProfile.lastName}`.trim();
  const tournamentName = `${registration.team.edition.competition.name} — ${registration.team.edition.name}`;
  const authorizationType: GuardianAuthorizationType =
    input.kind === "publication" ? "PUBLICATION" : "ENROLLMENT";

  let authorization = await prisma.guardianAuthorization.findFirst({
    where: { registrationId: input.registrationId, authorizationType },
    orderBy: { requestedAt: "desc" },
    include: { guardian: true },
  });

  if (input.kind === "publication" && !canAdminResendGuardianAuthorization(authorization?.status)) {
    const secondary = registration.playerProfile.guardians.find((row) => row.kind === "SECONDARY");
    const enrollment = await latestEnrollmentAuthorization(input.registrationId);
    if (!secondary?.email || enrollment?.status !== "AUTHORIZED") {
      return { ok: false as const, reason: "not_found" as const };
    }
    const versions = await getCurrentLegalVersions([MEDIA_RELEASE_SLUG]);
    authorization = await prisma.guardianAuthorization.create({
      data: {
        guardianId: secondary.id,
        playerProfileId: registration.playerProfile.id,
        registrationId: input.registrationId,
        authorizationType: "PUBLICATION",
        status: "PENDING",
        legalDocumentVersionId: versions[0]?.id ?? null,
      },
      include: { guardian: true },
    });
  }

  if (!authorization?.guardian.email || !canAdminResendGuardianAuthorization(authorization.status)) {
    return { ok: false as const, reason: "not_found" as const };
  }

  const purpose: GuardianLinkPurpose = input.kind === "publication" ? "PUBLICATION" : "AUTHORIZE";
  const issued = await issueLinkToken({
    purpose,
    guardianId: authorization.guardianId,
    playerProfileId: authorization.playerProfileId,
    registrationId: input.registrationId,
    authorizationId: authorization.id,
  });
  await prisma.guardianAuthorization.update({
    where: { id: authorization.id },
    data: { tokenId: issued.row.id },
  });

  const dispatched = await dispatchOutboundEmail({
    idempotencyKey: `admin-resend:guardian-${input.kind}:${issued.row.id}`,
    purpose: input.kind === "publication" ? "CONSENT_C1" : "GUARDIAN_AUTHORIZE",
    templateKey: input.kind === "publication" ? "CONSENT_C1" : "GUARDIAN_AUTHORIZE",
    to: authorization.guardian.email,
    userId: registration.playerProfile.userId,
    recipientKind: "GUARDIAN",
    variables: {
      title: input.kind === "publication" ? it.emailC1Subject : it.emailGuardianAuthorizeSubject,
      playerName,
      teamName: tournamentName,
      confirmUrl: guardianAuthorizeUrl(issued.token),
      scadenza: formatExpiry(issued.row.expiresAt),
      summary: input.kind === "publication" ? it.emailPublicationSummary : it.emailGuardianAuthorizeSummary,
    },
    sourceEntityType: "GuardianAuthorization",
    sourceEntityId: authorization.id,
    actorUserId: input.actorUserId,
  });
  await writeAuditLog({
    actorUserId: input.actorUserId,
    actorKind: "USER",
    actorRole: "ADMIN",
    guardianId: authorization.guardianId,
    authorizationId: authorization.id,
    action: "GUARDIAN_RESEND",
    entityType: "GuardianAuthorization",
    entityId: authorization.id,
    metadata: {
      type: authorizationType,
      status: authorization.status,
      kind: input.kind,
      emailStatus: dispatched.status,
    },
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
  });

  if (dispatched.status === "FAILED") {
    return { ok: false as const, reason: "failed" as const, authorizationId: authorization.id };
  }

  return {
    ok: true as const,
    authorizationId: authorization.id,
    email: authorization.guardian.email,
    kind: input.kind,
  };
}

export async function resetEnrollmentAuthorization(input: {
  registrationId: string;
  actorUserId: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}) {
  const registration = await prisma.registration.findUnique({
    where: { id: input.registrationId },
    include: {
      playerProfile: { select: { id: true, userId: true, firstName: true, lastName: true, birthDate: true } },
      team: { include: { edition: { include: { competition: true } } } },
    },
  });
  if (!registration) return { ok: false as const, reason: "not_found" as const };
  if (isTerminalRegistrationStatus(registration.status)) {
    return { ok: false as const, reason: "withdrawn" as const };
  }
  if (guardianLinkBlockedByMajority(registration.playerProfile.birthDate)) {
    return { ok: false as const, reason: "majority" as const };
  }

  const authorization = await latestEnrollmentAuthorization(input.registrationId);
  if (!authorization) return { ok: false as const, reason: "not_found" as const };

  const guardian = await prisma.guardian.findUnique({ where: { id: authorization.guardianId } });
  if (!guardian?.email) return { ok: false as const, reason: "not_found" as const };

  const previousStatus = authorization.status;
  const issued = await issueLinkToken({
    purpose: "AUTHORIZE",
    guardianId: authorization.guardianId,
    playerProfileId: authorization.playerProfileId,
    registrationId: input.registrationId,
    authorizationId: authorization.id,
  });
  await prisma.guardianAuthorization.update({
    where: { id: authorization.id },
    data: {
      status: "PENDING",
      tokenId: issued.row.id,
      authorizedAt: null,
      revokedAt: null,
    },
  });
  await invalidateUnusedTokens({
    registrationId: input.registrationId,
    purpose: "REVOKE",
    guardianId: authorization.guardianId,
  });

  const playerName = `${registration.playerProfile.firstName} ${registration.playerProfile.lastName}`.trim();
  await dispatchOutboundEmail({
    idempotencyKey: `guardian-authorize:${issued.row.id}`,
    purpose: "GUARDIAN_AUTHORIZE",
    templateKey: "GUARDIAN_AUTHORIZE",
    to: guardian.email,
    userId: registration.playerProfile.userId,
    recipientKind: "GUARDIAN",
    variables: {
      title: it.emailGuardianAuthorizeSubject,
      playerName,
      teamName: `${registration.team.edition.competition.name} — ${registration.team.edition.name}`,
      confirmUrl: guardianAuthorizeUrl(issued.token),
      scadenza: formatExpiry(issued.row.expiresAt),
      summary: it.emailGuardianAuthorizeSummary,
    },
    sourceEntityType: "GuardianAuthorization",
    sourceEntityId: authorization.id,
  });
  await writeAuditLog({
    actorUserId: input.actorUserId,
    actorKind: "USER",
    actorRole: "ADMIN",
    guardianId: authorization.guardianId,
    authorizationId: authorization.id,
    action: "GUARDIAN_RESET",
    entityType: "GuardianAuthorization",
    entityId: authorization.id,
    metadata: { type: "ENROLLMENT", previousStatus, status: "PENDING" },
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
  });

  const workspace = await loadPlayerWorkspace(registration.playerProfile.userId);
  if (workspace) {
    await persistRegistrationStatus(
      workspace.registration.id,
      workspace.projectedStatus,
      undefined,
      workspace.majorityState,
    );
    try {
      const { hookConsentEcosystem } = await import("@/features/lcs-ecosystem/data/hooks");
      await hookConsentEcosystem(workspace.registration.id);
    } catch {
      /* retry orario */
    }
  }

  return { ok: true as const, authorizationId: authorization.id };
}
