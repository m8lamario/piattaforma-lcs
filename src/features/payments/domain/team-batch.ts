import { isActiveForBankTransfer } from "@/features/payments/domain/bank-transfer";
import { formatEuro, type FeeResolution, type PaymentMode } from "@/features/payments/domain/fees";
import type { Actor } from "@/shared/authz/types";
import type { ParticipantCategory } from "@/features/teams/domain/staff";

export const TEAM_BATCH_TTL_MS = 30 * 60 * 1000;
export const TEAM_BATCH_EXPIRE_BUFFER_MS = 30_000;
export const TEAM_BATCH_IDEMPOTENCY_PREFIX = "team-batch:";

export type TeamBatchBlockReason =
  | "withdrawn"
  | "paid"
  | "free"
  | "missing"
  | "not_due"
  | "batch_open"
  | "team_covered";

export type TeamBatchPersonInput = {
  registrationId: string;
  userId: string;
  category: ParticipantCategory;
  firstName: string;
  lastName: string;
  status: string;
  playerSucceeded: boolean;
  inOpenBatch: boolean;
  fee: FeeResolution;
};

export type TeamBatchPersonView = TeamBatchPersonInput & {
  payable: boolean;
  covered: boolean;
  reason: TeamBatchBlockReason | null;
  cents: number;
  name: string;
};

export function teamBatchAvailable(paymentMode: PaymentMode) {
  return paymentMode === "PLAYER" || paymentMode === "BOTH";
}

export function isIsolatedTeamBatchChild(payment: { batchId?: string | null }) {
  return Boolean(payment.batchId);
}

export function actorIsTeamRepresentative(
  actor: Pick<Actor, "userId" | "roles">,
  team: { id: string; representativeUserId: string | null },
) {
  if (team.representativeUserId === actor.userId) return true;
  return actor.roles.some((role) => role.role === "TEAM_REPRESENTATIVE" && role.teamId === team.id);
}

export function teamBatchPersonCovered(
  person: Pick<TeamBatchPersonInput, "playerSucceeded" | "fee">,
  input: { paymentMode: PaymentMode; teamSucceeded: boolean },
) {
  if (person.fee.status === "free") return true;
  if (person.playerSucceeded) return true;
  if (input.teamSucceeded && (input.paymentMode === "BOTH" || input.paymentMode === "TEAM")) return true;
  return false;
}

export function evaluateTeamBatchPerson(
  person: TeamBatchPersonInput,
  input: { paymentMode: PaymentMode; teamSucceeded: boolean },
): TeamBatchPersonView {
  const name = `${person.firstName} ${person.lastName}`.trim();
  const covered = teamBatchPersonCovered(person, input);
  if (!teamBatchAvailable(input.paymentMode)) {
    return { ...person, payable: false, covered, reason: "not_due", cents: 0, name };
  }
  if (input.paymentMode === "BOTH" && input.teamSucceeded) {
    return { ...person, payable: false, covered: true, reason: "team_covered", cents: 0, name };
  }
  if (!isActiveForBankTransfer(person.status)) {
    return { ...person, payable: false, covered, reason: "withdrawn", cents: 0, name };
  }
  if (person.playerSucceeded) {
    return { ...person, payable: false, covered: true, reason: "paid", cents: 0, name };
  }
  if (person.inOpenBatch) {
    return { ...person, payable: false, covered, reason: "batch_open", cents: 0, name };
  }
  if (person.fee.status === "free") {
    return { ...person, payable: false, covered: true, reason: "free", cents: 0, name };
  }
  if (person.fee.status === "missing") {
    return { ...person, payable: false, covered, reason: "missing", cents: 0, name };
  }
  if (person.fee.status !== "ready") {
    return { ...person, payable: false, covered, reason: "not_due", cents: 0, name };
  }
  return { ...person, payable: true, covered: false, reason: null, cents: person.fee.cents, name };
}

export function summarizeTeamBatch(people: readonly TeamBatchPersonView[]) {
  const due = people.filter((person) => person.payable);
  return {
    covered: people.filter((person) => person.covered).length,
    dueCount: due.length,
    residualCents: due.reduce((sum, person) => sum + person.cents, 0),
    total: people.length,
  };
}

export function teamBatchSelectionCounts(selected: readonly { category: ParticipantCategory }[]) {
  return {
    players: selected.filter((row) => row.category === "PLAYER").length,
    staff: selected.filter((row) => row.category === "STAFF").length,
  };
}

export function teamBatchLineItemName(count: number) {
  return `Quote squadra (${count} ${count === 1 ? "persona" : "persone"})`;
}

export function teamBatchExpiresAt(now = new Date()) {
  return new Date(now.getTime() + TEAM_BATCH_TTL_MS + TEAM_BATCH_EXPIRE_BUFFER_MS);
}

export function teamBatchIdempotencyKey(batchId: string) {
  return `${TEAM_BATCH_IDEMPOTENCY_PREFIX}${batchId}`;
}

export function currenciesMatch(left: string | null | undefined, right: string | null | undefined) {
  if (!left || !right) return false;
  return left.trim().toUpperCase() === right.trim().toUpperCase();
}

export function formatTeamBatchAmount(cents: number, currency = "EUR") {
  return `${formatEuro(cents)} ${currency}`;
}

export function sameRegistrationSet(left: readonly string[], right: readonly string[]) {
  if (left.length !== right.length) return false;
  const other = new Set(right);
  return left.every((id) => other.has(id));
}
