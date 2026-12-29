import { applyImportUnack } from "@/features/lcs-ecosystem/data/importUnack";
import { withLeagueWrite } from "@/features/lcs-ecosystem/data/s2s";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return withLeagueWrite(request, async (body) => {
    const result = await applyImportUnack(body);
    if (!result.ok) return { error: { status: result.status, code: result.code } };
    return { body: result.body };
  });
}
