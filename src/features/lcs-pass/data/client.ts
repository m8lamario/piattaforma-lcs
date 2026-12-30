import {
  LCS_PASS_ACTIVATE_TIMEOUT_MS,
  LCS_PASS_CLIENT_TIMEOUT_MS,
  lcsPassBaseUrl,
  lcsPassHmacSecret,
  lcsPassOutboundConfigured,
  lcsPassServiceId,
} from "../config";
import { hmacHeaders } from "../domain/hmac";
import type { LcsPassHttpOutcome } from "../domain/types";

export type LcsPassClient = {
  sync: (body: unknown, idempotencyKey: string) => Promise<LcsPassHttpOutcome>;
  status: (body: unknown, idempotencyKey: string) => Promise<LcsPassHttpOutcome>;
  erase: (body: unknown, idempotencyKey: string) => Promise<LcsPassHttpOutcome>;
  activate: (body: unknown, idempotencyKey: string) => Promise<LcsPassHttpOutcome>;
  webLink: (body: unknown, idempotencyKey: string) => Promise<LcsPassHttpOutcome>;
  walletLink: (body: unknown, idempotencyKey: string) => Promise<LcsPassHttpOutcome>;
};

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

async function postJson(
  path: string,
  body: unknown,
  idempotencyKey: string,
  timeoutMs = LCS_PASS_CLIENT_TIMEOUT_MS,
): Promise<LcsPassHttpOutcome> {
  const base = lcsPassBaseUrl();
  const secret = lcsPassHmacSecret();
  if (!base || !secret) {
    return { kind: "network" };
  }
  const rawBody = Buffer.from(JSON.stringify(body), "utf8");
  const pathWithQuery = path;
  const headers = hmacHeaders({
    serviceId: lcsPassServiceId(),
    secret,
    method: "POST",
    pathWithQuery,
    rawBody,
  });
  try {
    const response = await fetch(`${base}${path}`, {
      method: "POST",
      headers: {
        ...headers,
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      },
      body: rawBody,
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    const parsed = await parseBody(response);
    if (response.status === 200 || response.status === 202) {
      return { kind: "success", status: response.status, body: parsed };
    }
    return {
      kind: "http",
      status: response.status,
      body: parsed,
      retryAfterSeconds: parseRetryAfter(response.headers.get("retry-after")),
    };
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") return { kind: "timeout" };
    if (error instanceof Error && error.name === "AbortError") return { kind: "timeout" };
    return { kind: "network" };
  }
}

export function createLcsPassClient(): LcsPassClient {
  return {
    sync: (body, key) => postJson("/api/v1/passes/sync", body, key),
    status: (body, key) => postJson("/api/v1/passes/status", body, key),
    erase: (body, key) => postJson("/api/v1/passes/erase", body, key),
    activate: (body, key) => postJson("/api/v1/passes/activate", body, key, LCS_PASS_ACTIVATE_TIMEOUT_MS),
    webLink: (body, key) => postJson("/api/v1/passes/web-link", body, key),
    walletLink: (body, key) => postJson("/api/v1/passes/wallet-link", body, key),
  };
}

export function outboundReady() {
  return lcsPassOutboundConfigured();
}
