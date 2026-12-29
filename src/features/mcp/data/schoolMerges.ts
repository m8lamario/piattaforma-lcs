import type { RequestTrace } from "@/features/documents/data/aiReview";
import { MEDIA_RELEASE_SLUG } from "@/features/consents/domain/pack";
import { maskEmailAddress } from "@/features/auth/domain/verify";
import { recordAiAction } from "@/features/mcp/data/actions";
import { formatDateOnly } from "@/features/players/domain/dates";
import {
  confirmationExpiresAt,
  createAiConfirmationCode,
  hashAiConfirmationCode,
  judgeAiConfirmation,
  normalizeAiConfirmationCode,
} from "@/features/mcp/ops/confirm";
import { certificateBucket } from "@/features/mcp/ops/schools";
import {
  describeSchoolMergeFailure,
  duplicatePlayerIds,
  findDuplicatePeople,
  mergeHasBlockingConflict,
  paymentSummary,
  pendingInviteConflict,
  runMergeStep,
  sharedEditionId,
  staffLimitConflict,
  type MergePerson,
  type SchoolMergeConflict,
} from "@/features/mcp/ops/schoolMerge";
import type { Prisma } from "@generated/client";
import { prisma } from "@/shared/lib/prisma";
import { writeAuditLog } from "@/shared/lib/audit";

const INACTIVE: Array<"WITHDRAWN" | "REMOVED"> = ["WITHDRAWN", "REMOVED"];

const rosterInclude = {
  id: true,
  name: true,
  editionId: true,
  schoolId: true,
  representativeUserId: true,
  coachRegistrationId: true,
  playerFeeCents: true,
  staffFeeCents: true,
  teamFeeCents: true,
  status: true,
  representative: { select: { id: true, name: true, email: true } },
  edition: { select: { id: true, name: true } },
  school: { select: { id: true, name: true, status: true, mergedIntoId: true } },
  userRoles: {
    where: { role: "TEAM_REPRESENTATIVE" as const },
    select: { userId: true, user: { select: { id: true, name: true, email: true } } },
  },
  memberships: {
    where: { role: "REPRESENTATIVE" as const },
    select: { userId: true, user: { select: { id: true, name: true, email: true } } },
  },
  registrations: {
    select: {
      id: true,
      status: true,
      category: true,
      playerProfileId: true,
      playerProfile: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          birthDate: true,
          userId: true,
          user: { select: { id: true, email: true } },
        },
      },
      documents: {
        where: { status: { not: "REPLACED" as const }, type: { code: "MEDICAL_CERTIFICATE" } },
        select: { status: true, expiresAt: true, aiReviewState: true },
        take: 1,
        orderBy: { uploadedAt: "desc" as const },
      },
      consentRecords: {
        where: {
          accepted: true,
          legalDocumentVersion: { isCurrent: true, legalDocument: { slug: MEDIA_RELEASE_SLUG } },
        },
        select: { id: true },
        take: 1,
      },
      payments: { select: { status: true } },
    },
  },
  payments: {
    where: { registrationId: null },
    select: { id: true, status: true, amount: true },
  },
  bankTransfers: { select: { id: true, reference: true } },
} as const;

type LoadedTeam = Awaited<ReturnType<typeof loadActiveTeams>>[number];

async function loadActiveTeams(schoolId: string) {
  return prisma.team.findMany({
    where: { schoolId, status: "ACTIVE" },
    select: rosterInclude,
  });
}

function referentsOf(team: LoadedTeam) {
  const rows = new Map<string, { user_id: string; nome: string | null; email_masked: string }>();
  const add = (user: { id: string; name: string | null; email: string } | null | undefined) => {
    if (!user) return;
    rows.set(user.id, {
      user_id: user.id,
      nome: user.name,
      email_masked: maskEmailAddress(user.email),
    });
  };
  add(team.representative);
  for (const role of team.userRoles) add(role.user);
  for (const membership of team.memberships) add(membership.user);
  return [...rows.values()];
}

function asPerson(row: LoadedTeam["registrations"][number]): MergePerson {
  return {
    player_id: row.playerProfile.id,
    user_id: row.playerProfile.user.id,
    email: row.playerProfile.user.email,
    firstName: row.playerProfile.firstName,
    lastName: row.playerProfile.lastName,
    birthDate: row.playerProfile.birthDate,
    category: row.category,
  };
}

