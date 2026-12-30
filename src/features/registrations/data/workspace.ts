import { Prisma } from "@generated/client";
import { isMinor, needsMediaAgreement } from "@/features/players/domain/age";
import { notifyRegistrationApproved } from "@/features/notifications/data/notifications";
import {
  classifyFiscalIdentity,
  classifyOccupiedFiscalCode,
  clearIdentityConflict,
  holderFromProfile,
  publicIdentityErrorCode,
  shouldPersistIdentityBlock,
  workspaceIdentityBlock,
  writeIdentityConflict,
} from "@/features/players/domain/identity";
import { normalizeFiscalCode } from "@/features/players/domain/fiscalCode";
import {
  hasCompletePersonalData,
  hasIdentityPersonalData,
  hasMinorGuardianRequirement,
} from "@/features/players/domain/personal";
import { isValidShirtSize } from "@/features/players/domain/shirtSize";
import { resolveParticipantFee } from "@/features/payments/domain/fees";
import { projectSportEligibility } from "@/features/registrations/domain/eligibility";
import {
  DEFAULT_EDITION_REQUIREMENTS,
  isTerminalRegistrationStatus,
  projectChecklist,
  projectRegistrationStatus,
  type EditionRequirement,
  type RegistrationEvidence,
  type RegistrationStatus,
} from "@/features/registrations/domain/requirements";
import {
  isPrivacyPackComplete,
  mediaDecisionFrom,
  type CurrentConsent,
} from "@/features/consents/domain/pack";
import { isPartnerBoxVisible } from "@/features/consents/data/partners";
import {
  g3Value,
  latestChoices,
  marketingConfirmed,
  publicationFlags,
} from "@/features/consents/domain/boxes";
import {
  effectiveChoiceMap,
  inheritedAdultDefaults,
  majorityConsentState,
  mediaRecordedForMajority,
  privacyCompleteForMajority,
  type MajorityConsentState,
} from "@/features/consents/domain/majority";
import { prisma } from "@/shared/lib/prisma";
import { logger } from "@/shared/lib/logger";

import { medicalEvidenceFromStatus } from "@/features/documents/domain/inspection";
import { parseMedicalCertificateKind } from "@/features/documents/domain/medicalRequirement";

const playerWorkspaceSelect = {
  id: true,
  status: true,
  teamId: true,
  editionId: true,
  category: true,
  createdAt: true,
  playerProfile: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      birthDate: true,
      fiscalCode: true,
      phone: true,
      shirtSize: true,
      metadata: true,
      user: { select: { id: true, email: true, emailVerified: true, lifecycleStatus: true } },
      guardians: {
        orderBy: { createdAt: "asc" as const },
        select: {
          firstName: true,
          lastName: true,
          relationship: true,
          email: true,
          phone: true,
          kind: true,
          soleResponsibility: true,
          emailCorrectionUsed: true,
        },
      },
    },
  },
  team: {
    select: {
      id: true,
      name: true,
      rosterConfirmedAt: true,
      playerFeeCents: true,
      staffFeeCents: true,
      teamFeeCents: true,
      school: { select: { name: true } },
      payments: {
        where: { registrationId: null, status: "SUCCEEDED" },
        select: { id: true },
        take: 1,
      },
    },
  },
  edition: {
    select: {
      name: true,
      paymentMode: true,
      currency: true,
      playerFeeAmount: true,
      teamFeeAmount: true,
      staffFeeAmount: true,
      isActive: true,
      startsAt: true,
      endsAt: true,
      passSyncStartedAt: true,
      year: true,
      registrationOpensAt: true,
      registrationClosesAt: true,
      medicalCertificateKind: true,
      competition: { select: { name: true } },
      requirements: { select: { code: true, required: true, appliesTo: true } },
    },
  },
  documents: {
    where: { status: { not: "REPLACED" } },
    orderBy: { uploadedAt: "desc" as const },
    select: {
      id: true,
      status: true,
      originalFilename: true,
      uploadedAt: true,
      expiresAt: true,
      blobPurgedAt: true,
      type: { select: { code: true } },
      reviews: {
        orderBy: { createdAt: "desc" as const },
        take: 1,
        select: { decision: true, reason: true },
      },
    },
  },
  payments: {
    orderBy: { createdAt: "desc" as const },
    select: { status: true, amount: true, batchId: true, batch: { select: { status: true } } },
  },
  consentRecords: {
    orderBy: { acceptedAt: "desc" as const },
    select: {
      legalDocumentVersionId: true,
      accepted: true,
      legalDocumentVersion: {
        select: {
          isCurrent: true,
          legalDocument: { select: { slug: true } },
        },
      },
    },
  },
  consentChoices: {
    orderBy: { createdAt: "asc" as const },
    select: { code: true, accepted: true, value: true, createdAt: true, actorKind: true },
  },
  consentTokens: {
    where: { purpose: "MARKETING", usedAt: { not: null } },
    select: { usedAt: true },
    take: 5,
  },
  authorizations: {
    where: { authorizationType: { in: ["ENROLLMENT", "PUBLICATION"] } },
    orderBy: { requestedAt: "desc" as const },
    take: 6,
    select: { id: true, status: true, guardianId: true, authorizationType: true },
  },
} satisfies Prisma.RegistrationSelect;

