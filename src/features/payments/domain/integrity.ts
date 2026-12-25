import type { FeeResolution } from "@/features/payments/domain/fees";
import type { ErrorCode } from "@/shared/errors";

export function playerCheckoutBlocker(input: {
  covered: boolean;
  amount: number | null;
}): ErrorCode | null {
  if (input.covered) return "PAYMENT_ALREADY_COMPLETED";
  if (input.amount === null) return "PAYMENT_TEAM_PAYS";
  return null;
}

export function teamCheckoutBlocker(input: {
  covered: boolean;
  amount: number | null;
}): ErrorCode | null {
  if (input.covered) return "PAYMENT_ALREADY_COMPLETED";
  if (input.amount === null) return "PAYMENT_PLAYER_PAYS";
  return null;
}

export function feeCheckoutBlocker(input: {
  covered: boolean;
  fee: FeeResolution;
  channel: "player" | "team";
}): ErrorCode | null {
  if (input.covered || input.fee.status === "free") return "PAYMENT_ALREADY_COMPLETED";
  if (input.fee.status === "not_due") {
    return input.channel === "player" ? "PAYMENT_TEAM_PAYS" : "PAYMENT_PLAYER_PAYS";
  }
  if (input.fee.status === "missing") return "PAYMENT_FEE_MISSING";
  return null;
}

export function shouldExpireOpenCheckout(input: {
  pendingCents: number | null;
  liveCents: number;
  provider: string | null | undefined;
  sessionId: string | null | undefined;
}) {
  if (input.pendingCents == null || input.pendingCents === input.liveCents) return false;
  return input.provider === "stripe" && Boolean(input.sessionId);
}

export type PaymentStatus = "PENDING" | "SUCCEEDED" | "FAILED" | "REFUNDED";

export type TeamPaymentBatchStatus = "OPEN" | "SUCCEEDED" | "FAILED" | "EXPIRED" | "CANCELLED" | "REFUNDED";

export type TeamBatchWebhookStatus = "SUCCEEDED" | "FAILED" | "REFUNDED" | "EXPIRED";

export type WebhookApplyDecision = "apply" | "idempotent" | "duplicate" | "conflict" | "not_found";

export function webhookApplyDecision(input: {
  current: { id: string; status: PaymentStatus } | null;
  incomingStatus: PaymentStatus;
  otherSucceededWithSameProviderId: boolean;
}): WebhookApplyDecision {
  if (input.otherSucceededWithSameProviderId) return "duplicate";
  if (!input.current) return "not_found";
  if (input.current.status === input.incomingStatus) return "idempotent";
  if (input.current.status === "SUCCEEDED" && input.incomingStatus === "REFUNDED") return "apply";
  if (input.current.status === "PENDING" || input.current.status === "FAILED") return "apply";
  return "conflict";
}

export function webhookBatchApplyDecision(input: {
  current: { id: string; status: TeamPaymentBatchStatus } | null;
  incomingStatus: TeamBatchWebhookStatus;
}): WebhookApplyDecision {
  if (!input.current) return "not_found";
  if (input.current.status === input.incomingStatus) return "idempotent";
  if (input.current.status === "SUCCEEDED" && input.incomingStatus === "REFUNDED") return "apply";
  if (input.incomingStatus === "SUCCEEDED") {
    if (
      input.current.status === "OPEN" ||
      input.current.status === "FAILED" ||
      input.current.status === "EXPIRED" ||
      input.current.status === "CANCELLED"
    ) {
      return "apply";
    }
    return "conflict";
  }
  if (input.current.status === "OPEN") return "apply";
  return "conflict";
}
