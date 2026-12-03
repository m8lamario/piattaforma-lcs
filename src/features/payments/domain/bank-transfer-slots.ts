import type { FeeResolution } from "@/features/payments/domain/fees";

export const MAX_BANK_SLOTS = 200;

export type BankSlotPool = {
  id: string;
  createdAt: number;
  playerSlots: number;
  staffSlots: number;
};

export type BankSlotPerson = {
  registrationId: string;
  userId: string;
  category: "PLAYER" | "STAFF";
  createdAt: number;
  feeCents: number | null;
  skip: "inactive" | "other_provider" | "name_covered" | "free" | "fee_missing" | null;
  occupant: { paymentId: string; transferId: string } | null;
};

export type BankSlotAssignment = {
  registrationId: string;
  userId: string;
  category: "PLAYER" | "STAFF";
  transferId: string;
  cents: number;
  existingPaymentId: string | null;
};

export function parseSlotCount(raw: string): { ok: true; value: number } | { ok: false } {
  const text = raw.trim();
  if (text === "") return { ok: true, value: 0 };
  if (!/^\d+$/.test(text)) return { ok: false };
  const value = Number(text);
  if (!Number.isInteger(value) || value < 0 || value > MAX_BANK_SLOTS) return { ok: false };
  return { ok: true, value };
}

export function quoteBankTransferSlots(input: {
  playerSlots: number;
  staffSlots: number;
  playerFee: FeeResolution;
  staffFee: FeeResolution;
}): { status: "ready"; expectedCents: number } | { status: "invalid" } | { status: "fee_missing" } | { status: "staff_free" } {
  const { playerSlots, staffSlots, playerFee, staffFee } = input;
  if (
    !Number.isInteger(playerSlots) ||
    !Number.isInteger(staffSlots) ||
    playerSlots < 0 ||
    staffSlots < 0 ||
    playerSlots > MAX_BANK_SLOTS ||
    staffSlots > MAX_BANK_SLOTS ||
    playerSlots + staffSlots < 1
  ) {
    return { status: "invalid" };
  }
  if (staffFee.status === "free" && staffSlots > 0) return { status: "staff_free" };
  if (playerSlots > 0 && playerFee.status !== "ready") return { status: "fee_missing" };
  if (staffSlots > 0 && staffFee.status !== "ready") return { status: "fee_missing" };
  const playerCents = playerSlots > 0 && playerFee.status === "ready" ? playerFee.cents : 0;
  const staffCents = staffSlots > 0 && staffFee.status === "ready" ? staffFee.cents : 0;
  return { status: "ready", expectedCents: playerSlots * playerCents + staffSlots * staffCents };
}

export function planBankTransferSlots(input: {
  pools: readonly BankSlotPool[];
  people: readonly BankSlotPerson[];
}): {
  removePaymentIds: string[];
  assign: BankSlotAssignment[];
} {
  const pools = [...input.pools]
    .filter((pool) => pool.playerSlots > 0 || pool.staffSlots > 0)
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));

  const remaining = new Map(
    pools.map((pool) => [pool.id, { player: pool.playerSlots, staff: pool.staffSlots }]),
  );

  function takePool(category: "PLAYER" | "STAFF") {
    const key = category === "STAFF" ? "staff" : "player";
    for (const pool of pools) {
      const left = remaining.get(pool.id);
      if (!left || left[key] <= 0) continue;
      left[key] -= 1;
      return pool.id;
    }
    return null;
  }

  const eligible = input.people
    .filter((person) => person.skip === null && person.feeCents != null && person.feeCents > 0)
    .sort((a, b) => a.createdAt - b.createdAt || a.registrationId.localeCompare(b.registrationId));

  const desired = new Map<string, BankSlotAssignment>();
  for (const person of eligible) {
    const transferId = takePool(person.category);
    if (!transferId || person.feeCents == null) continue;
    const existing = person.occupant;
    desired.set(person.registrationId, {
      registrationId: person.registrationId,
      userId: person.userId,
      category: person.category,
      transferId,
      cents: person.feeCents,
      existingPaymentId: existing && existing.transferId === transferId ? existing.paymentId : null,
    });
  }

  const removePaymentIds: string[] = [];
  for (const person of input.people) {
    if (!person.occupant) continue;
    const want = desired.get(person.registrationId);
    if (!want || want.transferId !== person.occupant.transferId) {
      removePaymentIds.push(person.occupant.paymentId);
    }
  }

  return {
    removePaymentIds,
    assign: [...desired.values()].filter((row) => row.existingPaymentId == null),
  };
}
