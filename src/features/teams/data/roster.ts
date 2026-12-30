import type { Prisma } from "@generated/client";
import { prisma } from "@/shared/lib/prisma";
import { liveTeamId } from "@/features/teams/domain/mergedTeam";
import { isMinor, needsMediaAgreement } from "@/features/players/domain/age";
import { g3Value, latestChoices, publicationFlags } from "@/features/consents/domain/boxes";
import {
  majorityConsentState,
  mediaRecordedForMajority,
  privacyCompleteForMajority,
} from "@/features/consents/domain/majority";
import { isOpenAuthorizationStatus } from "@/features/consents/domain/guardianAuth";
import { isPartnerBoxVisible } from "@/features/consents/data/partners";
import { isMediaComplete, isPrivacyPackComplete, type CurrentConsent } from "@/features/consents/domain/pack";
import { hasCompletePersonalData, hasMinorGuardianRequirement } from "@/features/players/domain/personal";
import { isMedicalExpired } from "@/features/documents/domain/retention";
import {
  deliveryViewFor,
  loadUserEmailDeliveries,
  USER_EMAIL_OPS,
  type UserEmailOperation,
} from "@/features/emails/data/userDelivery";
import { projectSportEligibility } from "@/features/registrations/domain/eligibility";
import { resolveParticipantFee } from "@/features/payments/domain/fees";
import { isPaymentCovered } from "@/features/registrations/domain/requirements";
import { staffOccupiesSlot } from "@/features/teams/domain/staff";
import {
  teammateIsVisible,
  toRosterRow,
  toTeammateRow,
  type RosterGuardianState,
} from "@/features/teams/domain/roster";

type RosterDb = Prisma.TransactionClient | typeof prisma;

async function resolveRosterTeamId(teamId: string, db: RosterDb = prisma) {
  const team = await db.team.findUnique({
    where: { id: teamId },
    select: { id: true, mergedIntoTeamId: true },
  });
  return liveTeamId(team) ?? teamId;
}

