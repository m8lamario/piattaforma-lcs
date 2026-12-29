import { requestLeagueOtp } from "@/features/lcs-ecosystem/data/otp";
import { withLeagueWrite } from "@/features/lcs-ecosystem/data/s2s";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return withLeagueWrite(request, async (body) => {
    const result = await requestLeagueOtp(body);
    if (!result.ok) {
      return {
        error: {
          status: result.status,
          code: result.code,
          retryAfter: "retryAfter" in result ? result.retryAfter : undefined,
        },
      };
    }
    return { body: result.body };
  });
}
