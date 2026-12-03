import { describe, expect, it } from "vitest";
import { parseSlotCount, planBankTransferSlots, quoteBankTransferSlots, type BankSlotPerson } from "./bank-transfer-slots";

function person(overrides: Partial<BankSlotPerson> = {}): BankSlotPerson {
  return {
    registrationId: "reg-1",
    userId: "user-1",
    category: "PLAYER",
    createdAt: 1,
    feeCents: 4000,
    skip: null,
    occupant: null,
    ...overrides,
  };
}

describe("quote posti bonifico", () => {
  it("calcola il totale dai posti e dalle quote del momento", () => {
    expect(
      quoteBankTransferSlots({
        playerSlots: 3,
        staffSlots: 1,
        playerFee: { status: "ready", cents: 4000 },
        staffFee: { status: "ready", cents: 500 },
      }),
    ).toEqual({ status: "ready", expectedCents: 12500 });
  });

  it("non imposta posti staff se la quota staff è gratuita", () => {
    expect(
      quoteBankTransferSlots({
        playerSlots: 2,
        staffSlots: 1,
        playerFee: { status: "ready", cents: 4000 },
        staffFee: { status: "free" },
      }),
    ).toEqual({ status: "staff_free" });
    expect(
      quoteBankTransferSlots({
        playerSlots: 2,
        staffSlots: 0,
        playerFee: { status: "ready", cents: 4000 },
        staffFee: { status: "free" },
      }),
    ).toEqual({ status: "ready", expectedCents: 8000 });
  });

  it("accetta solo numeri interi con almeno un posto", () => {
    expect(parseSlotCount("")).toEqual({ ok: true, value: 0 });
    expect(parseSlotCount("4")).toEqual({ ok: true, value: 4 });
    expect(parseSlotCount("4.5")).toEqual({ ok: false });
    expect(
      quoteBankTransferSlots({
        playerSlots: 0,
        staffSlots: 0,
        playerFee: { status: "ready", cents: 4000 },
        staffFee: { status: "ready", cents: 500 },
      }),
    ).toEqual({ status: "invalid" });
  });
});

describe("assegnazione posti bonifico", () => {
  it("copre i primi attivi scoperti e lascia fuori chi ha già pagato altrove", () => {
    const plan = planBankTransferSlots({
      pools: [{ id: "t1", createdAt: 1, playerSlots: 2, staffSlots: 1 }],
      people: [
        person({ registrationId: "a", userId: "ua", createdAt: 1 }),
        person({
          registrationId: "b",
          userId: "ub",
          createdAt: 2,
          skip: "other_provider",
        }),
        person({ registrationId: "c", userId: "uc", createdAt: 3 }),
        person({
          registrationId: "d",
          userId: "ud",
          createdAt: 4,
          category: "STAFF",
          feeCents: 500,
        }),
        person({ registrationId: "e", userId: "ue", createdAt: 5 }),
      ],
    });
    expect(plan.assign.map((row) => row.registrationId)).toEqual(["a", "c", "d"]);
    expect(plan.assign.map((row) => row.transferId)).toEqual(["t1", "t1", "t1"]);
    expect(plan.removePaymentIds).toEqual([]);
  });

  it("libera il posto al ritiro e lo dà al successivo", () => {
    const plan = planBankTransferSlots({
      pools: [{ id: "t1", createdAt: 1, playerSlots: 1, staffSlots: 0 }],
      people: [
        person({
          registrationId: "a",
          userId: "ua",
          createdAt: 1,
          skip: "inactive",
          occupant: { paymentId: "pay-a", transferId: "t1" },
        }),
        person({ registrationId: "b", userId: "ub", createdAt: 2 }),
      ],
    });
    expect(plan.removePaymentIds).toEqual(["pay-a"]);
    expect(plan.assign).toEqual([
      {
        registrationId: "b",
        userId: "ub",
        category: "PLAYER",
        transferId: "t1",
        cents: 4000,
        existingPaymentId: null,
      },
    ]);
  });

  it("riempie prima il bonifico più vecchio e non sposta chi è già sul posto giusto", () => {
    const plan = planBankTransferSlots({
      pools: [
        { id: "old", createdAt: 1, playerSlots: 1, staffSlots: 0 },
        { id: "new", createdAt: 2, playerSlots: 1, staffSlots: 0 },
      ],
      people: [
        person({
          registrationId: "a",
          userId: "ua",
          createdAt: 1,
          occupant: { paymentId: "pay-a", transferId: "old" },
        }),
        person({ registrationId: "b", userId: "ub", createdAt: 2 }),
      ],
    });
    expect(plan.removePaymentIds).toEqual([]);
    expect(plan.assign).toEqual([
      {
        registrationId: "b",
        userId: "ub",
        category: "PLAYER",
        transferId: "new",
        cents: 4000,
        existingPaymentId: null,
      },
    ]);
  });

  it("non occupa un posto se la persona è già coperta da un bonifico a nomi", () => {
    const plan = planBankTransferSlots({
      pools: [{ id: "t1", createdAt: 1, playerSlots: 1, staffSlots: 0 }],
      people: [
        person({ registrationId: "a", userId: "ua", createdAt: 1, skip: "name_covered" }),
        person({ registrationId: "b", userId: "ub", createdAt: 2 }),
      ],
    });
    expect(plan.assign.map((row) => row.registrationId)).toEqual(["b"]);
  });
});
