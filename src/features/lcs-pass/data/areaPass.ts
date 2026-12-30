import { prisma } from "@/shared/lib/prisma";
import { lcsPassOnDemandEnabled, lcsPassS2sReadEnabled, lcsPassSyncEnabled } from "../config";
import { errorCodeFromBody, isSafeOpenUrl } from "../domain/types";
import { createLcsPassClient, outboundReady } from "./client";
import { findTarget } from "./targets";
import { logger } from "@/shared/lib/logger";

export type AreaPassCta = {
  registrationId: string;
  editionName: string;
  walletPreferred: boolean;
  mode: "open" | "activate";
};

export async function loadAreaPassCta(input: { userId: string; registrationId: string }): Promise<AreaPassCta | null> {
  if (!lcsPassSyncEnabled() || !outboundReady()) return null;
  const registration = await prisma.registration.findUnique({
    where: { id: input.registrationId },
    select: {
      id: true,
      category: true,
      editionId: true,
      edition: { select: { name: true, passSyncStartedAt: true, endsAt: true } },
      playerProfile: { select: { userId: true } },
    },
  });
  if (!registration || registration.playerProfile.userId !== input.userId) return null;
  if (!registration.edition.passSyncStartedAt || !registration.edition.endsAt) return null;
  const target = await findTarget({
    externalUserId: input.userId,
    editionId: registration.editionId,
    category: registration.category,
  });
  if (target?.lastSentPassId && target.lastSentStatus === "ACTIVE" && target.desiredStatus === "ACTIVE") {
    return {
      registrationId: registration.id,
      editionName: registration.edition.name,
      walletPreferred: false,
      mode: "open",
    };
  }
  if (
    lcsPassOnDemandEnabled() &&
    lcsPassS2sReadEnabled() &&
    (!target || !target.lastSentPassId || target.lastSentStatus !== "ACTIVE")
  ) {
    const row = await prisma.registration.findUnique({
      where: { id: input.registrationId },
      select: {
        status: true,
        playerProfile: { select: { firstName: true, lastName: true, user: { select: { lifecycleStatus: true } } } },
      },
    });
    if (
      row?.status === "APPROVED" &&
      row.playerProfile.user.lifecycleStatus === "ACTIVE" &&
      row.playerProfile.firstName
    ) {
      return {
        registrationId: registration.id,
        editionName: registration.edition.name,
        walletPreferred: false,
        mode: "activate",
      };
    }
  }
  return null;
}

export type IssuePassLinkResult =
  | { ok: true; url: string; kind: "wallet" | "web" }
  | { ok: false; code: "RATE_LIMITED" | "UNAVAILABLE" | "NOT_READY" | "FORBIDDEN" | "INVALID_URL"; retryAfter?: number };

export async function issueOwnedPassLink(input: {
  userId: string;
  registrationId: string;
}): Promise<IssuePassLinkResult> {
  if (!lcsPassSyncEnabled() || !outboundReady()) return { ok: false, code: "NOT_READY" };
  const registration = await prisma.registration.findUnique({
    where: { id: input.registrationId },
    select: {
      id: true,
      category: true,
      editionId: true,
      edition: { select: { passSyncStartedAt: true, endsAt: true } },
      playerProfile: { select: { userId: true } },
    },
  });
  if (!registration || registration.playerProfile.userId !== input.userId) {
    return { ok: false, code: "FORBIDDEN" };
  }
  if (!registration.edition.passSyncStartedAt || !registration.edition.endsAt) {
    return { ok: false, code: "NOT_READY" };
  }
  if (Date.now() > registration.edition.endsAt.getTime()) return { ok: false, code: "NOT_READY" };
  const target = await findTarget({
    externalUserId: input.userId,
    editionId: registration.editionId,
    category: registration.category,
  });
  if (!target?.lastSentPassId || target.lastSentStatus !== "ACTIVE" || target.desiredStatus !== "ACTIVE") {
    return { ok: false, code: "NOT_READY" };
  }

  const client = createLcsPassClient();
  const key = {
    externalUserId: input.userId,
    editionId: registration.editionId,
    category: registration.category,
  };
  const idem = `plt:${target.id}:link:${Date.now()}`;
  const wallet = await client.walletLink(key, `${idem}:wallet`);
  if (wallet.kind === "http" && wallet.status === 429) {
    return { ok: false, code: "RATE_LIMITED", retryAfter: wallet.retryAfterSeconds };
  }
  const walletUrl =
    wallet.kind === "success" && wallet.body && typeof wallet.body === "object"
      ? (wallet.body as { saveUrl?: unknown }).saveUrl
      : null;
  const walletCode = wallet.kind === "http" ? errorCodeFromBody(wallet.body) : null;
  const walletFallback =
    walletCode === "WALLET_NOT_CONFIGURED" || walletCode === "WALLET_NOT_READY" || wallet.kind !== "success";

  if (typeof walletUrl === "string" && isSafeOpenUrl(walletUrl)) {
    return { ok: true, url: walletUrl, kind: "wallet" };
  }

  if (!walletFallback && wallet.kind !== "success") {
    logger.warn("lcs_pass.link_failed", { status: 0 });
    return { ok: false, code: "UNAVAILABLE" };
  }

  const web = await client.webLink({ ...key, revokeExisting: false }, `${idem}:web`);
  if (web.kind === "http" && web.status === 429) {
    return { ok: false, code: "RATE_LIMITED", retryAfter: web.retryAfterSeconds };
  }
  const webUrl =
    web.kind === "success" && web.body && typeof web.body === "object"
      ? (web.body as { webPassUrl?: unknown }).webPassUrl
      : null;
  if (typeof webUrl !== "string") {
    logger.warn("lcs_pass.link_failed", { status: web.kind === "http" ? web.status : 0 });
    return { ok: false, code: "UNAVAILABLE" };
  }
  if (!isSafeOpenUrl(webUrl)) return { ok: false, code: "INVALID_URL" };
  return { ok: true, url: webUrl, kind: "web" };
}