function moveRow(row: LoadedTeam["registrations"][number], now: Date) {
  const document = row.documents[0];
  return {
    player_id: row.playerProfile.id,
    registration_id: row.id,
    nome: row.playerProfile.firstName,
    cognome: row.playerProfile.lastName,
    ruolo: row.category === "STAFF" ? ("Staff tecnico" as const) : ("Giocatore" as const),
    stato_iscrizione: row.status,
    pagamenti: paymentSummary(row.payments.map((payment) => payment.status)),
    certificato: {
      stato: certificateBucket({
        category: row.category,
        status: document?.status,
        expiresAt: document?.expiresAt,
        aiReviewState: document?.aiReviewState,
        now,
      }),
      scadenza: document?.expiresAt ? formatDateOnly(document.expiresAt) : null,
    },
    liberatoria: row.consentRecords.length > 0 ? ("presente" as const) : ("mancante" as const),
  };
}

function schoolCard(team: LoadedTeam, nIscritti: number) {
  return {
    school_id: team.school.id,
    nome: team.school.name,
    team_id: team.id,
    referente: referentsOf(team)[0]?.nome ?? team.representative?.name ?? null,
    referenti: referentsOf(team).map((row) => ({ nome: row.nome, email_masked: row.email_masked })),
    n_iscritti: nIscritti,
    edizione: team.edition.name,
    edition_id: team.edition.id,
  };
}

