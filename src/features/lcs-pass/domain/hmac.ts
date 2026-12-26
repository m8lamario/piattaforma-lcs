import { createHash, createHmac, randomBytes } from "node:crypto";
import { timingSafeEqualHex } from "./timing";

export const HMAC_MAX_SKEW_SECONDS = 300;
/** Nonce must outlive a timestamp at the far edge of the skew window, plus margin. */
export const HMAC_NONCE_TTL_SECONDS = 2 * HMAC_MAX_SKEW_SECONDS + 60;
export const HMAC_BODY_MAX_BYTES = 16 * 1024;

export function sha256Hex(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

export function buildSigningString(params: {
  timestamp: string;
  nonce: string;
  method: string;
  pathWithQuery: string;
  rawBody: Buffer | string;
}): string {
  const bodyHash = sha256Hex(params.rawBody);
  return `${params.timestamp}.${params.nonce}.${params.method}.${params.pathWithQuery}.${bodyHash}`;
}

export function signHmacSha256(secret: string, signingString: string): string {
  return createHmac("sha256", secret).update(signingString).digest("hex");
}

export function verifyHmacSha256(
  secrets: string[],
  signingString: string,
  signatureHex: string,
): boolean {
  if (!/^[0-9a-f]+$/i.test(signatureHex) || signatureHex.length % 2 !== 0) {
    return false;
  }
  const normalized = signatureHex.toLowerCase();
  for (const secret of secrets) {
    const expected = signHmacSha256(secret, signingString);
    if (timingSafeEqualHex(expected, normalized)) {
      return true;
    }
  }
  return false;
}

export function parseUnixTimestamp(raw: string | null): number | null {
  if (!raw || !/^\d+$/.test(raw)) return null;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n)) return null;
  return n;
}

export function isTimestampFresh(
  unixSeconds: number,
  nowSeconds = Math.floor(Date.now() / 1000),
  skew = HMAC_MAX_SKEW_SECONDS,
): boolean {
  return Math.abs(nowSeconds - unixSeconds) <= skew;
}

export function newHmacNonce() {
  return randomBytes(16).toString("hex");
}

export function hmacHeaders(params: {
  serviceId: string;
  secret: string;
  method: string;
  pathWithQuery: string;
  rawBody: Buffer | string;
  nowSeconds?: number;
  nonce?: string;
}): Record<string, string> {
  const timestamp = String(params.nowSeconds ?? Math.floor(Date.now() / 1000));
  const nonce = params.nonce ?? newHmacNonce();
  const signingString = buildSigningString({
    timestamp,
    nonce,
    method: params.method.toUpperCase(),
    pathWithQuery: params.pathWithQuery,
    rawBody: params.rawBody,
  });
  return {
    "X-LCS-Service-Id": params.serviceId,
    "X-LCS-Timestamp": timestamp,
    "X-LCS-Nonce": nonce,
    "X-LCS-Signature": signHmacSha256(params.secret, signingString),
  };
}
