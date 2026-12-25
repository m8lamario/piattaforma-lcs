export type EmailSendInput = {
  to: string;
  subject: string;
  text: string;
  html?: string;
  from?: string;
  replyTo?: string | null;
  idempotencyKey?: string;
  tags?: Record<string, string>;
};

export type EmailSendResult = {
  providerMessageId: string | null;
};

export type EmailWebhookEvent = {
  provider: string;
  providerEventId: string;
  type: string;
  providerMessageId: string | null;
  occurredAt: Date;
  bounceType?: string | null;
  summary?: string | null;
};

export class InvalidEmailWebhookSignatureError extends Error {
  constructor() {
    super("Firma webhook email non valida");
    this.name = "InvalidEmailWebhookSignatureError";
  }
}

export interface EmailAdapter {
  readonly provider: string;
  send(input: EmailSendInput): Promise<EmailSendResult>;
  parseWebhook(input: { headers: Headers; rawBody: string }): Promise<EmailWebhookEvent>;
}

export type StoredObject = {
  key: string;
  body: Buffer;
  mimeType: string;
};

export interface StorageAdapter {
  putPrivate(input: StoredObject): Promise<{ key: string }>;
  readPrivate(input: { key: string }): Promise<{ body: Buffer } | null>;
  getSignedReadUrl(input: {
    key: string;
    expiresInSeconds: number;
  }): Promise<{ url: string }>;
  delete(input: { key: string }): Promise<void>;
}

export type PaymentCheckoutInput = {
  amount: number;
  currency: string;
  reference: string;
  successUrl: string;
  cancelUrl: string;
  kind?: "payment" | "batch";
  expiresAt?: Date;
  idempotencyKey?: string;
  lineItemName?: string;
  customer?: {
    email?: string | null;
    name?: string | null;
    stripeCustomerId?: string | null;
  };
};

export type PaymentWebhookEvent = {
  provider: string;
  type: string;
  providerPaymentId: string;
  status: "PENDING" | "SUCCEEDED" | "FAILED" | "REFUNDED" | "EXPIRED";
  paymentId?: string;
  batchId?: string;
  amountCents?: number;
  currency?: string;
  providerSessionId?: string;
  billing?: {
    billingName: string | null;
    billingEmail: string | null;
    line1: string | null;
    line2: string | null;
    postalCode: string | null;
    city: string | null;
    state: string | null;
    country: string | null;
  } | null;
};

export type CheckoutExpireResult = {
  status: "expired" | "already_expired" | "completed";
};

export interface PaymentAdapter {
  createCheckout(
    input: PaymentCheckoutInput,
  ): Promise<{
    providerRef: string;
    redirectUrl: string;
    stripeCustomerId?: string | null;
    providerPaymentId?: string | null;
  }>;
  expireCheckout(providerRef: string): Promise<CheckoutExpireResult>;
  parseWebhook(input: {
    headers: Headers;
    rawBody: string;
  }): Promise<PaymentWebhookEvent>;
}

export interface MonitoringAdapter {
  captureError(error: unknown, context?: Record<string, string>): void;
}

export type CertificateExtractReason = "text" | "image" | "unreadable" | "failed";

export type CertificateExtractResult = {
  adapter: string;
  reason: CertificateExtractReason;
  text: string | null;
};

export interface CertificateInspector {
  readonly driver: string;
  extractText(input: { mimeType: string; body: Buffer }): Promise<CertificateExtractResult>;
}
