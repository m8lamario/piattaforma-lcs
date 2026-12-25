import {
  centsToDecimalString,
  decimalToCents,
  resolveListedParticipantFee,
  type FeeResolution,
} from "@/features/payments/domain/fees";
import { paymentMethodLabel, paymentRoleLabel, paymentStatusLabel } from "@/features/payments/domain/export";

export const PAYMENT_SHEET_STATUSES = ["Riuscito", "In attesa", "Rimborsato"] as const;
export type PaymentSheetStatus = (typeof PAYMENT_SHEET_STATUSES)[number];

export const PAYMENT_SHEET_METHODS = ["Stripe", "Bonifico"] as const;
export type PaymentSheetMethod = (typeof PAYMENT_SHEET_METHODS)[number];

export type PaymentSheetRole = "Giocatore" | "Staff tecnico";

export type PaymentSheetRow = {
  payment_id: string;
  player_id: string;
  school_id: string;
  school_name: string;
  updated_at: string;
  first_name: string;
  last_name: string;
  email: string;
  tax_code: string | null;
  billing_name: string | null;
  billing_address: string | null;
  billing_postal_code: string | null;
  billing_city: string | null;
  billing_province: string | null;
  billing_country: string | null;
  amount: number;
  currency: "EUR";
  paid_at: string | null;
  role: PaymentSheetRole;
  payment_status: PaymentSheetStatus;
  transaction_id: string | null;
  payment_method: PaymentSheetMethod | null;
};

export type PersonPaymentRecord = {
  id: string;
  status: string;
  provider: string;
  amount: { toString(): string } | number;
  currency: string;
  paidAt: Date | null;
  updatedAt: Date;
  providerPaymentId: string | null;
  billingName: string | null;
  billingLine1: string | null;
  billingLine2: string | null;
  billingPostalCode: string | null;
  billingCity: string | null;
  billingState: string | null;
  billingCountry: string | null;
  bankTransferReference: string | null;
  batchId?: string | null;
};

export type TeamPaymentRecord = {
  id: string;
  status: string;
  provider: string;
  paidAt: Date | null;
  updatedAt: Date;
  providerPaymentId: string | null;
  bankTransferReference: string | null;
};

export type RegistrationPaymentSource = {
  registrationId: string;
  playerId: string;
  schoolId: string;
  schoolName: string;
  firstName: string;
  lastName: string;
  email: string;
  taxCode: string | null;
  category: "PLAYER" | "STAFF";
  registrationUpdatedAt: Date;
  listedFee: FeeResolution;
  personPayments: PersonPaymentRecord[];
  teamPayment: TeamPaymentRecord | null;
};

export function pendingPaymentId(registrationId: string) {
  return `pending:${registrationId}`;
}

export function teamCoveragePaymentId(paymentId: string, registrationId: string) {
  return `teamcov:${paymentId}:${registrationId}`;
}

export function parsePaymentId(paymentId: string):
  | { kind: "payment"; id: string }
  | { kind: "pending"; registrationId: string }
  | { kind: "teamcov"; paymentId: string; registrationId: string }
  | null {
  if (paymentId.startsWith("pending:")) {
    const registrationId = paymentId.slice("pending:".length);
    return registrationId ? { kind: "pending", registrationId } : null;
  }
  if (paymentId.startsWith("teamcov:")) {
    const rest = paymentId.slice("teamcov:".length);
    const sep = rest.lastIndexOf(":");
    if (sep < 1) return null;
    const payment = rest.slice(0, sep);
    const registrationId = rest.slice(sep + 1);
    if (!payment || !registrationId) return null;
    return { kind: "teamcov", paymentId: payment, registrationId };
  }
  if (!paymentId.trim()) return null;
  return { kind: "payment", id: paymentId };
}

export function isSheetPaymentProvider(provider: string) {
  return provider === "stripe" || provider === "bank_transfer";
}

export function sheetPaymentMethod(provider: string): PaymentSheetMethod | null {
  const label = paymentMethodLabel(provider);
  if (label === "Stripe" || label === "Bonifico") return label;
  return null;
}

export function calendarDateInRome(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Rome",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function centsFromFee(fee: FeeResolution) {
  return fee.status === "ready" ? fee.cents : 0;
}

function decimalAmount(cents: number) {
  return Number(centsToDecimalString(cents));
}

function billingFrom(payment: PersonPaymentRecord) {
  const line = [payment.billingLine1, payment.billingLine2].filter((part) => part?.trim()).join(", ");
  return {
    billing_name: payment.billingName,
    billing_address: line || null,
    billing_postal_code: payment.billingPostalCode,
    billing_city: payment.billingCity,
    billing_province: payment.billingState,
    billing_country: payment.billingCountry,
  };
}

