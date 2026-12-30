import { Prisma } from "@generated/client";
import { prisma } from "@/shared/lib/prisma";
import { LCS_PASS_LEASE_MS } from "../config";
import { sendPriority } from "../domain/desiredStatus";
import { BLOCK_ALLOWS_SEND_SQL } from "../domain/sendPlan";
import type { PassDesiredStatus } from "../domain/types";
import { toState } from "./targets";

const DEFINITIVE_ACTIVATE_SQL = `('INVALID_PAYLOAD','PRIVACY_REJECTED','UNAUTHENTICATED','FORBIDDEN','NOT_FOUND','SNAPSHOT_NOT_ELIGIBLE','PASS_TOMBSTONED','IDEMPOTENCY_CONFLICT','EDITION_ENDS_AT_MISSING','NOT_ELIGIBLE','USER_NOT_ACTIVE','AUTH')`;

export async function acquireLeasedTargets(input: { limit: number; owner: string; now?: Date }) {
  const now = input.now ?? new Date();
  const leaseUntil = new Date(now.getTime() + LCS_PASS_LEASE_MS);
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    WITH picked AS (
      SELECT "id"
      FROM "PassSyncTarget"
      WHERE
        ${Prisma.raw(BLOCK_ALLOWS_SEND_SQL)}
        AND "desiredStatus" <> 'NONE'
        AND ("leaseUntil" IS NULL OR "leaseUntil" < ${now})
        AND ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= ${now})
        AND "pendingDesiredStatus" IS NULL
        AND "dirtyAt" IS NOT NULL
      ORDER BY
        CASE "desiredStatus"
          WHEN 'ERASED' THEN 0
          WHEN 'REVOKED' THEN 1
          WHEN 'SUSPENDED' THEN 2
          WHEN 'EXPIRED' THEN 3
          WHEN 'ACTIVE' THEN 4
          ELSE 9
        END ASC,
        "nextAttemptAt" ASC NULLS FIRST,
        "id" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT ${input.limit}
    )
    UPDATE "PassSyncTarget" AS t
    SET
      "leaseUntil" = ${leaseUntil},
      "leaseOwner" = ${input.owner},
      "updatedAt" = ${now}
    FROM picked
    WHERE t."id" = picked."id"
    RETURNING t."id"
  `;
  if (rows.length === 0) return [];
  const full = await prisma.passSyncTarget.findMany({
    where: { id: { in: rows.map((row) => row.id) } },
  });
  const order = new Map(rows.map((row, index) => [row.id, index]));
  return full
    .map(toState)
    .sort((a, b) => {
      const p = sendPriority(a.desiredStatus as PassDesiredStatus) - sendPriority(b.desiredStatus as PassDesiredStatus);
      if (p !== 0) return p;
      return (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0);
    });
}

export async function acquireActivationRetryTargets(input: { limit: number; owner: string; now?: Date }) {
  const now = input.now ?? new Date();
  const leaseUntil = new Date(now.getTime() + LCS_PASS_LEASE_MS);
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    WITH picked AS (
      SELECT "id"
      FROM "PassSyncTarget"
      WHERE
        "activationRequestedAt" IS NOT NULL
        AND "lastSentPassId" IS NULL
        AND "blockedReason" IS NULL
        AND "lastErrorCode" IS NOT NULL
        AND "lastErrorCode" NOT IN ${Prisma.raw(DEFINITIVE_ACTIVATE_SQL)}
        AND ("leaseUntil" IS NULL OR "leaseUntil" < ${now})
        AND ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= ${now})
        AND "pendingDesiredStatus" IS NULL
      ORDER BY
        "nextAttemptAt" ASC NULLS FIRST,
        "id" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT ${input.limit}
    )
    UPDATE "PassSyncTarget" AS t
    SET
      "leaseUntil" = ${leaseUntil},
      "leaseOwner" = ${input.owner},
      "updatedAt" = ${now}
    FROM picked
    WHERE t."id" = picked."id"
    RETURNING t."id"
  `;
  if (rows.length === 0) return [];
  const full = await prisma.passSyncTarget.findMany({
    where: { id: { in: rows.map((row) => row.id) } },
  });
  const order = new Map(rows.map((row, index) => [row.id, index]));
  return full.map(toState).sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
}

export async function releaseLease(id: string, owner: string) {
  await prisma.passSyncTarget.updateMany({
    where: { id, leaseOwner: owner },
    data: { leaseUntil: null, leaseOwner: null },
  });
}

export async function renewLease(id: string, owner: string, now = new Date()) {
  const leaseUntil = new Date(now.getTime() + LCS_PASS_LEASE_MS);
  const result = await prisma.passSyncTarget.updateMany({
    where: { id, leaseOwner: owner },
    data: { leaseUntil, updatedAt: now },
  });
  return result.count > 0;
}
