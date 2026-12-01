import { STAFF_SLOT_LIMIT } from "@/features/teams/domain/staff";

export const SCHOOL_MERGE_CONFLICT_TYPES = [
  "persona_duplicata",
  "pagamento_squadra",
  "squadra_o_girone",
  "referenti_source",
  "altre_edizioni",
  "staff_oltre_limite",
  "invito_pendente",
] as const;

export type SchoolMergeConflictType = (typeof SCHOOL_MERGE_CONFLICT_TYPES)[number];

export type SchoolMergeConflict = {
  tipo: SchoolMergeConflictType;
  bloccante: boolean;
  dettaglio: string;
  player_id_source?: string;
  player_id_target?: string;
  email_masked?: string;
};

export type MergePerson = {
  player_id: string;
  user_id: string;
  email: string;
  firstName: string;
  lastName: string;
  birthDate: Date | null;
  category: "PLAYER" | "STAFF";
};

export function normalizeMergeName(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

export function personIdentityKey(person: Pick<MergePerson, "firstName" | "lastName" | "birthDate">) {
  if (!person.birthDate) return null;
  const birth = person.birthDate.toISOString().slice(0, 10);
  return `${normalizeMergeName(person.firstName)}|${normalizeMergeName(person.lastName)}|${birth}`;
}

export function findDuplicatePeople(source: MergePerson[], target: MergePerson[]): SchoolMergeConflict[] {
  const targetByEmail = new Map(target.map((row) => [row.email.trim().toLowerCase(), row]));
  const targetByIdentity = new Map<string, MergePerson>();
  for (const row of target) {
    const key = personIdentityKey(row);
    if (key) targetByIdentity.set(key, row);
  }
  const seen = new Set<string>();
  const conflicts: SchoolMergeConflict[] = [];
  for (const row of source) {
    const email = row.email.trim().toLowerCase();
    const identity = personIdentityKey(row);
    const byEmail = email ? targetByEmail.get(email) : undefined;
    const byIdentity = identity ? targetByIdentity.get(identity) : undefined;
    const match = byEmail ?? byIdentity;
    if (!match) continue;
    const key = `${row.player_id}:${match.player_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    conflicts.push({
      tipo: "persona_duplicata",
      bloccante: false,
      dettaglio: byEmail
        ? "Stessa persona (stessa email) già iscritta nella scuola da tenere. Non si fondono gli account."
        : "Stessa persona (nome, cognome e data di nascita) già iscritta nella scuola da tenere. Non si fondono gli account.",
      player_id_source: row.player_id,
      player_id_target: match.player_id,
    });
  }
  return conflicts;
}

export function duplicatePlayerIds(conflicts: SchoolMergeConflict[]) {
  return new Set(conflicts.filter((row) => row.tipo === "persona_duplicata" && row.player_id_source).map((row) => row.player_id_source!));
}

export function staffLimitConflict(sourceStaff: number, targetStaff: number): SchoolMergeConflict | null {
  if (sourceStaff + targetStaff <= STAFF_SLOT_LIMIT) return null;
  return {
    tipo: "staff_oltre_limite",
    bloccante: true,
    dettaglio: `Lo staff tecnico unito supererebbe il limite di ${STAFF_SLOT_LIMIT} (${targetStaff} sulla scuola da tenere + ${sourceStaff} da spostare).`,
  };
}

export function sharedEditionId(
  sourceEditionIds: string[],
  targetEditionIds: string[],
  requested?: string,
): { ok: true; editionId: string } | { ok: false; reason: "different_editions" | "edition_ambiguous" } {
  const source = new Set(sourceEditionIds);
  const target = new Set(targetEditionIds);
  const shared = [...source].filter((id) => target.has(id));
  if (requested) {
    if (!shared.includes(requested)) return { ok: false, reason: "different_editions" };
    return { ok: true, editionId: requested };
  }
  if (shared.length === 0) return { ok: false, reason: "different_editions" };
  if (shared.length > 1) return { ok: false, reason: "edition_ambiguous" };
  return { ok: true, editionId: shared[0]! };
}

export function mergeHasBlockingConflict(conflicts: SchoolMergeConflict[]) {
  return conflicts.some((row) => row.bloccante);
}

export function paymentSummary(statuses: string[]) {
  if (statuses.some((status) => status === "SUCCEEDED")) return "Riuscito";
  if (statuses.some((status) => status === "REFUNDED")) return "Rimborsato";
  if (statuses.some((status) => status === "PENDING")) return "In attesa";
  if (statuses.length > 0) return "Non riuscito";
  return "nessuno";
}

export function pendingInviteConflict(sourceEmails: string[], targetEmails: string[]): SchoolMergeConflict | null {
  const target = new Set(targetEmails.map((email) => email.trim().toLowerCase()).filter(Boolean));
  const n = sourceEmails.filter((email) => target.has(email.trim().toLowerCase())).length;
  if (n === 0) return null;
  return {
    tipo: "invito_pendente",
    bloccante: false,
    dettaglio: `Inviti in attesa con la stessa email su entrambe le scuole: ${n}. Non si uniscono; quelli della source verranno scaduti.`,
  };
}

export class SchoolMergeStepError extends Error {
  readonly step: string;
  override readonly cause: unknown;

  constructor(step: string, cause: unknown) {
    super(step);
    this.name = "SchoolMergeStepError";
    this.step = step;
    this.cause = cause;
  }
}

export async function runMergeStep<T>(step: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (cause) {
    throw new SchoolMergeStepError(step, cause);
  }
}

function errorText(error: unknown) {
  const parts: string[] = [];
  if (error instanceof Error) parts.push(error.message, error.name);
  if (error && typeof error === "object") {
    if ("code" in error && typeof error.code === "string") parts.push(error.code);
    if ("meta" in error) parts.push(JSON.stringify(error.meta));
  }
  return parts.join(" ");
}

export function describeSchoolMergeFailure(error: unknown): { step: string; detail: string } {
  const step = error instanceof SchoolMergeStepError ? error.step : "transazione";
  const inner = error instanceof SchoolMergeStepError ? error.cause : error;
  const text = errorText(inner);
  if (/expired transaction|timed out|P2028|P2024|timeout was \d/i.test(text)) {
    return { step, detail: "la transazione è scaduta prima di completare tutti i passaggi" };
  }
  if (/PlayerInvite_pending_team_email|pending_team_email/i.test(text)) {
    return { step, detail: "invito in attesa già presente sulla scuola da tenere" };
  }
  if (/TeamBankTransfer_teamId_reference|teamId_reference/i.test(text)) {
    return { step, detail: "bonifico di squadra con lo stesso riferimento già presente sulla scuola da tenere" };
  }
  if (/STAFF_LIMIT_REACHED/i.test(text)) {
    return { step, detail: "lo staff tecnico unito supererebbe il limite di 5" };
  }
  if (/COACH_INVALID/i.test(text)) {
    return { step, detail: "allenatore non valido sulla squadra di destinazione" };
  }
  if (/P2002|unique constraint|duplicate key/i.test(text)) {
    return { step, detail: "vincolo di unicità" };
  }
  if (/P2003|foreign key/i.test(text)) {
    return { step, detail: "vincolo di chiave esterna" };
  }
  return { step, detail: "errore di database durante il passaggio" };
}
