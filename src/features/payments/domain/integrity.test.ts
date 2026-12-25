import { describe, expect, it } from "vitest";
import {
  feeCheckoutBlocker,
  playerCheckoutBlocker,
  shouldExpireOpenCheckout,
  teamCheckoutBlocker,
  webhookApplyDecision,
  webhookBatchApplyDecision,
} from "./integrity";

describe("checkout blockers", () => {
  it("rifiuta un secondo pagamento già coperto", () => {
    expect(playerCheckoutBlocker({ covered: true, amount: 40 })).toBe("PAYMENT_ALREADY_COMPLETED");
    expect(teamCheckoutBlocker({ covered: true, amount: 200 })).toBe("PAYMENT_ALREADY_COMPLETED");
  });

  it("rifiuta il canale sbagliato", () => {
    expect(playerCheckoutBlocker({ covered: false, amount: null })).toBe("PAYMENT_TEAM_PAYS");
    expect(teamCheckoutBlocker({ covered: false, amount: null })).toBe("PAYMENT_PLAYER_PAYS");
  });

  it("consente il primo checkout", () => {
    expect(playerCheckoutBlocker({ covered: false, amount: 40 })).toBeNull();
  });

  it("chiude il checkout se la quota staff è gratuita", () => {
    expect(
      feeCheckoutBlocker({ covered: false, fee: { status: "free" }, channel: "player" }),
    ).toBe("PAYMENT_ALREADY_COMPLETED");
  });

  it("scade il checkout Stripe solo se l’importo PENDING è diverso", () => {
    expect(
      shouldExpireOpenCheckout({
        pendingCents: 4000,
        liveCents: 8000,
        provider: "stripe",
        sessionId: "cs_1",
      }),
    ).toBe(true);
    expect(
      shouldExpireOpenCheckout({
        pendingCents: 4000,
        liveCents: 4000,
        provider: "stripe",
        sessionId: "cs_1",
      }),
    ).toBe(false);
    expect(
      shouldExpireOpenCheckout({
        pendingCents: 4000,
        liveCents: 8000,
        provider: "stub",
        sessionId: "cs_1",
      }),
    ).toBe(false);
    expect(
      shouldExpireOpenCheckout({
        pendingCents: 4000,
        liveCents: 8000,
        provider: "stripe",
        sessionId: null,
      }),
    ).toBe(false);
    expect(
      shouldExpireOpenCheckout({
        pendingCents: null,
        liveCents: 8000,
        provider: "stripe",
        sessionId: "cs_1",
      }),
    ).toBe(false);
  });
});

describe("duplicate webhook", () => {
  it("è idempotente se lo stato coincide", () => {
    expect(
      webhookApplyDecision({
        current: { id: "pay-1", status: "SUCCEEDED" },
        incomingStatus: "SUCCEEDED",
        otherSucceededWithSameProviderId: false,
      }),
    ).toBe("idempotent");
  });

  it("rileva un providerPaymentId già riuscito su un altro pagamento", () => {
    expect(
      webhookApplyDecision({
        current: { id: "pay-2", status: "PENDING" },
        incomingStatus: "SUCCEEDED",
        otherSucceededWithSameProviderId: true,
      }),
    ).toBe("duplicate");
  });

  it("applica PENDING/FAILED → SUCCEEDED", () => {
    expect(
      webhookApplyDecision({
        current: { id: "pay-1", status: "PENDING" },
        incomingStatus: "SUCCEEDED",
        otherSucceededWithSameProviderId: false,
      }),
    ).toBe("apply");
  });

  it("applica SUCCEEDED → REFUNDED e non riapre un rimborso", () => {
    expect(
      webhookApplyDecision({
        current: { id: "pay-1", status: "SUCCEEDED" },
        incomingStatus: "REFUNDED",
        otherSucceededWithSameProviderId: false,
      }),
    ).toBe("apply");
    expect(
      webhookApplyDecision({
        current: { id: "pay-1", status: "REFUNDED" },
        incomingStatus: "REFUNDED",
        otherSucceededWithSameProviderId: false,
      }),
    ).toBe("idempotent");
  });

  it("confligge se lo stato non è avanzabile", () => {
    expect(
      webhookApplyDecision({
        current: { id: "pay-1", status: "REFUNDED" },
        incomingStatus: "SUCCEEDED",
        otherSucceededWithSameProviderId: false,
      }),
    ).toBe("conflict");
  });
});

describe("webhook batch", () => {
  it("applica SUCCEEDED da OPEN e da una chiusura precedente", () => {
    expect(
      webhookBatchApplyDecision({ current: { id: "b1", status: "OPEN" }, incomingStatus: "SUCCEEDED" }),
    ).toBe("apply");
    expect(
      webhookBatchApplyDecision({ current: { id: "b1", status: "EXPIRED" }, incomingStatus: "SUCCEEDED" }),
    ).toBe("apply");
  });

  it("è idempotente sullo stesso stato e rimborsa solo da SUCCEEDED", () => {
    expect(
      webhookBatchApplyDecision({ current: { id: "b1", status: "SUCCEEDED" }, incomingStatus: "SUCCEEDED" }),
    ).toBe("idempotent");
    expect(
      webhookBatchApplyDecision({ current: { id: "b1", status: "SUCCEEDED" }, incomingStatus: "REFUNDED" }),
    ).toBe("apply");
    expect(
      webhookBatchApplyDecision({ current: { id: "b1", status: "FAILED" }, incomingStatus: "REFUNDED" }),
    ).toBe("conflict");
  });
});