type PlayerWorkspaceRow = Prisma.RegistrationGetPayload<{ select: typeof playerWorkspaceSelect }>;

export async function loadPlayerWorkspace(userId: string, registrationId?: string) {
  const [row, partnersPublished] = await Promise.all([
    prisma.registration.findFirst({
      where: {
        playerProfile: { userId },
        ...(registrationId ? { id: registrationId } : {}),
      },
      orderBy: { createdAt: "desc" },
      select: playerWorkspaceSelect,
    }),
    isPartnerBoxVisible(),
  ]);
  return toPlayerWorkspace(row, partnersPublished);
}

/** Latest registration per user, same projector as `loadPlayerWorkspace`. */
export async function loadPlayerWorkspacesForTeam(teamId: string) {
  const [rows, partnersPublished] = await Promise.all([
    prisma.registration.findMany({
      where: { playerProfile: { registrations: { some: { teamId } } } },
      orderBy: { createdAt: "desc" },
      select: playerWorkspaceSelect,
    }),
    isPartnerBoxVisible(),
  ]);
  const latest = new Map<string, PlayerWorkspaceRow>();
  for (const row of rows) {
    const userId = row.playerProfile.user?.id;
    if (!userId || latest.has(userId)) continue;
    latest.set(userId, row);
  }
  return [...latest.values()].flatMap((row) => {
    const workspace = toPlayerWorkspace(row, partnersPublished);
    return workspace ? [workspace] : [];
  });
}

