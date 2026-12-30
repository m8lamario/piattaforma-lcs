const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9._:-]{8,128}$/;

export function parseIdempotencyKey(raw: string | null) {
  if (!raw) return null;
  const value = raw.trim();
  if (!IDEMPOTENCY_KEY_RE.test(value)) return null;
  return value;
}

export function activateIdempotencyKey(targetId: string, sourceVersion: number, n: number) {
  return `plt:${targetId}:activate:${sourceVersion}:${n}`;
}
