import { after } from "next/server";
import { logger } from "@/shared/lib/logger";
import { prisma } from "@/shared/lib/prisma";
import { registrationEventTypeForStatus, type RegistrationEventType } from "../domain/events";
import { runLeagueFlush, runLeonessaFlush } from "./dispatcher";
import {
  bumpRegistrationEcosystemVersion,
  bumpUserEcosystemVersion,
  enqueueLeonessaUserEvent,
  enqueueRegistrationEvent,
  enqueueUserEvent,
} from "./outbox";
import { listLeagueRecipientsForUser } from "./recipients";
import { lcsLeagueEventsEnabled } from "../config";

function scheduleFlush() {
  try {
    after(() => {
      void runLeagueFlush();
      void runLeonessaFlush();
    });
  } catch {
    // fuori da un request Next: il job orario copre il retry
  }
}

async function safe(label: string, work: () => Promise<void>) {
  try {
    await work();
    scheduleFlush();
  } catch {
    logger.error("lcs_ecosystem.hook_failed", { label });
  }
}

export async function hookRegistrationEcosystem(registrationId: string, type?: RegistrationEventType) {
  await safe("registration", async () => {
    const row = await prisma.registration.findUnique({
      where: { id: registrationId },
      select: { status: true },
    });
    if (!row) return;
    await bumpRegistrationEcosystemVersion(registrationId);
    await enqueueRegistrationEvent({
      registrationId,
      type: type ?? registrationEventTypeForStatus(row.status),
    });
  });
}

export async function hookConsentEcosystem(registrationId: string) {
  await safe("consent", async () => {
    await bumpRegistrationEcosystemVersion(registrationId);
    await enqueueRegistrationEvent({ registrationId, type: "CONSENT_UPDATED" });
  });
}

export async function hookMajorityPendingEcosystem(registrationId: string) {
  await safe("majority_pending", async () => {
    if (!lcsLeagueEventsEnabled()) return;
    const already = await prisma.ecosystemOutbox.findFirst({
      where: { registrationId, type: "MAJORITY_REVIEW_PENDING" },
      select: { id: true },
    });
    if (already) return;
    await bumpRegistrationEcosystemVersion(registrationId);
    await enqueueRegistrationEvent({ registrationId, type: "MAJORITY_REVIEW_PENDING" });
  });
}

export async function hookMajorityCompletedEcosystem(registrationId: string) {
  await safe("majority_completed", async () => {
    await bumpRegistrationEcosystemVersion(registrationId);
    await enqueueRegistrationEvent({ registrationId, type: "MAJORITY_REVIEW_COMPLETED" });
  });
}

export async function hookAccountErasedEcosystem(userId: string, lifecycle: "DELETED" | "ANONYMIZED") {
  await safe("account_erased", async () => {
    const recipients = await listLeagueRecipientsForUser(userId);
    const links = await prisma.leagueAccountLink.findMany({
      where: { externalUserId: userId, status: { in: ["LINKED", "REVOKED"] } },
      select: { id: true },
    });
    const leonessaLinks = await prisma.leonessaAccountLink.findMany({
      where: { externalUserId: userId, status: { in: ["LINKED", "REVOKED"] } },
      select: { leonessaUserId: true, status: true },
    });
    if (recipients.length === 0 && links.length === 0 && leonessaLinks.length === 0) return;
    const bumped = await prisma.$transaction(async (tx) => {
      await tx.leagueAccountLink.updateMany({
        where: { externalUserId: userId, status: "LINKED" },
        data: { status: "REVOKED", revokedAt: new Date() },
      });
      await tx.leonessaAccountLink.updateMany({
        where: { externalUserId: userId, status: "LINKED" },
        data: { status: "REVOKED", revokedAt: new Date(), revokedBy: "ACCOUNT_ERASED" },
      });
      await tx.ecosystemRecipient.updateMany({
        where: { service: "LEGA_CALCIO_STUDENTI", externalUserId: userId },
        data: { revokedAt: new Date() },
      });
      return bumpUserEcosystemVersion(userId, tx);
    });
    if (recipients.length > 0 || links.length > 0) {
      await enqueueUserEvent({
        externalUserId: userId,
        type: "ACCOUNT_ERASED",
        sourceVersion: bumped.ecosystemVersion,
        data: { userLifecycle: lifecycle },
      });
    }
    const seen = new Set<string>();
    for (const link of leonessaLinks) {
      if (seen.has(link.leonessaUserId)) continue;
      seen.add(link.leonessaUserId);
      await enqueueLeonessaUserEvent({
        externalUserId: userId,
        leonessaUserId: link.leonessaUserId,
        type: "ACCOUNT_ERASED",
        sourceVersion: bumped.ecosystemVersion,
      });
    }
  });
}

export async function hookTeamEcosystem(teamId: string) {
  await safe("team", async () => {
    const rows = await prisma.registration.findMany({
      where: { teamId },
      select: { id: true },
    });
    for (const row of rows) {
      await bumpRegistrationEcosystemVersion(row.id);
      await enqueueRegistrationEvent({ registrationId: row.id, type: "ROSTER_UPSERT" });
    }
  });
}

export async function hookSchoolEcosystem(schoolId: string) {
  await safe("school", async () => {
    const rows = await prisma.registration.findMany({
      where: { team: { schoolId } },
      select: { id: true },
    });
    for (const row of rows) {
      await bumpRegistrationEcosystemVersion(row.id);
      await enqueueRegistrationEvent({ registrationId: row.id, type: "ROSTER_UPSERT" });
    }
  });
}

export async function hookMembershipEcosystem(userId: string, teamId: string) {
  await safe("membership", async () => {
    const row = await prisma.registration.findFirst({
      where: { teamId, playerProfile: { userId } },
      select: { id: true },
    });
    if (!row) return;
    await bumpRegistrationEcosystemVersion(row.id);
    await enqueueRegistrationEvent({ registrationId: row.id, type: "ROSTER_UPSERT" });
  });
}