function emptyBilling() {
  return {
    billing_name: null,
    billing_address: null,
    billing_postal_code: null,
    billing_city: null,
    billing_province: null,
    billing_country: null,
  };
}

function transactionId(input: { provider: string; providerPaymentId: string | null; bankTransferReference: string | null }) {
  if (input.provider === "bank_transfer") return input.bankTransferReference;
  return input.providerPaymentId;
}

function baseRow(source: RegistrationPaymentSource, updatedAt: Date): Omit<
  PaymentSheetRow,
  "payment_id" | "amount" | "paid_at" | "payment_status" | "transaction_id" | "payment_method"
> {
  const role = paymentRoleLabel({ category: source.category, teamFee: false });
  return {
    player_id: source.playerId,
    school_id: source.schoolId,
    school_name: source.schoolName,
    updated_at: updatedAt.toISOString(),
    first_name: source.firstName,
    last_name: source.lastName,
    email: source.email,
    tax_code: source.taxCode,
    currency: "EUR",
    role: role === "Staff tecnico" ? "Staff tecnico" : "Giocatore",
    ...emptyBilling(),
  };
}

function fromPersonPayment(source: RegistrationPaymentSource, payment: PersonPaymentRecord): PaymentSheetRow | null {
  if (!isSheetPaymentProvider(payment.provider)) return null;
  if (payment.status === "FAILED") return null;
  const statusLabel = paymentStatusLabel(payment.status);
  if (statusLabel !== "Riuscito" && statusLabel !== "In attesa" && statusLabel !== "Rimborsato") return null;
  const cents = decimalToCents(payment.amount) ?? 0;
  return {
    ...baseRow(source, payment.updatedAt),
    ...(payment.batchId ? emptyBilling() : billingFrom(payment)),
    payment_id: payment.id,
    amount: decimalAmount(cents),
    paid_at: payment.paidAt && statusLabel !== "In attesa" ? calendarDateInRome(payment.paidAt) : null,
    payment_status: statusLabel,
    transaction_id: statusLabel === "In attesa" ? null : transactionId(payment),
    payment_method: sheetPaymentMethod(payment.provider),
  };
}

function fromTeamCoverage(source: RegistrationPaymentSource, payment: TeamPaymentRecord): PaymentSheetRow | null {
  if (!isSheetPaymentProvider(payment.provider)) return null;
  if (payment.status === "FAILED") return null;
  const statusLabel = paymentStatusLabel(payment.status);
  if (statusLabel !== "Riuscito" && statusLabel !== "In attesa" && statusLabel !== "Rimborsato") return null;
  return {
    ...baseRow(source, laterDate(payment.updatedAt, source.registrationUpdatedAt)),
    payment_id: teamCoveragePaymentId(payment.id, source.registrationId),
    amount: decimalAmount(centsFromFee(source.listedFee)),
    paid_at: payment.paidAt && statusLabel !== "In attesa" ? calendarDateInRome(payment.paidAt) : null,
    payment_status: statusLabel,
    transaction_id: statusLabel === "In attesa" ? null : transactionId(payment),
    payment_method: sheetPaymentMethod(payment.provider),
  };
}

function laterDate(a: Date, b: Date) {
  return a.getTime() >= b.getTime() ? a : b;
}

export function paymentRowsForRegistration(source: RegistrationPaymentSource): PaymentSheetRow[] {
  const usable = source.personPayments
    .map((payment) => fromPersonPayment(source, payment))
    .filter((row): row is PaymentSheetRow => Boolean(row));
  const refunded = usable.filter((row) => row.payment_status === "Rimborsato");
  const succeeded = usable.find((row) => row.payment_status === "Riuscito");
  const pending = usable.find((row) => row.payment_status === "In attesa");
  const teamRow = source.teamPayment ? fromTeamCoverage(source, source.teamPayment) : null;

  const covering =
    succeeded ??
    (teamRow?.payment_status === "Riuscito" ? teamRow : null) ??
    pending ??
    (teamRow?.payment_status === "In attesa" ? teamRow : null);

  const rows = [...refunded];
  if (teamRow?.payment_status === "Rimborsato") rows.push(teamRow);
  if (covering) rows.push(covering);
  else if (source.listedFee.status !== "free") {
    rows.push({
      ...baseRow(source, source.registrationUpdatedAt),
      payment_id: pendingPaymentId(source.registrationId),
      amount: decimalAmount(centsFromFee(source.listedFee)),
      paid_at: null,
      payment_status: "In attesa",
      transaction_id: null,
      payment_method: null,
    });
  }
  return rows;
}

