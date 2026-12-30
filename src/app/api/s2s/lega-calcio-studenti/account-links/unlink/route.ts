import { unlinkLeagueAccount } from "@/features/lcs-ecosystem/data/unlink";
import { withLeagueWrite } from "@/features/lcs-ecosystem/data/s2s";
import { runLeagueFlush } from "@/features/lcs-ecosystem/data/dispatcher";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return withLeagueWrite(request, async (body) => {
    const result = await unlinkLeagueAccount(body);
    if (!result.ok) return { error: { status: result.status, code: result.code } };
    void runLeagueFlush();
    return { body: result.body };
  });
}
