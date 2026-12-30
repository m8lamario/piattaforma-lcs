const FORBIDDEN_KEYS = new Set(
  [
    "email",
    "fiscalCode",
    "codiceFiscale",
    "codice_fiscale",
    "cf",
    "phone",
    "telefono",
    "telephone",
    "cellphone",
    "cellulare",
    "mobile",
    "birthDate",
    "dataNascita",
    "data_nascita",
    "dateOfBirth",
    "dob",
    "photo",
    "foto",
    "photograph",
    "photoUrl",
    "imageUrl",
    "guardian",
    "guardianEmail",
    "guardianPhone",
    "parentEmail",
    "otp",
    "code",
    "codice",
    "document",
    "certificate",
    "certificato",
    "address",
    "indirizzo",
  ].map(normalizeKey),
);

const ALLOWED_KEYS = new Set(
  [
    "externalUserId",
    "eslMemberId",
    "registrationId",
    "editionId",
    "teamId",
    "category",
    "displayName",
    "firstName",
    "lastName",
    "teamName",
    "schoolName",
    "jerseyNumber",
    "rosterRole",
    "editionLabel",
    "eligibility",
    "userLifecycle",
    "sourceVersion",
    "sourceUpdatedAt",
    "consents",
    "majorityState",
    "fullSurnameAllowed",
    "photoAllowed",
    "publicProfileAllowed",
    "statsAllowed",
    "channelsAllowed",
    "eventId",
    "type",
    "occurredAt",
    "leonessaUserId",
    "data",
    "registrationStatus",
    "linkStatus",
    "members",
    "nextCursor",
    "exportedAt",
    "editions",
    "teams",
    "competitionName",
    "editionName",
    "year",
    "startsAt",
    "endsAt",
    "isActive",
    "approvedPlayerCount",
    "approvedStaffCount",
  ].map(normalizeKey),
);

function normalizeKey(key: string): string {
  return key.replace(/[_-]/g, "").toLowerCase();
}

export class ExportPrivacyRejectedError extends Error {
  readonly code = "PRIVACY_REJECTED" as const;
  readonly key: string;

  constructor(key: string) {
    super("Payload export rifiutato: contiene campi non ammessi.");
    this.name = "ExportPrivacyRejectedError";
    this.key = key;
  }
}

export function assertExportAllowlist(payload: unknown): void {
  walk(payload);
}

function walk(value: unknown): void {
  if (Array.isArray(value)) {
    for (const item of value) walk(item);
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(normalizeKey(key))) {
        throw new ExportPrivacyRejectedError(key);
      }
      walk(nested);
    }
  }
}

export function serializedResponseLeaksPii(body: unknown) {
  const text = JSON.stringify(body);
  if (text.includes("@")) return true;
  if (/[A-Z]{6}\d{2}[A-Z]\d{2}[A-Z]\d{3}[A-Z]/i.test(text)) return true;
  if (/guardian/i.test(text)) return true;
  return false;
}

export { ALLOWED_KEYS as EXPORT_ALLOWED_KEYS, FORBIDDEN_KEYS as EXPORT_FORBIDDEN_KEYS };
