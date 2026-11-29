import { NextResponse } from "next/server";
import { redirect } from "next/navigation";
import { buildAiAssistantCsv, listAiAssistantFeed } from "@/features/admin/data/aiAssistant";
import { authorize } from "@/shared/authz/authorize";
import { requireStaff } from "@/shared/authz/requireStaff";
import { writeAuditLog } from "@/shared/lib/audit";

export async function GET(request: Request) {
  const { session, actor } = await requireStaff("/admin/assistente/export");
  if (!authorize(actor, "platform:admin").allow) redirect("/admin");
  const url = new URL(request.url);
  const rows = await listAiAssistantFeed({
    toolName: url.searchParams.get("toolName") ?? undefined,
    from: url.searchParams.get("from") ?? undefined,
    to: url.searchParams.get("to") ?? undefined,
    schoolId: url.searchParams.get("schoolId") ?? undefined,
    outcome: url.searchParams.get("outcome") ?? undefined,
    confirmedBy: url.searchParams.get("confirmedBy") ?? undefined,
    includeReads: url.searchParams.get("includeReads") === "1",
  });
  await writeAuditLog({
    actorUserId: session.user.id,
    action: "AI_ASSISTANT_EXPORT",
    entityType: "AiAction",
    entityId: "feed",
    metadata: { count: rows.length },
  });
  return new NextResponse(buildAiAssistantCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="assistente-ai.csv"',
      "Cache-Control": "no-store",
    },
  });
}
