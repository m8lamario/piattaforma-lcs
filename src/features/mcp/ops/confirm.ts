import { createHmac, randomInt, timingSafeEqual } from "node:crypto";

export const AI_CONFIRM_TTL_MS = 24 * 60 * 60 * 1000;
export const AI_CONFIRM_MAX_ATTEMPTS = 5;
export const AI_EMAIL_MAX_RECIPIENTS = 2000;
export const AI_EMAIL_PREVIEW_SAMPLE = 20;
export const AI_EMAIL_SEND_BATCH = 25;
export const AI_REVIEW_TEXT_MAX = 500;

export function createAiConfirmationCode() {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

export function normalizeAiConfirmationCode(raw: string) {
  const compact = raw.trim().replace(/[\s-]/g, "");
  return /^\d{6}$/.test(compact) ? compact : null;
}

export function hashAiConfirmationCode(input: {
  code: string;
  purpose: "email" | "player_fix" | "school_merge" | "school_referent";
  id: string;
  secret?: string;
}) {
  const pepper = input.secret ?? process.env.AUTH_SECRET ?? "";
  return createHmac("sha256", pepper).update(`ai-confirm:${input.purpose}:${input.id}:${input.code}`).digest("hex");
}

export function aiConfirmationHashesMatch(left: string, right: string) {
  const a = Buffer.from(left, "hex");
  const b = Buffer.from(right, "hex");
  if (a.length === 0 || a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function judgeAiConfirmation(input: {
  status: string;
  expiresAt: Date;
  attempts: number;
  hash: string;
  presentedHash: string | null;
  skipCode?: boolean;
  now?: Date;
}): "ok" | "expired" | "already_done" | "cancelled" | "code_required" | "code_mismatch" | "locked" {
  if (input.status === "SENT" || input.status === "APPLIED") return "already_done";
  if (input.status === "CANCELLED" || input.status === "REVERTED") return "cancelled";
  const now = input.now ?? new Date();
  if (input.expiresAt.getTime() <= now.getTime()) return "expired";
  if (input.skipCode) return "ok";
  if (input.attempts >= AI_CONFIRM_MAX_ATTEMPTS) return "locked";
  if (!input.presentedHash) return "code_required";
  if (!aiConfirmationHashesMatch(input.hash, input.presentedHash)) {
    return input.attempts + 1 >= AI_CONFIRM_MAX_ATTEMPTS ? "locked" : "code_mismatch";
  }
  return "ok";
}

export function confirmationExpiresAt(now = new Date()) {
  return new Date(now.getTime() + AI_CONFIRM_TTL_MS);
}

export function clipAiText(value: string, max = AI_REVIEW_TEXT_MAX) {
  const text = value.trim();
  if (!text) return { ok: false as const, reason: "empty" as const };
  if (text.length > max) return { ok: false as const, reason: "too_long" as const };
  return { ok: true as const, text };
}