export async function listTeamRoster(teamId: string, db: RosterDb = prisma) {
  const liveId = await resolveRosterTeamId(teamId, db);
  const [team, registrations, memberships, partnersPublished] = await Promise.all([
    db.team.findUnique({
      where: { id: liveId },
      select: {
        coachRegistrationId: true,
        playerFeeCents: true,
        staffFeeCents: true,
        edition: {
          select: {
            paymentMode: true,
            startsAt: true,
            playerFeeAmount: true,
            staffFeeAmount: true,
          },
        },
        payments: {
          where: { registrationId: null, status: "SUCCEEDED" },
          select: { id: true },
          take: 1,
        },
      },
    }),
    db.registration.findMany({
      where: { teamId: liveId },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        status: true,
        category: true,
        playerProfile: {
          select: {
            firstName: true,
            lastName: true,
            userId: true,
            birthDate: true,
            shirtSize: true,
            fiscalCode: true,
            phone: true,
            user: { select: { emailVerified: true } },
            guardians: {
              select: { firstName: true, lastName: true, relationship: true, email: true, phone: true, kind: true },
            },
          },
        },
        documents: {
          where: { status: { not: "REPLACED" }, type: { code: "MEDICAL_CERTIFICATE" } },
          select: { status: true, expiresAt: true, blobPurgedAt: true },
          take: 1,
          orderBy: { uploadedAt: "desc" },
        },
        payments: {
          where: { status: "SUCCEEDED" },
          select: { status: true },
          take: 1,
        },
        consentChoices: {
          distinct: ["code"],
          orderBy: [{ code: "asc" }, { createdAt: "desc" }],
          select: { code: true, accepted: true, value: true, createdAt: true, actorKind: true },
        },
        consentRecords: {
          where: { legalDocumentVersion: { isCurrent: true } },
          select: {
            accepted: true,
            legalDocumentVersion: {
              select: { isCurrent: true, legalDocument: { select: { slug: true } } },
            },
          },
        },
        authorizations: {
          where: { authorizationType: { in: ["ENROLLMENT", "PUBLICATION"] } },
          orderBy: { requestedAt: "desc" },
          select: {
            id: true,
            status: true,
            authorizationType: true,
            guardian: { select: { email: true } },
          },
        },
      },
    }),
    db.teamMembership.findMany({
      where: { teamId: liveId },
      select: { id: true, userId: true, role: true, jerseyNumber: true, rosterRole: true },
    }),
    isPartnerBoxVisible(),
  ]);

  const membershipByUser = new Map(memberships.map((row) => [row.userId, row]));
  const deliveryOps: UserEmailOperation[] = [];

  const drafts = registrations
    .map((registration) => {
      const membership = membershipByUser.get(registration.playerProfile.userId);
      const birthDate = registration.playerProfile.birthDate;
      const isMinorPlayer = birthDate ? isMinor(birthDate) : false;
      const map = latestChoices(
        registration.consentChoices.map((row) => ({
          code: row.code,
          accepted: row.accepted,
          value: row.value,
          createdAt: row.createdAt.getTime(),
          actorKind: row.actorKind,
        })),
      );
      const isStaff = registration.category === "STAFF";
      const consents: CurrentConsent[] = registration.consentRecords.map((record) => ({
        slug: record.legalDocumentVersion.legalDocument.slug,
        versionId: record.legalDocumentVersion.legalDocument.slug,
        isCurrent: record.legalDocumentVersion.isCurrent,
        accepted: record.accepted,
      }));
      const enrollment =
        registration.authorizations.find((row) => row.authorizationType === "ENROLLMENT") ?? null;
      const publication =
        registration.authorizations.find((row) => row.authorizationType === "PUBLICATION") ?? null;
      const primaryGuardian =
        registration.playerProfile.guardians.find((row) => row.kind !== "SECONDARY") ??
        registration.playerProfile.guardians[0] ??
        null;
      const secondaryGuardian = registration.playerProfile.guardians.find((row) => row.kind === "SECONDARY") ?? null;
      const enrollmentOp =
        enrollment?.guardian.email && isOpenAuthorizationStatus(enrollment.status)
          ? USER_EMAIL_OPS.guardianAuthorize(enrollment.id, enrollment.guardian.email)
          : null;
      const publicationOp =
        publication?.guardian.email && isOpenAuthorizationStatus(publication.status)
          ? USER_EMAIL_OPS.guardianPublication(publication.id, publication.guardian.email)
          : null;
      if (enrollmentOp) deliveryOps.push(enrollmentOp);
      if (publicationOp) deliveryOps.push(publicationOp);
      const contactComplete = hasMinorGuardianRequirement({
        primary: primaryGuardian,
        secondaryEmail: secondaryGuardian?.email,
        g3: g3Value(map),
      });
      const majorityState = majorityConsentState({
        birthDate,
        choices: [...map.values()],
        enrollmentAuthorized: enrollment?.status === "AUTHORIZED",
        category: registration.category,
      });
      const pendingReview = majorityState === "majority_review_pending";
      const guardianState: RosterGuardianState = !isMinorPlayer
        ? "na"
        : enrollment?.status === "AUTHORIZED"
          ? "authorized"
          : enrollment?.status === "REFUSED"
            ? "refused"
            : enrollment || contactComplete
              ? "pending"
              : "none";
      const medicalRow = registration.documents[0];
      const medicalExpired = medicalRow?.status === "APPROVED" && isMedicalExpired(medicalRow.expiresAt);
      const medicalStatus = isStaff ? null : medicalExpired ? "EXPIRED" : medicalRow?.status;
      const mappedMedical =
        medicalStatus === "APPROVED"
          ? "approved"
          : medicalStatus === "REJECTED"
            ? "rejected"
            : medicalStatus === "EXPIRED"
              ? "expired"
              : medicalStatus === "PENDING_REVIEW" ||
                  medicalStatus === "UPLOADED" ||
                  medicalStatus === "PROCESSING" ||
                  medicalStatus === "PREVALIDATED"
                ? "pending"
                : "none";
      const eligibility = projectSportEligibility({
        category: registration.category,
        medicalStatus: mappedMedical,
        medicalExpiresAt: medicalRow?.expiresAt ?? null,
        hasFile: Boolean(medicalRow && !medicalRow.blobPurgedAt),
        startsAt: team?.edition.startsAt ?? null,
      });
      return {
        enrollmentOp,
        publicationOp,
        row: toRosterRow({
        registrationId: registration.id,
        userId: registration.playerProfile.userId,
        membershipId: membership?.id,
        membershipRole: membership?.role,
        category: registration.category,
        firstName: registration.playerProfile.firstName,
        lastName: registration.playerProfile.lastName,
        jerseyNumber: membership?.jerseyNumber,
        rosterRole: membership?.rosterRole,
        shirtSize: isStaff ? null : registration.playerProfile.shirtSize,
        registrationStatus: registration.status,
        medicalStatus,
        paymentCovered: isPaymentCovered({
          mode: team?.edition.paymentMode ?? "PLAYER",
          playerSucceeded: registration.payments.some((payment) => payment.status === "SUCCEEDED"),
          teamSucceeded: Boolean(team?.payments.length),
          waived:
            resolveParticipantFee({
              category: registration.category,
              paymentMode: team?.edition.paymentMode ?? "PLAYER",
              teamPlayerFeeCents: team?.playerFeeCents ?? null,
              teamStaffFeeCents: team?.staffFeeCents ?? null,
              editionPlayerFee: team?.edition.playerFeeAmount,
              editionStaffFee: team?.edition.staffFeeAmount,
            }).status === "free",
        }),
        consentDue:
          isStaff &&
          (registration.status === "INVITED" ||
            registration.status === "ACCOUNT_CREATED" ||
            registration.status === "IN_PROGRESS"),
        isCoach:
          isStaff &&
          registration.id === team?.coachRegistrationId &&
          staffOccupiesSlot(registration.status),
        publication: publicationFlags({
          isMinor: isMinorPlayer,
          needsAgreement: birthDate ? needsMediaAgreement(birthDate) : false,
          map,
          pendingReview,
          publicationAuthorizationStatus: publication?.status,
        }),
        emailVerified: Boolean(registration.playerProfile.user.emailVerified),
        guardianState,
        personalDataComplete: hasCompletePersonalData(registration.playerProfile, { requireShirtSize: !isStaff }),
        privacyComplete:
          isPrivacyPackComplete(isMinorPlayer, consents) &&
          privacyCompleteForMajority(majorityState, partnersPublished, map, registration.category),
        mediaComplete: isMediaComplete(true, mediaRecordedForMajority(majorityState, map) ? "submitted" : "none"),
        sportEligible: eligibility.eligible,
      }),
      };
    });

  const views = await loadUserEmailDeliveries(deliveryOps);
  return drafts
    .map(({ row, enrollmentOp, publicationOp }) => ({
      ...row,
      guardianEmailUndeliverable: enrollmentOp
        ? deliveryViewFor(views, enrollmentOp).state === "undeliverable"
        : false,
      secondGuardianEmailUndeliverable: publicationOp
        ? deliveryViewFor(views, publicationOp).state === "undeliverable"
        : false,
    }))
    .filter((row) => Boolean(row.membershipId) && row.registrationStatus !== "REMOVED");
}

