import { LCS_LEAGUE_PAGE_DEFAULT, LCS_LEAGUE_PAGE_MAX } from "../config";

export function parseLimit(raw: string | null, fallback = LCS_LEAGUE_PAGE_DEFAULT, max = LCS_LEAGUE_PAGE_MAX) {
  const n = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(max, n);
}

export function encodeOpaqueCursor(payload: Record<string, string>) {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

export function decodeOpaqueCursor(raw: string | null): Record<string, string> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "string" && value.length > 0) out[key] = value;
    }
    return Object.keys(out).length > 0 ? out : null;
  } catch {
    return null;
  }
}

export function cursorId(raw: string | null): string | null {
  return decodeOpaqueCursor(raw)?.id ?? null;
}
