import { notFound } from "next/navigation";
import { NextResponse } from "next/server";
import { requireLeagueSupervisor } from "@/shared/authz/requireStaff";
import { getLeagueSchool } from "@/features/league/data/overview";
import { listLeagueKits } from "@/features/league/data/kit";
import { leagueExportFilename } from "@/features/league/domain/csv";
import { leagueKitsToWorkbook } from "@/features/league/domain/kit";
import { writeAuditLog } from "@/shared/lib/audit";

export async function GET(request: Request) {
  const { editionId, session } = await requireLeagueSupervisor("/lega/export/rose");
  const url = new URL(request.url);
  const schoolId = url.searchParams.get("schoolId")?.trim() || undefined;
  if (schoolId) {
    const school = await getLeagueSchool(editionId, schoolId, session.user.id);
    if (!school) notFound();
  }
  const kits = await listLeagueKits(editionId, schoolId);
  const buffer = await leagueKitsToWorkbook(kits.schools);
  const count = kits.schools.reduce((total, school) => total + school.players.length, 0);
  await writeAuditLog({
    actorUserId: session.user.id,
    actorRole: "LEAGUE_SUPERVISOR",
    action: "LEAGUE_EXPORT",
    entityType: "Edition",
    entityId: editionId,
    metadata: { kind: "rose", count, schoolId: schoolId ?? null },
  });
  const filename = leagueExportFilename("rose", {
    competitionName: kits.edition?.competition.name ?? "lega",
    editionName: kits.edition?.name ?? "edizione",
  });
  return new NextResponse(buffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
