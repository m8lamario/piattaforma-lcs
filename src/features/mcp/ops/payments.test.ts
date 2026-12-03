import { describe, expect, it } from "vitest";
import { resolveListedParticipantFee } from "@/features/payments/domain/fees";
import {
  calendarDateInRome,
  filterPaymentRows,
  parsePaymentId,
  paymentRowsForRegistration,
  pendingPaymentId,
  summarizePaymentRows,
  teamCoveragePaymentId,
  type RegistrationPaymentSource,
} from "./payments";

const fee = resolveListedParticipantFee({
  category: "PLAYER",
  teamPlayerFeeCents: 3200,
  teamStaffFeeCents: null,
  editionPlayerFee: "40.00",
  editionStaffFee: "5.00",
});

function source(overrides: Partial<RegistrationPaymentSource> = {}): RegistrationPaymentSource {
  return {
    registrationId: "reg_1",
    playerId: "pl_1",
    schoolId: "sch_1",
    schoolName: "Liceo Demo",
    firstName: "Anna",
    lastName: "Rossi",
    email: "anna@example.test",
    taxCode: "RSSNNA00A41H501X",
    category: "PLAYER",
    registrationUpdatedAt: new Date("2026-03-01T10:00:00.000Z"),
    listedFee: fee,
    personPayments: [],
    teamPayment: null,
    ...overrides,
  };
}

