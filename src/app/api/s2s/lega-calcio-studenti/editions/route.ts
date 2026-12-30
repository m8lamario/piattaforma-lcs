import { jsonError, jsonOk } from "@/features/lcs-ecosystem/data/inbound-auth";
import { listLeagueEditions } from "@/features/lcs-ecosystem/data/editions";
import { withLeagueRead } from "@/features/lcs-ecosystem/data/s2s";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return withLeagueRead(request, async () => {
    const url = new URL(request.url);
    const result = await listLeagueEditions({
      cursor: url.searchParams.get("cursor"),
      limit: url.searchParams.get("limit"),
      activeOnly: url.searchParams.get("activeOnly"),
    });
    return jsonOk(result);
  });
}

void jsonError;
