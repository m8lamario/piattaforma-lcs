import Stripe from "stripe";
import { billingFromStripeDetails } from "@/features/payments/domain/billing";
import type { CheckoutExpireResult, PaymentAdapter, PaymentWebhookEvent } from "../types";

export class InvalidWebhookSignatureError extends Error {
  constructor() {
    super("Firma webhook non valida");
    this.name = "InvalidWebhookSignatureError";
  }
}

export function createStripePaymentAdapter(config?: {
  secretKey?: string;
  webhookSecret?: string;
}): PaymentAdapter {
  const secretKey = config?.secretKey ?? process.env.STRIPE_SECRET_KEY;
  const webhookSecret = config?.webhookSecret ?? process.env.STRIPE_WEBHOOK_SECRET;
  if (!secretKey || !webhookSecret) {
    throw new Error("Stripe non configurato");
  }
  const stripe = new Stripe(secretKey);

  return {
    async createCheckout(input) {
      const isBatch = input.kind === "batch";
      const email = input.customer?.email?.trim() || null;
      const name = input.customer?.name?.trim() || null;
      let customerId = input.customer?.stripeCustomerId?.trim() || null;
      if (customerId && (email || name)) {
        try {
          await stripe.customers.update(customerId, {
            ...(email ? { email } : {}),
            ...(name ? { name } : {}),
          });
        } catch {
          customerId = null;
        }
      }
      if (!customerId && (email || name)) {
        try {
          const customer = await stripe.customers.create({
            ...(email ? { email } : {}),
            ...(name ? { name } : {}),
            metadata: (isBatch ? { batchId: input.reference } : { paymentId: input.reference }) as Stripe.MetadataParam,
          });
          customerId = customer.id;
        } catch {
          customerId = null;
        }
      }
      const metadata = (isBatch ? { batchId: input.reference } : { paymentId: input.reference }) as Stripe.MetadataParam;
      const session = await stripe.checkout.sessions.create(
        {
          mode: "payment",
          client_reference_id: input.reference,
          success_url: input.successUrl,
          cancel_url: input.cancelUrl,
          billing_address_collection: "required",
          metadata,
          ...(isBatch ? { payment_intent_data: { metadata: { batchId: input.reference } } } : {}),
          ...(input.expiresAt ? { expires_at: Math.floor(input.expiresAt.getTime() / 1000) } : {}),
          ...(customerId
            ? { customer: customerId, customer_update: { address: "auto", name: "auto" } }
            : email
              ? { customer_email: email }
              : {}),
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: input.currency.toLowerCase(),
                unit_amount: input.amount,
                product_data: { name: input.lineItemName ?? "Quota iscrizione" },
              },
            },
          ],
        },
        input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : undefined,
      );
      if (!session.url) {
        throw new Error("Checkout Stripe senza URL");
      }
      return {
        providerRef: session.id,
        redirectUrl: session.url,
        stripeCustomerId: customerId,
        providerPaymentId: paymentIntentIdOf(session.payment_intent),
      };
    },
    async expireCheckout(providerRef) {
      try {
        await stripe.checkout.sessions.expire(providerRef);
        return { status: "expired" };
      } catch (error) {
        const retrieved = await readCheckoutSessionStatus(stripe, providerRef);
        if (retrieved) {
          const outcome = checkoutExpireOutcome(retrieved);
          if (outcome !== "expired") return { status: outcome };
        }
        if (stripeErrorCode(error) === "resource_missing") {
          return { status: "already_expired" };
        }
        throw error;
      }
    },
    async parseWebhook(input) {
      const signature = input.headers.get("stripe-signature");
      if (!signature) {
        throw new InvalidWebhookSignatureError();
      }
      let event: Stripe.Event;
      try {
        event = stripe.webhooks.constructEvent(input.rawBody, signature, webhookSecret);
      } catch {
        throw new InvalidWebhookSignatureError();
      }
      return mapStripeEvent(event);
    },
  };
}

export function checkoutExpireOutcome(status: string | null | undefined): CheckoutExpireResult["status"] {
  if (status === "complete") return "completed";
  if (status === "expired") return "already_expired";
  return "expired";
}

function stripeErrorCode(error: unknown) {
  return error instanceof Stripe.errors.StripeError ? error.code : undefined;
}

