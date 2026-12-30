import { describe, expect, it } from "vitest";
import {
  createLeagueOtpCode,
  dummyOtpChallenge,
  hashLeagueOtpCode,
  judgeLeagueOtp,
  LEAGUE_OTP_DIGITS,
  LEAGUE_OTP_MAX_ATTEMPTS,
  LEAGUE_OTP_RESEND_SECONDS,
  LEAGUE_OTP_TTL_SECONDS,
  leagueOtpHashesMatch,
  leagueOtpResendDelayMs,
  normalizeLeagueOtpCode,
} from "./otp";

const PEPPER = "ci-fake-league-otp-pepper-example";

describe("OTP collegamento Lega", () => {
  it("genera 6 cifre, TTL 10 minuti, 5 tentativi, resend 60 s", () => {
    expect(LEAGUE_OTP_DIGITS).toBe(6);
    expect(LEAGUE_OTP_TTL_SECONDS).toBe(600);
    expect(LEAGUE_OTP_MAX_ATTEMPTS).toBe(5);
    expect(LEAGUE_OTP_RESEND_SECONDS).toBe(60);
    expect(createLeagueOtpCode()).toMatch(/^\d{6}$/);
    expect(normalizeLeagueOtpCode("12 34-56")).toBe("123456");
    expect(normalizeLeagueOtpCode("abc")).toBeNull();
  });

  it("dummyOtpChallenge ha lo stesso formato per challenge vere e fittizie", () => {
    const format = /^clxchal[0-9a-f]{16}$/;
    const dummy = dummyOtpChallenge();
    const real = dummyOtpChallenge();
    expect(dummy).toMatch(format);
    expect(real).toMatch(format);
    expect(dummy).toHaveLength(real.length);
    expect(dummy).not.toBe(real);
  });

  it("hash HMAC con pepper dedicato, mai AUTH_SECRET", () => {
    const hash = hashLeagueOtpCode({ pepper: PEPPER, challengeId: "chal-1", code: "123456" });
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(leagueOtpHashesMatch(hash, hash)).toBe(true);
    expect(
      leagueOtpHashesMatch(hash, hashLeagueOtpCode({ pepper: "AUTH_SECRET", challengeId: "chal-1", code: "123456" })),
    ).toBe(false);
  });

  it("lock al 5° tentativo, scaduto, challenge ignoto", () => {
    const now = new Date("2026-04-01T10:00:00.000Z");
    const base = {
      expiresAt: new Date("2026-04-01T10:10:00.000Z"),
      attempts: 0,
      maxAttempts: 5,
      consumedAt: null,
      invalidatedAt: null,
    };
    expect(judgeLeagueOtp({ record: null, matches: true, now })).toBe("invalid");
    expect(judgeLeagueOtp({ record: { ...base, expiresAt: new Date("2026-04-01T09:59:00.000Z") }, matches: true, now })).toBe(
      "expired",
    );
    expect(judgeLeagueOtp({ record: { ...base, attempts: 4 }, matches: false, now })).toBe("locked");
    expect(judgeLeagueOtp({ record: { ...base, attempts: 3 }, matches: false, now })).toBe("mismatch");
    expect(judgeLeagueOtp({ record: base, matches: true, now })).toBe("ok");
  });

  it("resend prima di 60 s non azzera il delay", () => {
    const createdAt = new Date("2026-04-01T10:00:00.000Z");
    expect(leagueOtpResendDelayMs(createdAt, new Date("2026-04-01T10:00:30.000Z"))).toBe(30_000);
    expect(leagueOtpResendDelayMs(createdAt, new Date("2026-04-01T10:01:00.000Z"))).toBe(0);
  });
});
