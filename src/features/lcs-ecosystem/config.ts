import { timingSafeEqualString } from "@/features/lcs-pass/domain/timing";
import { logger } from "@/shared/lib/logger";

function flagEnabled(value: string | undefined) {
  return value === "true" || value === "1";
}

function envSecret(name: string) {
  return process.env[name]?.trim() || "";
}

function leagueAndPassHmacSecrets(): string[] {
  return [
    envSecret("LCS_LEAGUE_INBOUND_HMAC_SECRET"),
    envSecret("LCS_LEAGUE_INBOUND_HMAC_SECRET_PREVIOUS"),
    envSecret("LCS_LEAGUE_OUTBOUND_HMAC_SECRET"),
    envSecret("LCS_PASS_HMAC_SECRET"),
    envSecret("LCS_PASS_INBOUND_HMAC_SECRET"),
    envSecret("LCS_PASS_INBOUND_HMAC_SECRET_PREVIOUS"),
  ].filter(Boolean);
}

/** Fail-closed: se coincide con un segreto Lega o lcs-pass, logga senza valore e tratta come non configurato. */
export function leonessaSecretIfDistinct(secret: string, label: string): string {
  const trimmed = secret.trim();
  if (!trimmed) return "";
  const foreign = leagueAndPassHmacSecrets();
  let overlap = false;
  for (const other of foreign) {
    if (timingSafeEqualString(trimmed, other)) overlap = true;
  }
  if (overlap) {
    logger.error("lcs_ecosystem.leonessa_secret_not_distinct", { label });
    return "";
  }
  return trimmed;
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

export function lcsLeonessaAccountLinkEnabled() {
  return flagEnabled(process.env.LCS_LEONESSA_ACCOUNT_LINK_ENABLED);
}

export function lcsLeonessaEventsEnabled() {
  return flagEnabled(process.env.LCS_LEONESSA_EVENTS_ENABLED);
}

export function lcsLeonessaBaseUrl() {
  return (process.env.LCS_LEONESSA_BASE_URL ?? "").replace(/\/$/, "");
}

export function lcsLeonessaOutboundServiceId() {
  return process.env.LCS_LEONESSA_OUTBOUND_SERVICE_ID?.trim() || "piattaforma-lcs";
}

export function lcsLeonessaOutboundHmacSecret() {
  return leonessaSecretIfDistinct(envSecret("LCS_LEONESSA_OUTBOUND_HMAC_SECRET"), "outbound");
}

export function lcsLeonessaInboundServiceId() {
  return process.env.LCS_LEONESSA_INBOUND_SERVICE_ID?.trim() || "leonessa-app";
}

export function lcsLeonessaInboundSecrets(): string[] {
  const current = leonessaSecretIfDistinct(envSecret("LCS_LEONESSA_INBOUND_HMAC_SECRET"), "inbound");
  const previous = leonessaSecretIfDistinct(
    envSecret("LCS_LEONESSA_INBOUND_HMAC_SECRET_PREVIOUS"),
    "inbound_previous",
  );
  return [current, previous].filter(Boolean);
}

export function lcsLeonessaOtpPepper() {
  const pepper = envSecret("LCS_LEONESSA_OTP_PEPPER");
  if (!pepper) return "";
  const foreign = [
    envSecret("LCS_LEAGUE_OTP_PEPPER"),
    ...leagueAndPassHmacSecrets(),
    envSecret("LCS_LEONESSA_INBOUND_HMAC_SECRET"),
    envSecret("LCS_LEONESSA_INBOUND_HMAC_SECRET_PREVIOUS"),
    envSecret("LCS_LEONESSA_OUTBOUND_HMAC_SECRET"),
  ].filter(Boolean);
  let overlap = false;
  for (const other of foreign) {
    if (timingSafeEqualString(pepper, other)) overlap = true;
  }
  if (overlap) {
    logger.error("lcs_ecosystem.leonessa_otp_pepper_not_distinct");
    return "";
  }
  return pepper;
}

export function lcsLeonessaOutboundConfigured() {
  return Boolean(lcsLeonessaBaseUrl() && lcsLeonessaOutboundHmacSecret());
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

export const LCS_LEONESSA_INBOUND_RATE_PER_MIN = 60;
export const LCS_LEONESSA_MATCH_PER_ACCOUNT_PER_HOUR = 10;
export const LCS_LEONESSA_MATCH_EMAIL_HASH_PER_HOUR = 10;
export const LCS_LEONESSA_OTP_REQUEST_PER_15MIN = 5;
export const LCS_LEONESSA_OTP_REQUEST_PER_24H = 10;
export const LCS_LEONESSA_OTP_VERIFY_PER_15MIN = 10;
export const LCS_LEONESSA_OTP_COOLDOWN_MS = 60_000;
export const LCS_LEONESSA_STATUS_PER_MIN = 60;
export const LCS_LEONESSA_CLIENT_TIMEOUT_MS = 10_000;
export const LCS_LEONESSA_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
export const LCS_LEONESSA_EVENTS_PATH = "/api/integrations/piattaforma-lcs/webhooks";
export const LCS_LEONESSA_AFTER_BUDGET_MS = 15_000;
export const LCS_LEONESSA_LEASE_MS = LCS_LEONESSA_CLIENT_TIMEOUT_MS + 15_000;