function toPlayerWorkspace(row: PlayerWorkspaceRow | null, partnersPublished: boolean) {
  if (!row?.playerProfile.user || !row.team || !row.edition?.competition) {
    return null;
  }

  const user = row.playerProfile.user;
  const profile = row.playerProfile;
  const registration = row;
  const team = row.team;
  const edition = row.edition;
  const competition = row.edition.competition;
  const requirementRows = row.edition.requirements;
  const teamPayment = row.team.payments[0] ?? null;
  const guardians = row.playerProfile.guardians;
  const documents = row.documents;
  const payments = row.payments;
  const consentChoices = row.consentChoices;
  const consentTokens = row.consentTokens;
  const authorizations = row.authorizations;

  const requirements: EditionRequirement[] =
    requirementRows.length > 0
      ? requirementRows.map((requirement) => ({
          code: requirement.code,
          required: requirement.required,
          appliesTo: requirement.appliesTo,
        }))
      : DEFAULT_EDITION_REQUIREMENTS;

  const medicalRow = documents.find((document) => document.type.code === "MEDICAL_CERTIFICATE");
  const medicalReview = medicalRow?.reviews[0];
  const consents: CurrentConsent[] = row.consentRecords.flatMap((record) => {
    const slug = record.legalDocumentVersion.legalDocument.slug;
    if (!slug) return [];
    return [
      {
        slug,
        versionId: record.legalDocumentVersionId,
        isCurrent: record.legalDocumentVersion.isCurrent,
        accepted: record.accepted,
      },
    ];
  });
  const choiceHistory = consentChoices.map((row) => ({
    code: row.code,
    accepted: row.accepted,
    value: row.value,
    createdAt: row.createdAt.getTime(),
    actorKind: row.actorKind,
  }));
  const rawMap = latestChoices(choiceHistory);
  const enrollment = authorizations.find((row) => row.authorizationType === "ENROLLMENT") ?? null;
  const publicationAuth = authorizations.find((row) => row.authorizationType === "PUBLICATION") ?? null;
  const majorityState = majorityConsentState({
    birthDate: profile.birthDate,
    choices: choiceHistory,
    enrollmentAuthorized: enrollment?.status === "AUTHORIZED",
    category: registration.category,
  });
  const choiceMap = effectiveChoiceMap(rawMap, majorityState);
  const pendingReview = majorityState === "majority_review_pending";
  const isMinorPlayer = profile.birthDate ? isMinor(profile.birthDate) : false;
  const needsAgreement = profile.birthDate ? needsMediaAgreement(profile.birthDate) : false;
  const privacyAccepted =
    isPrivacyPackComplete(isMinorPlayer, consents) &&
    privacyCompleteForMajority(majorityState, partnersPublished, rawMap, registration.category);
  const mediaRecorded = mediaRecordedForMajority(majorityState, rawMap);
  const mediaDecision: "none" | "submitted" =
    mediaRecorded || mediaDecisionFrom(consents) === "submitted" ? "submitted" : "none";
  const primaryGuardian = guardians.find((row) => row.kind !== "SECONDARY") ?? guardians[0] ?? null;
  const secondaryGuardian = guardians.find((row) => row.kind === "SECONDARY") ?? null;
  const g3 = g3Value(choiceMap);

  const contactComplete = hasMinorGuardianRequirement({
    primary: primaryGuardian,
    secondaryEmail: secondaryGuardian?.email,
    g3,
  });
  const guardianAuthorization: "authorized" | "refused" | "pending" | "none" =
    enrollment?.status === "AUTHORIZED"
      ? "authorized"
      : enrollment?.status === "REFUSED"
        ? "refused"
        : enrollment
          ? "pending"
          : "none";

  const isStaff = registration.category === "STAFF";
  const shirtSizeDue = !isStaff && !isValidShirtSize(profile.shirtSize);
  const shirtSizeOnlyGap = shirtSizeDue && hasIdentityPersonalData(profile);
  const evidence: RegistrationEvidence = {
    category: registration.category,
    hasAccount: true,
    hasPersonalData: hasCompletePersonalData(profile, { requireShirtSize: !isStaff }),
    isMinor: isMinorPlayer,
    hasGuardian: guardianAuthorization === "authorized",
    hasGuardianContact: contactComplete,
    guardianAuthorization,
    medicalStatus: isStaff ? "none" : medicalEvidenceFromStatus(medicalRow?.status, medicalRow?.expiresAt),
    privacyAccepted,
    mediaDecision,
    payment: {
      mode: edition.paymentMode,
      playerSucceeded: payments.some((payment) => payment.status === "SUCCEEDED"),
      teamSucceeded: Boolean(teamPayment),
      coveredByTeamBatch: payments.some((payment) => payment.status === "SUCCEEDED" && Boolean(payment.batchId)),
      batchOpen: payments.some(
        (payment) => payment.status === "PENDING" && payment.batch?.status === "OPEN",
      ),
      waived:
        resolveParticipantFee({
          category: registration.category,
          paymentMode: edition.paymentMode,
          teamPlayerFeeCents: team.playerFeeCents,
          teamStaffFeeCents: team.staffFeeCents,
          editionPlayerFee: edition.playerFeeAmount,
          editionStaffFee: edition.staffFeeAmount,
        }).status === "free",
    },
  };

  const checklist = projectChecklist(requirements, evidence);
  const projected = isTerminalRegistrationStatus(registration.status)
    ? (registration.status as RegistrationStatus)
    : projectRegistrationStatus(evidence, checklist);

  return {
    user: {
      id: user.id,
      email: user.email,
      emailVerified: Boolean(user.emailVerified),
      lifecycleStatus: user.lifecycleStatus,
    },
    profile: {
      id: profile.id,
      firstName: profile.firstName,
      lastName: profile.lastName,
      birthDate: profile.birthDate,
      fiscalCode: profile.fiscalCode,
      phone: profile.phone,
      shirtSize: profile.shirtSize,
    },
    shirtSizeDue,
    shirtSizeOnlyGap,
    identityConflict: workspaceIdentityBlock({
      fiscalCode: profile.fiscalCode,
      metadata: profile.metadata,
      registrationStatus: registration.status,
    }),
    guardian: primaryGuardian
      ? {
          firstName: primaryGuardian.firstName,
          lastName: primaryGuardian.lastName,
          relationship: primaryGuardian.relationship,
          email: primaryGuardian.email,
          phone: primaryGuardian.phone ?? "",
          kind: primaryGuardian.kind,
          soleResponsibility: primaryGuardian.soleResponsibility,
          emailCorrectionUsed: primaryGuardian.emailCorrectionUsed,
        }
      : null,
    secondGuardian: secondaryGuardian
      ? {
          firstName: secondaryGuardian.firstName,
          lastName: secondaryGuardian.lastName,
          email: secondaryGuardian.email,
        }
      : null,
    g3,
    guardianAuthorization,
    needsMediaAgreement: needsAgreement,
    majorityState,
    choiceHistory,
    inheritedDefaults: inheritedAdultDefaults(rawMap),
    choices: [...choiceMap.values()],
    publication: publicationFlags({
      isMinor: isMinorPlayer,
      needsAgreement,
      map: rawMap,
      pendingReview,
      publicationAuthorizationStatus: publicationAuth?.status,
    }),
    partnersPublished,
    marketingOptIn: marketingConfirmed(
      choiceMap,
      consentTokens.map((row) => ({ usedAt: row.usedAt?.getTime() ?? null })),
    ),
    registration: {
      id: registration.id,
      status: registration.status,
      teamId: registration.teamId,
      teamName: team.name,
      schoolName: team.school.name,
      editionId: registration.editionId,
      editionName: edition.name,
      editionYear: edition.year,
      endsAt: edition.endsAt,
      passSyncStartedAt: edition.passSyncStartedAt,
      competitionName: competition.name,
      paymentMode: edition.paymentMode,
      currency: edition.currency,
      category: registration.category,
      rosterLocked: team.rosterConfirmedAt != null && registration.category === "PLAYER",
      playerFeeAmount: edition.playerFeeAmount,
      staffFeeAmount: edition.staffFeeAmount,
      teamFeeAmount: edition.teamFeeAmount,
      playerFeeCents: team.playerFeeCents,
      staffFeeCents: team.staffFeeCents,
      teamFeeCents: team.teamFeeCents,
      isActive: edition.isActive,
      startsAt: edition.startsAt,
      registrationOpensAt: edition.registrationOpensAt,
      registrationClosesAt: edition.registrationClosesAt,
      medicalCertificateKind: parseMedicalCertificateKind(edition.medicalCertificateKind),
    },
    evidence,
    checklist,
    projectedStatus: projected,
    sportEligibility: projectSportEligibility({
      category: registration.category,
      medicalStatus: evidence.medicalStatus,
      medicalExpiresAt: medicalRow?.expiresAt ?? null,
      hasFile: Boolean(medicalRow && !medicalRow.blobPurgedAt),
      startsAt: edition.startsAt,
    }),
    medicalDocument: isStaff
      ? null
      : medicalRow
      ? {
          id: medicalRow.id,
          status: medicalRow.status,
          originalFilename: medicalRow.originalFilename,
          uploadedAt: medicalRow.uploadedAt,
          rejectReason: medicalReview?.decision === "REJECTED" ? medicalReview.reason : null,
        }
      : null,
  };
}

