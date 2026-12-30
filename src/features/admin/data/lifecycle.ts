import type { Prisma } from "@generated/client";
import { prisma } from "@/shared/lib/prisma";
import { logger } from "@/shared/lib/logger";
import { redactUserEmailHistory } from "@/features/emails/data/catalog";
import type { ErrorCode } from "@/shared/errors/codes";
import { userMessage } from "@/shared/errors";
import {
  decideAnonymizeAccount,
  decideDeleteAccount,
  decideRemoveFromTeam,
  decideRestoreRemovedRegistration,
  LIFECYCLE_CODES,
  lifecycleMessage,
  type AccountInput,
  type AnonymizePlan,
  type DeletePlan,
  type RemovePlan,
  type UserLifecycleStatus,
} from "@/features/admin/domain/lifecycle";
import { passwordResetIdentifier } from "@/features/auth/domain/reset";
import { syncTeamBankTransferSlots } from "@/features/payments/data/bank-transfer-slots";
import { staffAdmission } from "@/features/teams/domain/staff";
import { projectRegistrationStatus } from "@/features/registrations/domain/requirements";
import { loadPlayerWorkspace, persistRegistrationStatus } from "@/features/registrations/data/workspace";

function lifecycleOf(status: string): UserLifecycleStatus {
  if (status === "DELETED" || status === "ANONYMIZED") return status;
  return "ACTIVE";
}

export async function getMembershipForTeam(membershipId: string, teamId: string) {
  return prisma.teamMembership.findFirst({
    where: { id: membershipId, teamId },
    include: {
      user: {
        select: {
          id: true,
          email: true,
          lifecycleStatus: true,
          playerProfile: {
            select: {
              lastName: true,
              registrations: { where: { teamId }, select: { id: true } },
            },
          },
        },
      },
    },
  });
}

export async function removePlayerFromTeam(input: {
  teamId: string;
  membershipId: string;
  confirm: string;
  actorUserId: string;
}): Promise<
  { ok: true; plan: RemovePlan; touchedUserIds: string[] } | { ok: false; code: ErrorCode; error: string }
> {
  const membership = await getMembershipForTeam(input.membershipId, input.teamId);
  const pendingInvites = membership
    ? await prisma.playerInvite.findMany({
        where: { teamId: input.teamId, email: membership.user.email, status: "PENDING" },
        select: { id: true },
      })
    : [];

  const decision = decideRemoveFromTeam({
    membership: membership
      ? {
          id: membership.id,
          teamId: membership.teamId,
          userId: membership.userId,
          role: membership.role,
        }
      : null,
    lastName: membership?.user.playerProfile?.lastName ?? "",
    confirm: input.confirm,
    registrationIds: membership?.user.playerProfile?.registrations.map((row) => row.id) ?? [],
    pendingInviteIds: pendingInvites.map((row) => row.id),
    targetLifecycleStatus: membership ? lifecycleOf(membership.user.lifecycleStatus) : "ACTIVE",
  });
  if (!decision.ok) {
    return { ok: false, code: decision.code, error: lifecycleMessage(decision.code) };
  }

  if (membership?.role !== "STAFF") {
    const team = await prisma.team.findUnique({
      where: { id: input.teamId },
      select: { rosterConfirmedAt: true },
    });
    if (team?.rosterConfirmedAt) {
      return { ok: false, code: "TEAM_ROSTER_LOCKED", error: userMessage("TEAM_ROSTER_LOCKED") };
    }
  }

  const synced = await prisma.$transaction(async (tx) => {
    await tx.teamMembership.deleteMany({
      where: { id: decision.plan.deleteMembershipId, teamId: decision.plan.teamId },
    });
    if (decision.plan.revokeInviteIds.length > 0) {
      await tx.playerInvite.updateMany({
        where: { id: { in: decision.plan.revokeInviteIds }, teamId: decision.plan.teamId, status: "PENDING" },
        data: { status: "REVOKED" },
      });
    }
    if (decision.plan.markRegistrationIds.length > 0) {
      await tx.registration.updateMany({
        where: { id: { in: decision.plan.markRegistrationIds }, teamId: decision.plan.teamId },
        data: { status: "REMOVED" },
      });
    }
    await tx.notification.create({
      data: {
        userId: decision.plan.userId,
        type: "PLAYER_REMOVED",
        title: "Sei stato rimosso dalla squadra",
        body: "Il rappresentante ti ha tolto dalla rosa. Il tuo account resta attivo. Non è un ritiro iscrizione né una chiusura account.",
      },
    });
    await tx.auditLog.create({
      data: {
        actorUserId: input.actorUserId,
        action: "PLAYER_REMOVE",
        entityType: "User",
        entityId: decision.plan.userId,
        metadata: {
          teamId: decision.plan.teamId,
          membershipId: decision.plan.deleteMembershipId,
          registrations: decision.plan.markRegistrationIds.length,
        },
      },
    });
    return syncTeamBankTransferSlots(tx, decision.plan.teamId);
  });

  try {
    const { hookUserPassSync } = await import("@/features/lcs-pass/data/hooks");
    await hookUserPassSync(decision.plan.userId);
  } catch {
    // il cron copre il retry
  }
  return { ok: true, plan: decision.plan, touchedUserIds: synced.touchedUserIds };
}

