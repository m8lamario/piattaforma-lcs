import { hmacHeaders } from "@/features/lcs-pass/domain/hmac";
import type { LcsPassHttpOutcome } from "@/features/lcs-pass/domain/types";
import {
  LCS_LEAGUE_CLIENT_TIMEOUT_MS,
  LCS_LEAGUE_EVENTS_PATH,
  LCS_LEONESSA_CLIENT_TIMEOUT_MS,
  LCS_LEONESSA_EVENTS_PATH,
  lcsLeagueBaseUrl,
  lcsLeagueEventsEnabled,
  lcsLeagueOutboundConfigured,
  lcsLeagueOutboundHmacSecret,
  lcsLeagueOutboundServiceId,
  lcsLeonessaBaseUrl,
  lcsLeonessaEventsEnabled,
  lcsLeonessaOutboundConfigured,
  lcsLeonessaOutboundHmacSecret,
  lcsLeonessaOutboundServiceId,
} from "../config";

function parseRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number.parseInt(header, 10);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds;
  const date = Date.parse(header);
  if (Number.isNaN(date)) return undefined;
  return Math.max(1, Math.ceil((date - Date.now()) / 1000));
}

async function parseBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

export async function postLeagueEvent(body: unknown, idempotencyKey: string): Promise<LcsPassHttpOutcome> {
  if (!lcsLeagueEventsEnabled() || !lcsLeagueOutboundConfigured()) {
    return { kind: "network" };
  }
  const base = lcsLeagueBaseUrl();
  const secret = lcsLeagueOutboundHmacSecret();
  const rawBody = Buffer.from(JSON.stringify(body), "utf8");
  const pathWithQuery = LCS_LEAGUE_EVENTS_PATH;
  const headers = hmacHeaders({
    serviceId: lcsLeagueOutboundServiceId(),
    secret,
    method: "POST",
    pathWithQuery,
    rawBody,
  });
  try {
    const response = await fetch(`${base}${pathWithQuery}`, {
      method: "POST",
      headers: {
        ...headers,
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      },
      body: rawBody,
      signal: AbortSignal.timeout(LCS_LEAGUE_CLIENT_TIMEOUT_MS),
      cache: "no-store",
    });
    const parsed = await parseBody(response);
    if (response.status >= 200 && response.status < 300) {
      return { kind: "success", status: response.status, body: parsed };
    }
    return {
      kind: "http",
      status: response.status,
      body: parsed,
      retryAfterSeconds: parseRetryAfter(response.headers.get("retry-after")),
    };
  } catch (error) {
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      return { kind: "timeout" };
    }
    return { kind: "network" };
  }
}

export async function postLeonessaEvent(body: unknown, idempotencyKey: string): Promise<LcsPassHttpOutcome> {
  if (!lcsLeonessaEventsEnabled() || !lcsLeonessaOutboundConfigured()) {
    return { kind: "network" };
  }
  const base = lcsLeonessaBaseUrl();
  const secret = lcsLeonessaOutboundHmacSecret();
  const rawBody = Buffer.from(JSON.stringify(body), "utf8");
  const pathWithQuery = LCS_LEONESSA_EVENTS_PATH;
  const headers = hmacHeaders({
    serviceId: lcsLeonessaOutboundServiceId(),
    secret,
    method: "POST",
    pathWithQuery,
    rawBody,
  });
  try {
    const response = await fetch(`${base}${pathWithQuery}`, {
      method: "POST",
      headers: {
        ...headers,
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      },
      body: rawBody,
      signal: AbortSignal.timeout(LCS_LEONESSA_CLIENT_TIMEOUT_MS),
      cache: "no-store",
    });
    const parsed = await parseBody(response);
    if (response.status >= 200 && response.status < 300) {
      return { kind: "success", status: response.status, body: parsed };
    }
    return {
      kind: "http",
      status: response.status,
      body: parsed,
      retryAfterSeconds: parseRetryAfter(response.headers.get("retry-after")),
    };
  } catch (error) {
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      return { kind: "timeout" };
    }
    return { kind: "network" };
  }
}
