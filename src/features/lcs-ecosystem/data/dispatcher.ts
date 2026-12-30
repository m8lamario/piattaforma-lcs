import { randomBytes } from "node:crypto";
import { prisma } from "@/shared/lib/prisma";
import { logger } from "@/shared/lib/logger";
import { errorCodeFromBody } from "@/features/lcs-pass/domain/types";
import { LCS_LEAGUE_AFTER_BUDGET_MS, LCS_LEAGUE_LEASE_MS, lcsLeagueEventsEnabled, lcsLeagueOutboundConfigured } from "../config";
import { postLeagueEvent } from "./outbound-client";
import { outboxRetryAt } from "./outbox";

export type DispatcherResult = {
  processed: number;
  sent: number;
  skipped: number;
  halted: "AUTH" | null;
};

async function acquireOutboxRows(input: { limit: number; owner: string; now: Date }) {
  const leaseUntil = new Date(input.now.getTime() + LCS_LEAGUE_LEASE_MS);
  return prisma.$queryRaw<Array<{ id: string }>>`
    WITH picked AS (
      SELECT "id"
      FROM "EcosystemOutbox"
      WHERE
        (
          (
            "status" IN ('PENDING', 'FAILED')
            AND ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= ${input.now})
          )
          OR (
            "status" = 'SENDING'
            AND "leaseUntil" IS NOT NULL
            AND "leaseUntil" < ${input.now}
          )
        )
        AND ("leaseUntil" IS NULL OR "leaseUntil" < ${input.now})
      ORDER BY
        CASE "type"
          WHEN 'ACCOUNT_ERASED' THEN 0
          WHEN 'ACCOUNT_LINK_REVOKED' THEN 1
          WHEN 'REGISTRATION_REVOKED' THEN 2
          WHEN 'REGISTRATION_SUSPENDED' THEN 3
          ELSE 4
        END ASC,
        "nextAttemptAt" ASC NULLS FIRST,
        "id" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT ${input.limit}
    )
    UPDATE "EcosystemOutbox" AS t
    SET
      "leaseUntil" = ${leaseUntil},
      "leaseOwner" = ${input.owner},
      "status" = 'SENDING'
    FROM picked
    WHERE t."id" = picked."id"
    RETURNING t."id"
  `;
}

export async function dispatchLeagueOutbox(input?: { budgetMs?: number; source?: string }): Promise<DispatcherResult> {
  if (!lcsLeagueEventsEnabled() || !lcsLeagueOutboundConfigured()) {
    return { processed: 0, sent: 0, skipped: 0, halted: null };
  }
  const budgetMs = input?.budgetMs ?? LCS_LEAGUE_AFTER_BUDGET_MS;
  const started = Date.now();
  const owner = `${input?.source ?? "league"}:${randomBytes(6).toString("hex")}`;
  let processed = 0;
  let sent = 0;
  let skipped = 0;
  let halted: "AUTH" | null = null;

  while (Date.now() - started < budgetMs) {
    const picked = await acquireOutboxRows({ limit: 1, owner, now: new Date() });
    if (picked.length === 0) break;
    const id = picked[0]!.id;
    processed += 1;
    const row = await prisma.ecosystemOutbox.findUnique({ where: { id } });
    if (!row) {
      skipped += 1;
      continue;
    }
    const outcome = await postLeagueEvent(row.payload, row.idempotencyKey);
    const now = new Date();
    if (outcome.kind === "success") {
      await prisma.ecosystemOutbox.update({
        where: { id },
        data: { status: "SENT", sentAt: now, lastErrorCode: null, leaseUntil: null, leaseOwner: null },
      });
      sent += 1;
      continue;
    }
    if (outcome.kind === "http" && (outcome.status === 401 || outcome.status === 403)) {
      await prisma.ecosystemOutbox.update({
        where: { id },
        data: {
          status: "FAILED",
          lastErrorCode: "AUTH",
          nextAttemptAt: outboxRetryAt(row.attemptCount + 1, now),
          attemptCount: { increment: 1 },
          leaseUntil: null,
          leaseOwner: null,
        },
      });
      logger.error("lcs_ecosystem.league_auth_failed");
      halted = "AUTH";
      return { processed, sent, skipped, halted };
    }
    const code = outcome.kind === "http" ? errorCodeFromBody(outcome.body) : outcome.kind;
    if (outcome.kind === "http" && outcome.status === 409 && code === "IDEMPOTENCY_CONFLICT") {
      await prisma.ecosystemOutbox.update({
        where: { id },
        data: {
          status: "DEAD",
          lastErrorCode: "IDEMPOTENCY_CONFLICT",
          leaseUntil: null,
          leaseOwner: null,
        },
      });
      logger.error("lcs_ecosystem.idempotency_conflict");
      continue;
    }
    await prisma.ecosystemOutbox.update({
      where: { id },
      data: {
        status: "FAILED",
        lastErrorCode: code ?? String(outcome.kind === "http" ? outcome.status : outcome.kind),
        nextAttemptAt: outboxRetryAt(row.attemptCount + 1, now),
        attemptCount: { increment: 1 },
        leaseUntil: null,
        leaseOwner: null,
      },
    });
  }

  return { processed, sent, skipped, halted };
}

export async function runLeagueFlush() {
  try {
    return await dispatchLeagueOutbox({ budgetMs: LCS_LEAGUE_AFTER_BUDGET_MS, source: "after" });
  } catch {
    logger.error("lcs_ecosystem.flush_failed");
    return null;
  }
}
