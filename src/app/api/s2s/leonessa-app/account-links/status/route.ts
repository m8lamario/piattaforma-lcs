import { jsonError, jsonOk } from "@/features/lcs-ecosystem/data/inbound-auth";
import { leonessaLinkStatus } from "@/features/lcs-ecosystem/data/leonessaLink";
import { withLeonessaRead } from "@/features/lcs-ecosystem/data/leonessaS2s";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return withLeonessaRead(request, async () => {
    const url = new URL(request.url);
    const result = await leonessaLinkStatus({
      leonessaUserId: url.searchParams.get("leonessaUserId"),
    });
    if (!result.ok) return jsonError(result.code, result.status, result.retryAfter);
    return jsonOk(result.body);
  });
}