export type PlayerWorkspace = NonNullable<Awaited<ReturnType<typeof loadPlayerWorkspace>>>;

export async function loadRegistrationWorkspace(registrationId: string) {
  const [row, partnersPublished] = await Promise.all([
    prisma.registration.findUnique({
      where: { id: registrationId },
      select: playerWorkspaceSelect,
    }),
    isPartnerBoxVisible(),
  ]);
  return toPlayerWorkspace(row, partnersPublished);
}

export async function loadRegistrationWorkspaces(ids: readonly string[]) {
  if (ids.length === 0) return [];
  const [rows, partnersPublished] = await Promise.all([
    prisma.registration.findMany({
      where: { id: { in: [...ids] } },
      select: playerWorkspaceSelect,
    }),
    isPartnerBoxVisible(),
  ]);
  return rows.flatMap((row) => {
    const workspace = toPlayerWorkspace(row, partnersPublished);
    return workspace ? [workspace] : [];
  });
}

export async function persistRegistrationStatus(
  registrationId: string,
  status: RegistrationStatus,
  known?: { status: string; userId: string },
  majorityState?: MajorityConsentState,
) {
  const current =
    known ??
    (await prisma.registration.findUnique({
      where: { id: registrationId },
      select: {
        status: true,
        playerProfile: { select: { userId: true } },
      },
    }).then((row) =>
      row ? { status: row.status, userId: row.playerProfile.userId } : null,
    ));
  if (current && isTerminalRegistrationStatus(current.status)) return;
  if (current?.status === "APPROVED" && status === "IN_PROGRESS" && majorityState === "majority_review_pending") {
    return;
  }
  await prisma.registration.update({
    where: { id: registrationId },
    data: { status },
  });
  try {
    const { hookRegistrationPassSync } = await import("@/features/lcs-pass/data/hooks");
    await hookRegistrationPassSync(registrationId);
  } catch {
    logger.error("lcs_pass.hook_failed", { registrationId });
  }
  if (current && current.status !== status) {
    try {
      const { hookRegistrationEcosystem } = await import("@/features/lcs-ecosystem/data/hooks");
      await hookRegistrationEcosystem(registrationId);
    } catch {
      logger.error("lcs_ecosystem.hook_failed", { registrationId });
    }
  }
  if (current && current.status !== "APPROVED" && status === "APPROVED") {
    try {
      await notifyRegistrationApproved(current.userId, registrationId);
    } catch {
      logger.error("notification.dispatch_failed", { type: "REGISTRATION_APPROVED" });
    }
  }
}

