import { unlinkLeonessaAccount } from "@/features/lcs-ecosystem/data/leonessaLink";
import { withLeonessaWrite } from "@/features/lcs-ecosystem/data/leonessaS2s";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return withLeonessaWrite(request, async (body) => {
    const result = await unlinkLeonessaAccount(body);
    if (!result.ok) return { error: { status: result.status, code: result.code } };
    return { body: result.body };
  });
}
