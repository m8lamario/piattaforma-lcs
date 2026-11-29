const FORBIDDEN_PLAYER_FIX_FIELDS = [
  "fiscalCode",
  "tax_code",
  "codice_fiscale",
  "birthDate",
  "data_nascita",
  "phone",
  "telefono",
  "email",
  "payment",
  "payments",
  "document",
  "documents",
];

export const PLAYER_FIX_NAME_MAX = 80;

export function playerFixFieldError(fields: Record<string, unknown>): "forbidden_field" | "name_required" | "name_too_long" | null {
  const keys = Object.keys(fields);
  if (keys.some((key) => FORBIDDEN_PLAYER_FIX_FIELDS.includes(key))) return "forbidden_field";
  const allowed = new Set(["first_name", "last_name"]);
  if (keys.some((key) => !allowed.has(key))) return "forbidden_field";
  const first = typeof fields.first_name === "string" ? fields.first_name.trim() : "";
  const last = typeof fields.last_name === "string" ? fields.last_name.trim() : "";
  if (!first && !last) return "name_required";
  if (first.length > PLAYER_FIX_NAME_MAX || last.length > PLAYER_FIX_NAME_MAX) return "name_too_long";
  return null;
}

export function normalizePlayerFixFields(input: {
  currentFirst: string;
  currentLast: string;
  fields: { first_name?: string; last_name?: string };
}) {
  const afterFirstName = input.fields.first_name?.trim() || input.currentFirst;
  const afterLastName = input.fields.last_name?.trim() || input.currentLast;
  return {
    beforeFirstName: input.currentFirst,
    beforeLastName: input.currentLast,
    afterFirstName,
    afterLastName,
    unchanged: afterFirstName === input.currentFirst && afterLastName === input.currentLast,
  };
}

export function displayName(firstName: string, lastName: string) {
  return `${firstName} ${lastName}`.trim();
}

export function canRevertPlayerFix(input: {
  currentFirst: string;
  currentLast: string;
  afterFirstName: string;
  afterLastName: string;
}) {
  return input.currentFirst === input.afterFirstName && input.currentLast === input.afterLastName;
}