export async function refreshProjectedRegistrationStatus(userIds: readonly string[]) {
  for (const userId of userIds) {
    try {
      const workspace = await loadPlayerWorkspace(userId);
      if (workspace) {
        await persistRegistrationStatus(
          workspace.registration.id,
          workspace.projectedStatus,
          undefined,
          workspace.majorityState,
        );
      }
    } catch {
      logger.error("registration.status_refresh_failed", { userId });
    }
  }
}

export async function findProfileByFiscalCode(fiscalCode: string) {
  return prisma.playerProfile.findUnique({
    where: { fiscalCode },
    select: {
      id: true,
      userId: true,
      fiscalCode: true,
      user: { select: { lifecycleStatus: true } },
      registrations: { select: { teamId: true, editionId: true, status: true } },
    },
  });
}

export async function savePersonalProfile(
  userId: string,
  input: {
    firstName: string;
    lastName: string;
    birthDate: Date;
    fiscalCode: string;
    phone: string;
    shirtSize?: string | null;
  },
) {
  const fiscalCode = normalizeFiscalCode(input.fiscalCode);
  const current = await prisma.playerProfile.findUnique({
    where: { userId },
    include: {
      registrations: {
        select: { id: true, teamId: true, editionId: true, status: true },
        orderBy: { createdAt: "desc" },
        take: 1,
      },
    },
  });
  if (!current) {
    return { ok: false as const, reason: "missing_profile" as const };
  }

  const registration = current.registrations[0];
  const holderRow = await findProfileByFiscalCode(fiscalCode);
  const holder =
    holderRow && holderRow.id !== current.id
      ? holderFromProfile({
          userId: holderRow.userId,
          registrations: holderRow.registrations,
          lifecycleStatus: holderRow.user.lifecycleStatus,
        })
      : holderRow && holderRow.id === current.id
        ? holderFromProfile({
            userId: current.userId,
            registrations: current.registrations,
            lifecycleStatus: "ACTIVE",
          })
        : null;

  const classification = classifyFiscalIdentity({
    currentUserId: userId,
    currentTeamId: registration?.teamId ?? "",
    currentEditionId: registration?.editionId ?? "",
    currentRegistrationStatus: registration?.status ?? "ACCOUNT_CREATED",
    holder,
  });

  if (classification.kind === "foreign_identity") {
    if (shouldPersistIdentityBlock({ classification, currentFiscalCode: current.fiscalCode })) {
      await prisma.playerProfile.update({
        where: { id: current.id },
        data: {
          metadata: writeIdentityConflict(current.metadata, {
            code: classification.primary,
            detectedAt: new Date().toISOString(),
          }) as Prisma.InputJsonValue,
        },
      });
    }
    return {
      ok: false as const,
      reason: "identity_conflict" as const,
      publicCode: publicIdentityErrorCode(),
      classification,
    };
  }

  try {
    await prisma.playerProfile.update({
      where: { userId },
      data: {
        firstName: input.firstName,
        lastName: input.lastName,
        birthDate: input.birthDate,
        fiscalCode,
        phone: input.phone,
        ...(input.shirtSize !== undefined ? { shirtSize: input.shirtSize } : {}),
        metadata: clearIdentityConflict(current.metadata) as Prisma.InputJsonValue,
      },
    });
    await prisma.user.update({
      where: { id: userId },
      data: { name: `${input.firstName} ${input.lastName}`.trim() },
    });
    try {
      const { hookUserPassSync } = await import("@/features/lcs-pass/data/hooks");
      await hookUserPassSync(userId);
    } catch {
      logger.error("lcs_pass.hook_failed", { userId });
    }
    try {
      const { hookRegistrationEcosystem } = await import("@/features/lcs-ecosystem/data/hooks");
      const regs = await prisma.registration.findMany({
        where: { playerProfile: { userId } },
        select: { id: true },
      });
      for (const row of regs) {
        await hookRegistrationEcosystem(row.id, "ROSTER_UPSERT");
      }
    } catch {
      logger.error("lcs_ecosystem.hook_failed", { userId });
    }
    return { ok: true as const, classification };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const raced = await findProfileByFiscalCode(fiscalCode);
      const foreign = classifyOccupiedFiscalCode({
        currentUserId: userId,
        currentTeamId: registration?.teamId ?? "",
        currentEditionId: registration?.editionId ?? "",
        currentRegistrationStatus: registration?.status ?? "ACCOUNT_CREATED",
        holder: holderFromProfile(
          raced
            ? {
                userId: raced.userId,
                registrations: raced.registrations,
                lifecycleStatus: raced.user.lifecycleStatus,
              }
            : null,
        ),
      });
      if (shouldPersistIdentityBlock({ classification: foreign, currentFiscalCode: current.fiscalCode })) {
        await prisma.playerProfile.update({
          where: { id: current.id },
          data: {
            metadata: writeIdentityConflict(current.metadata, {
              code: foreign.primary,
              detectedAt: new Date().toISOString(),
            }) as Prisma.InputJsonValue,
          },
        });
      }
      return {
        ok: false as const,
        reason: "identity_conflict" as const,
        publicCode: publicIdentityErrorCode(),
        classification: foreign,
      };
    }
    throw error;
  }
}