export async function restoreRemovedRegistration(input: {
  registrationId: string;
  actorUserId: string;
}): Promise<
  | { ok: true; teamId: string; userId: string; profileId: string; touchedUserIds: string[] }
  | { ok: false; code: ErrorCode }
> {
  const registration = await prisma.registration.findUnique({
    where: { id: input.registrationId },
    select: {
      id: true,
      teamId: true,
      status: true,
      category: true,
      playerProfile: {
        select: {
          id: true,
          userId: true,
          user: { select: { lifecycleStatus: true } },
        },
      },
      team: { select: { rosterConfirmedAt: true } },
    },
  });
  const profile = registration?.playerProfile ?? null;
  const user = profile?.user ?? null;
  const [membership, occupiedStaff] = await Promise.all([
    profile && registration
      ? prisma.teamMembership.findUnique({
          where: { teamId_userId: { teamId: registration.teamId, userId: profile.userId } },
          select: { role: true },
        })
      : Promise.resolve(null),
    registration?.category === "STAFF"
      ? prisma.registration.count({
          where: {
            teamId: registration.teamId,
            category: "STAFF",
            status: { notIn: ["WITHDRAWN", "REMOVED"] },
          },
        })
      : Promise.resolve(0),
  ]);

  const decision = decideRestoreRemovedRegistration({
    registration:
      registration && profile
        ? {
            id: registration.id,
            teamId: registration.teamId,
            userId: profile.userId,
            category: registration.category,
            status: registration.status,
          }
        : null,
    targetLifecycleStatus: user ? lifecycleOf(user.lifecycleStatus) : "DELETED",
    rosterLocked: Boolean(registration?.team.rosterConfirmedAt),
    membershipRole: membership?.role ?? null,
    occupiedStaff,
  });
  if (!decision.ok) return { ok: false, code: decision.code };
  if (!profile) return { ok: false, code: "LIFECYCLE_RESTORE_NOT_FOUND" };

  const workspace = await loadPlayerWorkspace(profile.userId, registration!.id);
  if (!workspace || workspace.registration.id !== registration!.id) {
    return { ok: false, code: "LIFECYCLE_RESTORE_NOT_FOUND" };
  }
  const nextStatus = projectRegistrationStatus(workspace.evidence, workspace.checklist);
  const plan = decision.plan;

  const written = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Team" WHERE "id" = ${plan.teamId} FOR UPDATE`;
    if (plan.membershipRole === "PLAYER") {
      const team = await tx.team.findUnique({
        where: { id: plan.teamId },
        select: { rosterConfirmedAt: true },
      });
      if (team?.rosterConfirmedAt) {
        return { ok: false as const, code: "LIFECYCLE_RESTORE_ROSTER_LOCKED" as const };
      }
    } else {
      const occupied = await tx.registration.count({
        where: {
          teamId: plan.teamId,
          category: "STAFF",
          status: { notIn: ["WITHDRAWN", "REMOVED"] },
        },
      });
      if (!staffAdmission(occupied).ok) {
        return { ok: false as const, code: "TEAM_STAFF_LIMIT" as const };
      }
    }

    const current = await tx.registration.findUnique({
      where: { id: plan.registrationId },
      select: { status: true, teamId: true },
    });
    if (!current || current.teamId !== plan.teamId) {
      return { ok: false as const, code: "LIFECYCLE_RESTORE_NOT_FOUND" as const };
    }
    if (current.status !== "REMOVED") {
      return { ok: false as const, code: "LIFECYCLE_RESTORE_NOT_REMOVED" as const };
    }
    const account = await tx.user.findUnique({
      where: { id: plan.userId },
      select: { lifecycleStatus: true },
    });
    if (!account || account.lifecycleStatus !== "ACTIVE") {
      return { ok: false as const, code: "LIFECYCLE_TARGET_NOT_ACTIVE" as const };
    }

    const existingMembership = await tx.teamMembership.findUnique({
      where: { teamId_userId: { teamId: plan.teamId, userId: plan.userId } },
      select: { role: true },
    });
    if (!existingMembership) {
      await tx.teamMembership.create({
        data: { teamId: plan.teamId, userId: plan.userId, role: plan.membershipRole },
      });
    } else if (existingMembership.role !== "REPRESENTATIVE" && existingMembership.role !== plan.membershipRole) {
      await tx.teamMembership.update({
        where: { teamId_userId: { teamId: plan.teamId, userId: plan.userId } },
        data: { role: plan.membershipRole },
      });
    }

    const playerRole = await tx.userRole.findFirst({
      where: { userId: plan.userId, role: "PLAYER" },
      select: { id: true },
    });
    if (!playerRole) {
      await tx.userRole.create({ data: { userId: plan.userId, role: "PLAYER" } });
    }

    await tx.registration.update({
      where: { id: plan.registrationId },
      data: { status: nextStatus },
    });
    await tx.notification.create({
      data: {
        userId: plan.userId,
        type: "PLAYER_RESTORED",
        title: plan.membershipRole === "STAFF" ? "Sei di nuovo nello staff" : "Sei di nuovo in squadra",
        body:
          plan.membershipRole === "STAFF"
            ? "L’organizzazione ti ha reinserito nello staff della squadra."
            : "L’organizzazione ti ha reinserito nella rosa. Se avevi un numero maglia, il rappresentante deve assegnarlo di nuovo.",
      },
    });
    await tx.auditLog.create({
      data: {
        actorUserId: input.actorUserId,
        action: "PLAYER_RESTORE",
        entityType: "User",
        entityId: plan.userId,
        metadata: {
          teamId: plan.teamId,
          registrationId: plan.registrationId,
          status: nextStatus,
        },
      },
    });
    const slots = await syncTeamBankTransferSlots(tx, plan.teamId);
    return { ok: true as const, touchedUserIds: slots.touchedUserIds };
  });

  if (!written.ok) return written;

  try {
    const refreshed = await loadPlayerWorkspace(plan.userId, plan.registrationId);
    if (refreshed && refreshed.registration.id === plan.registrationId) {
      await persistRegistrationStatus(
        plan.registrationId,
        refreshed.projectedStatus,
        undefined,
        refreshed.majorityState,
      );
    }
  } catch {
    logger.error("registration.restore_status_refresh_failed", { registrationId: plan.registrationId });
  }

  try {
    const { hookRegistrationPassSync } = await import("@/features/lcs-pass/data/hooks");
    await hookRegistrationPassSync(plan.registrationId);
  } catch {
    logger.error("lcs_pass.hook_failed", { registrationId: plan.registrationId });
  }

  return {
    ok: true,
    teamId: plan.teamId,
    userId: plan.userId,
    profileId: profile.id,
    touchedUserIds: written.touchedUserIds,
  };
}

