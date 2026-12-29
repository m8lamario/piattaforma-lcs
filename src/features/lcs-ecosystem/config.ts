function flagEnabled(value: string | undefined) {
  return value === "true" || value === "1";
}

export function lcsLeagueS2sReadEnabled() {
  return flagEnabled(process.env.LCS_LEAGUE_S2S_READ_ENABLED);
}

export function lcsLeagueS2sWriteEnabled() {
  return flagEnabled(process.env.LCS_LEAGUE_S2S_WRITE_ENABLED);
}

export function lcsLeagueEventsEnabled() {
  return flagEnabled(process.env.LCS_LEAGUE_EVENTS_ENABLED);
}

export function lcsEcosystemRetryEnabled() {
  return flagEnabled(process.env.LCS_ECOSYSTEM_RETRY_ENABLED);
}

export function lcsPublicProfileConsentEnabled() {
  return flagEnabled(process.env.LCS_PUBLIC_PROFILE_CONSENT_ENABLED);
}

export function lcsLeagueBaseUrl() {
  return (process.env.LCS_LEAGUE_BASE_URL ?? "").replace(/\/$/, "");
}

export function lcsLeagueOutboundServiceId() {
  return process.env.LCS_LEAGUE_OUTBOUND_SERVICE_ID?.trim() || "piattaforma-lcs";
}

export function lcsLeagueOutboundHmacSecret() {
  return process.env.LCS_LEAGUE_OUTBOUND_HMAC_SECRET?.trim() || "";
}

export function lcsLeagueInboundServiceId() {
  return process.env.LCS_LEAGUE_INBOUND_SERVICE_ID?.trim() || "lega-calcio-studenti";
}

export function lcsLeagueInboundSecrets(): string[] {
  const current = process.env.LCS_LEAGUE_INBOUND_HMAC_SECRET?.trim();
  const previous = process.env.LCS_LEAGUE_INBOUND_HMAC_SECRET_PREVIOUS?.trim();
  return [current, previous].filter((value): value is string => Boolean(value));
}

export function lcsLeagueOtpPepper() {
  return process.env.LCS_LEAGUE_OTP_PEPPER?.trim() || "";
}

export function lcsLeagueOutboundConfigured() {
  return Boolean(lcsLeagueBaseUrl() && lcsLeagueOutboundHmacSecret());
}

export const LCS_LEAGUE_INBOUND_RATE_PER_MIN = 60;
export const LCS_LEAGUE_MATCH_PER_ACCOUNT_PER_HOUR = 10;
export const LCS_LEAGUE_MATCH_EMAIL_HASH_PER_HOUR = 10;
export const LCS_LEAGUE_OTP_REQUEST_PER_15MIN = 5;
export const LCS_LEAGUE_OTP_VERIFY_PER_15MIN = 10;
export const LCS_LEAGUE_PAGE_DEFAULT = 20;
export const LCS_LEAGUE_PAGE_MAX = 100;
export const LCS_LEAGUE_ROSTER_BUDGET_MS = 4_000;
export const LCS_LEAGUE_CLIENT_TIMEOUT_MS = 10_000;
export const LCS_LEAGUE_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
export const LCS_LEAGUE_EVENTS_PATH = "/api/v1/ecosystem/events";
export const LCS_LEAGUE_AFTER_BUDGET_MS = 15_000;
export const LCS_LEAGUE_LEASE_MS = LCS_LEAGUE_CLIENT_TIMEOUT_MS + 15_000;
