import { LCS_PASS_OUTBOUND_RATE_PER_MIN } from "../config";
import type { SendOp } from "../domain/sendPlan";

const WINDOW_MS = 60_000;

const hits: Record<Exclude<SendOp, never>, number[]> = {
  sync: [],
  status: [],
  erase: [],
};

export function resetOutboundRateLimitForTests() {
  hits.sync = [];
  hits.status = [];
  hits.erase = [];
}

/** 0 = slot libero e consumato; altrimenti millisecondi di attesa. */
export function consumeOutboundSlot(
  path: SendOp,
  now = Date.now(),
  limit = LCS_PASS_OUTBOUND_RATE_PER_MIN,
  windowMs = WINDOW_MS,
): number {
  const series = hits[path] ?? (hits[path] = []);
  const since = now - windowMs;
  while (series.length > 0 && series[0]! < since) series.shift();
  if (series.length < limit) {
    series.push(now);
    return 0;
  }
  return Math.max(1, series[0]! + windowMs - now);
}
