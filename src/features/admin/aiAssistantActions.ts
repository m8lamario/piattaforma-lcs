"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { revokeAiCertificateApproval } from "@/features/documents/data/aiReview";
import { cancelEmailDraft, sendEmailDraft } from "@/features/mcp/data/emailDrafts";
import { applyPlayerFix, cancelPlayerFixProposal, revertPlayerFix } from "@/features/mcp/data/playerFixes";
import { authorize } from "@/shared/authz/authorize";
import { requireStaff } from "@/shared/authz/requireStaff";
import { viewWriteDenial } from "@/shared/lib/readOnlyGuard";
import { userAgentAndIp } from "@/shared/lib/request-guard";

async function requireAssistantActor() {
  const { session, actor } = await requireStaff("/admin/assistente");
  if (!authorize(actor, "platform:admin").allow) redirect("/admin");
  if (await viewWriteDenial()) redirect("/admin/assistente?done=readonly");
  return { session, actor, trace: await userAgentAndIp() };
}

export async function confirmAiEmailDraftAction(formData: FormData) {
  const { session, trace } = await requireAssistantActor();
  const draftId = String(formData.get("draftId") ?? "");
  const result = await sendEmailDraft({
    draftId,
    skipCode: true,
    actorUserId: session.user.id,
    trace,
  });
  revalidatePath("/admin/assistente");
  redirect(result.ok ? "/admin/assistente?done=email" : "/admin/assistente?done=error");
}

export async function cancelAiEmailDraftAction(formData: FormData) {
  const { session, trace } = await requireAssistantActor();
  const result = await cancelEmailDraft({
    draftId: String(formData.get("draftId") ?? ""),
    actorUserId: session.user.id,
    trace,
  });
  revalidatePath("/admin/assistente");
  redirect(result.ok ? "/admin/assistente?done=cancelled" : "/admin/assistente?done=error");
}

export async function applyAiPlayerFixAction(formData: FormData) {
  const { session, trace } = await requireAssistantActor();
  const result = await applyPlayerFix({
    proposalId: String(formData.get("proposalId") ?? ""),
    skipCode: true,
    actorUserId: session.user.id,
    trace,
  });
  revalidatePath("/admin/assistente");
  redirect(result.ok ? "/admin/assistente?done=fix" : "/admin/assistente?done=error");
}

export async function cancelAiPlayerFixAction(formData: FormData) {
  const { session, trace } = await requireAssistantActor();
  const result = await cancelPlayerFixProposal({
    proposalId: String(formData.get("proposalId") ?? ""),
    actorUserId: session.user.id,
    trace,
  });
  revalidatePath("/admin/assistente");
  redirect(result.ok ? "/admin/assistente?done=cancelled" : "/admin/assistente?done=error");
}

export async function revertAiPlayerFixAction(formData: FormData) {
  const { session, trace } = await requireAssistantActor();
  const result = await revertPlayerFix({
    proposalId: String(formData.get("proposalId") ?? ""),
    actorUserId: session.user.id,
    trace,
  });
  revalidatePath("/admin/assistente");
  redirect(result.ok ? "/admin/assistente?done=reverted" : "/admin/assistente?done=conflict");
}

export async function revokeAiApprovalFromAssistantAction(formData: FormData) {
  const { session, trace } = await requireAssistantActor();
  const result = await revokeAiCertificateApproval({
    documentId: String(formData.get("documentId") ?? ""),
    actorUserId: session.user.id,
    trace,
  });
  revalidatePath("/admin/assistente");
  redirect(result.ok ? "/admin/assistente?done=revoked" : "/admin/assistente?done=error");
}