export async function loadAccountInput(userId: string, actorUserId: string, confirm: string): Promise<AccountInput> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      roles: true,
      teamMemberships: { select: { id: true } },
      sessions: { select: { id: true } },
      accounts: { select: { id: true } },
      notifications: { select: { id: true } },
      playerProfile: {
        include: {
          guardians: { select: { id: true } },
          documents: { select: { id: true } },
          registrations: { select: { id: true } },
        },
      },
      consentRecords: { select: { id: true } },
      payments: { select: { id: true } },
      representativeTeams: { select: { id: true } },
    },
  });

  const [pendingInvites, pendingStaff, auditLogCount, activeSuperAdminCount] = await Promise.all([
    user
      ? prisma.playerInvite.findMany({
          where: { email: user.email, status: "PENDING" },
          select: { id: true },
        })
      : Promise.resolve([]),
    user
      ? prisma.staffInvite.findMany({
          where: { email: user.email, status: "PENDING" },
          select: { id: true },
        })
      : Promise.resolve([]),
    prisma.auditLog.count({
      where: { OR: [{ entityId: userId, entityType: "User" }, { actorUserId: userId }] },
    }),
    prisma.userRole.count({
      where: { role: "SUPER_ADMIN", user: { lifecycleStatus: "ACTIVE" } },
    }),
  ]);

  return {
    user: user
      ? {
          id: user.id,
          lifecycleStatus: lifecycleOf(user.lifecycleStatus),
          isSuperAdmin: user.roles.some((role) => role.role === "SUPER_ADMIN"),
        }
      : null,
    actorUserId,
    confirm,
    activeSuperAdminCount,
    membershipIds: user?.teamMemberships.map((row) => row.id) ?? [],
    pendingInviteIds: pendingInvites.map((row) => row.id),
    pendingStaffInviteIds: pendingStaff.map((row) => row.id),
    representativeTeamIds: user?.representativeTeams.map((row) => row.id) ?? [],
    sessionIds: user?.sessions.map((row) => row.id) ?? [],
    accountIds: user?.accounts.map((row) => row.id) ?? [],
    notificationIds: user?.notifications.map((row) => row.id) ?? [],
    guardianIds: user?.playerProfile?.guardians.map((row) => row.id) ?? [],
    documentIds: user?.playerProfile?.documents.map((row) => row.id) ?? [],
    consentIds: user?.consentRecords.map((row) => row.id) ?? [],
    paymentIds: user?.payments.map((row) => row.id) ?? [],
    roleIds: user?.roles.map((row) => row.id) ?? [],
    registrationIds: user?.playerProfile?.registrations.map((row) => row.id) ?? [],
    auditLogCount,
  };
}

