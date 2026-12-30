import { randomBytes } from "node:crypto";
import type { EcosystemServiceId } from "@generated/client";
import { Prisma } from "@generated/client";
import { prisma } from "@/shared/lib/prisma";
import { logger } from "@/shared/lib/logger";
import { errorCodeFromBody } from "@/features/lcs-pass/domain/types";
import {
  LCS_LEAGUE_AFTER_BUDGET_MS,
  LCS_LEAGUE_LEASE_MS,
  LCS_LEONESSA_AFTER_BUDGET_MS,
  LCS_LEONESSA_LEASE_MS,
  lcsLeagueEventsEnabled,
  lcsLeagueOutboundConfigured,
  lcsLeonessaEventsEnabled,
  lcsLeonessaOutboundConfigured,
} from "../config";
import { postLeagueEvent, postLeonessaEvent } from "./outbound-client";
import { outboxRetryAt } from "./outbox";

export type DispatcherResult = {
  processed: number;
  sent: number;
  skipped: number;
  halted: "AUTH" | null;
};

export async function acquireOutboxRows(input: {
  service: EcosystemServiceId;
  limit: number;
  owner: string;
  now: Date;
  leaseMs: number;
}) {
  const leaseUntil = new Date(input.now.getTime() + input.leaseMs);
  const service = input.service === "LEONESSA_APP" ? "LEONESSA_APP" : "LEGA_CALCIO_STUDENTI";
  return prisma.$queryRaw<Array<{ id: string }>>`
    WITH picked AS (
      SELECT "id"
      FROM "EcosystemOutbox"
      WHERE
        "service" = ${Prisma.raw(`'${service}'`)}::"EcosystemServiceId"
        AND (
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

async function dispatchOutbox(input: {
  service: EcosystemServiceId;
  budgetMs: number;
  source: string;
  leaseMs: number;
  enabled: boolean;
  post: (payload: unknown, idempotencyKey: string) => Promise<import("@/features/lcs-pass/domain/types").LcsPassHttpOutcome>;
  logAuth: string;
  logConflict: string;
}): Promise<DispatcherResult> {
  if (!input.enabled) {
    return { processed: 0, sent: 0, skipped: 0, halted: null };
  }
  const started = Date.now();
  const owner = `${input.source}:${randomBytes(6).toString("hex")}`;
  let processed = 0;
  let sent = 0;
  let skipped = 0;
  let halted: "AUTH" | null = null;

  while (Date.now() - started < input.budgetMs) {
    const picked = await acquireOutboxRows({
      service: input.service,
      limit: 1,
      owner,
      now: new Date(),
      leaseMs: input.leaseMs,
    });
    if (picked.length === 0) break;
    const id = picked[0]!.id;
    processed += 1;
    const row = await prisma.ecosystemOutbox.findUnique({ where: { id } });
    if (!row) {
      skipped += 1;
      continue;
    }
    const outcome = await input.post(row.payload, row.idempotencyKey);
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
      logger.error(input.logAuth);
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
      logger.error(input.logConflict);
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

export async function dispatchLeagueOutbox(input?: { budgetMs?: number; source?: string }): Promise<DispatcherResult> {
  return dispatchOutbox({
    service: "LEGA_CALCIO_STUDENTI",
    budgetMs: input?.budgetMs ?? LCS_LEAGUE_AFTER_BUDGET_MS,
    source: input?.source ?? "league",
    leaseMs: LCS_LEAGUE_LEASE_MS,
    enabled: lcsLeagueEventsEnabled() && lcsLeagueOutboundConfigured(),
    post: postLeagueEvent,
    logAuth: "lcs_ecosystem.league_auth_failed",
    logConflict: "lcs_ecosystem.idempotency_conflict",
  });
}

export async function dispatchLeonessaOutbox(input?: {
  budgetMs?: number;
  source?: string;
}): Promise<DispatcherResult> {
  return dispatchOutbox({
    service: "LEONESSA_APP",
    budgetMs: input?.budgetMs ?? LCS_LEONESSA_AFTER_BUDGET_MS,
    source: input?.source ?? "leonessa",
    leaseMs: LCS_LEONESSA_LEASE_MS,
    enabled: lcsLeonessaEventsEnabled() && lcsLeonessaOutboundConfigured(),
    post: postLeonessaEvent,
    logAuth: "lcs_ecosystem.leonessa_auth_failed",
    logConflict: "lcs_ecosystem.leonessa_idempotency_conflict",
  });
}

export async function runLeagueFlush() {
  try {
    return await dispatchLeagueOutbox({ budgetMs: LCS_LEAGUE_AFTER_BUDGET_MS, source: "after" });
  } catch {
    logger.error("lcs_ecosystem.flush_failed");
    return null;
  }
}

export async function runLeonessaFlush() {
  try {
    return await dispatchLeonessaOutbox({ budgetMs: LCS_LEONESSA_AFTER_BUDGET_MS, source: "after" });
  } catch {
    logger.error("lcs_ecosystem.leonessa_flush_failed");
    return null;
  }
}
