import { lcsPassS2sReadEnabled } from "@/features/lcs-pass/config";
import { authenticateInbound, inboundAuthResponse, jsonError, jsonOk } from "@/features/lcs-pass/data/inbound-auth";
import { getPassSnapshot } from "@/features/lcs-pass/data/inbound";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!lcsPassS2sReadEnabled()) {
    return jsonError("SNAPSHOT_DISABLED", 503);
  }
  const auth = await authenticateInbound(request);
  if (!auth.ok) return inboundAuthResponse(auth);
  const url = new URL(request.url);
  const result = await getPassSnapshot({
    externalUserId: url.searchParams.get("externalUserId"),
    editionId: url.searchParams.get("editionId"),
    category: url.searchParams.get("category"),
  });
  if (!result.ok) return jsonError(result.code, result.status);
  return jsonOk(result.body);
}
