import { jsonError, jsonOk } from "@/features/lcs-ecosystem/data/inbound-auth";
import { leagueLinkStatus } from "@/features/lcs-ecosystem/data/accountLink";
import { withLeagueRead } from "@/features/lcs-ecosystem/data/s2s";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return withLeagueRead(request, async () => {
    const url = new URL(request.url);
    const result = await leagueLinkStatus({
      leagueAccountId: url.searchParams.get("leagueAccountId"),
      editionId: url.searchParams.get("editionId"),
    });
    if (!result.ok) return jsonError(result.code, result.status, result.retryAfter);
    return jsonOk(result.body);
  });
}