export async function inspectSchoolMerge(input: {
  sourceSchoolId: string;
  targetSchoolId: string;
  edizione?: string;
}) {
  if (input.sourceSchoolId === input.targetSchoolId) {
    return { ok: false as const, reason: "same_school" as const };
  }
  const [sourceSchool, targetSchool] = await Promise.all([
    prisma.school.findUnique({ where: { id: input.sourceSchoolId }, select: { id: true, name: true, status: true, mergedIntoId: true } }),
    prisma.school.findUnique({ where: { id: input.targetSchoolId }, select: { id: true, name: true, status: true, mergedIntoId: true } }),
  ]);
  if (!sourceSchool || !targetSchool) return { ok: false as const, reason: "not_found" as const };
  if (sourceSchool.status === "ARCHIVED" || sourceSchool.mergedIntoId) {
    return { ok: false as const, reason: "already_merged" as const };
  }
  if (targetSchool.status === "ARCHIVED") return { ok: false as const, reason: "not_found" as const };

  const [sourceTeams, targetTeams] = await Promise.all([
    loadActiveTeams(input.sourceSchoolId),
    loadActiveTeams(input.targetSchoolId),
  ]);
  if (sourceTeams.length === 0 || targetTeams.length === 0) return { ok: false as const, reason: "not_found" as const };

  const paired = sharedEditionId(
    sourceTeams.map((row) => row.editionId),
    targetTeams.map((row) => row.editionId),
    input.edizione,
  );
  if (!paired.ok) return { ok: false as const, reason: paired.reason };

  const sourceTeam = sourceTeams.find((row) => row.editionId === paired.editionId);
  const targetTeam = targetTeams.find((row) => row.editionId === paired.editionId);
  if (!sourceTeam || !targetTeam) return { ok: false as const, reason: "different_editions" as const };

  const now = new Date();
  const sourcePeople = sourceTeam.registrations.map(asPerson);
  const targetPeople = targetTeam.registrations.map(asPerson);
  const conflicts: SchoolMergeConflict[] = findDuplicatePeople(sourcePeople, targetPeople);

  const skipped = duplicatePlayerIds(conflicts);
  const toMove = sourceTeam.registrations.filter((row) => !skipped.has(row.playerProfile.id));
  const sourceStaffMoving = toMove.filter(
    (row) => row.category === "STAFF" && !INACTIVE.includes(row.status as "WITHDRAWN" | "REMOVED"),
  ).length;
  const targetStaff = targetTeam.registrations.filter(
    (row) => row.category === "STAFF" && !INACTIVE.includes(row.status as "WITHDRAWN" | "REMOVED"),
  ).length;
  const staff = staffLimitConflict(sourceStaffMoving, targetStaff);
  if (staff) conflicts.push(staff);

  const targetReferences = new Set(targetTeam.bankTransfers.map((row) => row.reference));
  const overlappingTransfers = sourceTeam.bankTransfers.filter((row) => targetReferences.has(row.reference));
  if (overlappingTransfers.length > 0) {
    conflicts.push({
      tipo: "pagamento_squadra",
      bloccante: true,
      dettaglio: "Bonifici di squadra con lo stesso riferimento sulla source e sulla target. Non si uniscono in automatico.",
    });
  } else if (sourceTeam.payments.length > 0 || sourceTeam.bankTransfers.length > 0) {
    conflicts.push({
      tipo: "pagamento_squadra",
      bloccante: false,
      dettaglio: `Pagamenti di squadra/scuola sulla source: ${sourceTeam.payments.length} quote, ${sourceTeam.bankTransfers.length} bonifici. Verranno spostati sulla target senza unire importi.`,
    });
  }

  if (sourceTeam.name !== targetTeam.name) {
    conflicts.push({
      tipo: "squadra_o_girone",
      bloccante: false,
      dettaglio: `Due squadre distinte nella stessa edizione (“${sourceTeam.name}” e “${targetTeam.name}”). In piattaforma non ci sono gironi da riassegnare; i nomi non vengono fusi.`,
    });
  }

  const [sourcePendingInvites, targetPendingInvites] = await Promise.all([
    prisma.playerInvite.findMany({
      where: { teamId: sourceTeam.id, status: "PENDING" },
      select: { email: true },
    }),
    prisma.playerInvite.findMany({
      where: { teamId: targetTeam.id, status: "PENDING" },
      select: { email: true },
    }),
  ]);
  const inviteConflict = pendingInviteConflict(
    sourcePendingInvites.map((row) => row.email),
    targetPendingInvites.map((row) => row.email),
  );
  if (inviteConflict) conflicts.push(inviteConflict);

  const sourceReferents = referentsOf(sourceTeam);
  if (sourceReferents.length > 0) {
    conflicts.push({
      tipo: "referenti_source",
      bloccante: false,
      dettaglio: `Referenti della source: ${sourceReferents.map((row) => row.nome || row.email_masked).join(", ")}. Verranno aggiunti come referenti extra della target, senza togliere quelli esistenti.`,
    });
  }

  const otherEditions = sourceTeams.filter((row) => row.editionId !== paired.editionId);
  if (otherEditions.length > 0) {
    conflicts.push({
      tipo: "altre_edizioni",
      bloccante: false,
      dettaglio: `La source ha altre squadre attive in altre edizioni. Si archivia solo la squadra di questa edizione; la scuola resta attiva.`,
    });
  }

  return {
    ok: true as const,
    editionId: paired.editionId,
    sourceTeam,
    targetTeam,
    source: schoolCard(sourceTeam, sourceTeam.registrations.length),
    target: schoolCard(targetTeam, targetTeam.registrations.length),
    da_spostare: toMove.map((row) => moveRow(row, now)),
    saltati_duplicati: sourceTeam.registrations.filter((row) => skipped.has(row.playerProfile.id)).map((row) => moveRow(row, now)),
    conflitti: conflicts.map((row) =>
      row.email_masked
        ? row
        : {
            ...row,
            email_masked: row.player_id_source
              ? maskEmailAddress(sourcePeople.find((person) => person.player_id === row.player_id_source)?.email ?? "")
              : undefined,
          },
    ),
    other_editions: otherEditions.length > 0,
  };
}