export function listedFeeFromSource(input: {
  category: "PLAYER" | "STAFF";
  teamPlayerFeeCents: number | null;
  teamStaffFeeCents: number | null;
  editionPlayerFee: { toString(): string } | number | null | undefined;
  editionStaffFee: { toString(): string } | number | null | undefined;
}) {
  return resolveListedParticipantFee(input);
}

export function filterPaymentRows(
  rows: PaymentSheetRow[],
  filters: {
    schoolId?: string;
    stato?: PaymentSheetStatus;
    metodo?: PaymentSheetMethod;
    ruolo?: PaymentSheetRole;
    from?: string;
    to?: string;
    updatedSince?: Date;
  },
) {
  return rows.filter((row) => {
    if (filters.schoolId && row.school_id !== filters.schoolId) return false;
    if (filters.stato && row.payment_status !== filters.stato) return false;
    if (filters.metodo && row.payment_method !== filters.metodo) return false;
    if (filters.ruolo && row.role !== filters.ruolo) return false;
    if (filters.updatedSince && new Date(row.updated_at).getTime() < filters.updatedSince.getTime()) return false;
    if (filters.from || filters.to) {
      if (!row.paid_at) return false;
      if (filters.from && row.paid_at < filters.from) return false;
      if (filters.to && row.paid_at > filters.to) return false;
    }
    return true;
  });
}

function sumAmounts(rows: PaymentSheetRow[]) {
  return rows.reduce((total, row) => total + (decimalToCents(row.amount) ?? 0), 0);
}

export function summarizePaymentRows(rows: PaymentSheetRow[]) {
  const pagato = rows.filter((row) => row.payment_status === "Riuscito");
  const inAttesa = rows.filter((row) => row.payment_status === "In attesa");
  const rimborsato = rows.filter((row) => row.payment_status === "Rimborsato");
  const notRefunded = rows.filter((row) => row.payment_status !== "Rimborsato");
  const bySchool = new Map<string, { school_id: string; school_name: string; pagato: number; in_attesa: number; rimborsato: number; righe: number }>();
  for (const row of rows) {
    const current = bySchool.get(row.school_id) ?? {
      school_id: row.school_id,
      school_name: row.school_name,
      pagato: 0,
      in_attesa: 0,
      rimborsato: 0,
      righe: 0,
    };
    current.righe += 1;
    const cents = decimalToCents(row.amount) ?? 0;
    if (row.payment_status === "Riuscito") current.pagato += cents;
    if (row.payment_status === "In attesa") current.in_attesa += cents;
    if (row.payment_status === "Rimborsato") current.rimborsato += cents;
    bySchool.set(row.school_id, current);
  }
  return {
    totale: Number(centsToDecimalString(sumAmounts(pagato) + sumAmounts(inAttesa))),
    pagato: Number(centsToDecimalString(sumAmounts(pagato))),
    in_attesa: Number(centsToDecimalString(sumAmounts(inAttesa))),
    rimborsato: Number(centsToDecimalString(sumAmounts(rimborsato))),
    per_ruolo: {
      giocatore: Number(
        centsToDecimalString(sumAmounts(notRefunded.filter((row) => row.role === "Giocatore"))),
      ),
      staff_tecnico: Number(
        centsToDecimalString(sumAmounts(notRefunded.filter((row) => row.role === "Staff tecnico"))),
      ),
    },
    per_metodo: {
      stripe: Number(
        centsToDecimalString(sumAmounts(notRefunded.filter((row) => row.payment_method === "Stripe"))),
      ),
      bonifico: Number(
        centsToDecimalString(sumAmounts(notRefunded.filter((row) => row.payment_method === "Bonifico"))),
      ),
    },
    righe: rows.length,
    pagate: pagato.length,
    in_attesa_n: inAttesa.length,
    per_scuola: [...bySchool.values()].map((row) => ({
      school_id: row.school_id,
      school_name: row.school_name,
      pagato: Number(centsToDecimalString(row.pagato)),
      in_attesa: Number(centsToDecimalString(row.in_attesa)),
      rimborsato: Number(centsToDecimalString(row.rimborsato)),
      righe: row.righe,
    })),
  };
}

export function sortPaymentRows(rows: PaymentSheetRow[]) {
  return [...rows].sort((a, b) => {
    const last = a.last_name.localeCompare(b.last_name, "it");
    if (last !== 0) return last;
    const first = a.first_name.localeCompare(b.first_name, "it");
    if (first !== 0) return first;
    return a.payment_id.localeCompare(b.payment_id);
  });
}
