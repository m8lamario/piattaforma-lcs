import { jsonError, jsonOk } from "@/features/lcs-ecosystem/data/inbound-auth";
import { listLeagueEditionTeams } from "@/features/lcs-ecosystem/data/teams";
import { withLeagueRead } from "@/features/lcs-ecosystem/data/s2s";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ editionId: string }> }) {
  return withLeagueRead(request, async () => {
    const { editionId } = await context.params;
    const url = new URL(request.url);
    const result = await listLeagueEditionTeams({
      editionId,
      cursor: url.searchParams.get("cursor"),
      limit: url.searchParams.get("limit"),
    });
    if (!result.ok) return jsonError(result.code, 404);
    return jsonOk({ editionId: result.editionId, teams: result.teams, nextCursor: result.nextCursor });
  });
}
