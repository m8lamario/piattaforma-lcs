import { Prisma } from "@generated/client";
import { prisma } from "@/shared/lib/prisma";
import { consumeRateLimitStrict } from "@/shared/lib/request-guard";
import {
  buildSigningString,
  HMAC_BODY_MAX_BYTES,
  HMAC_NONCE_TTL_SECONDS,
  isTimestampFresh,
  parseUnixTimestamp,
  verifyHmacSha256,
} from "@/features/lcs-pass/domain/hmac";
import {
  LCS_LEAGUE_INBOUND_RATE_PER_MIN,
  LCS_LEONESSA_INBOUND_RATE_PER_MIN,
  lcsLeagueInboundSecrets,
  lcsLeagueInboundServiceId,
  lcsLeonessaInboundSecrets,
  lcsLeonessaInboundServiceId,
} from "../config";

export type LeagueInboundAuthOk = {
  ok: true;
  serviceId: string;
  pathWithQuery: string;
  rawBody: Buffer;
};

export type LeagueInboundAuthFail = {
  ok: false;
  status: number;
  code: string;
  retryAfter?: number;
};

export function jsonError(code: string, status: number, retryAfter?: number) {
  const headers = new Headers({
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  if (retryAfter !== undefined) headers.set("Retry-After", String(retryAfter));
  return new Response(JSON.stringify({ error: { code } }), { status, headers });
}

export function jsonOk(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

export type InboundAuthConfig = {
  expectedServiceId: string;
  secrets: string[];
  unavailableCode: string;
  ratePerMin: number;
};

export async function authenticateSignedInbound(
  request: Request,
  config: InboundAuthConfig,
): Promise<LeagueInboundAuthOk | LeagueInboundAuthFail> {
  const contentLength = request.headers.get("content-length");
  if (contentLength && Number.parseInt(contentLength, 10) > HMAC_BODY_MAX_BYTES) {
    return { ok: false, status: 400, code: "INVALID_PAYLOAD" };
  }

  const rawBody = Buffer.from(await request.arrayBuffer());
  if (rawBody.byteLength > HMAC_BODY_MAX_BYTES) {
    return { ok: false, status: 400, code: "INVALID_PAYLOAD" };
  }

  const serviceId = request.headers.get("x-lcs-service-id");
  const timestampRaw = request.headers.get("x-lcs-timestamp");
  const nonce = request.headers.get("x-lcs-nonce");
  const signature = request.headers.get("x-lcs-signature");
  if (!serviceId || !timestampRaw || !nonce || !signature) {
    return { ok: false, status: 401, code: "UNAUTHENTICATED" };
  }

  if (serviceId !== config.expectedServiceId) {
    return { ok: false, status: 401, code: "UNAUTHENTICATED" };
  }
  if (config.secrets.length === 0) {
    return { ok: false, status: 401, code: "UNAUTHENTICATED" };
  }

  const timestamp = parseUnixTimestamp(timestampRaw);
  if (timestamp === null || !isTimestampFresh(timestamp)) {
    return { ok: false, status: 401, code: "STALE_TIMESTAMP" };
  }

  const url = new URL(request.url);
  const pathWithQuery = url.pathname + url.search;
  const signingString = buildSigningString({
    timestamp: timestampRaw,
    nonce,
    method: request.method.toUpperCase(),
    pathWithQuery,
    rawBody,
  });
  if (!verifyHmacSha256(config.secrets, signingString, signature)) {
    return { ok: false, status: 401, code: "BAD_SIGNATURE" };
  }

  try {
    const allowed = await consumeRateLimitStrict(
      `s2s:${serviceId}:${url.pathname}`,
      config.ratePerMin,
      60_000,
    );
    if (!allowed) {
      return { ok: false, status: 429, code: "RATE_LIMITED", retryAfter: 60 };
    }
  } catch {
    return { ok: false, status: 503, code: config.unavailableCode };
  }

  try {
    await prisma.leagueInboundNonce.create({
      data: {
        nonce,
        serviceId,
        expiresAt: new Date(Date.now() + HMAC_NONCE_TTL_SECONDS * 1000),
      },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { ok: false, status: 401, code: "REPLAY_NONCE" };
    }
    return { ok: false, status: 503, code: config.unavailableCode };
  }

  return { ok: true, serviceId, pathWithQuery, rawBody };
}

export async function authenticateLeagueInbound(request: Request): Promise<LeagueInboundAuthOk | LeagueInboundAuthFail> {
  return authenticateSignedInbound(request, {
    expectedServiceId: lcsLeagueInboundServiceId(),
    secrets: lcsLeagueInboundSecrets(),
    unavailableCode: "LEAGUE_S2S_UNAVAILABLE",
    ratePerMin: LCS_LEAGUE_INBOUND_RATE_PER_MIN,
  });
}

export async function authenticateLeonessaInbound(
  request: Request,
): Promise<LeagueInboundAuthOk | LeagueInboundAuthFail> {
  return authenticateSignedInbound(request, {
    expectedServiceId: lcsLeonessaInboundServiceId(),
    secrets: lcsLeonessaInboundSecrets(),
    unavailableCode: "LEONESSA_S2S_UNAVAILABLE",
    ratePerMin: LCS_LEONESSA_INBOUND_RATE_PER_MIN,
  });
}

export async function purgeExpiredLeagueInboundNonces() {
  await prisma.leagueInboundNonce.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(() => undefined);
}

export function leagueInboundAuthResponse(fail: LeagueInboundAuthFail) {
  return jsonError(fail.code, fail.status, fail.retryAfter);
}

export function parseJsonBody(rawBody: Buffer): unknown {
  if (rawBody.byteLength === 0) return null;
  try {
    return JSON.parse(rawBody.toString("utf8")) as unknown;
  } catch {
    return undefined;
  }
}