async function applyAccessRevocation(
  tx: Prisma.TransactionClient,
  plan: DeletePlan | AnonymizePlan,
  oldEmail: string,
) {
  if (plan.deleteMembershipIds.length > 0) {
    await tx.teamMembership.deleteMany({ where: { id: { in: plan.deleteMembershipIds } } });
  }
  if (plan.revokeInviteIds.length > 0) {
    await tx.playerInvite.updateMany({
      where: { id: { in: plan.revokeInviteIds }, status: "PENDING" },
      data: { status: "REVOKED" },
    });
  }
  if (plan.revokeStaffInviteIds.length > 0) {
    await tx.staffInvite.updateMany({
      where: { id: { in: plan.revokeStaffInviteIds }, status: "PENDING" },
      data: { status: "REVOKED" },
    });
  }
  if (plan.clearRepresentativeTeamIds.length > 0) {
    await tx.team.updateMany({
      where: { id: { in: plan.clearRepresentativeTeamIds } },
      data: { representativeUserId: null },
    });
  }
  if (plan.deleteSessionIds.length > 0) {
    await tx.session.deleteMany({ where: { id: { in: plan.deleteSessionIds } } });
  }
  if (plan.deleteAccountIds.length > 0) {
    await tx.account.deleteMany({ where: { id: { in: plan.deleteAccountIds } } });
  }
  if (plan.deleteNotificationIds.length > 0) {
    await tx.notification.deleteMany({ where: { id: { in: plan.deleteNotificationIds } } });
  }
  if (plan.revokeRoleIds.length > 0) {
    await tx.userRole.deleteMany({ where: { id: { in: plan.revokeRoleIds } } });
  }
  await tx.mediaPartnerAccount.updateMany({
    where: { userId: plan.userId },
    data: { status: "SUSPENDED", activationTokenHash: null, activationExpiresAt: null },
  });
  await tx.verificationToken.deleteMany({
    where: {
      OR: [{ identifier: oldEmail }, { identifier: passwordResetIdentifier(oldEmail) }],
    },
  });
}

async function markRegistrationsRemoved(tx: Prisma.TransactionClient, registrationIds: string[]) {
  if (registrationIds.length === 0) return;
  await tx.registration.updateMany({
    where: { id: { in: registrationIds }, status: { notIn: ["WITHDRAWN", "REMOVED"] } },
    data: { status: "REMOVED" },
  });
}

