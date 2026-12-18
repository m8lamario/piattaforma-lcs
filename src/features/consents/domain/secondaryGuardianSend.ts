import type { UserEmailDeliveryState } from "@/features/emails/domain/delivery";

export const SECONDARY_GUARDIAN_SEND_ACTIONS = ["reissue", "resend", "save_only", "waiting"] as const;
export type SecondaryGuardianSendAction = (typeof SECONDARY_GUARDIAN_SEND_ACTIONS)[number];
export type SecondaryGuardianSendIntent = "continue" | "exit" | "send_secondary";

const SENT_STATES: ReadonlySet<UserEmailDeliveryState> = new Set([
  "accepted",
  "delivered",
  "sending",
  "technical_error",
]);

function normalizeEmail(email: string | null | undefined) {
  return email?.trim().toLowerCase() ?? "";
}

export function decideSecondaryGuardianSend(input: {
  publicationOpen: boolean;
  fieldEmail: string;
  lastSentEmail?: string | null;
  lastDeliveryState?: UserEmailDeliveryState | null;
  intent: SecondaryGuardianSendIntent;
}): SecondaryGuardianSendAction {
  if (!input.publicationOpen) return "waiting";
  const field = normalizeEmail(input.fieldEmail);
  if (!field) return "save_only";

  const last = normalizeEmail(input.lastSentEmail);
  const sameAddress = Boolean(last) && field === last;
  if (sameAddress && input.lastDeliveryState === "undeliverable") return "save_only";

  const alreadySent = sameAddress && Boolean(input.lastDeliveryState && SENT_STATES.has(input.lastDeliveryState));
  if (alreadySent) {
    return input.intent === "send_secondary" ? "resend" : "save_only";
  }

  if (input.intent === "send_secondary") return "reissue";
  if (!sameAddress) return "reissue";
  return "save_only";
}
