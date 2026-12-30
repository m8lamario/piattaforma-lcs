import { prisma } from "@/shared/lib/prisma";
import { logger } from "@/shared/lib/logger";
import { lcsEcosystemRetryEnabled } from "../config";
import { purgeExpiredInboundNonces } from "@/features/lcs-pass/data/inbound-auth";
import { runPassSyncWorker } from "@/features/lcs-pass/data/worker";
import { retryFailedOnDemandActivations } from "@/features/lcs-pass/data/activateSend";
import { realignOnDemandSnapshotTargets } from "@/features/lcs-pass/data/reconcile";
import { dispatchLeagueOutbox, dispatchLeonessaOutbox } from "./dispatcher";
import { purgeExpiredLeagueIdempotency } from "./idempotency";
import { purgeExpiredLeagueInboundNonces } from "./inbound-auth";

export async function refreshRetryControl() {
  const [pendingCount, deadCount] = await Promise.all([
    prisma.ecosystemOutbox.count({ where: { status: { in: ["PENDING", "FAILED"] } } }),
    prisma.ecosystemOutbox.count({ where: { status: "DEAD" } }),
  ]);
  await prisma.ecosystemRetryControl.upsert({
    where: { id: "global" },
    create: { id: "global", pendingCount, deadCount, lastSuccessAt: new Date() },
    update: { pendingCount, deadCount, lastSuccessAt: new Date() },
  });
  return { pendingCount, deadCount };
}

export async function loadRetryControl() {
  return prisma.ecosystemRetryControl.findUnique({ where: { id: "global" } });
}

export async function runEcosystemRetry() {
  if (!lcsEcosystemRetryEnabled()) {
    return { skipped: true as const, reason: "disabled" as const };
  }
  await Promise.all([
    purgeExpiredInboundNonces(),
    purgeExpiredLeagueInboundNonces(),
    purgeExpiredLeagueIdempotency(),
  ]);
  await realignOnDemandSnapshotTargets({ limit: 50 }).catch(() => undefined);
  const league = await dispatchLeagueOutbox({ budgetMs: 40_000, source: "retry" });
  const leonessa = await dispatchLeonessaOutbox({ budgetMs: 20_000, source: "retry" });
  const activations = await retryFailedOnDemandActivations({
    budgetMs: 10_000,
    source: "ecosystem-retry",
  });
  const pass = await runPassSyncWorker({ budgetMs: 15_000, source: "ecosystem-retry" });
  const counts = await refreshRetryControl().catch(() => ({ pendingCount: 0, deadCount: 0 }));
  if (league.halted === "AUTH" || pass.halted === "AUTH") {
    await prisma.ecosystemRetryControl.upsert({
      where: { id: "global" },
      create: { id: "global", lastFailureAt: new Date(), pendingCount: counts.pendingCount, deadCount: counts.deadCount },
      update: { lastFailureAt: new Date() },
    });
    logger.error("lcs_ecosystem.retry_auth_halt");
  }
  return { skipped: false as const, league, leonessa, activations, pass, ...counts };
}
