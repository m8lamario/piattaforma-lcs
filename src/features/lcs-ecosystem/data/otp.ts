import { randomBytes } from "node:crypto";
import { Prisma } from "@generated/client";
import { prisma } from "@/shared/lib/prisma";
import { consumeRateLimitStrict } from "@/shared/lib/request-guard";
import { dispatchOutboundEmail } from "@/features/emails/data/dispatch";
import { logger } from "@/shared/lib/logger";
import {
  LCS_LEAGUE_OTP_REQUEST_PER_15MIN,
  LCS_LEAGUE_OTP_VERIFY_PER_15MIN,
  lcsLeagueOtpPepper,
} from "../config";
import {
  createLeagueOtpCode,
  hashLeagueOtpCode,
  judgeLeagueOtp,
  LEAGUE_OTP_MAX_ATTEMPTS,
  LEAGUE_OTP_TTL_SECONDS,
  leagueOtpHashesMatch,
  leagueOtpResendDelayMs,
  normalizeLeagueOtpCode,
} from "../domain/otp";
import { otpInvalidCode, verifyConflictCode } from "../domain/linkConflict";
import { isRfc4122Uuid } from "../domain/uuid";
import { findLeagueRecipient, upsertLeagueRecipient } from "./recipients";

function dummyChallenge() {
  return `clxchal${randomBytes(8).toString("hex")}`;
}

function dummyHash(pepper: string, challengeId: string) {
  return hashLeagueOtpCode({ pepper: pepper || "missing-pepper", challengeId, code: "000000" });
}

async function rateOk(key: string, limit: number) {
  try {
    const allowed = await consumeRateLimitStrict(key, limit, 15 * 60 * 1000);
    if (!allowed) return { ok: false as const, status: 429, code: "RATE_LIMITED" as const, retryAfter: 900 };
    return { ok: true as const };
  } catch {
    return { ok: false as const, status: 503, code: "LEAGUE_S2S_UNAVAILABLE" as const };
  }
}

export async function requestLeagueOtp(body: unknown) {
  if (!body || typeof body !== "object") {
    return { ok: false as const, status: 400, code: "INVALID_PAYLOAD" as const };
  }
  const row = body as Record<string, unknown>;
  const leagueAccountId = typeof row.leagueAccountId === "string" ? row.leagueAccountId : "";
  const registrationId = typeof row.registrationId === "string" ? row.registrationId : "";
  const editionId = typeof row.editionId === "string" ? row.editionId : "";
  if (!isRfc4122Uuid(leagueAccountId) || !registrationId || !editionId) {
    return { ok: false as const, status: 400, code: "INVALID_PAYLOAD" as const };
  }

  const accountLimit = await rateOk(`s2s:lega:otp-req:account:${leagueAccountId}`, LCS_LEAGUE_OTP_REQUEST_PER_15MIN);
  if (!accountLimit.ok) return accountLimit;
  const registrationLimit = await rateOk(
    `s2s:lega:otp-req:reg:${registrationId}`,
    LCS_LEAGUE_OTP_REQUEST_PER_15MIN,
  );
  if (!registrationLimit.ok) return registrationLimit;

  const pepper = lcsLeagueOtpPepper();
  const generic = async (challengeId: string) => {
    if (pepper) dummyHash(pepper, challengeId);
    return {
      ok: true as const,
      body: { accepted: true, challengeId, expiresInSeconds: LEAGUE_OTP_TTL_SECONDS },
    };
  };

  if (!pepper) {
    logger.warn("lcs_ecosystem.otp_pepper_missing");
    return generic(dummyChallenge());
  }

  const registration = await prisma.registration.findFirst({
    where: { id: registrationId, editionId },
    select: {
      id: true,
      category: true,
      status: true,
      playerProfile: {
        select: {
          userId: true,
          user: { select: { email: true, emailVerified: true, lifecycleStatus: true } },
        },
      },
    },
  });
  const user = registration?.playerProfile.user;
  const eligible =
    registration &&
    registration.status === "APPROVED" &&
    user &&
    user.lifecycleStatus === "ACTIVE" &&
    user.emailVerified != null;

  if (!eligible || !registration || !user) {
    return generic(dummyChallenge());
  }

  const recipient = await findLeagueRecipient({
    externalUserId: registration.playerProfile.userId,
    editionId,
    category: registration.category,
  });
  if (!recipient || !recipient.importedAt || recipient.revokedAt) {
    return generic(dummyChallenge());
  }

  const conflict = await prisma.leagueAccountLink.findFirst({
    where: {
      status: "LINKED",
      OR: [{ externalUserId: registration.playerProfile.userId }, { leagueAccountId }],
    },
  });
  if (conflict) {
    const same =
      conflict.externalUserId === registration.playerProfile.userId && conflict.leagueAccountId === leagueAccountId;
    if (!same) return generic(dummyChallenge());
  }

  const recent = await prisma.leagueLinkOtp.findFirst({
    where: { leagueAccountId, registrationId, invalidatedAt: null, consumedAt: null },
    orderBy: { createdAt: "desc" },
  });
  if (recent) {
    const wait = leagueOtpResendDelayMs(recent.createdAt);
    if (wait > 0) {
      return generic(recent.challengeId);
    }
    await prisma.leagueLinkOtp.update({ where: { id: recent.id }, data: { invalidatedAt: new Date() } });
  }

  const challengeId = dummyChallenge();
  const code = createLeagueOtpCode();
  const codeHash = hashLeagueOtpCode({ pepper, challengeId, code });
  await prisma.leagueLinkOtp.create({
    data: {
      challengeId,
      externalUserId: registration.playerProfile.userId,
      registrationId,
      leagueAccountId,
      codeHash,
      expiresAt: new Date(Date.now() + LEAGUE_OTP_TTL_SECONDS * 1000),
      maxAttempts: LEAGUE_OTP_MAX_ATTEMPTS,
    },
  });

  await dispatchOutboundEmail({
    idempotencyKey: `league-otp:${challengeId}`,
    purpose: "LEAGUE_LINK_OTP",
    templateKey: "LEAGUE_LINK_OTP",
    to: user.email,
    userId: registration.playerProfile.userId,
    variables: { codice: code, scadenza: "10 minuti" },
    sourceEntityType: "LeagueLinkOtp",
    sourceEntityId: challengeId,
  }).catch(() => undefined);

  return generic(challengeId);
}

