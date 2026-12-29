import { createHash } from "node:crypto";
import { Prisma } from "@generated/client";
import { prisma } from "@/shared/lib/prisma";
import { consumeRateLimitStrict } from "@/shared/lib/request-guard";
import { normalizeAccountEmail } from "@/features/auth/domain/verify";
import {
  LCS_LEAGUE_MATCH_EMAIL_HASH_PER_HOUR,
  LCS_LEAGUE_MATCH_PER_ACCOUNT_PER_HOUR,
} from "../config";
import { matchLinked, matchMiss } from "../domain/linkConflict";
import { isRfc4122Uuid } from "../domain/uuid";
import { findLeagueRecipient, upsertLeagueRecipient } from "./recipients";

export function hashEmailForLimit(email: string) {
  return createHash("sha256").update(normalizeAccountEmail(email)).digest("hex").slice(0, 32);
}

export async function matchLeagueAccount(body: unknown) {
  if (!body || typeof body !== "object") {
    return { ok: false as const, status: 400, code: "INVALID_PAYLOAD" as const };
  }
  const row = body as Record<string, unknown>;
  const leagueAccountId = typeof row.leagueAccountId === "string" ? row.leagueAccountId : "";
  if (!isRfc4122Uuid(leagueAccountId)) {
    return { ok: false as const, status: 400, code: "INVALID_PAYLOAD" as const };
  }
  const editionId = typeof row.editionId === "string" ? row.editionId : "";
  if (!editionId) return { ok: false as const, status: 400, code: "INVALID_PAYLOAD" as const };
  if (row.emailVerified !== true) {
    return { ok: true as const, body: matchMiss() };
  }
  const email = typeof row.email === "string" ? normalizeAccountEmail(row.email) : "";
  if (!email) return { ok: true as const, body: matchMiss() };

  try {
    const accountOk = await consumeRateLimitStrict(
      `s2s:lega:match:account:${leagueAccountId}`,
      LCS_LEAGUE_MATCH_PER_ACCOUNT_PER_HOUR,
      60 * 60 * 1000,
    );
    const emailOk = await consumeRateLimitStrict(
      `s2s:lega:match:email:${hashEmailForLimit(email)}`,
      LCS_LEAGUE_MATCH_EMAIL_HASH_PER_HOUR,
      60 * 60 * 1000,
    );
    if (!accountOk || !emailOk) {
      return { ok: false as const, status: 429, code: "RATE_LIMITED" as const, retryAfter: 3600 };
    }
  } catch {
    return { ok: false as const, status: 503, code: "LEAGUE_S2S_UNAVAILABLE" as const };
  }

  const user = await prisma.user.findFirst({
    where: { email, emailVerified: { not: null }, lifecycleStatus: "ACTIVE" },
    select: { id: true },
  });
  if (!user) return { ok: true as const, body: matchMiss() };

  const registration = await prisma.registration.findFirst({
    where: {
      editionId,
      status: "APPROVED",
      playerProfile: { userId: user.id },
    },
    select: { id: true, category: true },
  });
  if (!registration) return { ok: true as const, body: matchMiss() };

  const recipient = await findLeagueRecipient({
    externalUserId: user.id,
    editionId,
    category: registration.category,
  });
  if (!recipient || !recipient.importedAt || recipient.revokedAt) {
    return { ok: true as const, body: matchMiss() };
  }

  const existingSame = await prisma.leagueAccountLink.findFirst({
    where: { externalUserId: user.id, leagueAccountId, status: "LINKED" },
  });
  if (existingSame) {
    return { ok: true as const, body: matchLinked(user.id, [registration.category]) };
  }

  const conflict = await prisma.leagueAccountLink.findFirst({
    where: {
      status: "LINKED",
      OR: [{ externalUserId: user.id }, { leagueAccountId }],
    },
  });
  if (conflict) return { ok: true as const, body: matchMiss() };

  try {
    await prisma.$transaction(async (tx) => {
      await tx.leagueAccountLink.create({
        data: {
          externalUserId: user.id,
          leagueAccountId,
          editionId,
          status: "LINKED",
          linkedAt: new Date(),
        },
      });
      await upsertLeagueRecipient(
        {
          externalUserId: user.id,
          editionId,
          category: registration.category,
          registrationId: registration.id,
          reason: "ACCOUNT_LINKED",
          sourceVersion: recipient.sourceVersion,
          importedAt: recipient.importedAt,
          linkedAt: new Date(),
          unackedAt: null,
          revokedAt: null,
        },
        tx,
      );
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { ok: true as const, body: matchMiss() };
    }
    throw error;
  }

  return { ok: true as const, body: matchLinked(user.id, [registration.category]) };
}

export async function leagueLinkStatus(input: { leagueAccountId: string | null; editionId: string | null }) {
  if (!input.leagueAccountId || !isRfc4122Uuid(input.leagueAccountId)) {
    return { ok: false as const, status: 400, code: "INVALID_PAYLOAD" as const };
  }
  try {
    const allowed = await consumeRateLimitStrict(
      `s2s:lega:status:account:${input.leagueAccountId}`,
      LCS_LEAGUE_MATCH_PER_ACCOUNT_PER_HOUR,
      60 * 60 * 1000,
    );
    if (!allowed) return { ok: false as const, status: 429, code: "RATE_LIMITED" as const, retryAfter: 3600 };
  } catch {
    return { ok: false as const, status: 503, code: "LEAGUE_S2S_UNAVAILABLE" as const };
  }

  const link = await prisma.leagueAccountLink.findFirst({
    where: {
      leagueAccountId: input.leagueAccountId,
      status: "LINKED",
      ...(input.editionId ? { OR: [{ editionId: input.editionId }, { editionId: null }] } : {}),
    },
  });
  if (!link) return { ok: true as const, body: { linked: false, externalUserId: null, roles: [] as string[] } };

  const registrations = await prisma.registration.findMany({
    where: {
      playerProfile: { userId: link.externalUserId },
      status: "APPROVED",
      ...(input.editionId ? { editionId: input.editionId } : {}),
    },
    select: { category: true },
  });
  const roles = [...new Set(registrations.map((row) => row.category))];
  return {
    ok: true as const,
    body: { linked: true, externalUserId: link.externalUserId, roles },
  };
}
