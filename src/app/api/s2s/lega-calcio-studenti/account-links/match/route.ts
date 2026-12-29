import { matchLeagueAccount } from "@/features/lcs-ecosystem/data/accountLink";
import { withLeagueWrite } from "@/features/lcs-ecosystem/data/s2s";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return withLeagueWrite(request, async (body) => {
    const result = await matchLeagueAccount(body);
    if (!result.ok) return { error: { status: result.status, code: result.code, retryAfter: result.retryAfter } };
    return { body: result.body };
  });
}
