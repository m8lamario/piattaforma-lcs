import { after } from "next/server";
import { Prisma } from "@generated/client";
import { prisma } from "@/shared/lib/prisma";
import { consumeRateLimitStrict } from "@/shared/lib/request-guard";
import { dispatchOutboundEmail } from "@/features/emails/data/dispatch";
import { logger } from "@/shared/lib/logger";
import { normalizeAccountEmail } from "@/features/auth/domain/verify";
import {
  LCS_LEONESSA_OTP_COOLDOWN_MS,
  LCS_LEONESSA_OTP_REQUEST_PER_15MIN,
  LCS_LEONESSA_OTP_REQUEST_PER_24H,
  LCS_LEONESSA_OTP_VERIFY_PER_15MIN,
  lcsLeonessaOtpPepper,
} from "../config";
import {
  createLeagueOtpCode,
  dummyOtpChallenge,
  hashLeonessaOtpCode,
  judgeLeagueOtp,
  LEAGUE_OTP_MAX_ATTEMPTS,
  LEAGUE_OTP_TTL_SECONDS,
  leagueOtpHashesMatch,
  normalizeLeagueOtpCode,
} from "../domain/otp";
import { otpInvalidCode, verifyConflictCode } from "../domain/linkConflict";
import { isRfc4122Uuid } from "../domain/uuid";
import { hashEmailForLimit } from "./accountLink";
import {
  linkedConflict,
  listLeonessaRegistrations,
  loadLeonessaEligibleUser,
} from "./leonessaLink";

function dummyHash(pepper: string, challengeId: string) {
  return hashLeonessaOtpCode({ pepper: pepper || "missing-pepper", challengeId, code: "000000" });
}

function genericBody(challengeId: string) {
  return {
    challengeId,
    expiresInSeconds: LEAGUE_OTP_TTL_SECONDS,
    resendAfterSeconds: 60,
  };
}

async function scheduleOtpEmail(work: () => Promise<unknown>) {
  try {
    after(() => {
      void work();
    });
  } catch {
    await work();
  }
}

async function rateOk(key: string, limit: number, windowMs: number, retryAfter: number) {
  try {
    const allowed = await consumeRateLimitStrict(key, limit, windowMs);
    if (!allowed) return { ok: false as const, status: 429, code: "RATE_LIMITED" as const, retryAfter };
    return { ok: true as const };
  } catch {
    return { ok: false as const, status: 503, code: "LEONESSA_S2S_UNAVAILABLE" as const };
  }
}

export async function requestLeonessaOtp(body: unknown) {
  if (!body || typeof body !== "object") {
    return { ok: false as const, status: 400, code: "INVALID_PAYLOAD" as const };
  }
  const row = body as Record<string, unknown>;
  const leonessaUserId = typeof row.leonessaUserId === "string" ? row.leonessaUserId : "";
  const emailRaw = typeof row.email === "string" ? row.email : "";
  if (!isRfc4122Uuid(leonessaUserId) || !emailRaw.trim()) {
    return { ok: false as const, status: 400, code: "INVALID_PAYLOAD" as const };
  }
  const email = normalizeAccountEmail(emailRaw);
  const emailHash = hashEmailForLimit(email);

  const pepper = lcsLeonessaOtpPepper();
  if (!pepper) {
    logger.warn("lcs_ecosystem.leonessa_otp_pepper_missing");
    return { ok: false as const, status: 503, code: "OTP_UNAVAILABLE" as const };
  }

  const account15 = await rateOk(
    `s2s:leonessa:otp-req:account:${leonessaUserId}`,
    LCS_LEONESSA_OTP_REQUEST_PER_15MIN,
    15 * 60 * 1000,
    900,
  );
  if (!account15.ok) return account15;
  const email15 = await rateOk(
    `s2s:leonessa:otp-req:email:${emailHash}`,
    LCS_LEONESSA_OTP_REQUEST_PER_15MIN,
    15 * 60 * 1000,
    900,
  );
  if (!email15.ok) return email15;
  const accountDay = await rateOk(
    `s2s:leonessa:otp-req-day:account:${leonessaUserId}`,
    LCS_LEONESSA_OTP_REQUEST_PER_24H,
    24 * 60 * 60 * 1000,
    86400,
  );
  if (!accountDay.ok) return accountDay;
  const emailDay = await rateOk(
    `s2s:leonessa:otp-req-day:email:${emailHash}`,
    LCS_LEONESSA_OTP_REQUEST_PER_24H,
    24 * 60 * 60 * 1000,
    86400,
  );
  if (!emailDay.ok) return emailDay;

  try {
    const cooldownOk = await consumeRateLimitStrict(
      `s2s:leonessa:otp-cd:${leonessaUserId}:${emailHash}`,
      1,
      LCS_LEONESSA_OTP_COOLDOWN_MS,
    );
    if (!cooldownOk) {
      return { ok: true as const, body: genericBody(dummyOtpChallenge()) };
    }
  } catch {
    return { ok: false as const, status: 503, code: "LEONESSA_S2S_UNAVAILABLE" as const };
  }

  const generic = async (challengeId: string) => {
    dummyHash(pepper, challengeId);
    return { ok: true as const, body: genericBody(challengeId) };
  };

  const user = await loadLeonessaEligibleUser(email);
  if (!user) return generic(dummyOtpChallenge());

  const conflict = await prisma.leonessaAccountLink.findFirst({
    where: {
      status: "LINKED",
      OR: [{ externalUserId: user.id }, { leonessaUserId }],
    },
  });
  if (conflict) {
    const same = conflict.externalUserId === user.id && conflict.leonessaUserId === leonessaUserId;
    if (!same) return generic(dummyOtpChallenge());
  }

  await prisma.leonessaLinkOtp.updateMany({
    where: {
      leonessaUserId,
      externalUserId: user.id,
      consumedAt: null,
      invalidatedAt: null,
    },
    data: { invalidatedAt: new Date() },
  });

  const challengeId = dummyOtpChallenge();
  const code = createLeagueOtpCode();
  const codeHash = hashLeonessaOtpCode({ pepper, challengeId, code });
  await prisma.leonessaLinkOtp.create({
    data: {
      challengeId,
      externalUserId: user.id,
      leonessaUserId,
      codeHash,
      expiresAt: new Date(Date.now() + LEAGUE_OTP_TTL_SECONDS * 1000),
      maxAttempts: LEAGUE_OTP_MAX_ATTEMPTS,
    },
  });

  await scheduleOtpEmail(() =>
    dispatchOutboundEmail({
      idempotencyKey: `leonessa-otp:${challengeId}`,
      purpose: "LEONESSA_LINK_OTP",
      templateKey: "LEONESSA_LINK_OTP",
      to: user.email,
      userId: user.id,
      variables: { codice: code, scadenza: "10 minuti" },
      sourceEntityType: "LeonessaLinkOtp",
      sourceEntityId: challengeId,
    }).catch(() => undefined),
  );

  return generic(challengeId);
}