export async function saveGuardianProfile(
  userId: string,
  input: {
    firstName: string;
    lastName: string;
    relationship: string;
    email: string;
    phone: string;
    g3: "OTHER_PARENT" | "SOLE";
    secondFirstName?: string;
    secondLastName?: string;
    secondEmail?: string;
    consumeSecondaryEmailCorrection?: boolean;
    ipAddress?: string | null;
    userAgent?: string | null;
  },
) {
  const profile = await prisma.playerProfile.findUnique({
    where: { userId },
    include: {
      guardians: { orderBy: { createdAt: "asc" } },
      registrations: { orderBy: { createdAt: "desc" }, take: 1, select: { id: true } },
    },
  });
  if (!profile) return { ok: false as const, reason: "missing_profile" as const };
  const registrationId = profile.registrations[0]?.id;
  if (!registrationId) return { ok: false as const, reason: "missing_profile" as const };

  if (input.g3 === "OTHER_PARENT") {
    const second = input.secondEmail?.trim().toLowerCase();
    if (!second) return { ok: false as const, reason: "second_email" as const };
    if (second === input.email.trim().toLowerCase()) {
      return { ok: false as const, reason: "same_email" as const };
    }
  }

  const primary = profile.guardians.find((row) => row.kind !== "SECONDARY") ?? profile.guardians[0];
  const secondary = profile.guardians.find((row) => row.kind === "SECONDARY");

  const primaryData = {
    firstName: input.firstName,
    lastName: input.lastName,
    relationship: input.relationship,
    email: input.email,
    phone: input.phone,
    kind: "PRIMARY",
    soleResponsibility: input.g3 === "SOLE",
  };

  let primaryId: string;
  if (primary) {
    await prisma.guardian.update({ where: { id: primary.id }, data: primaryData });
    primaryId = primary.id;
  } else {
    const created = await prisma.guardian.create({
      data: { playerProfileId: profile.id, ...primaryData },
    });
    primaryId = created.id;
  }

  if (input.g3 === "OTHER_PARENT" && input.secondEmail) {
    const secondData = {
      firstName: input.secondFirstName?.trim() || "",
      lastName: input.secondLastName?.trim() || "",
      relationship: "GENITORE",
      email: input.secondEmail.trim().toLowerCase(),
      kind: "SECONDARY",
      soleResponsibility: false,
    };
    if (secondary) {
      const emailChanged = secondary.email !== secondData.email;
      const consumeCorrection = input.consumeSecondaryEmailCorrection !== false;
      if (emailChanged && secondary.emailCorrectionUsed && consumeCorrection) {
        return { ok: false as const, reason: "email_correction_used" as const };
      }
      await prisma.guardian.update({
        where: { id: secondary.id },
        data: {
          ...secondData,
          emailCorrectionUsed:
            emailChanged && consumeCorrection ? true : secondary.emailCorrectionUsed,
        },
      });
    } else {
      await prisma.guardian.create({
        data: { playerProfileId: profile.id, phone: null, ...secondData },
      });
    }
  }

  await prisma.consentChoice.create({
    data: {
      userId,
      registrationId,
      code: "G3",
      accepted: true,
      value: input.g3,
      source: "CONTACT",
      actorKind: "USER",
      actorRole: "PLAYER",
      guardianId: primaryId,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
    },
  });

  if (input.g3 === "SOLE") {
    await prisma.consentToken.updateMany({
      where: { registrationId, purpose: "C1", usedAt: null },
      data: { usedAt: new Date() },
    });
    await prisma.guardianLinkToken.updateMany({
      where: { registrationId, purpose: "PUBLICATION", usedAt: null },
      data: { usedAt: new Date() },
    });
  }

  return { ok: true as const, primaryId, playerProfileId: profile.id, registrationId };
}
