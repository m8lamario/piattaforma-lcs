import type { EmailTemplateKey } from "@/features/emails/domain/catalog";
import { AI_EMAIL_MAX_RECIPIENTS } from "./confirm";
import { INCOMPLETE_PLAYER_TYPES, type IncompletePlayerType } from "./schools";

export const AI_EMAIL_TEMPLATE_IDS = [
  "certificato_segnalato",
  "certificato_mancante",
  "certificato_in_scadenza",
  "liberatoria_mancante",
  "liberatorie_aggiornate",
  "comunicazione_generale",
] as const;

export type AiEmailTemplateId = (typeof AI_EMAIL_TEMPLATE_IDS)[number];

export const AI_EMAIL_TEMPLATE_KEYS: Record<AiEmailTemplateId, EmailTemplateKey> = {
  certificato_segnalato: "CERTIFICATO_SEGNALATO",
  certificato_mancante: "CERTIFICATO_MANCANTE",
  certificato_in_scadenza: "CERTIFICATO_IN_SCADENZA",
  liberatoria_mancante: "LIBERATORIA_MANCANTE",
  liberatorie_aggiornate: "LIBERATORIE_AGGIORNATE",
  comunicazione_generale: "COMUNICAZIONE_GENERALE",
};

export function isAiEmailTemplateId(value: string): value is AiEmailTemplateId {
  return (AI_EMAIL_TEMPLATE_IDS as readonly string[]).includes(value);
}

export function templateIdFromKey(key: string): AiEmailTemplateId | null {
  const found = (Object.entries(AI_EMAIL_TEMPLATE_KEYS) as Array<[AiEmailTemplateId, EmailTemplateKey]>).find(
    ([, catalog]) => catalog === key,
  );
  return found?.[0] ?? null;
}

export function segmentTypeForTemplate(templateId: AiEmailTemplateId): IncompletePlayerType | null {
  if (templateId === "certificato_segnalato") return "certificato_segnalato";
  if (templateId === "certificato_mancante") return "certificato_mancante";
  if (templateId === "certificato_in_scadenza") return "certificato_in_scadenza";
  if (templateId === "liberatoria_mancante") return "liberatoria_mancante";
  return null;
}

export function isPlatformEmailUser<T extends { lifecycleStatus?: string | null; email?: string | null }>(
  user: T | null | undefined,
): user is T & { email: string } {
  return Boolean(user?.lifecycleStatus === "ACTIVE" && user.email);
}

export function finalizeEmailRecipients<T extends { userId: string }>(
  recipients: T[],
): { ok: true; recipients: T[] } | { ok: false; reason: "too_many" | "no_recipients" } {
  const unique = new Map<string, T>();
  for (const row of recipients) unique.set(row.userId, row);
  const list = [...unique.values()];
  if (list.length === 0) return { ok: false, reason: "no_recipients" };
  if (list.length > AI_EMAIL_MAX_RECIPIENTS) return { ok: false, reason: "too_many" };
  return { ok: true, recipients: list };
}

export function defaultEmailBody(templateId: AiEmailTemplateId) {
  switch (templateId) {
    case "certificato_segnalato":
      return "Carica di nuovo un certificato valido dalla tua area personale.";
    case "certificato_mancante":
      return "Carica il certificato richiesto dalla tua edizione.";
    case "certificato_in_scadenza":
      return "Rinnova il certificato prima della scadenza.";
    case "liberatoria_mancante":
      return "Completa il passo delle liberatorie dalla tua area personale.";
    case "liberatorie_aggiornate":
      return "Le liberatorie sono state aggiornate. Altri aggiornamenti arriveranno in area personale.";
    case "comunicazione_generale":
      return "";
  }
}

export { INCOMPLETE_PLAYER_TYPES };
