import type { EmailTemplateKey } from "@/features/emails/domain/catalog";
import { defaultEmailTemplates, renderEmailContent } from "@/features/emails/domain/templates";
import { escapeHtml } from "@/features/emails/domain/html";
import { appOrigin } from "@/shared/config/app";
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
      return "Ciao {{nome}}, il certificato caricato richiede un controllo.\n\n{{summary}}\n\nCarica di nuovo un certificato valido dalla tua area personale.";
    case "certificato_mancante":
      return "Ciao {{nome}}, manca ancora il certificato richiesto dalla tua edizione. Caricalo dalla tua area personale.";
    case "certificato_in_scadenza":
      return "Ciao {{nome}}, il certificato scade a breve. Rinnovalo prima della scadenza dalla tua area personale.";
    case "liberatoria_mancante":
      return "Ciao {{nome}}, manca ancora il passo delle liberatorie. Completalo dalla sezione consensi della tua area personale.";
    case "liberatorie_aggiornate":
      return "Ciao {{nome}}, ti informiamo che le liberatorie della Lega Calcio Studenti sono state modificate. Puoi rivedere i consensi che hai dato e, se vuoi, modificarli in qualsiasi momento dall'apposita sezione della tua area personale. Nei prossimi giorni ti invieremo altri aggiornamenti. Lo staff LCS";
    case "comunicazione_generale":
      return "";
  }
}

export const AI_EMAIL_PLACEHOLDER_KEYS = ["nome", "cognome", "scuola", "link_area", "summary", "title"] as const;

const PLACEHOLDER_RE = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}|\{([a-zA-Z0-9_]+)\}/g;

export function areaPathForTemplate(templateId: AiEmailTemplateId) {
  if (templateId === "liberatorie_aggiornate" || templateId === "liberatoria_mancante") return "/area/consensi";
  return "/area";
}

export function areaUrlForTemplate(templateId: AiEmailTemplateId, origin = appOrigin()) {
  return `${origin.replace(/\/$/, "")}${areaPathForTemplate(templateId)}`;
}

export type AiEmailPlaceholderValues = {
  nome?: string;
  cognome?: string;
  scuola?: string;
  link_area?: string;
  summary?: string;
  title?: string;
};

export function substituteAiEmailPlaceholders(text: string, vars: AiEmailPlaceholderValues) {
  const values: Record<string, string> = {};
  for (const key of AI_EMAIL_PLACEHOLDER_KEYS) {
    values[key] = (vars[key] ?? "").trim();
  }
  const replaced = text.replace(PLACEHOLDER_RE, (full, doubleKey: string | undefined, singleKey: string | undefined) => {
    const key = (doubleKey || singleKey || "").toLowerCase();
    if (!(key in values)) return full;
    return values[key] ?? "";
  });
  return replaced.replace(/[ \t]+([,.;:!?])/g, "$1").replace(/[ \t]{2,}/g, " ");
}

export function escapedPlaceholderValues(vars: AiEmailPlaceholderValues): AiEmailPlaceholderValues {
  return {
    nome: escapeHtml(vars.nome ?? ""),
    cognome: escapeHtml(vars.cognome ?? ""),
    scuola: escapeHtml(vars.scuola ?? ""),
    link_area: escapeHtml(vars.link_area ?? ""),
    summary: escapeHtml(vars.summary ?? ""),
    title: escapeHtml(vars.title ?? ""),
  };
}

export function assembleAiEmail(input: {
  templateId: AiEmailTemplateId;
  oggetto?: string;
  corpo?: string;
  recipient: { firstName: string; lastName: string; schoolName: string };
  extra?: { summary?: string };
}) {
  const template = defaultEmailTemplates()[AI_EMAIL_TEMPLATE_KEYS[input.templateId]];
  const placeholders: AiEmailPlaceholderValues = {
    nome: input.recipient.firstName,
    cognome: input.recipient.lastName,
    scuola: input.recipient.schoolName,
    link_area: areaUrlForTemplate(input.templateId),
    summary: input.extra?.summary ?? "",
    title: input.oggetto ?? "",
  };
  const bodySource = input.corpo?.trim() ? input.corpo : defaultEmailBody(input.templateId);
  const subjectSource = input.oggetto?.trim() ? input.oggetto : template.subject;
  const customTextRaw = substituteAiEmailPlaceholders(bodySource, placeholders);
  const customSubject = substituteAiEmailPlaceholders(subjectSource, placeholders);
  const areaUrl = placeholders.link_area || "";
  const customText =
    areaUrl && !customTextRaw.includes(areaUrl) ? `${customTextRaw}\n\n${areaUrl}` : customTextRaw;
  return renderEmailContent({
    template,
    variables: {
      nome: placeholders.nome || "",
      cognome: placeholders.cognome || "",
      firstName: placeholders.nome || "",
      lastName: placeholders.cognome || "",
      schoolName: placeholders.scuola || "",
      areaUrl: placeholders.link_area || "",
      title: customSubject,
      body: customText,
      summary: placeholders.summary || "",
    },
    customSubject,
    customText,
  });
}

export function chunkAiEmailItems<T>(items: T[], size: number) {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export { INCOMPLETE_PLAYER_TYPES };
