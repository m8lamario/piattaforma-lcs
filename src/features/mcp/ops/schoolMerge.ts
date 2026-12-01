import { STAFF_SLOT_LIMIT } from "@/features/teams/domain/staff";

export const SCHOOL_MERGE_CONFLICT_TYPES = [
  "persona_duplicata",
  "pagamento_squadra",
  "squadra_o_girone",
  "referenti_source",
  "altre_edizioni",
  "staff_oltre_limite",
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
