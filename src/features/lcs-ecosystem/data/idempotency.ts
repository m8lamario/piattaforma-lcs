import type { Prisma } from "@generated/client";
import { Prisma as PrismaNs } from "@generated/client";
import { prisma } from "@/shared/lib/prisma";
import { sha256Hex } from "@/features/lcs-pass/domain/hmac";
import { LCS_LEAGUE_IDEMPOTENCY_TTL_MS } from "../config";
import { parseIdempotencyKey } from "../domain/idempotencyKey";
import { jsonError, jsonOk } from "./inbound-auth";

export type IdempotencyHit =
  | { kind: "replay"; status: number; body: unknown }
  | { kind: "conflict" }
  | { kind: "miss"; key: string; requestHash: string };

export type IdempotencyStoreResult =
  | { kind: "stored" }
  | { kind: "replay"; status: number; body: unknown }
  | { kind: "conflict" };

function isExpired(expiresAt: Date, now = new Date()) {
  return expiresAt.getTime() < now.getTime();
}

export async function lookupLeagueIdempotency(input: {
  serviceId: string;
  header: string | null;
  rawBody: Buffer;
}): Promise<IdempotencyHit | { kind: "invalid" }> {
  const key = parseIdempotencyKey(input.header);
  if (!key) return { kind: "invalid" };
  const requestHash = sha256Hex(input.rawBody);
  const existing = await prisma.leagueInboundIdempotency.findUnique({
    where: { serviceId_idempotencyKey: { serviceId: input.serviceId, idempotencyKey: key } },
  });
  if (!existing || isExpired(existing.expiresAt)) return { kind: "miss", key, requestHash };
  if (existing.requestHash !== requestHash) return { kind: "conflict" };
  return { kind: "replay", status: existing.responseCode, body: existing.responseBody };
}

export async function storeLeagueIdempotency(input: {
  serviceId: string;
  key: string;
  requestHash: string;
  status: number;
  body: unknown;
}): Promise<IdempotencyStoreResult> {
  if (input.status < 200 || input.status >= 300) {
    return { kind: "stored" };
  }
  const expiresAt = new Date(Date.now() + LCS_LEAGUE_IDEMPOTENCY_TTL_MS);
  const data = {
    serviceId: input.serviceId,
    idempotencyKey: input.key,
    requestHash: input.requestHash,
    responseCode: input.status,
    responseBody: input.body as Prisma.InputJsonValue,
    expiresAt,
  };
  try {
    await prisma.leagueInboundIdempotency.create({ data });
    return { kind: "stored" };
  } catch (error) {
    if (!(error instanceof PrismaNs.PrismaClientKnownRequestError) || error.code !== "P2002") {
      throw error;
    }
  }

  const existing = await prisma.leagueInboundIdempotency.findUnique({
    where: { serviceId_idempotencyKey: { serviceId: input.serviceId, idempotencyKey: input.key } },
  });
  if (!existing || isExpired(existing.expiresAt)) {
    if (!existing) {
      await prisma.leagueInboundIdempotency.create({ data });
      return { kind: "stored" };
    }
    await prisma.leagueInboundIdempotency.update({
      where: { id: existing.id },
      data: {
        requestHash: input.requestHash,
        responseCode: input.status,
        responseBody: input.body as Prisma.InputJsonValue,
        expiresAt,
      },
    });
    return { kind: "stored" };
  }
  if (existing.requestHash === input.requestHash) {
    return { kind: "replay", status: existing.responseCode, body: existing.responseBody };
  }
  return { kind: "conflict" };
}

export async function purgeExpiredLeagueIdempotency() {
  await prisma.leagueInboundIdempotency.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(() => undefined);
}

export function idempotencyReplayResponse(hit: Extract<IdempotencyHit, { kind: "replay" }>) {
  return jsonOk(hit.body, hit.status);
}

export function idempotencyConflictResponse() {
  return jsonError("IDEMPOTENCY_CONFLICT", 409);
}

export function idempotencyMissingResponse() {
  return jsonError("INVALID_PAYLOAD", 400);
}
