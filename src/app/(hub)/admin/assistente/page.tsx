import { redirect } from "next/navigation";

export const maxDuration = 300;
import { AiAssistantPanel } from "@/features/admin/ui/AiAssistantPanel";
import {
  aiAssistantCounters,
  listAiAssistantFeed,
  listAppliedAiFixes,
  listPendingAiDrafts,
  listPendingAiFixes,
  listSchoolsForAssistantFilter,
} from "@/features/admin/data/aiAssistant";
import { AdminFrame } from "@/features/admin/ui/AdminFrame";
import { authorize } from "@/shared/authz/authorize";
import { requireStaff } from "@/shared/authz/requireStaff";
import { PageHeader } from "@/shared/ui/PageHeader";
import { it } from "@/shared/i18n/it";

type Props = {
  searchParams: Promise<{
    toolName?: string;
    from?: string;
    to?: string;
    schoolId?: string;
    outcome?: string;
    confirmedBy?: string;
    includeReads?: string;
    done?: string;
  }>;
};

export default async function AdminAiAssistantPage({ searchParams }: Props) {
  const [{ actor }, query] = await Promise.all([requireStaff("/admin/assistente"), searchParams]);
  if (!authorize(actor, "platform:admin").allow) redirect("/admin");
  const filters = {
    toolName: query.toolName?.trim() ?? "",
    from: query.from?.trim() ?? "",
    to: query.to?.trim() ?? "",
    schoolId: query.schoolId?.trim() ?? "",
    outcome: query.outcome?.trim() ?? "",
    confirmedBy: query.confirmedBy?.trim() ?? "",
    includeReads: query.includeReads === "1",
  };
  const [counters, feed, drafts, pendingFixes, appliedFixes, schools] = await Promise.all([
    aiAssistantCounters(),
    listAiAssistantFeed({
      toolName: filters.toolName || undefined,
      from: filters.from || undefined,
      to: filters.to || undefined,
      schoolId: filters.schoolId || undefined,
      outcome: filters.outcome || undefined,
      confirmedBy: filters.confirmedBy || undefined,
      includeReads: filters.includeReads,
    }),
    listPendingAiDrafts(),
    listPendingAiFixes(),
    listAppliedAiFixes(),
    listSchoolsForAssistantFilter(),
  ]);

  return (
    <AdminFrame path="/admin/assistente" actor={actor}>
      <PageHeader title={it.navAdminAi} description={it.adminAiHelp} />
      <AiAssistantPanel
        filters={filters}
        schools={schools}
        counters={counters}
        feed={feed}
        drafts={drafts}
        pendingFixes={pendingFixes}
        appliedFixes={appliedFixes}
        done={query.done}
      />
    </AdminFrame>
  );
}
