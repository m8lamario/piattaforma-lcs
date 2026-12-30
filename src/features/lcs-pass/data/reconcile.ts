import { prisma } from "@/shared/lib/prisma";
import { shouldHaltMassDemotion } from "../domain/massProtection";
import { isDemotion } from "../domain/desiredStatus";
import type { PassDesiredStatus } from "../domain/types";
import {
  applyOrphanTarget,
  applyWorkspaceToTarget,
  listStartedEditionIds,
  loadStartedEdition,
  loadTargetState,
  projectOrphanDesired,
  projectWorkspaceDesired,
  recalcTargetFromDb,
  userLifecycleOf,
} from "./project";
import { findTarget, toState, upsertTargetState } from "./targets";
import { loadRegistrationWorkspace } from "@/features/registrations/data/workspace";

const PAGE = 50;
const CONTROL_ID = "global";

export type ReconcileResult = {
  scanned: number;
  updated: number;
  halted: boolean;
  implicitDemotions: number;
  activeCount: number;
  cycleComplete: boolean;
};

type ControlRow = {
  massHaltAt: Date | null;
  massHaltCount: number | null;
  massHaltActiveCount: number | null;
  confirmedAt: Date | null;
  reconcileEditionId: string | null;
  reconcileRegistrationCursor: string | null;
  reconcileOrphanCursor: string | null;
  reconcilePhase: string | null;
  reconcilePendingCount: number;
  pendingApplyAt: Date | null;
};

async function loadControl(): Promise<ControlRow> {
  const row = await prisma.lcsPassSyncControl.upsert({
    where: { id: CONTROL_ID },
    update: {},
    create: { id: CONTROL_ID },
  });
  return row;
}

async function saveControl(data: Partial<ControlRow> & { confirmedByUserId?: string | null }) {
  await prisma.lcsPassSyncControl.update({
    where: { id: CONTROL_ID },
    data,
  });
}

async function activeSentCount() {
  return prisma.passSyncTarget.count({
    where: { lastSentStatus: "ACTIVE", lastSentPassId: { not: null } },
  });
}

async function pendingCount() {
  return prisma.passSyncTarget.count({
    where: { pendingDesiredStatus: { not: null } },
  });
}

function resetScan(extra: Partial<ControlRow> = {}): Partial<ControlRow> {
  return {
    reconcileEditionId: null,
    reconcileRegistrationCursor: null,
    reconcileOrphanCursor: null,
    reconcilePhase: null,
    reconcilePendingCount: 0,
    ...extra,
  };
}

async function applyPendingDemotions(budgetMs: number, started: number) {
  let applied = 0;
  let cursor: string | undefined;
  for (;;) {
    if (Date.now() - started >= budgetMs) break;
    const page = await prisma.passSyncTarget.findMany({
      where: { pendingDesiredStatus: { not: null }, ...(cursor ? { id: { gt: cursor } } : {}) },
      orderBy: { id: "asc" },
      take: PAGE,
    });
    if (page.length === 0) break;
    for (const row of page) {
      if (Date.now() - started >= budgetMs) break;
      const key = {
        externalUserId: row.externalUserId,
        editionId: row.editionId,
        category: row.category,
      };
      const registration = await prisma.registration.findFirst({
        where: {
          editionId: row.editionId,
          category: row.category,
          playerProfile: { userId: row.externalUserId },
        },
        select: { id: true },
      });
      const edition = await loadStartedEdition(row.editionId);
      const before = toState(row);
      const from = before.lastSentStatus ?? before.desiredStatus;
      let computedStatus: PassDesiredStatus | null = null;
      let freeze = true;
      let blocked: "PRIVACY" | null = before.blockedReason === "PRIVACY" ? "PRIVACY" : null;
      if (registration) {
        const workspace = await loadRegistrationWorkspace(registration.id);
        if (workspace) {
          const computed = projectWorkspaceDesired({
            workspace,
            firstAttemptAt: before.firstAttemptAt,
            lastSentPassId: before.lastSentPassId,
            activationRequestedAt: before.activationRequestedAt,
            previousStatus: from,
          });
          computedStatus = computed.desiredStatus;
          freeze = computed.freezeDisplayName;
          blocked = computed.blockedReason;
        }
      } else if (edition) {
        const computed = projectOrphanDesired({
          userLifecycle: await userLifecycleOf(row.externalUserId),
          editionStarted: Boolean(edition.passSyncStartedAt),
          endsAt: edition.endsAt,
          firstAttemptAt: before.firstAttemptAt,
          lastSentPassId: before.lastSentPassId,
          activationRequestedAt: before.activationRequestedAt,
          previousStatus: from,
        });
        computedStatus = computed.desiredStatus;
        freeze = computed.freezeDisplayName;
        blocked = computed.blockedReason;
      }
      const still = computedStatus && isDemotion(from, computedStatus);
      if (!still || !computedStatus) {
        await prisma.passSyncTarget.update({
          where: { id: row.id },
          data: { pendingDesiredStatus: null, pendingAt: null },
        });
        continue;
      }
      await upsertTargetState({
        key,
        desiredStatus: computedStatus,
        payload: before.queuedPayload,
        blockedReason: blocked,
        freezeDisplayName: freeze,
        applyPending: true,
      });
      applied += 1;
    }
    cursor = page[page.length - 1]?.id;
    if (page.length < PAGE) break;
  }
  const remaining = await pendingCount();
  return { applied, remaining };
}

