function flagEnabled(value: string | undefined) {
  return value === "true" || value === "1";
}

export function lcsPassSyncEnabled() {
  return flagEnabled(process.env.LCS_PASS_SYNC_ENABLED);
}

export function lcsPassS2sReadEnabled() {
  return flagEnabled(process.env.LCS_PASS_S2S_READ_ENABLED);
}

export function lcsPassOnDemandEnabled() {
  return flagEnabled(process.env.LCS_PASS_ON_DEMAND_ENABLED);
}

export function lcsPassBaseUrl() {
  return (process.env.LCS_PASS_BASE_URL ?? "").replace(/\/$/, "");
}

export function lcsPassServiceId() {
  return process.env.LCS_PASS_SERVICE_ID?.trim() || "piattaforma-lcs";
}

export function lcsPassHmacSecret() {
  return process.env.LCS_PASS_HMAC_SECRET?.trim() || "";
}

export function lcsPassInboundServiceId() {
  return process.env.LCS_PASS_INBOUND_SERVICE_ID?.trim() || "lcs-pass";
}

export function lcsPassInboundSecrets(): string[] {
  const current = process.env.LCS_PASS_INBOUND_HMAC_SECRET?.trim();
  const previous = process.env.LCS_PASS_INBOUND_HMAC_SECRET_PREVIOUS?.trim();
  return [current, previous].filter((value): value is string => Boolean(value));
}

export function lcsPassOutboundConfigured() {
  return Boolean(lcsPassBaseUrl() && lcsPassHmacSecret());
}

export const LCS_PASS_CLIENT_TIMEOUT_MS = 10_000;
export const LCS_PASS_ACTIVATE_TIMEOUT_MS = 15_000;
/** Copre sync+status (due timeout) con margine, sotto i limiti serverless. */
export const LCS_PASS_AFTER_BUDGET_MS = 2 * LCS_PASS_CLIENT_TIMEOUT_MS + 5_000;
export const LCS_PASS_CRON_BUDGET_MS = 50_000;
export const LCS_PASS_ADMIN_BUDGET_MS = 45_000;
/** Lease > durata massima sync+status, rinnovato per riga prima dell'invio. */
export const LCS_PASS_LEASE_MS = 2 * LCS_PASS_CLIENT_TIMEOUT_MS + 15_000;
export const LCS_PASS_INBOUND_RATE_PER_MIN = 60;
export const LCS_PASS_OUTBOUND_RATE_PER_MIN = 60;
export const LCS_PASS_SEARCH_BUDGET_MS = 4_000;
export const LCS_PASS_PREVIEW_PAGE_SIZE = 20;
export const LCS_PASS_SEARCH_DEFAULT_LIMIT = 20;
export const LCS_PASS_SEARCH_MAX_LIMIT = 50;
export const LCS_PASS_MASS_MIN = 10;
export const LCS_PASS_MASS_RATIO = 0.1;
