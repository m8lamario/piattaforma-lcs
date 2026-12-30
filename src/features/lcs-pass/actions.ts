"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { authorize } from "@/shared/authz/authorize";
import { getActorByUserId } from "@/shared/authz/getActor";
import { writeAuditLog } from "@/shared/lib/audit";
import { fail, failValidation, type ActionFailure } from "@/shared/errors";
import { viewWriteDenial } from "@/shared/lib/readOnlyGuard";
import { LCS_PASS_ADMIN_BUDGET_MS, LCS_PASS_AFTER_BUDGET_MS } from "./config";
import { issueOwnedPassLink } from "./data/areaPass";
import { activatePass } from "./data/activate";
import { runEcosystemRetry } from "@/features/lcs-ecosystem/data/retry";
import { persistLeagueUnlink } from "@/features/lcs-ecosystem/data/unlink";
import { persistLeonessaUnlink, scheduleLeonessaFlush } from "@/features/lcs-ecosystem/data/leonessaLink";
import { confirmMassProtection, reconcilePassSync } from "./data/reconcile";
import { startEditionPassSync, stopEditionPassSync } from "./data/preview";
import { clearBlockedReason } from "./data/targets";
import { runPassSyncAfterFlush, runPassSyncWorker } from "./data/worker";

async function requirePassAdmin() {
  const denied = await viewWriteDenial();
  if (denied) return { error: denied as ActionFailure };
  const session = await auth();
  if (!session?.user?.id) redirect("/accedi?next=/admin/lcs-pass");
  const actor = await getActorByUserId(session.user.id);
  if (!actor || !authorize(actor, "admin:manage").allow) redirect("/area");
  return { session, actor };
}

function scheduleReconcileAndFlush() {
  try {
    after(() => {
      void (async () => {
        await reconcilePassSync({ budgetMs: LCS_PASS_AFTER_BUDGET_MS });
        await runPassSyncAfterFlush();
      })();
    });
  } catch {
    void runPassSyncAfterFlush();
  }
}

export async function startEditionPassAction(_prev: ActionFailure | undefined, formData: FormData) {
  const access = await requirePassAdmin();
  if ("error" in access && access.error) return access.error;
  if (!("session" in access)) return fail("FORBIDDEN_RESOURCE");
  const editionId = String(formData.get("editionId") ?? "");
  const result = await startEditionPassSync(editionId);
  if (!result.ok) {
    if (result.error === "ENDS_AT_REQUIRED") {
      return failValidation("Imposta la data di fine edizione prima di avviare i pass.");
    }
    return fail("EDITION_NOT_FOUND");
  }
  await writeAuditLog({
    actorUserId: access.session.user.id,
    action: "LCS_PASS_START",
    entityType: "Edition",
    entityId: editionId,
  });
  scheduleReconcileAndFlush();
  revalidatePath("/admin/lcs-pass");
  return {};
}

export async function stopEditionPassAction(_prev: ActionFailure | undefined, formData: FormData) {
  const access = await requirePassAdmin();
  if ("error" in access && access.error) return access.error;
  if (!("session" in access)) return fail("FORBIDDEN_RESOURCE");
  const editionId = String(formData.get("editionId") ?? "");
  await stopEditionPassSync(editionId);
  await writeAuditLog({
    actorUserId: access.session.user.id,
    action: "LCS_PASS_STOP",
    entityType: "Edition",
    entityId: editionId,
  });
  revalidatePath("/admin/lcs-pass");
  return {};
}

export async function syncNowPassAction(_prev: ActionFailure | undefined, formData: FormData) {
  const access = await requirePassAdmin();
  if ("error" in access && access.error) return access.error;
  if (!("session" in access)) return fail("FORBIDDEN_RESOURCE");
  const editionId = String(formData.get("editionId") ?? "");
  await clearBlockedReason({ reason: "AUTH", editionId: editionId || undefined });
  const reconBudget = Math.min(20_000, LCS_PASS_ADMIN_BUDGET_MS);
  await reconcilePassSync({ budgetMs: reconBudget });
  await runPassSyncWorker({
    budgetMs: Math.max(5_000, LCS_PASS_ADMIN_BUDGET_MS - reconBudget),
    source: "admin-now",
  });
  await writeAuditLog({
    actorUserId: access.session.user.id,
    action: "LCS_PASS_SYNC_NOW",
    entityType: "Edition",
    entityId: editionId || "all",
  });
  revalidatePath("/admin/lcs-pass");
  return {};
}

export async function confirmMassHaltAction(_prev: ActionFailure | undefined, formData: FormData) {
  void formData;
  const access = await requirePassAdmin();
  if ("error" in access && access.error) return access.error;
  if (!("session" in access)) return fail("FORBIDDEN_RESOURCE");
  const result = await confirmMassProtection(access.session.user.id);
  if (!result.ok) {
    return failValidation("Nessuna protezione di massa da confermare.");
  }
  await writeAuditLog({
    actorUserId: access.session.user.id,
    action: "LCS_PASS_MASS_CONFIRM",
    entityType: "LcsPassSyncControl",
    entityId: "global",
  });
  revalidatePath("/admin/lcs-pass");
  return {};
}