export async function listTeammates(teamId: string) {
  const liveId = await resolveRosterTeamId(teamId);
  const [memberships, playerRegs] = await Promise.all([
    prisma.teamMembership.findMany({
      where: { teamId: liveId, role: { in: ["PLAYER", "REPRESENTATIVE"] } },
      orderBy: { createdAt: "asc" },
      include: {
        user: {
          select: {
            id: true,
            playerProfile: { select: { firstName: true, lastName: true, shirtSize: true } },
          },
        },
      },
    }),
    prisma.registration.findMany({
      where: { teamId: liveId, category: "PLAYER", status: { notIn: ["WITHDRAWN", "REMOVED"] } },
      select: { playerProfile: { select: { userId: true } } },
    }),
  ]);
  const playing = new Set(playerRegs.map((row) => row.playerProfile.userId));

  return memberships
    .filter(
      (row) =>
        row.user.playerProfile &&
        teammateIsVisible({
          membershipRole: row.role,
          hasActivePlayerRegistration: playing.has(row.userId),
        }),
    )
    .map((row) =>
      toTeammateRow({
        userId: row.userId,
        firstName: row.user.playerProfile!.firstName,
        lastName: row.user.playerProfile!.lastName,
        shirtSize: row.user.playerProfile!.shirtSize,
        jerseyNumber: row.jerseyNumber,
        rosterRole: row.rosterRole,
      }),
    );
}

export async function updateMembershipRoster(input: {
  membershipId: string;
  teamId: string;
  jerseyNumber: string | null;
  rosterRole: string | null;
}) {
  const membership = await prisma.teamMembership.findFirst({
    where: { id: input.membershipId, teamId: input.teamId },
    select: { role: true },
  });
  if (!membership) return false;
  const staff = membership.role === "STAFF";
  const before = await prisma.teamMembership.findFirst({
    where: { id: input.membershipId, teamId: input.teamId },
    select: { userId: true, jerseyNumber: true, rosterRole: true },
  });
  const result = await prisma.teamMembership.updateMany({
    where: { id: input.membershipId, teamId: input.teamId },
    data: {
      jerseyNumber: staff ? null : input.jerseyNumber,
      rosterRole: staff ? null : input.rosterRole,
    },
  });
  if (
    result.count === 1 &&
    before &&
    (before.jerseyNumber !== (staff ? null : input.jerseyNumber) ||
      before.rosterRole !== (staff ? null : input.rosterRole))
  ) {
    try {
      const { hookMembershipEcosystem } = await import("@/features/lcs-ecosystem/data/hooks");
      await hookMembershipEcosystem(before.userId, input.teamId);
    } catch {
      /* retry orario */
    }
  }
  return result.count === 1;
}

export async function listTeamsByIds(teamIds: string[]) {
  if (teamIds.length === 0) return [];
  const found = await prisma.team.findMany({
    where: { id: { in: teamIds } },
    select: { id: true, mergedIntoTeamId: true },
  });
  const liveIds = [...new Set(found.map((row) => liveTeamId(row)).filter((id): id is string => Boolean(id)))];
  if (liveIds.length === 0) return [];
  return prisma.team.findMany({
    where: { id: { in: liveIds }, status: "ACTIVE" },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      edition: { select: { name: true, competition: { select: { name: true } } } },
    },
  });
}