export async function applyDeletePlanInTx(
  tx: Prisma.TransactionClient,
  plan: DeletePlan,
  oldEmail: string,
  audit: { actorUserId: string; documentsRetained: number; paymentsRetained: number },
) {
  await applyAccessRevocation(tx, plan, oldEmail);
  await redactUserEmailHistory(plan.userId, oldEmail, tx, plan.tombstoneEmail);
  await markRegistrationsRemoved(tx, plan.markRegistrationIds);
  await tx.user.update({
    where: { id: plan.userId },
    data: {
      email: plan.tombstoneEmail,
      name: null,
      image: null,
      passwordHash: null,
      emailVerified: null,
      lifecycleStatus: "DELETED",
      deletedAt: new Date(),
      stripeCustomerId: null,
    },
  });
  await tx.payment.updateMany({
    where: { payerUserId: plan.userId },
    data: {
      billingName: null,
      billingEmail: null,
      billingLine1: null,
      billingLine2: null,
      billingPostalCode: null,
      billingCity: null,
      billingState: null,
      billingCountry: null,
    },
  });
  await tx.auditLog.create({
    data: {
      actorUserId: audit.actorUserId,
      action: "ACCOUNT_DELETE",
      entityType: "User",
      entityId: plan.userId,
      metadata: {
        memberships: plan.deleteMembershipIds.length,
        rolesCleared: plan.revokeRoleIds.length,
        documentsRetained: audit.documentsRetained,
        paymentsRetained: audit.paymentsRetained,
        auditPriorCount: plan.auditLogCount,
      },
    },
  });
}

export async function applyAnonymizePlanInTx(
  tx: Prisma.TransactionClient,
  plan: AnonymizePlan,
  oldEmail: string,
  profileId: string | null,
  actorUserId: string,
) {
  await applyAccessRevocation(tx, plan, oldEmail);
  await markRegistrationsRemoved(tx, plan.markRegistrationIds);
  await tx.user.update({
    where: { id: plan.userId },
    data: {
      email: plan.tombstoneEmail,
      name: null,
      image: null,
      passwordHash: null,
      emailVerified: null,
      lifecycleStatus: "ANONYMIZED",
      anonymizedAt: new Date(),
      deletedAt: new Date(),
      stripeCustomerId: null,
    },
  });
  if (profileId) {
    await tx.playerProfile.update({
      where: { id: profileId },
      data: {
        firstName: "Anonimo",
        lastName: "Utente",
        birthDate: null,
        fiscalCode: null,
        phone: null,
        shirtSize: null,
        metadata: { anonymized: true },
      },
    });
  }
  await tx.payment.updateMany({
    where: { payerUserId: plan.userId },
    data: {
      billingName: null,
      billingEmail: null,
      billingLine1: null,
      billingLine2: null,
      billingPostalCode: null,
      billingCity: null,
      billingState: null,
      billingCountry: null,
    },
  });
  for (const guardianId of plan.anonymizeGuardianIds) {
    await tx.guardian.update({
      where: { id: guardianId },
      data: {
        firstName: "Anonimo",
        lastName: "Contatto",
        relationship: "ALTRO",
        email: `anon.guardian.${guardianId}@invalid.local`,
        phone: null,
        metadata: { anonymized: true },
      },
    });
  }
  if (plan.redactDocumentIds.length > 0) {
    await tx.document.updateMany({
      where: { id: { in: plan.redactDocumentIds } },
      data: { originalFilename: "redatto" },
    });
  }
  if (plan.redactConsentIds.length > 0) {
    await tx.consentRecord.updateMany({
      where: { id: { in: plan.redactConsentIds } },
      data: { ipAddress: null, userAgent: null },
    });
  }
  await tx.playerInvite.updateMany({
    where: { acceptedByUserId: plan.userId },
    data: { email: plan.tombstoneEmail, firstName: null, lastName: null },
  });
  await tx.staffInvite.updateMany({
    where: { acceptedByUserId: plan.userId },
    data: { email: plan.tombstoneEmail },
  });
  await redactUserEmailHistory(plan.userId, oldEmail, tx, plan.tombstoneEmail);
  await tx.auditLog.create({
    data: {
      actorUserId,
      action: "ACCOUNT_ANONYMIZE",
      entityType: "User",
      entityId: plan.userId,
      metadata: {
        documentsRedacted: plan.redactDocumentIds.length,
        consentsRedacted: plan.redactConsentIds.length,
        paymentsRetained: plan.retainPaymentIds.length,
        auditPriorCount: plan.auditLogCount,
      },
    },
  });
}