export async function reconcilePassSync(input?: { budgetMs?: number }): Promise<ReconcileResult> {
  const budgetMs = input?.budgetMs ?? 20_000;
  const started = Date.now();
  const control = await loadControl();
  const activeCount = await activeSentCount();
  const halted = Boolean(control.massHaltAt && !control.confirmedAt);

  if (control.pendingApplyAt && !halted) {
    const applied = await applyPendingDemotions(budgetMs, started);
    if (applied.remaining === 0) {
      await saveControl({ pendingApplyAt: null, ...resetScan() });
    }
    return {
      scanned: applied.applied,
      updated: applied.applied,
      halted: false,
      implicitDemotions: applied.remaining,
      activeCount,
      cycleComplete: applied.remaining === 0,
    };
  }

  const editionIds = (await listStartedEditionIds()).sort();
  let scanned = 0;
  let updated = 0;
  let editionIndex = control.reconcileEditionId ? editionIds.indexOf(control.reconcileEditionId) : 0;
  if (editionIndex < 0) editionIndex = 0;
  let phase = control.reconcilePhase === "orphans" ? "orphans" : "registrations";
  let registrationCursor = control.reconcileRegistrationCursor ?? undefined;
  let orphanCursor = control.reconcileOrphanCursor ?? undefined;
  let pendingAccum = control.reconcilePendingCount ?? 0;
  let cycleComplete = editionIds.length === 0;

  for (let i = editionIndex; i < editionIds.length; i += 1) {
    if (Date.now() - started >= budgetMs) break;
    const editionId = editionIds[i]!;
    const edition = await loadStartedEdition(editionId);
    if (!edition?.passSyncStartedAt || !edition.endsAt) {
      if (i === editionIds.length - 1) cycleComplete = true;
      continue;
    }

    if (phase === "registrations") {
      for (;;) {
        if (Date.now() - started >= budgetMs) {
          await saveControl({
            reconcileEditionId: editionId,
            reconcileRegistrationCursor: registrationCursor ?? null,
            reconcileOrphanCursor: orphanCursor ?? null,
            reconcilePhase: "registrations",
            reconcilePendingCount: pendingAccum,
          });
          return {
            scanned,
            updated,
            halted,
            implicitDemotions: pendingAccum,
            activeCount,
            cycleComplete: false,
          };
        }
        const page = await prisma.registration.findMany({
          where: { editionId, ...(registrationCursor ? { id: { gt: registrationCursor } } : {}) },
          orderBy: { id: "asc" },
          take: PAGE,
          select: { id: true },
        });
        if (page.length === 0) break;
        for (const row of page) {
          scanned += 1;
          const workspace = await loadRegistrationWorkspace(row.id);
          if (!workspace) continue;
          const key = {
            externalUserId: workspace.user.id,
            editionId: workspace.registration.editionId,
            category: workspace.registration.category,
          };
          const before = await findTarget(key);
          const result = await applyWorkspaceToTarget({ workspace });
          if (!result) continue;
          updated += 1;
          const after = toState(result);
          if (after.pendingDesiredStatus && after.pendingDesiredStatus !== before?.pendingDesiredStatus) {
            pendingAccum += 1;
          }
        }
        registrationCursor = page[page.length - 1]?.id;
        if (page.length < PAGE) break;
      }
      phase = "orphans";
      registrationCursor = undefined;
    }

    for (;;) {
      if (Date.now() - started >= budgetMs) {
        await saveControl({
          reconcileEditionId: editionId,
          reconcileRegistrationCursor: null,
          reconcileOrphanCursor: orphanCursor ?? null,
          reconcilePhase: "orphans",
          reconcilePendingCount: pendingAccum,
        });
        return {
          scanned,
          updated,
          halted,
          implicitDemotions: pendingAccum,
          activeCount,
          cycleComplete: false,
        };
      }
      const page = await prisma.passSyncTarget.findMany({
        where: { editionId, ...(orphanCursor ? { id: { gt: orphanCursor } } : {}) },
        orderBy: { id: "asc" },
        take: PAGE,
      });
      if (page.length === 0) break;
      for (const row of page) {
        scanned += 1;
        const registration = await prisma.registration.findFirst({
          where: {
            editionId: row.editionId,
            category: row.category,
            playerProfile: { userId: row.externalUserId },
          },
          select: { id: true },
        });
        if (registration) continue;
        const beforePending = row.pendingDesiredStatus;
        const result = await applyOrphanTarget({
          key: {
            externalUserId: row.externalUserId,
            editionId: row.editionId,
            category: row.category,
          },
          userLifecycle: await userLifecycleOf(row.externalUserId),
          editionStarted: true,
          endsAt: edition.endsAt,
        });
        if (!result) continue;
        updated += 1;
        const after = toState(result);
        if (after.pendingDesiredStatus && after.pendingDesiredStatus !== beforePending) {
          pendingAccum += 1;
        }
      }
      orphanCursor = page[page.length - 1]?.id;
      if (page.length < PAGE) break;
    }

    phase = "registrations";
    orphanCursor = undefined;
    if (i === editionIds.length - 1) cycleComplete = true;
  }

  if (!cycleComplete) {
    await saveControl({
      reconcilePendingCount: pendingAccum,
    });
    return { scanned, updated, halted, implicitDemotions: pendingAccum, activeCount, cycleComplete: false };
  }

  const pending = await pendingCount();
  if (halted) {
    await saveControl(resetScan({ reconcilePendingCount: pending }));
    return { scanned, updated, halted: true, implicitDemotions: pending, activeCount, cycleComplete: true };
  }

  if (shouldHaltMassDemotion({ implicitDemotions: pending, activeCount })) {
    await saveControl({
      ...resetScan(),
      massHaltAt: new Date(),
      massHaltCount: pending,
      massHaltActiveCount: activeCount,
      confirmedAt: null,
      confirmedByUserId: null,
    });
    return { scanned, updated, halted: true, implicitDemotions: pending, activeCount, cycleComplete: true };
  }

  await saveControl({ pendingApplyAt: new Date(), ...resetScan({ reconcilePendingCount: pending }) });
  const applied = await applyPendingDemotions(budgetMs, started);
  if (applied.remaining === 0) {
    await saveControl({ pendingApplyAt: null, ...resetScan() });
  }
  return {
    scanned,
    updated: updated + applied.applied,
    halted: false,
    implicitDemotions: applied.remaining,
    activeCount,
    cycleComplete: applied.remaining === 0,
  };
}

