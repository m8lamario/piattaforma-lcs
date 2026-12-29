import { prisma } from "@/shared/lib/prisma";
import {
  lcsPassOnDemandEnabled,
  lcsPassS2sReadEnabled,
  lcsPassSyncEnabled,
} from "../config";
import { runLeagueFlush } from "@/features/lcs-ecosystem/data/dispatcher";
import { createLcsPassClient, outboundReady } from "./client";
import { loadRegistrationWorkspace } from "@/features/registrations/data/workspace";
import { isEditionPassReady, payloadFromWorkspace } from "./project";
import { findTarget } from "./targets";
import { nextSourceVersion } from "./sequence";
import { fingerprintOf } from "../domain/fingerprint";
import { runPassSyncAfterFlush } from "./worker";
import { sendActivateForTarget } from "./activateSend";

export type ActivatePassResult =
  | { ok: true; created: boolean; passId: string | null; status: string }
  | { ok: false; code: "NOT_READY" | "FORBIDDEN" | "UNAVAILABLE" | "SNAPSHOT_DISABLED" };

async function prepareTarget(input: {
  userId: string;
  registrationId: string;
  source: "PLAYER" | "STAFF" | "ADMIN";
}) {
  const registration = await prisma.registration.findUnique({
    where: { id: input.registrationId },
    select: {
      id: true,
      category: true,
      editionId: true,
      playerProfile: { select: { userId: true } },
    },
  });
  if (!registration) return { ok: false as const, code: "NOT_READY" as const };
  if (input.source !== "ADMIN" && registration.playerProfile.userId !== input.userId) {
    return { ok: false as const, code: "FORBIDDEN" as const };
  }
  const workspace = await loadRegistrationWorkspace(registration.id);
  if (!workspace || !isEditionPassReady(workspace.registration)) {
    return { ok: false as const, code: "NOT_READY" as const };
  }
  if (workspace.user.lifecycleStatus !== "ACTIVE" || workspace.registration.status !== "APPROVED") {
    return { ok: false as const, code: "NOT_READY" as const };
  }
  const payload = payloadFromWorkspace(workspace);
  if (!payload) return { ok: false as const, code: "NOT_READY" as const };

  const key = {
    externalUserId: workspace.user.id,
    editionId: workspace.registration.editionId,
    category: workspace.registration.category,
  };
  const existing = await findTarget(key);
  const now = new Date();
  const fingerprint = fingerprintOf({
    desiredStatus: existing?.desiredStatus ?? "NONE",
    payload,
    blockedReason: null,
  });
  let sourceVersion = existing?.sourceVersion ?? 0;
  if (!existing || existing.sourceVersion < 1 || existing.fingerprint !== fingerprint) {
    sourceVersion = await nextSourceVersion();
  } else {
    sourceVersion = existing.sourceVersion;
  }
  const row = await prisma.passSyncTarget.upsert({
    where: { externalUserId_editionId_category: key },
    create: {
      ...key,
      desiredStatus: "NONE",
      fingerprint,
      sourceVersion,
      versionedAt: now,
      queuedPayload: payload as object,
      onDemand: true,
      activationRequestedAt: now,
      activationSource: input.source,
    },
    update: {
      fingerprint,
      sourceVersion,
      versionedAt: existing && existing.fingerprint === fingerprint ? existing.versionedAt : now,
      queuedPayload: payload as object,
      onDemand: true,
      activationRequestedAt: now,
      activationSource: input.source,
      lastErrorCode: null,
    },
  });
  return { ok: true as const, target: row, key, sourceVersion };
}

export async function activatePass(input: {
  userId: string;
  registrationId: string;
  source: "PLAYER" | "STAFF" | "ADMIN";
}): Promise<ActivatePassResult> {
  if (!lcsPassOnDemandEnabled() || !lcsPassSyncEnabled() || !outboundReady()) {
    return { ok: false, code: "NOT_READY" };
  }
  if (!lcsPassS2sReadEnabled()) {
    return { ok: false, code: "SNAPSHOT_DISABLED" };
  }

  const prepared = await prepareTarget(input);
  if (!prepared.ok) return prepared;

  const client = createLcsPassClient();
  const now = new Date();
  const classification = await sendActivateForTarget({
    target: {
      id: prepared.target.id,
      externalUserId: prepared.key.externalUserId,
      editionId: prepared.key.editionId,
      category: prepared.key.category,
      sourceVersion: prepared.sourceVersion,
    },
    client,
    now,
  });
  void runPassSyncAfterFlush();
  void runLeagueFlush();

  if (classification.kind === "success") {
    return {
      ok: true,
      created: classification.created,
      passId: classification.passId,
      status: classification.status,
    };
  }
  if (classification.kind === "definitive" && classification.cta === "NOT_READY") {
    return { ok: false, code: "NOT_READY" };
  }
  if (classification.kind === "definitive" && classification.code === "SNAPSHOT_DISABLED") {
    return { ok: false, code: "SNAPSHOT_DISABLED" };
  }
  return { ok: false, code: "UNAVAILABLE" };
}
