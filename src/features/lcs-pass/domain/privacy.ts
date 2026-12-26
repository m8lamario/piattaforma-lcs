const FORBIDDEN_KEYS = new Set(
  [
    "fiscalCode",
    "codiceFiscale",
    "codice_fiscale",
    "cf",
    "birthDate",
    "dataNascita",
    "data_nascita",
    "dateOfBirth",
    "dob",
    "email",
    "phone",
    "telefono",
    "telephone",
    "cellphone",
    "cellulare",
    "mobile",
    "photo",
    "foto",
    "photograph",
    "photoUrl",
    "imageUrl",
    "medical",
    "certificate",
    "certificato",
    "medicalCertificate",
    "certificatoMedico",
    "reason",
    "suspensionReason",
    "motivazione",
    "motivo",
    "lastName",
    "cognome",
    "surname",
    "jerseyNumber",
    "numeroMaglia",
    "maglia",
    "parentEmail",
    "guardianEmail",
    "ssn",
  ].map(normalizeKey),
);

function normalizeKey(key: string): string {
  return key.replace(/[_-]/g, "").toLowerCase();
}

export class PrivacyRejectedError extends Error {
  readonly code = "PRIVACY_REJECTED" as const;
  readonly key: string;

  constructor(key: string) {
    super("Payload rifiutato: contiene campi non ammessi.");
    this.name = "PrivacyRejectedError";
    this.key = key;
  }
}

export function assertPrivacyAllowlist(payload: unknown): void {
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
        throw new PrivacyRejectedError(key);
      }
      walk(nested);
    }
  }
}
