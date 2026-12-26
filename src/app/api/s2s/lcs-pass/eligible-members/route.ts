import { lcsPassS2sReadEnabled } from "@/features/lcs-pass/config";
import { authenticateInbound, inboundAuthResponse, jsonError, jsonOk } from "@/features/lcs-pass/data/inbound-auth";
import { searchEligibleMembers } from "@/features/lcs-pass/data/inbound";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!lcsPassS2sReadEnabled()) {
    return jsonError("SNAPSHOT_DISABLED", 503);
  }
  const auth = await authenticateInbound(request);
  if (!auth.ok) return inboundAuthResponse(auth);
  const url = new URL(request.url);
  const result = await searchEligibleMembers({
    editionId: url.searchParams.get("editionId"),
    category: url.searchParams.get("category"),
    q: url.searchParams.get("q"),
    externalUserId: url.searchParams.get("externalUserId"),
    eslMemberId: url.searchParams.get("eslMemberId"),
    limit: url.searchParams.get("limit"),
    cursor: url.searchParams.get("cursor"),
  });
  if (!result.ok) return jsonError(result.code, result.status);
  if (!("members" in result)) return jsonError("SNAPSHOT_DISABLED", 503);
  return jsonOk({ members: result.members, nextCursor: result.nextCursor });
}
