import { jsonError, jsonOk } from "@/features/lcs-ecosystem/data/inbound-auth";
import { exportLeagueRoster } from "@/features/lcs-ecosystem/data/roster";
import { withLeagueRead } from "@/features/lcs-ecosystem/data/s2s";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return withLeagueRead(request, async () => {
    const url = new URL(request.url);
    const result = await exportLeagueRoster({
      editionId: url.searchParams.get("editionId"),
      teamId: url.searchParams.get("teamId"),
      category: url.searchParams.get("category"),
      includeStaff: url.searchParams.get("includeStaff"),
      cursor: url.searchParams.get("cursor"),
      limit: url.searchParams.get("limit"),
    });
    if (!result.ok) return jsonError(result.code, result.status);
    return jsonOk({ members: result.members, nextCursor: result.nextCursor, exportedAt: result.exportedAt });
  });
}