async function readCheckoutSessionStatus(stripe: Stripe, providerRef: string) {
  try {
    const session = await stripe.checkout.sessions.retrieve(providerRef);
    return session.status;
  } catch {
    return null;
  }
}

function metaId(metadata: Stripe.Metadata | null | undefined, key: "paymentId" | "batchId") {
  const value = metadata?.[key]?.trim();
  return value || undefined;
}

function paymentIntentIdOf(value: string | Stripe.PaymentIntent | null | undefined) {
  if (typeof value === "string" && value) return value;
  if (value && typeof value === "object" && "id" in value && typeof value.id === "string") return value.id;
  return null;
}

function sessionMoney(session: Stripe.Checkout.Session) {
  return {
    ...(typeof session.amount_total === "number" ? { amountCents: session.amount_total } : {}),
    ...(session.currency ? { currency: session.currency.toUpperCase() } : {}),
  };
}

function mapCheckoutSession(event: Stripe.Event, session: Stripe.Checkout.Session): PaymentWebhookEvent {
  const batchId = metaId(session.metadata, "batchId");
  const paymentId = metaId(session.metadata, "paymentId") ?? (batchId ? undefined : session.client_reference_id ?? undefined);
  const providerPaymentId = paymentIntentIdOf(session.payment_intent) ?? session.id;
  const paid = session.payment_status === "paid";
  const expired = event.type === "checkout.session.expired";
  return {
    provider: "stripe",
    type: event.type,
    providerPaymentId,
    status: expired ? "EXPIRED" : paid ? "SUCCEEDED" : "PENDING",
    ...(paymentId ? { paymentId } : {}),
    ...(batchId ? { batchId } : {}),
    ...sessionMoney(session),
    ...(session.id ? { providerSessionId: session.id } : {}),
    billing: paid && !expired ? billingFromStripeDetails(session.customer_details) : null,
  };
}

export function mapStripeEvent(event: Stripe.Event): PaymentWebhookEvent {
  if (
    event.type === "checkout.session.completed" ||
    event.type === "checkout.session.async_payment_succeeded" ||
    event.type === "checkout.session.expired"
  ) {
    return mapCheckoutSession(event, event.data.object as Stripe.Checkout.Session);
  }
  if (event.type === "charge.refunded") {
    const charge = event.data.object as Stripe.Charge;
    const providerPaymentId = paymentIntentIdOf(charge.payment_intent) ?? charge.id;
    const batchId = metaId(charge.metadata, "batchId");
    const paymentId = metaId(charge.metadata, "paymentId");
    if (!charge.refunded) {
      return {
        provider: "stripe",
        type: event.type,
        providerPaymentId,
        status: "PENDING",
        ...(paymentId ? { paymentId } : {}),
        ...(batchId ? { batchId } : {}),
      };
    }
    return {
      provider: "stripe",
      type: event.type,
      providerPaymentId,
      status: "REFUNDED",
      ...(paymentId ? { paymentId } : {}),
      ...(batchId ? { batchId } : {}),
    };
  }
  if (event.type === "payment_intent.payment_failed" || event.type === "checkout.session.async_payment_failed") {
    const object = event.data.object as Stripe.PaymentIntent | Stripe.Checkout.Session;
    const metadata = "metadata" in object ? object.metadata : undefined;
    const batchId = metaId(metadata, "batchId");
    const paymentId = metaId(metadata, "paymentId");
    const providerPaymentId = object.id;
    const amount =
      "amount" in object && typeof object.amount === "number"
        ? { amountCents: object.amount }
        : "amount_total" in object && typeof object.amount_total === "number"
          ? { amountCents: object.amount_total }
          : {};
    const currency =
      "currency" in object && typeof object.currency === "string" ? { currency: object.currency.toUpperCase() } : {};
    return {
      provider: "stripe",
      type: event.type,
      providerPaymentId,
      status: "FAILED",
      ...(paymentId ? { paymentId } : {}),
      ...(batchId ? { batchId } : {}),
      ...amount,
      ...currency,
      ...("object" in object && (object as Stripe.Checkout.Session).object === "checkout.session"
        ? { providerSessionId: object.id }
        : {}),
    };
  }
  return {
    provider: "stripe",
    type: event.type,
    providerPaymentId: event.id,
    status: "PENDING",
  };
}
