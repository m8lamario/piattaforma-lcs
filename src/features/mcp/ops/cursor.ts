export const OPS_LIST_DEFAULT_LIMIT = 20;
export const OPS_LIST_MAX_LIMIT = 50;

export function clampOpsListLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return OPS_LIST_DEFAULT_LIMIT;
  const n = Math.trunc(limit);
  if (n < 1) return 1;
  if (n > OPS_LIST_MAX_LIMIT) return OPS_LIST_MAX_LIMIT;
  return n;
}

export function encodeOpsCursor(parts: string[]): string {
  return Buffer.from(parts.join("|"), "utf8").toString("base64url");
}

export function decodeOpsCursor(value: string, expectedParts: number): string[] | null {
  if (!value.trim()) return null;
  let decoded: string;
  try {
    decoded = Buffer.from(value, "base64url").toString("utf8");
  } catch {
    return null;
  }
  const parts = decoded.split("|");
  if (parts.length !== expectedParts) return null;
  if (parts.some((part) => !part)) return null;
  return parts;
}