export async function confirmMassProtection(actorUserId: string) {
  const control = await loadControl();
  if (!control.massHaltAt || control.confirmedAt) {
    return { ok: false as const, reason: "NO_HALT" as const };
  }
  const started = Date.now();
  const applied = await applyPendingDemotions(40_000, started);
  if (applied.remaining > 0) {
    await saveControl({
      confirmedByUserId: actorUserId,
      massHaltCount: applied.remaining,
    });
    return { ok: true as const, remaining: applied.remaining, complete: false };
  }
  await saveControl({
    massHaltAt: null,
    confirmedAt: new Date(),
    confirmedByUserId: actorUserId,
    massHaltCount: 0,
    pendingApplyAt: null,
    ...resetScan(),
  });
  return { ok: true as const, remaining: 0, complete: true };
}

export async function loadMassHalt() {
  return prisma.lcsPassSyncControl.findUnique({ where: { id: CONTROL_ID } });
}

/** Riallinea snapshot on-demand pregressi (firstAttemptAt assente o NONE non inviato) anche senza il cron ogni 15 minuti. */
export async function realignOnDemandSnapshotTargets(input?: { limit?: number }) {
  const limit = input?.limit ?? 50;
  const rows = await prisma.passSyncTarget.findMany({
    where: {
      AND: [
        { OR: [{ onDemand: true }, { activationRequestedAt: { not: null } }] },
        {
          OR: [
            { firstAttemptAt: null },
            { desiredStatus: "NONE", lastSentPassId: null, blockedReason: null },
          ],
        },
      ],
    },
    orderBy: { id: "asc" },
    take: limit,
  });
  let updated = 0;
  for (const row of rows) {
    if (!row.firstAttemptAt) {
      await prisma.passSyncTarget.updateMany({
        where: { id: row.id, firstAttemptAt: null },
        data: { firstAttemptAt: row.activationRequestedAt ?? row.createdAt },
      });
    }
    const target = await loadTargetState(row.id);
    if (!target) continue;
    await recalcTargetFromDb(target);
    updated += 1;
  }
  return { scanned: rows.length, updated };
}
