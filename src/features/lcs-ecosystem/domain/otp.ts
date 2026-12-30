import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

export const LEAGUE_OTP_DIGITS = 6;
export const LEAGUE_OTP_TTL_SECONDS = 600;
export const LEAGUE_OTP_MAX_ATTEMPTS = 5;
export const LEAGUE_OTP_RESEND_SECONDS = 60;

export function createLeagueOtpCode() {
  return randomInt(0, 1_000_000).toString().padStart(LEAGUE_OTP_DIGITS, "0");
}

export function normalizeLeagueOtpCode(raw: string) {
  const compact = raw.trim().replace(/[\s-]/g, "");
  return new RegExp(`^\\d{${LEAGUE_OTP_DIGITS}}$`).test(compact) ? compact : null;
}

export function dummyOtpChallenge() {
  return `clxchal${randomBytes(8).toString("hex")}`;
}

export function hashLeagueOtpCode(input: { pepper: string; challengeId: string; code: string }) {
  return createHmac("sha256", input.pepper)
    .update(`league-link-otp:${input.challengeId}:${input.code}`)
    .digest("hex");
}

export function hashLeonessaOtpCode(input: { pepper: string; challengeId: string; code: string }) {
  return createHmac("sha256", input.pepper)
    .update(`leonessa-link-otp:${input.challengeId}:${input.code}`)
    .digest("hex");
}

export function leagueOtpHashesMatch(left: string, right: string) {
  const a = Buffer.from(left, "hex");
  const b = Buffer.from(right, "hex");
  if (a.length === 0 || a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function leagueOtpResendDelayMs(createdAt: Date, now = new Date(), cooldownSeconds = LEAGUE_OTP_RESEND_SECONDS) {
  return Math.max(0, createdAt.getTime() + cooldownSeconds * 1000 - now.getTime());
}

export type LeagueOtpJudgement = "invalid" | "expired" | "locked" | "mismatch" | "consumed" | "ok";

export function judgeLeagueOtp(input: {
  record: {
    expiresAt: Date;
    attempts: number;
    maxAttempts: number;
    consumedAt: Date | null;
    invalidatedAt: Date | null;
  } | null;
  matches: boolean;
  now?: Date;
}): LeagueOtpJudgement {
  const now = input.now ?? new Date();
  if (!input.record) return "invalid";
  if (input.record.invalidatedAt) return "invalid";
  if (input.record.consumedAt) return "consumed";
  if (input.record.expiresAt.getTime() <= now.getTime()) return "expired";
  if (input.record.attempts >= input.record.maxAttempts) return "locked";
  if (!input.matches) {
    return input.record.attempts + 1 >= input.record.maxAttempts ? "locked" : "mismatch";
  }
  return "ok";
}
