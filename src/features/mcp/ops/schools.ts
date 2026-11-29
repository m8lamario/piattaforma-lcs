import { isCertificateExpiring, isMedicalExpired } from "@/features/documents/domain/retention";
import type { LeagueSchoolStatus } from "@/features/league/domain/status";

export const INCOMPLETE_PLAYER_TYPES = [
  "certificato_mancante",
  "certificato_scaduto",
  "certificato_segnalato",
  "certificato_in_scadenza",
  "liberatoria_mancante",
] as const;

export type IncompletePlayerType = (typeof INCOMPLETE_PLAYER_TYPES)[number];

export type CertificateBucket =
  | "approvato"
  | "in_attesa"
  | "segnalato"
  | "mancante"
  | "scaduto"
  | "rifiutato"
  | "non_richiesto";

export type SchoolMemberSnapshot = {
  player_id: string;
  registration_id: string;
  nome: string;
  cognome: string;
  ruolo: "Giocatore" | "Staff tecnico";
  stato_iscrizione: string;
  certificato: { stato: CertificateBucket; scadenza: string | null };
  liberatoria: "presente" | "mancante";
};

export function isIncompletePlayerType(value: string): value is IncompletePlayerType {
  return (INCOMPLETE_PLAYER_TYPES as readonly string[]).includes(value);
}

export function schoolStatusLabel(status: LeagueSchoolStatus): string {
  switch (status) {
    case "empty":
      return "vuota";
    case "in_progress":
      return "in corso";
    case "issues":
      return "con problemi";
    case "completed":
      return "completa";
  }
}

export function joinReferentNames(names: Array<string | null | undefined>): string | null {
  const unique = [...new Set(names.map((name) => name?.trim()).filter((name): name is string => Boolean(name)))];
  return unique.length > 0 ? unique.join(", ") : null;
}

export function certificateBucket(input: {
  category: "PLAYER" | "STAFF";
  status?: string | null;
  expiresAt?: Date | null;
  aiReviewState?: string | null;
  now?: Date;
}): CertificateBucket {
  if (input.category === "STAFF") return "non_richiesto";
  if (input.aiReviewState === "FLAGGED") return "segnalato";
  const now = input.now ?? new Date();
  if (input.status === "APPROVED" && isMedicalExpired(input.expiresAt ?? null, now)) return "scaduto";
  if (input.status === "EXPIRED") return "scaduto";
  if (input.status === "APPROVED") return "approvato";
  if (input.status === "REJECTED") return "rifiutato";
  if (
    input.status === "UPLOADED" ||
    input.status === "PROCESSING" ||
    input.status === "PENDING_REVIEW" ||
    input.status === "PREVALIDATED"
  ) {
    return "in_attesa";
  }
  return "mancante";
}

export function memberMatchesIncomplete(
  member: SchoolMemberSnapshot,
  tipo: IncompletePlayerType,
  input: { expiresAt?: Date | null; days: number; now?: Date },
): boolean {
  const now = input.now ?? new Date();
  switch (tipo) {
    case "certificato_mancante":
      return member.certificato.stato === "mancante";
    case "certificato_scaduto":
      return member.certificato.stato === "scaduto";
    case "certificato_segnalato":
      return member.certificato.stato === "segnalato";
    case "certificato_in_scadenza":
      return member.certificato.stato === "approvato" && isCertificateExpiring(input.expiresAt ?? null, input.days, now);
    case "liberatoria_mancante":
      return member.liberatoria === "mancante";
  }
}

export function countSchoolCertificates(members: SchoolMemberSnapshot[]) {
  const players = members.filter((member) => member.ruolo === "Giocatore");
  return {
    n_iscritti: members.length,
    n_certificati_approvati: players.filter((member) => member.certificato.stato === "approvato").length,
    n_in_attesa: players.filter((member) => member.certificato.stato === "in_attesa").length,
    n_segnalati: players.filter((member) => member.certificato.stato === "segnalato").length,
    n_mancanti: players.filter((member) => member.certificato.stato === "mancante").length,
    n_liberatorie_presenti: members.filter((member) => member.liberatoria === "presente").length,
    n_liberatorie_mancanti: members.filter((member) => member.liberatoria === "mancante").length,
  };
}

const SENSITIVE_SCHOOL_KEYS = [
  "email",
  "tax_code",
  "fiscalCode",
  "codice_fiscale",
  "telefono",
  "phone",
  "indirizzo",
  "address",
  "aiFlagReason",
  "motivo",
];

export function schoolPayloadHasSensitiveKeys(payload: unknown): boolean {
  const keys = new Set<string>();
  collectKeys(payload, keys);
  return SENSITIVE_SCHOOL_KEYS.some((key) => keys.has(key));
}

function collectKeys(value: unknown, keys: Set<string>) {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, keys);
    return;
  }
  for (const [key, nested] of Object.entries(value)) {
    keys.add(key);
    collectKeys(nested, keys);
  }
}