export async function prepareSchoolMerge(input: {
  sourceSchoolId: string;
  targetSchoolId: string;
  edizione?: string;
  trace?: RequestTrace;
}) {
  const inspected = await inspectSchoolMerge(input);
  if (!inspected.ok) return inspected;
  const code = createAiConfirmationCode();
  const expiresAt = confirmationExpiresAt();
  const preview = {
    source: inspected.source,
    target: inspected.target,
    da_spostare: inspected.da_spostare,
    saltati_duplicati: inspected.saltati_duplicati,
    conflitti: inspected.conflitti,
  };
  const draft = await prisma.aiSchoolMergeDraft.create({
    data: {
      sourceSchoolId: inspected.source.school_id,
      targetSchoolId: inspected.target.school_id,
      editionId: inspected.editionId,
      sourceTeamId: inspected.source.team_id,
      targetTeamId: inspected.target.team_id,
      confirmationCodeHash: "pending",
      expiresAt,
      preview,
    },
  });
  await prisma.aiSchoolMergeDraft.update({
    where: { id: draft.id },
    data: { confirmationCodeHash: hashAiConfirmationCode({ code, purpose: "school_merge", id: draft.id }) },
  });
  await recordAiAction({
    toolName: "prepare_school_merge",
    isRead: false,
    outcome: "ok",
    entityType: "AiSchoolMergeDraft",
    entityId: draft.id,
    schoolId: inspected.target.school_id,
    editionId: inspected.editionId,
    metadata: {
      source_school_id: inspected.source.school_id,
      target_school_id: inspected.target.school_id,
      n_da_spostare: inspected.da_spostare.length,
      n_conflitti: inspected.conflitti.length,
    },
    trace: input.trace,
  });
  return {
    ok: true as const,
    merge_id: draft.id,
    confirmation_code: code,
    expires_at: expiresAt.toISOString(),
    source: inspected.source,
    target: inspected.target,
    da_spostare: inspected.da_spostare,
    saltati_duplicati: inspected.saltati_duplicati,
    conflitti: inspected.conflitti,
  };
}

async function grantExtraReferent(
  tx: Prisma.TransactionClient,
  input: { teamId: string; userId: string },
) {
  const existing = await tx.userRole.findFirst({
    where: { userId: input.userId, role: "TEAM_REPRESENTATIVE", teamId: input.teamId },
  });
  if (!existing) {
    await tx.userRole.create({
      data: { userId: input.userId, role: "TEAM_REPRESENTATIVE", teamId: input.teamId },
    });
  }
  await tx.teamMembership.upsert({
    where: { teamId_userId: { teamId: input.teamId, userId: input.userId } },
    update: { role: "REPRESENTATIVE" },
    create: { teamId: input.teamId, userId: input.userId, role: "REPRESENTATIVE" },
  });
}