export async function retryBlockedPassAction(_prev: ActionFailure | undefined, formData: FormData) {
  const access = await requirePassAdmin();
  if ("error" in access && access.error) return access.error;
  if (!("session" in access)) return fail("FORBIDDEN_RESOURCE");
  const targetId = String(formData.get("targetId") ?? "");
  if (!targetId) return failValidation("Riga bloccata assente.");
  await clearBlockedReason({ reason: "AUTH_OR_TOMBSTONE", targetId });
  await runPassSyncWorker({ budgetMs: LCS_PASS_AFTER_BUDGET_MS, source: "admin-retry" });
  await writeAuditLog({
    actorUserId: access.session.user.id,
    action: "LCS_PASS_RETRY",
    entityType: "PassSyncTarget",
    entityId: targetId,
  });
  revalidatePath("/admin/lcs-pass");
  return {};
}

export async function requestOwnedPassLinkAction(
  _prev: ActionFailure | { url?: string; kind?: string } | undefined,
  formData: FormData,
): Promise<ActionFailure | { url: string; kind: "wallet" | "web" }> {
  const session = await auth();
  if (!session?.user?.id) return fail("AUTH_SESSION_REQUIRED");
  const registrationId = String(formData.get("registrationId") ?? "");
  const result = await issueOwnedPassLink({ userId: session.user.id, registrationId });
  if (!result.ok) {
    if (result.code === "RATE_LIMITED") return fail("LCS_PASS_RATE_LIMITED");
    if (result.code === "FORBIDDEN") return fail("FORBIDDEN_RESOURCE");
    if (result.code === "NOT_READY") return fail("LCS_PASS_NOT_READY");
    if (result.code === "INVALID_URL") return fail("LCS_PASS_UNAVAILABLE");
    return fail("LCS_PASS_UNAVAILABLE");
  }
  return { url: result.url, kind: result.kind };
}

export async function activateOwnedPassAction(
  _prev: ActionFailure | { activated?: boolean } | undefined,
  formData: FormData,
): Promise<ActionFailure | { activated: true }> {
  const session = await auth();
  if (!session?.user?.id) return fail("AUTH_SESSION_REQUIRED");
  const registrationId = String(formData.get("registrationId") ?? "");
  const result = await activatePass({ userId: session.user.id, registrationId, source: "PLAYER" });
  if (!result.ok) {
    if (result.code === "FORBIDDEN") return fail("FORBIDDEN_RESOURCE");
    if (result.code === "NOT_READY" || result.code === "SNAPSHOT_DISABLED") return fail("LCS_PASS_NOT_READY");
    return fail("LCS_PASS_UNAVAILABLE");
  }
  revalidatePath("/area");
  return { activated: true };
}

export async function activatePassAdminAction(_prev: ActionFailure | undefined, formData: FormData) {
  const access = await requirePassAdmin();
  if ("error" in access && access.error) return access.error;
  if (!("session" in access)) return fail("FORBIDDEN_RESOURCE");
  const registrationId = String(formData.get("registrationId") ?? "");
  if (!registrationId) return failValidation("Iscrizione assente.");
  const result = await activatePass({ userId: access.session.user.id, registrationId, source: "ADMIN" });
  if (!result.ok) {
    if (result.code === "NOT_READY" || result.code === "SNAPSHOT_DISABLED") return fail("LCS_PASS_NOT_READY");
    return fail("LCS_PASS_UNAVAILABLE");
  }
  await writeAuditLog({
    actorUserId: access.session.user.id,
    action: "LCS_PASS_ACTIVATE",
    entityType: "Registration",
    entityId: registrationId,
  });
  revalidatePath("/admin/lcs-pass");
  return {};
}

export async function retryEcosystemOutboxAction(_prev: ActionFailure | undefined, formData: FormData) {
  void formData;
  const access = await requirePassAdmin();
  if ("error" in access && access.error) return access.error;
  if (!("session" in access)) return fail("FORBIDDEN_RESOURCE");
  await runEcosystemRetry();
  await writeAuditLog({
    actorUserId: access.session.user.id,
    action: "LCS_ECOSYSTEM_RETRY",
    entityType: "EcosystemRetryControl",
    entityId: "global",
  });
  revalidatePath("/admin/lcs-pass");
  return {};
}

export async function unlinkLeagueAccountAdminAction(_prev: ActionFailure | undefined, formData: FormData) {
  const access = await requirePassAdmin();
  if ("error" in access && access.error) return access.error;
  if (!("session" in access)) return fail("FORBIDDEN_RESOURCE");
  const leagueAccountId = String(formData.get("leagueAccountId") ?? "");
  const externalUserId = String(formData.get("externalUserId") ?? "");
  if (!leagueAccountId || !externalUserId) return failValidation("Collegamento Lega assente.");
  await persistLeagueUnlink({ leagueAccountId, externalUserId });
  await writeAuditLog({
    actorUserId: access.session.user.id,
    action: "LEAGUE_ACCOUNT_UNLINK",
    entityType: "User",
    entityId: externalUserId,
  });
  revalidatePath("/admin/lcs-pass");
  return {};
}

export async function unlinkLeonessaAccountAdminAction(_prev: ActionFailure | undefined, formData: FormData) {
  const access = await requirePassAdmin();
  if ("error" in access && access.error) return access.error;
  if (!("session" in access)) return fail("FORBIDDEN_RESOURCE");
  const leonessaUserId = String(formData.get("leonessaUserId") ?? "");
  if (!leonessaUserId) return failValidation("Collegamento Leonessa App assente.");
  const result = await persistLeonessaUnlink({ leonessaUserId, revokedBy: "ADMIN" });
  if (result.changed) scheduleLeonessaFlush();
  await writeAuditLog({
    actorUserId: access.session.user.id,
    action: "LEONESSA_ACCOUNT_UNLINK",
    entityType: "User",
    entityId: result.externalUserId ?? leonessaUserId,
  });
  revalidatePath("/admin/lcs-pass");
  return {};
}
