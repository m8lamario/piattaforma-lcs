import { requestLeonessaOtp } from "@/features/lcs-ecosystem/data/leonessaOtp";
import { withLeonessaWrite } from "@/features/lcs-ecosystem/data/leonessaS2s";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return withLeonessaWrite(request, async (body) => {
    const result = await requestLeonessaOtp(body);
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