export async function executeSchoolMerge(input: {
  mergeId: string;
  confirmationCode?: string;
  actorUserId?: string;
  skipCode?: boolean;
  trace?: RequestTrace;
}) {
  const draft = await prisma.aiSchoolMergeDraft.findUnique({ where: { id: input.mergeId } });
  if (!draft) return { ok: false as const, reason: "not_found" as const };
  if (draft.status === "APPLIED") {
    return {
      ok: true as const,
      merge_id: draft.id,
      status: "eseguito" as const,
      idempotent: true,
      n_spostati: Array.isArray(draft.movedRegistrationIds) ? draft.movedRegistrationIds.length : 0,
    };
  }
  const presented = input.skipCode
    ? draft.confirmationCodeHash
    : input.confirmationCode
      ? hashAiConfirmationCode({
          code: normalizeAiConfirmationCode(input.confirmationCode) ?? "",
          purpose: "school_merge",
          id: draft.id,
        })
      : null;
  const judgement = judgeAiConfirmation({
    status: draft.status,
    expiresAt: draft.expiresAt,
    attempts: draft.codeAttempts,
    hash: draft.confirmationCodeHash,
    presentedHash: presented,
    skipCode: input.skipCode,
  });
  if (judgement === "code_mismatch" || judgement === "locked") {
    await prisma.aiSchoolMergeDraft.update({
      where: { id: draft.id },
      data: { codeAttempts: { increment: 1 } },
    });
  }
  if (judgement !== "ok") return { ok: false as const, reason: judgement };

  const inspected = await inspectSchoolMerge({
    sourceSchoolId: draft.sourceSchoolId,
    targetSchoolId: draft.targetSchoolId,
    edizione: draft.editionId,
  });
  if (!inspected.ok) return inspected;
  if (inspected.sourceTeam.id !== draft.sourceTeamId || inspected.targetTeam.id !== draft.targetTeamId) {
    return { ok: false as const, reason: "not_found" as const };
  }
  if (mergeHasBlockingConflict(inspected.conflitti)) {
    return { ok: false as const, reason: "merge_conflict" as const };
  }

  const idsToMove = inspected.da_spostare.map((row) => row.registration_id);
  const sourceReferents = referentsOf(inspected.sourceTeam);
  const now = new Date();

  try {
    await prisma.$transaction(
      async (tx) => {
        await runMergeStep("blocco delle squadre", async () => {
          await tx.$queryRaw`SELECT "id" FROM "Team" WHERE "id" = ${inspected.sourceTeam.id} FOR UPDATE`;
          await tx.$queryRaw`SELECT "id" FROM "Team" WHERE "id" = ${inspected.targetTeam.id} FOR UPDATE`;
        });

        if (inspected.sourceTeam.coachRegistrationId) {
          await runMergeStep("azzeramento allenatore source", () =>
            tx.team.update({
              where: { id: inspected.sourceTeam.id },
              data: { coachRegistrationId: null },
            }),
          );
        }

        if (idsToMove.length > 0) {
          await runMergeStep("spostamento iscrizioni", () =>
            tx.registration.updateMany({
              where: { id: { in: idsToMove } },
              data: { teamId: inspected.targetTeam.id },
            }),
          );
        }

        if (!inspected.targetTeam.coachRegistrationId && inspected.sourceTeam.coachRegistrationId) {
          const coachMoved = idsToMove.includes(inspected.sourceTeam.coachRegistrationId);
          if (coachMoved) {
            await runMergeStep("assegnazione allenatore target", () =>
              tx.team.update({
                where: { id: inspected.targetTeam.id },
                data: { coachRegistrationId: inspected.sourceTeam.coachRegistrationId },
              }),
            );
          }
        }

        await runMergeStep("copia tessere squadra", async () => {
          const sourceMemberships = await tx.teamMembership.findMany({
            where: { teamId: inspected.sourceTeam.id },
            select: { userId: true, role: true, jerseyNumber: true, rosterRole: true },
          });
          if (sourceMemberships.length > 0) {
            await tx.teamMembership.createMany({
              data: sourceMemberships.map((membership) => ({
                teamId: inspected.targetTeam.id,
                userId: membership.userId,
                role: membership.role,
                jerseyNumber: membership.jerseyNumber,
                rosterRole: membership.rosterRole,
                createdAt: now,
                updatedAt: now,
              })),
              skipDuplicates: true,
            });
          }
          await tx.teamMembership.deleteMany({ where: { teamId: inspected.sourceTeam.id } });
        });

        await runMergeStep("aggiunta referenti source", async () => {
          for (const referent of sourceReferents) {
            await grantExtraReferent(tx, { teamId: inspected.targetTeam.id, userId: referent.user_id });
          }
          const sourceRoles = await tx.userRole.findMany({
            where: { teamId: inspected.sourceTeam.id },
            select: { id: true, userId: true, role: true },
          });
          for (const role of sourceRoles) {
            const existing = await tx.userRole.findFirst({
              where: { userId: role.userId, role: role.role, teamId: inspected.targetTeam.id },
            });
            if (existing) {
              await tx.userRole.delete({ where: { id: role.id } });
            } else {
              await tx.userRole.update({
                where: { id: role.id },
                data: { teamId: inspected.targetTeam.id },
              });
            }
          }
        });

        await runMergeStep("inviti giocatori", async () => {
          const [sourcePending, targetPending] = await Promise.all([
            tx.playerInvite.findMany({
              where: { teamId: inspected.sourceTeam.id, status: "PENDING" },
              select: { id: true, email: true },
            }),
            tx.playerInvite.findMany({
              where: { teamId: inspected.targetTeam.id, status: "PENDING" },
              select: { email: true },
            }),
          ]);
          const targetEmails = new Set(targetPending.map((row) => row.email.trim().toLowerCase()));
          const collidingIds = sourcePending
            .filter((row) => targetEmails.has(row.email.trim().toLowerCase()))
            .map((row) => row.id);
          if (collidingIds.length > 0) {
            await tx.playerInvite.updateMany({
              where: { id: { in: collidingIds } },
              data: { status: "EXPIRED" },
            });
          }
          await tx.playerInvite.updateMany({
            where:
              collidingIds.length > 0
                ? { teamId: inspected.sourceTeam.id, id: { notIn: collidingIds } }
                : { teamId: inspected.sourceTeam.id },
            data: { teamId: inspected.targetTeam.id },
          });
        });
        await runMergeStep("inviti staff", () =>
          tx.staffInvite.updateMany({
            where: { teamId: inspected.sourceTeam.id },
            data: { teamId: inspected.targetTeam.id },
          }),
        );
        await runMergeStep("pagamenti", () =>
          tx.payment.updateMany({
            where: { teamId: inspected.sourceTeam.id, editionId: draft.editionId },
            data: { teamId: inspected.targetTeam.id },
          }),
        );
        await runMergeStep("bonifici di squadra", () =>
          tx.teamBankTransfer.updateMany({
            where: { teamId: inspected.sourceTeam.id, editionId: draft.editionId },
            data: { teamId: inspected.targetTeam.id },
          }),
        );
        await runMergeStep("richieste di iscrizione scuola", () =>
          tx.schoolRegistrationRequest.updateMany({
            where: { schoolId: draft.sourceSchoolId, teamId: inspected.sourceTeam.id },
            data: { schoolId: draft.targetSchoolId, teamId: inspected.targetTeam.id },
          }),
        );

        await runMergeStep("archiviazione squadra source", () =>
          tx.team.update({
            where: { id: inspected.sourceTeam.id },
            data: {
              status: "ARCHIVED",
              mergedIntoTeamId: inspected.targetTeam.id,
              archivedAt: now,
              representativeUserId: null,
            },
          }),
        );

        const leftover = await runMergeStep("verifica altre squadre source", () =>
          tx.team.count({
            where: { schoolId: draft.sourceSchoolId, status: "ACTIVE", id: { not: inspected.sourceTeam.id } },
          }),
        );
        if (leftover === 0) {
          await runMergeStep("archiviazione scuola source", () =>
            tx.school.update({
              where: { id: draft.sourceSchoolId },
              data: { status: "ARCHIVED", mergedIntoId: draft.targetSchoolId, archivedAt: now },
            }),
          );
        }

        await runMergeStep("registrazione bozza unione", () =>
          tx.aiSchoolMergeDraft.update({
            where: { id: draft.id },
            data: {
              status: "APPLIED",
              appliedAt: now,
              confirmedById: input.actorUserId ?? null,
              movedRegistrationIds: idsToMove,
            },
          }),
        );
      },
      { timeout: 30_000, maxWait: 10_000 },
    );
  } catch (error) {
    const failure = describeSchoolMergeFailure(error);
    console.error("[execute_school_merge]", failure.step, failure.detail);
    return { ok: false as const, reason: "transaction_failed" as const, step: failure.step, detail: failure.detail };
  }

  try {
    const { hookTeamPassSync, hookSchoolPassSync } = await import("@/features/lcs-pass/data/hooks");
    await hookTeamPassSync(inspected.targetTeam.id);
    await hookSchoolPassSync(draft.targetSchoolId);
  } catch {
    /* retry orario */
  }

  await writeAuditLog({
    actorUserId: input.actorUserId ?? null,
    actorKind: input.actorUserId ? "USER" : "SYSTEM",
    actorRole: input.actorUserId ? "SUPER_ADMIN" : "MCP_REVIEW",
    action: "SCHOOL_MERGE_APPLIED",
    entityType: "School",
    entityId: draft.targetSchoolId,
    metadata: {
      merge_id: draft.id,
      source_school_id: draft.sourceSchoolId,
      target_school_id: draft.targetSchoolId,
      n_spostati: idsToMove.length,
    },
    ipAddress: input.trace?.ipAddress,
    userAgent: input.trace?.userAgent,
  });
  await recordAiAction({
    toolName: "execute_school_merge",
    isRead: false,
    outcome: "ok",
    entityType: "AiSchoolMergeDraft",
    entityId: draft.id,
    schoolId: draft.targetSchoolId,
    editionId: draft.editionId,
    confirmedById: input.actorUserId ?? null,
    actorUserId: input.actorUserId ?? null,
    metadata: {
      source_school_id: draft.sourceSchoolId,
      target_school_id: draft.targetSchoolId,
      n_spostati: idsToMove.length,
      moved_ids: idsToMove.join(","),
    },
    trace: input.trace,
  });
  try {
    const { hookRegistrationsPassSync } = await import("@/features/lcs-pass/data/hooks");
    if (idsToMove.length > 0) {
      await hookRegistrationsPassSync(idsToMove);
    }
  } catch {
    // il cron copre il retry
  }
  return {
    ok: true as const,
    merge_id: draft.id,
    status: "eseguito" as const,
    idempotent: false,
    source_school_id: draft.sourceSchoolId,
    target_school_id: draft.targetSchoolId,
    n_spostati: idsToMove.length,
    spostati: idsToMove,
    n_saltati_duplicati: inspected.saltati_duplicati.length,
    conflitti: inspected.conflitti,
  };
}