export async function verifyLeonessaOtp(body: unknown) {
  if (!body || typeof body !== "object") {
    return { ok: false as const, status: 400, code: "INVALID_PAYLOAD" as const };
  }
  const row = body as Record<string, unknown>;
  const challengeId = typeof row.challengeId === "string" ? row.challengeId : "";
  const leonessaUserId = typeof row.leonessaUserId === "string" ? row.leonessaUserId : "";
  const code = typeof row.code === "string" ? normalizeLeagueOtpCode(row.code) : null;
  if (!challengeId || !isRfc4122Uuid(leonessaUserId) || !code) {
    return { ok: false as const, status: 400, code: "INVALID_PAYLOAD" as const };
  }

  const accountLimit = await rateOk(
    `s2s:leonessa:otp-ver:account:${leonessaUserId}`,
    LCS_LEONESSA_OTP_VERIFY_PER_15MIN,
    15 * 60 * 1000,
    900,
  );
  if (!accountLimit.ok) return accountLimit;
  const challengeLimit = await rateOk(
    `s2s:leonessa:otp-ver:chal:${challengeId}`,
    LCS_LEONESSA_OTP_VERIFY_PER_15MIN,
    15 * 60 * 1000,
    900,
  );
  if (!challengeLimit.ok) return challengeLimit;

  const pepper = lcsLeonessaOtpPepper();
  if (!pepper) {
    logger.warn("lcs_ecosystem.leonessa_otp_pepper_missing");
    return { ok: false as const, status: 503, code: "OTP_UNAVAILABLE" as const };
  }

  const record = await prisma.leonessaLinkOtp.findUnique({ where: { challengeId } });
  const expected = record ? hashLeonessaOtpCode({ pepper, challengeId, code }) : "";
  const matches = Boolean(record && leagueOtpHashesMatch(record.codeHash, expected));
  const judgement = judgeLeagueOtp({ record, matches });
  if (judgement !== "ok") {
    if (record && (judgement === "mismatch" || judgement === "locked")) {
      await prisma.leonessaLinkOtp.update({
        where: { id: record.id },
        data: { attempts: { increment: 1 } },
      });
    }
    return { ok: false as const, status: 400, code: otpInvalidCode() };
  }
  if (!record) return { ok: false as const, status: 400, code: otpInvalidCode() };
  if (record.leonessaUserId !== leonessaUserId) {
    return { ok: false as const, status: 400, code: otpInvalidCode() };
  }

  const user = await prisma.user.findUnique({
    where: { id: record.externalUserId },
    select: { id: true, email: true, emailVerified: true, lifecycleStatus: true },
  });
  const eligible = user && (await loadLeonessaEligibleUser(user.email));
  if (!eligible || eligible.id !== record.externalUserId) {
    return { ok: false as const, status: 400, code: otpInvalidCode() };
  }

  const existingSame = await prisma.leonessaAccountLink.findFirst({
    where: {
      externalUserId: record.externalUserId,
      leonessaUserId,
      status: "LINKED",
    },
  });
  if (existingSame) {
    await prisma.leonessaLinkOtp.update({ where: { id: record.id }, data: { consumedAt: new Date() } });
    const registrations = await listLeonessaRegistrations({
      userId: record.externalUserId,
      approvedOnly: true,
    });
    return {
      ok: true as const,
      body: { result: "linked" as const, externalUserId: record.externalUserId, registrations },
    };
  }

  const conflict = await linkedConflict({ leonessaUserId, externalUserId: record.externalUserId });
  if (conflict) {
    return { ok: false as const, status: 409, code: verifyConflictCode() };
  }

  try {
    const consumed = await prisma.$transaction(async (tx) => {
      const result = await tx.leonessaLinkOtp.updateMany({
        where: { id: record.id, consumedAt: null, invalidatedAt: null },
        data: { consumedAt: new Date() },
      });
      if (result.count === 0) return false;
      await tx.leonessaAccountLink.create({
        data: {
          externalUserId: record.externalUserId,
          leonessaUserId,
          status: "LINKED",
          linkedAt: new Date(),
        },
      });
      return true;
    });
    if (!consumed) {
      return { ok: false as const, status: 400, code: otpInvalidCode() };
    }
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { ok: false as const, status: 409, code: verifyConflictCode() };
    }
    throw error;
  }

  const registrations = await listLeonessaRegistrations({
    userId: record.externalUserId,
    approvedOnly: true,
  });
  return {
    ok: true as const,
    body: { result: "linked" as const, externalUserId: record.externalUserId, registrations },
  };
}
