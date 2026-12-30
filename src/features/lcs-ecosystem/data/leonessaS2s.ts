import { lcsLeonessaAccountLinkEnabled } from "../config";
import {
  authenticateLeonessaInbound,
  jsonError,
  jsonOk,
  leagueInboundAuthResponse,
  parseJsonBody,
} from "./inbound-auth";
import {
  idempotencyConflictResponse,
  idempotencyMissingResponse,
  idempotencyReplayResponse,
  lookupLeagueIdempotency,
  storeLeagueIdempotency,
} from "./idempotency";

export async function withLeonessaRead(request: Request, work: () => Promise<Response>) {
  if (!lcsLeonessaAccountLinkEnabled()) return jsonError("LEONESSA_S2S_DISABLED", 503);
  const auth = await authenticateLeonessaInbound(request);
  if (!auth.ok) return leagueInboundAuthResponse(auth);
  return work();
}

export async function withLeonessaWrite(
  request: Request,
  work: (
    body: unknown,
  ) => Promise<{ status?: number; body: unknown } | { error: { status: number; code: string; retryAfter?: number } }>,
) {
  if (!lcsLeonessaAccountLinkEnabled()) return jsonError("LEONESSA_S2S_DISABLED", 503);
  const auth = await authenticateLeonessaInbound(request);
  if (!auth.ok) return leagueInboundAuthResponse(auth);
  const hit = await lookupLeagueIdempotency({
    serviceId: auth.serviceId,
    header: request.headers.get("idempotency-key"),
    rawBody: auth.rawBody,
  });
  if (hit.kind === "invalid") return idempotencyMissingResponse();
  if (hit.kind === "conflict") return idempotencyConflictResponse();
  if (hit.kind === "replay") return idempotencyReplayResponse(hit);

  const parsed = parseJsonBody(auth.rawBody);
  if (parsed === undefined) return jsonError("INVALID_PAYLOAD", 400);

  const result = await work(parsed);
  if ("error" in result) {
    return jsonError(result.error.code, result.error.status, result.error.retryAfter);
  }
  const status = result.status ?? 200;
  if (status < 200 || status >= 300) {
    return jsonOk(result.body, status);
  }
  const stored = await storeLeagueIdempotency({
    serviceId: auth.serviceId,
    key: hit.key,
    requestHash: hit.requestHash,
    status,
    body: result.body,
  });
  if (stored.kind === "conflict") return idempotencyConflictResponse();
  if (stored.kind === "replay") return jsonOk(stored.body, stored.status);
  return jsonOk(result.body, status);
}
