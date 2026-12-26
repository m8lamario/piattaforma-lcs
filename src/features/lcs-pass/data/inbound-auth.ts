import { Prisma } from "@generated/client";
import { prisma } from "@/shared/lib/prisma";
import { consumeRateLimitStrict } from "@/shared/lib/request-guard";
import { lcsPassInboundSecrets, lcsPassInboundServiceId, LCS_PASS_INBOUND_RATE_PER_MIN } from "../config";
import {
  buildSigningString,
  HMAC_BODY_MAX_BYTES,
  HMAC_NONCE_TTL_SECONDS,
  isTimestampFresh,
  parseUnixTimestamp,
  verifyHmacSha256,
} from "../domain/hmac";

export type InboundAuthOk = {
  ok: true;
  serviceId: string;
  pathWithQuery: string;
};

export type InboundAuthFail = {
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

export async function authenticateInbound(request: Request): Promise<InboundAuthOk | InboundAuthFail> {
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

  const expectedService = lcsPassInboundServiceId();
  if (serviceId !== expectedService) {
    return { ok: false, status: 401, code: "UNAUTHENTICATED" };
  }
  const secrets = lcsPassInboundSecrets();
  if (secrets.length === 0) {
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
  if (!verifyHmacSha256(secrets, signingString, signature)) {
    return { ok: false, status: 401, code: "BAD_SIGNATURE" };
  }

  try {
    const allowed = await consumeRateLimitStrict(
      `s2s:${serviceId}:${url.pathname}`,
      LCS_PASS_INBOUND_RATE_PER_MIN,
      60_000,
    );
    if (!allowed) {
      return { ok: false, status: 429, code: "RATE_LIMITED", retryAfter: 60 };
    }
  } catch {
    return { ok: false, status: 503, code: "SNAPSHOT_UNAVAILABLE" };
  }

  try {
    await prisma.lcsPassInboundNonce.create({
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
    return { ok: false, status: 503, code: "SNAPSHOT_UNAVAILABLE" };
  }

  return { ok: true, serviceId, pathWithQuery };
}

export async function purgeExpiredInboundNonces() {
  await prisma.lcsPassInboundNonce.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(() => undefined);
}

export function inboundAuthResponse(fail: InboundAuthFail) {
  return jsonError(fail.code, fail.status, fail.retryAfter);
}