describe("righe pagamento MCP", () => {
  it("usa Payment.id sulla riga persona e non emette la quota squadra", () => {
    const rows = paymentRowsForRegistration(
      source({
        personPayments: [
          {
            id: "pay_1",
            status: "SUCCEEDED",
            provider: "stripe",
            amount: "32.00",
            currency: "EUR",
            paidAt: new Date("2026-03-10T23:30:00.000Z"),
            updatedAt: new Date("2026-03-10T23:30:00.000Z"),
            providerPaymentId: "pi_abc",
            billingName: "Mario Rossi",
            billingLine1: "Via Roma 1",
            billingLine2: null,
            billingPostalCode: "25121",
            billingCity: "Brescia",
            billingState: "BS",
            billingCountry: "IT",
            bankTransferReference: null,
          },
        ],
      }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.payment_id).toBe("pay_1");
    expect(rows[0]?.payment_status).toBe("Riuscito");
    expect(rows[0]?.payment_method).toBe("Stripe");
    expect(rows[0]?.amount).toBe(32);
    expect(rows[0]?.paid_at).toBe(calendarDateInRome(new Date("2026-03-10T23:30:00.000Z")));
    expect(rows[0]?.tax_code).toBe("RSSNNA00A41H501X");
    expect(rows[0]?.role).toBe("Giocatore");
  });

  it("esplode la copertura TEAM in teamcov e usa la quota individuale", () => {
    const rows = paymentRowsForRegistration(
      source({
        teamPayment: {
          id: "team_pay",
          status: "SUCCEEDED",
          provider: "bank_transfer",
          paidAt: new Date("2026-04-01T08:00:00.000Z"),
          updatedAt: new Date("2026-04-01T08:00:00.000Z"),
          providerPaymentId: null,
          bankTransferReference: "Pagamento Foppa",
        },
      }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.payment_id).toBe(teamCoveragePaymentId("team_pay", "reg_1"));
    expect(rows[0]?.transaction_id).toBe("Pagamento Foppa");
    expect(rows[0]?.amount).toBe(32);
    expect(rows[0]?.payment_method).toBe("Bonifico");
    expect(rows[0]?.billing_name).toBeNull();
  });

  it("emette pending: senza pagamento e ignora stub e FAILED", () => {
    const rows = paymentRowsForRegistration(
      source({
        personPayments: [
          {
            id: "fail_1",
            status: "FAILED",
            provider: "stripe",
            amount: "32.00",
            currency: "EUR",
            paidAt: null,
            updatedAt: new Date("2026-03-02T00:00:00.000Z"),
            providerPaymentId: "pi_fail",
            billingName: null,
            billingLine1: null,
            billingLine2: null,
            billingPostalCode: null,
            billingCity: null,
            billingState: null,
            billingCountry: null,
            bankTransferReference: null,
          },
          {
            id: "stub_1",
            status: "SUCCEEDED",
            provider: "stub",
            amount: "32.00",
            currency: "EUR",
            paidAt: new Date(),
            updatedAt: new Date(),
            providerPaymentId: "stub",
            billingName: null,
            billingLine1: null,
            billingLine2: null,
            billingPostalCode: null,
            billingCity: null,
            billingState: null,
            billingCountry: null,
            bankTransferReference: null,
          },
        ],
      }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.payment_id).toBe(pendingPaymentId("reg_1"));
    expect(rows[0]?.payment_status).toBe("In attesa");
    expect(rows[0]?.payment_method).toBeNull();
    expect(rows[0]?.paid_at).toBeNull();
    expect(rows[0]?.amount).toBe(32);
  });

  it("tiene i rimborsati e ricalcola gli aggregati come le formule S:T", () => {
    const rows = [
      ...paymentRowsForRegistration(
        source({
          personPayments: [
            {
              id: "ref_1",
              status: "REFUNDED",
              provider: "stripe",
              amount: "20.00",
              currency: "EUR",
              paidAt: new Date("2026-01-01T12:00:00.000Z"),
              updatedAt: new Date("2026-02-01T12:00:00.000Z"),
              providerPaymentId: "pi_old",
              billingName: null,
              billingLine1: null,
              billingLine2: null,
              billingPostalCode: null,
              billingCity: null,
              billingState: null,
              billingCountry: null,
              bankTransferReference: null,
            },
            {
              id: "pay_2",
              status: "SUCCEEDED",
              provider: "stripe",
              amount: "31.00",
              currency: "EUR",
              paidAt: new Date("2026-03-01T12:00:00.000Z"),
              updatedAt: new Date("2026-03-01T12:00:00.000Z"),
              providerPaymentId: "pi_new",
              billingName: null,
              billingLine1: null,
              billingLine2: null,
              billingPostalCode: null,
              billingCity: null,
              billingState: null,
              billingCountry: null,
              bankTransferReference: null,
            },
          ],
        }),
      ),
      ...paymentRowsForRegistration(
        source({
          registrationId: "reg_2",
          playerId: "pl_2",
          firstName: "Luca",
          lastName: "Bianchi",
          email: "luca@example.test",
          taxCode: null,
          category: "STAFF",
          listedFee: resolveListedParticipantFee({
            category: "STAFF",
            teamPlayerFeeCents: null,
            teamStaffFeeCents: null,
            editionPlayerFee: "40.00",
            editionStaffFee: "5.00",
          }),
        }),
      ),
    ];
    const summary = summarizePaymentRows(rows);
    expect(summary.righe).toBe(3);
    expect(summary.pagate).toBe(1);
    expect(summary.in_attesa_n).toBe(1);
    expect(summary.pagato).toBe(31);
    expect(summary.in_attesa).toBe(5);
    expect(summary.totale).toBe(36);
    expect(summary.rimborsato).toBe(20);
    expect(summary.per_ruolo.giocatore).toBe(31);
    expect(summary.per_ruolo.staff_tecnico).toBe(5);
    expect(summary.per_metodo.stripe).toBe(31);
  });

  it("non lascia una riga in attesa per lo staff gratuito", () => {
    const rows = paymentRowsForRegistration(
      source({
        category: "STAFF",
        listedFee: { status: "free" },
      }),
    );
    expect(rows).toEqual([]);
  });

  it("con from/to esclude le righe senza data", () => {
    const rows = paymentRowsForRegistration(source());
    expect(filterPaymentRows(rows, { from: "2026-01-01" })).toHaveLength(0);
    expect(filterPaymentRows(rows, {})).toHaveLength(1);
  });

  it("mantiene payment_id unici per pending e teamcov", () => {
    const pendingA = paymentRowsForRegistration(source({ registrationId: "reg_a" }));
    const pendingB = paymentRowsForRegistration(source({ registrationId: "reg_b", playerId: "pl_b" }));
    const team = {
      id: "team_pay",
      status: "SUCCEEDED" as const,
      provider: "stripe",
      paidAt: new Date("2026-04-01T08:00:00.000Z"),
      updatedAt: new Date("2026-04-01T08:00:00.000Z"),
      providerPaymentId: "pi_team",
      bankTransferReference: null,
    };
    const coveredA = paymentRowsForRegistration(source({ registrationId: "reg_c", teamPayment: team }));
    const coveredB = paymentRowsForRegistration(
      source({ registrationId: "reg_d", playerId: "pl_d", teamPayment: team }),
    );
    const ids = [...pendingA, ...pendingB, ...coveredA, ...coveredB].map((row) => row.payment_id);
    expect(ids).toEqual([
      pendingPaymentId("reg_a"),
      pendingPaymentId("reg_b"),
      teamCoveragePaymentId("team_pay", "reg_c"),
      teamCoveragePaymentId("team_pay", "reg_d"),
    ]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("analizza gli id sintetici", () => {
    expect(parsePaymentId("pay_1")).toEqual({ kind: "payment", id: "pay_1" });
    expect(parsePaymentId("pending:reg_1")).toEqual({ kind: "pending", registrationId: "reg_1" });
    expect(parsePaymentId("teamcov:team_pay:reg_1")).toEqual({
      kind: "teamcov",
      paymentId: "team_pay",
      registrationId: "reg_1",
    });
  });
});
