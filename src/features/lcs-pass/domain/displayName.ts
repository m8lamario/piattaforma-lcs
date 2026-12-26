const NAME_PART = String.raw`\p{L}[\p{L}'’\-]*`;
const DISPLAY_NAME_RE = new RegExp(`^${NAME_PART}(?: ${NAME_PART})* \\p{Lu}\\.$`, "u");

export function isMaskedDisplayName(value: string): boolean {
  return DISPLAY_NAME_RE.test(value.trim());
}

export function buildDisplayName(firstName: string, lastName: string): string | null {
  const name = firstName.trim();
  const initial = lastName.trim().replace(/\./g, "").slice(0, 1).toUpperCase();
  if (!name || !initial) return null;
  const displayName = `${name} ${initial}.`;
  return isMaskedDisplayName(displayName) ? displayName : null;
}