export async function verifyLeagueOtp(body: unknown) {
  if (!body || typeof body !== "object") {
    return { ok: false as const, status: 400, code: "INVALID_PAYLOAD" as const };
  }
  const row = body as Record<string, unknown>;
  const challengeId = typeof row.challengeId === "string" ? row.challengeId : "";
  const leagueAccountId = typeof row.leagueAccountId === "string" ? row.leagueAccountId : "";
  const code = typeof row.code === "string" ? normalizeLeagueOtpCode(row.code) : null;
  if (!challengeId || !isRfc4122Uuid(leagueAccountId) || !code) {
    return { ok: false as const, status: 400, code: "INVALID_PAYLOAD" as const };
  }

  const accountLimit = await rateOk(`s2s:lega:otp-ver:account:${leagueAccountId}`, LCS_LEAGUE_OTP_VERIFY_PER_15MIN);
  if (!accountLimit.ok) return accountLimit;
  const challengeLimit = await rateOk(`s2s:lega:otp-ver:chal:${challengeId}`, LCS_LEAGUE_OTP_VERIFY_PER_15MIN);
  if (!challengeLimit.ok) return challengeLimit;

  const pepper = lcsLeagueOtpPepper();
  const record = await prisma.leagueLinkOtp.findUnique({ where: { challengeId } });
  const expected = record && pepper ? hashLeagueOtpCode({ pepper, challengeId, code }) : "";
  const matches = Boolean(record && pepper && leagueOtpHashesMatch(record.codeHash, expected));
  const judgement = judgeLeagueOtp({ record, matches });
  if (judgement !== "ok") {
    if (record && (judgement === "mismatch" || judgement === "locked")) {
      await prisma.leagueLinkOtp.update({
        where: { id: record.id },
        data: { attempts: { increment: 1 } },
      });
    }
    return { ok: false as const, status: 401, code: otpInvalidCode() };
  }
  if (!record) return { ok: false as const, status: 401, code: otpInvalidCode() };

  const registration = await prisma.registration.findUnique({
    where: { id: record.registrationId },
    select: {
      id: true,
      editionId: true,
      category: true,
      status: true,
      playerProfile: { select: { userId: true, user: { select: { lifecycleStatus: true } } } },
    },
  });
  if (
    !registration ||
    registration.status !== "APPROVED" ||
    registration.playerProfile.user.lifecycleStatus !== "ACTIVE" ||
    record.leagueAccountId !== leagueAccountId
  ) {
    return { ok: false as const, status: 401, code: otpInvalidCode() };
  }

  const recipient = await findLeagueRecipient({
    externalUserId: record.externalUserId,
    editionId: registration.editionId,
    category: registration.category,
  });
  if (!recipient || !recipient.importedAt || recipient.revokedAt) {
    return { ok: false as const, status: 401, code: otpInvalidCode() };
  }

  const existingSame = await prisma.leagueAccountLink.findFirst({
    where: {
      externalUserId: record.externalUserId,
      leagueAccountId,
      status: "LINKED",
    },
  });
  if (existingSame) {
    await prisma.leagueLinkOtp.update({ where: { id: record.id }, data: { consumedAt: new Date() } });
    return {
      ok: true as const,
      body: { linked: true, externalUserId: record.externalUserId, roles: [registration.category] },
    };
  }

  const conflict = await prisma.leagueAccountLink.findFirst({
    where: {
      status: "LINKED",
      OR: [{ externalUserId: record.externalUserId }, { leagueAccountId }],
    },
  });
  if (conflict) {
    return { ok: false as const, status: 409, code: verifyConflictCode() };
  }

  try {
    await prisma.$transaction(async (tx) => {
      await tx.leagueLinkOtp.update({
        where: { id: record.id, consumedAt: null, invalidatedAt: null },
        data: { consumedAt: new Date() },
      });
      await tx.leagueAccountLink.create({
        data: {
          externalUserId: record.externalUserId,
          leagueAccountId,
          editionId: registration.editionId,
          status: "LINKED",
          linkedAt: new Date(),
        },
      });
      await upsertLeagueRecipient(
        {
          externalUserId: record.externalUserId,
          editionId: registration.editionId,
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
      return { ok: false as const, status: 409, code: verifyConflictCode() };
    }
    throw error;
  }

  return {
    ok: true as const,
    body: { linked: true, externalUserId: record.externalUserId, roles: [registration.category] },
  };
}