export async function deleteUserAccount(input: {
  userId: string;
  confirm: string;
  actorUserId: string;
}): Promise<{ ok: true; plan: DeletePlan } | { ok: false; code: ErrorCode; error: string }> {
  const snapshot = await loadAccountInput(input.userId, input.actorUserId, input.confirm);
  const decision = decideDeleteAccount(snapshot);
  if (!decision.ok) {
    return { ok: false, code: decision.code, error: lifecycleMessage(decision.code) };
  }
  const current = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { email: true },
  });
  if (!current) {
    return {
      ok: false,
      code: LIFECYCLE_CODES.LIFECYCLE_USER_NOT_FOUND,
      error: lifecycleMessage(LIFECYCLE_CODES.LIFECYCLE_USER_NOT_FOUND),
    };
  }

  await prisma.$transaction((tx) =>
    applyDeletePlanInTx(tx, decision.plan, current.email, {
      actorUserId: input.actorUserId,
      documentsRetained: snapshot.documentIds.length,
      paymentsRetained: snapshot.paymentIds.length,
    }),
  );

  try {
    const { hookAccountErased } = await import("@/features/lcs-pass/data/hooks");
    await hookAccountErased(input.userId, "DELETED");
  } catch {
    logger.error("lcs_pass.hook_failed", { userId: input.userId });
  }

  return { ok: true, plan: decision.plan };
}

export async function anonymizeUserAccount(input: {
  userId: string;
  confirm: string;
  actorUserId: string;
}): Promise<{ ok: true; plan: AnonymizePlan } | { ok: false; code: ErrorCode; error: string }> {
  const snapshot = await loadAccountInput(input.userId, input.actorUserId, input.confirm);
  const decision = decideAnonymizeAccount(snapshot);
  if (!decision.ok) {
    return { ok: false, code: decision.code, error: lifecycleMessage(decision.code) };
  }
  const current = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { email: true, playerProfile: { select: { id: true } } },
  });
  if (!current) {
    return {
      ok: false,
      code: LIFECYCLE_CODES.LIFECYCLE_USER_NOT_FOUND,
      error: lifecycleMessage(LIFECYCLE_CODES.LIFECYCLE_USER_NOT_FOUND),
    };
  }

  await prisma.$transaction((tx) =>
    applyAnonymizePlanInTx(tx, decision.plan, current.email, current.playerProfile?.id ?? null, input.actorUserId),
  );

  try {
    const { hookAccountErased } = await import("@/features/lcs-pass/data/hooks");
    await hookAccountErased(input.userId, "ANONYMIZED");
  } catch {
    logger.error("lcs_pass.hook_failed", { userId: input.userId });
  }

  return { ok: true, plan: decision.plan };
}

export async function listUsersAdmin(q?: string) {
  return prisma.user.findMany({
    where: q
      ? {
          OR: [
            { email: { contains: q, mode: "insensitive" } },
            { name: { contains: q, mode: "insensitive" } },
          ],
        }
      : undefined,
    orderBy: { createdAt: "desc" },
    take: 200,
    select: {
      id: true,
      email: true,
      name: true,
      lifecycleStatus: true,
      deletedAt: true,
      anonymizedAt: true,
      createdAt: true,
      roles: { select: { role: true, teamId: true } },
      playerProfile: { select: { id: true, firstName: true, lastName: true } },
    },
  });
}

export async function getUserAdmin(userId: string) {
  return prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      name: true,
      lifecycleStatus: true,
      deletedAt: true,
      anonymizedAt: true,
      createdAt: true,
      emailVerified: true,
      roles: { select: { id: true, role: true, teamId: true } },
      teamMemberships: {
        select: { id: true, role: true, team: { select: { id: true, name: true } } },
      },
      playerProfile: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          registrations: {
            select: { id: true, status: true, team: { select: { name: true } } },
            take: 20,
            orderBy: { createdAt: "desc" },
          },
        },
      },
      _count: {
        select: { notifications: true, consentRecords: true, payments: true, auditLogs: true },
      },
    },
  });
}
