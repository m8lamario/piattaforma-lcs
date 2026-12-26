import { ERROR_CODES, type ErrorCode } from "./codes";

export type ErrorCategory =
  | "AUTH"
  | "AUTHZ"
  | "IDENTITY"
  | "REGISTRATION"
  | "INVITES"
  | "DOCUMENTS"
  | "CONSENTS"
  | "PAYMENTS"
  | "TEAMS"
  | "SYSTEM"
  | "VALIDATION"
  | "LIFECYCLE"
  | "EMAILS"
  | "SCHOOL_ACCESS"
  | "MEDIA_PARTNER"
  | "LEAGUE";

export type ErrorSeverity = "info" | "warning" | "error" | "critical";

export type RecoveryAction =
  | "retry"
  | "login"
  | "logout_retry_invite"
  | "contact_org"
  | "correct_input"
  | "use_original_account"
  | "withdraw_registration"
  | "request_new_invite"
  | "wait"
  | "contact_support"
  | "none";

export type ErrorDefinition = {
  category: ErrorCategory;
  technical: string;
  severity: ErrorSeverity;
  httpStatus: number;
  recovery: RecoveryAction;
  retrySafe: boolean;
  docsFile: string;
};

function def(
  category: ErrorCategory,
  technical: string,
  httpStatus: number,
  recovery: RecoveryAction,
  extra?: Partial<Pick<ErrorDefinition, "severity" | "retrySafe">>,
): ErrorDefinition {
  return {
    category,
    technical,
    httpStatus,
    recovery,
    severity: extra?.severity ?? "error",
    retrySafe: extra?.retrySafe ?? false,
    docsFile: `docs/errors/${category}.md`,
  };
}

export const ERROR_CATALOG: Record<ErrorCode, ErrorDefinition> = {
  AUTH_INVALID_CREDENTIALS: def("AUTH", "Credenziali non corrispondono.", 401, "correct_input"),
  AUTH_RATE_LIMITED: def("AUTH", "Rate limit login superato.", 429, "wait", { severity: "warning" }),
  AUTH_SESSION_REQUIRED: def("AUTH", "Sessione assente su mutazione autenticata.", 401, "login"),
  AUTH_ACCOUNT_MISSING: def("AUTH", "User id di sessione senza record User.", 401, "login"),
  AUTH_NO_LOCAL_PASSWORD: def("AUTH", "Account senza passwordHash locale.", 400, "contact_org"),
  AUTH_CURRENT_PASSWORD_MISMATCH: def("AUTH", "Password attuale non verifica.", 400, "correct_input"),
  AUTH_RESET_TOKEN_INVALID: def("AUTH", "Token reset assente, scaduto o già consumato.", 400, "request_new_invite"),
  AUTH_ACCOUNT_CREATED_LOGIN_FAILED: def("AUTH", "User creato ma signIn credentials fallito.", 500, "login", {
    severity: "warning",
    retrySafe: true,
  }),
  AUTH_EMAIL_NOT_VERIFIED: def("AUTH", "emailVerified assente su azione vincolante.", 403, "login"),
  AUTH_EMAIL_CODE_INVALID: def("AUTH", "Codice verifica assente o non corrispondente.", 400, "correct_input", {
    retrySafe: true,
  }),
  AUTH_EMAIL_CODE_EXPIRED: def("AUTH", "Codice verifica scaduto.", 400, "retry", { retrySafe: true }),
  AUTH_EMAIL_CODE_LOCKED: def("AUTH", "Tentativi del codice verifica esauriti.", 400, "retry", { retrySafe: true }),
  AUTH_EMAIL_CODE_COOLDOWN: def("AUTH", "Reinvio del codice verifica ancora in cooldown.", 429, "wait", {
    severity: "warning",
  }),
  AUTH_EMAIL_CHANGE_FORBIDDEN: def("AUTH", "Cambio email rifiutato su account già verificato.", 403, "none"),
  AUTH_EMAIL_CHANGE_UNAVAILABLE: def("AUTH", "Nuova email assente, già usata o non ammessa.", 409, "correct_input", {
    retrySafe: true,
  }),

  FORBIDDEN_RESOURCE: def("AUTHZ", "authorize ha negato l’azione sulla risorsa.", 403, "none"),
  FORBIDDEN_REGISTRATION_WRITE: def("AUTHZ", "registration:write denied.", 403, "none"),
  FORBIDDEN_TEAM_INVITE: def("AUTHZ", "team:invite denied.", 403, "none"),
  FORBIDDEN_TEAM_MANAGE: def("AUTHZ", "team:read/update denied.", 403, "none"),
  FORBIDDEN_DOCUMENT_FILE: def("AUTHZ", "document:read_file denied.", 404, "none"),
  FORBIDDEN_DOCUMENT_UPLOAD_FOR_PLAYER: def(
    "AUTHZ",
    "document:upload_for_player denied.",
    403,
    "none",
  ),
  FORBIDDEN_PAYMENT_PLAYER: def("AUTHZ", "payment:create_player denied.", 403, "none"),
  FORBIDDEN_PAYMENT_TEAM: def("AUTHZ", "payment:create_team denied.", 403, "none"),
  FORBIDDEN_STAFF_INVITE: def("AUTHZ", "staff:invite denied.", 403, "none"),
  VIEW_READ_ONLY: def("AUTHZ", "Mutazione rifiutata durante la visualizzazione READ_ONLY.", 403, "none"),
  VIEW_FORBIDDEN: def("AUTHZ", "user:view_as assente sull’attore.", 403, "none"),
  VIEW_TARGET_FORBIDDEN: def("AUTHZ", "Policy di visualizzazione negata sul target.", 403, "none"),
  VIEW_SELF: def("AUTHZ", "adminUserId uguale a targetUserId.", 403, "none"),
  VIEW_TARGET_UNAVAILABLE: def("AUTHZ", "Target assente o lifecycle diverso da ACTIVE.", 404, "none"),
  VIEW_CONFIRM_REQUIRED: def("AUTHZ", "Checkbox di conferma assente.", 400, "correct_input", { retrySafe: true }),
  VIEW_RATE_LIMITED: def("AUTHZ", "Rate limit sull’avvio della visualizzazione.", 429, "wait", {
    severity: "warning",
    retrySafe: true,
  }),

  IDENTITY_FISCAL_CODE_ASSOCIATED: def("IDENTITY", "CF unique: altro PlayerProfile detiene il codice.", 409, "use_original_account"),
  IDENTITY_EXISTING_ACCOUNT_DIFFERENT_EMAIL: def(
    "IDENTITY",
    "CF associato a un User diverso (email distinta). Non rivelare l’email.",
    409,
    "use_original_account",
  ),
  IDENTITY_DUPLICATE_ACCOUNT: def("IDENTITY", "Stesso CF, due User: secondo account non può completare l’anagrafica.", 409, "use_original_account"),
  IDENTITY_DUPLICATE_REGISTRATION: def(
    "IDENTITY",
    "L’account titolare del CF ha già una registration attiva sulla stessa edizione.",
    409,
    "contact_org",
    { severity: "critical" },
  ),
  IDENTITY_PLAYER_ALREADY_ON_TEAM: def(
    "IDENTITY",
    "L’account titolare del CF è già nel team target.",
    409,
    "contact_org",
    { severity: "critical" },
  ),
  IDENTITY_CONFLICT_NEEDS_ORG: def(
    "IDENTITY",
    "Conflitto identità non risolvibile dal secondo account (merge/allineamento org).",
    409,
    "contact_org",
    { severity: "critical" },
  ),
  IDENTITY_CONFLICT_NEEDS_USER: def(
    "IDENTITY",
    "Conflitto identità risolvibile dall’utente (CF errato, account originale, ritiro).",
    409,
    "use_original_account",
  ),

  REGISTRATION_NOT_FOUND: def("REGISTRATION", "Nessuna Registration per il PlayerProfile della sessione.", 404, "request_new_invite"),
  REGISTRATION_WITHDRAWN: def("REGISTRATION", "Registration.status = WITHDRAWN.", 409, "contact_org"),
  REGISTRATION_WINDOW_CLOSED: def("REGISTRATION", "Finestra edizione chiusa o edizione non attiva.", 403, "wait"),
  REGISTRATION_STEP_NOT_REQUIRED: def("REGISTRATION", "Passo wizard non applicabile al profilo.", 400, "none", {
    severity: "info",
    retrySafe: true,
  }),
  REGISTRATION_IN_PROGRESS: def("REGISTRATION", "Iscrizione già in corso sul profilo corrente.", 409, "none", {
    severity: "info",
    retrySafe: true,
  }),
  REGISTRATION_COMPLETED: def("REGISTRATION", "Iscrizione già APPROVED.", 409, "none", { severity: "info" }),
  REGISTRATION_BLOCKED: def("REGISTRATION", "Iscrizione bloccata da conflitto identità persistito.", 409, "use_original_account"),
  REGISTRATION_DUPLICATE: def("REGISTRATION", "Unique (playerProfileId, editionId) violato.", 409, "contact_org"),

  INVITE_INVALID: def("INVITES", "Token hash sconosciuto o stato non PENDING riscattabile.", 400, "request_new_invite"),
  INVITE_EXPIRED: def("INVITES", "expiresAt superato o status EXPIRED.", 410, "request_new_invite"),
  INVITE_REVOKED: def("INVITES", "status REVOKED.", 410, "request_new_invite"),
  INVITE_ALREADY_USED: def("INVITES", "status ACCEPTED o race updateMany PENDING count=0.", 409, "login"),
  INVITE_LOGIN_REQUIRED: def("INVITES", "Email invito già User: niente nuovo account.", 409, "login"),
  INVITE_WRONG_SESSION: def("INVITES", "Sessione email ≠ email invito.", 403, "logout_retry_invite"),
  INVITE_EDITION_CONFLICT: def("INVITES", "Registration attiva su altra edizione/squadra (OD-017).", 409, "contact_org"),
  INVITE_ALREADY_ON_TEAM: def("INVITES", "Già membership/registration sul team dell’invito.", 409, "none", {
    severity: "info",
    retrySafe: true,
  }),
  INVITE_RATE_LIMITED: def("INVITES", "Rate limit create/redeem invito.", 429, "wait", { severity: "warning" }),
  INVITE_NOT_FOUND: def("INVITES", "Invite id non del team autorizzato.", 404, "none"),
  INVITE_TOKEN_MALFORMED: def("INVITES", "Token non well-formed.", 400, "correct_input"),
  STAFF_INVITE_INVALID: def("INVITES", "StaffInvite non riscattabile.", 400, "request_new_invite"),
  STAFF_INVITE_LOGIN_REQUIRED: def("INVITES", "Email staff già User, sessione assente.", 409, "login"),
  STAFF_INVITE_PASSWORD_REQUIRED: def("INVITES", "Create account staff senza password.", 400, "correct_input"),
  STAFF_INVITE_WRONG_SESSION: def("INVITES", "Sessione diversa dall’email staff invite.", 403, "logout_retry_invite"),
  STAFF_INVITE_LOGIN_FAILED: def("INVITES", "Staff creato ma signIn fallito.", 500, "login", {
    severity: "warning",
    retrySafe: true,
  }),

  DOCUMENT_INVALID_TYPE: def("DOCUMENTS", "MIME/magic non in allowlist PDF/JPEG/PNG.", 400, "correct_input", {
    retrySafe: true,
  }),
  DOCUMENT_TOO_LARGE: def("DOCUMENTS", "sizeBytes > DocumentType.maxSizeBytes.", 413, "correct_input", { retrySafe: true }),
  DOCUMENT_MISSING_FILE: def("DOCUMENTS", "Upload senza file quando serve un certificato.", 400, "correct_input", {
    retrySafe: true,
  }),
  DOCUMENT_SCAN_FAILED: def("DOCUMENTS", "Adapter scan ha rifiutato il file.", 400, "contact_org"),
  DOCUMENT_NOT_FOUND: def("DOCUMENTS", "Document id inesistente o non visibile (404 opaco).", 404, "none"),
  DOCUMENT_UPLOAD_RATE_LIMITED: def("DOCUMENTS", "Rate limit upload.", 429, "wait", { severity: "warning" }),
  DOCUMENT_REJECT_REASON_REQUIRED: def("DOCUMENTS", "Review REJECTED senza reason trim.", 400, "correct_input", {
    retrySafe: true,
  }),
  DOCUMENT_ALREADY_REVIEWED: def(
    "DOCUMENTS",
    "Document non più in revisione (PENDING_REVIEW o PREVALIDATED): updateMany non ha scritto una seconda review.",
    409,
    "none",
  ),
  STAFF_MEDICAL_NOT_REQUIRED: def(
    "DOCUMENTS",
    "Upload certificato su Registration.category STAFF.",
    400,
    "none",
  ),
  DOCUMENT_AGONISTIC_CONFIRM_REQUIRED: def(
    "DOCUMENTS",
    "Approvazione senza conferma del certificato agonistico.",
    400,
    "correct_input",
    { retrySafe: true },
  ),
  DOCUMENT_KIND_CONFIRM_REQUIRED: def(
    "DOCUMENTS",
    "Approvazione senza conferma del certificato richiesto dall’edizione.",
    400,
    "correct_input",
    { retrySafe: true },
  ),
  DOCUMENT_AI_APPROVAL_NOT_REVOCABLE: def(
    "DOCUMENTS",
    "Annullamento approvazione AI su documento non APPROVED con aiReviewState APPROVED.",
    409,
    "none",
  ),

  CONSENT_REQUIRED_UNCHECKED: def("CONSENTS", "Checkbox required non tutte confermate.", 400, "correct_input", {
    retrySafe: true,
  }),
  CONSENT_VERSION_STALE: def("CONSENTS", "legalDocumentVersionId non isCurrent.", 409, "retry", { retrySafe: true }),
  CONSENT_MEDIA_DECISION_REQUIRED: def("CONSENTS", "Né accept né refuse sulla liberatoria.", 400, "correct_input", {
    retrySafe: true,
  }),
  CONSENT_MEDIA_REQUIRED: def("CONSENTS", "Refuse su MEDIA_RELEASE required=true.", 400, "correct_input"),
  CONSENT_VERSION_MISSING: def("CONSENTS", "versionId assente nel form.", 400, "retry", { retrySafe: true }),
  CONSENT_RATE_LIMITED: def("CONSENTS", "Rate limit consensi.", 429, "wait", { severity: "warning" }),
  CONSENT_BOX_REQUIRED: def("CONSENTS", "Casella obbligatoria o salute non spuntata.", 400, "correct_input", {
    retrySafe: true,
  }),
  CONSENT_REVOKE_FORBIDDEN: def("CONSENTS", "Casella obbligatoria non revocabile da area consensi.", 400, "none"),
  CONSENT_TOKEN_INVALID: def("CONSENTS", "Token C1, opt-in o link genitore assente, scaduto o malformato.", 400, "none"),
  CONSENT_TOKEN_USED: def("CONSENTS", "Token C1, opt-in o link genitore già usato.", 409, "none", { severity: "info" }),
  CONSENT_GUARDIAN_REQUIRED: def(
    "CONSENTS",
    "Il minore ha tentato un atto riservato al genitore.",
    403,
    "none",
  ),
  CONSENT_PLAYER_NOW_ADULT: def(
    "CONSENTS",
    "Link o azione genitore dopo i 18 anni.",
    403,
    "none",
  ),
  CONSENT_MAJORITY_REVIEW_REQUIRED: def(
    "CONSENTS",
    "Toggle adulto mentre la revisione 18 anni è ancora aperta.",
    400,
    "correct_input",
  ),

  PAYMENT_ALREADY_COMPLETED: def("PAYMENTS", "Già SUCCEEDED utile (player o team). Secondo checkout bloccato.", 409, "none"),
  PAYMENT_IN_PROGRESS: def("PAYMENTS", "Esiste PENDING: si riusa, non si crea un secondo intent.", 409, "retry", {
    severity: "info",
    retrySafe: true,
  }),
  PAYMENT_TEAM_PAYS: def("PAYMENTS", "paymentMode TEAM: il giocatore non checkout.", 400, "none"),
  PAYMENT_PLAYER_PAYS: def("PAYMENTS", "paymentMode PLAYER: la squadra non checkout.", 400, "none"),
  PAYMENT_WEBHOOK_INVALID: def("PAYMENTS", "Firma/payload webhook invalidi.", 400, "none"),
  PAYMENT_WEBHOOK_UNKNOWN: def("PAYMENTS", "Evento senza Payment corrispondente.", 404, "none"),
  PAYMENT_WEBHOOK_DUPLICATE: def("PAYMENTS", "providerPaymentId già SUCCEEDED su altro Payment.", 409, "none", {
    severity: "warning",
  }),
  PAYMENT_WEBHOOK_CONFLICT: def("PAYMENTS", "updateMany 0 e stato corrente ≠ incoming.", 409, "none", { severity: "warning" }),
  PAYMENT_NOT_FOUND: def("PAYMENTS", "paymentId assente.", 404, "none"),
  PAYMENT_SCOPE_MISMATCH: def(
    "PAYMENTS",
    "Payment teamId/registrationId non appartengono alla editionId indicata.",
    409,
    "none",
  ),
  PAYMENT_FEE_MISSING: def(
    "PAYMENTS",
    "Nessuna quota positiva: manca l’override squadra e la predefinita di edizione.",
    400,
    "none",
  ),
  PAYMENT_BANK_NOTHING_DUE: def(
    "PAYMENTS",
    "Bonifico rifiutato: la squadra non ha quote scoperte.",
    409,
    "none",
    { severity: "info" },
  ),
  PAYMENT_BANK_DUPLICATE: def(
    "PAYMENTS",
    "Riferimento bonifico già registrato sulla stessa squadra.",
    409,
    "correct_input",
  ),
  PAYMENT_BANK_INSUFFICIENT: def(
    "PAYMENTS",
    "Somma delle quote da associare superiore all'importo ricevuto meno i Payment già collegati al bonifico.",
    409,
    "correct_input",
  ),
  PAYMENT_GUARDIAN_REQUIRED: def(
    "PAYMENTS",
    "Checkout giocatore minore senza autorizzazione di iscrizione del genitore.",
    403,
    "wait",
  ),
  PAYMENT_TEAM_BATCH_OPEN: def(
    "PAYMENTS",
    "Esiste già un TeamPaymentBatch OPEN per la squadra, o la registrazione è in quel batch.",
    409,
    "retry",
    { severity: "info", retrySafe: true },
  ),
  PAYMENT_TEAM_BATCH_UNAVAILABLE: def(
    "PAYMENTS",
    "paymentMode TEAM: il checkout cumulativo del referente non è disponibile.",
    400,
    "none",
  ),

  TEAM_NOT_FOUND: def("TEAMS", "Team id inesistente dopo authz.", 404, "none"),
  TEAM_PLAYER_ALREADY_ON_TEAM: def("TEAMS", "inviteCreateBlocker already_on_team.", 409, "none", { severity: "info" }),
  TEAM_EDITION_CONFLICT: def("TEAMS", "inviteCreateBlocker edition_conflict.", 409, "none"),
  TEAM_BULK_RATE_LIMITED: def("TEAMS", "Rate limit CSV inviti.", 429, "wait", { severity: "warning" }),
  TEAM_STAFF_LIMIT: def("TEAMS", "Più di 5 Registration STAFF attive sulla stessa squadra.", 409, "none"),
  TEAM_STAFF_CATEGORY_CONFLICT: def(
    "TEAMS",
    "Registration PLAYER o STAFF già attiva sulla stessa edizione: niente seconda categoria.",
    409,
    "none",
  ),
  TEAM_COACH_INVALID: def(
    "TEAMS",
    "coachRegistrationId non è uno STAFF attivo della stessa squadra.",
    400,
    "correct_input",
    { retrySafe: true },
  ),
  TEAM_ROSTER_LOCKED: def(
    "TEAMS",
    "Rosa confermata: anagrafica, numero, composizione giocatori bloccati.",
    409,
    "contact_org",
  ),
  TEAM_ROSTER_NOT_READY: def(
    "TEAMS",
    "Conferma rosa con adempimenti giocatore o numeri incompleti.",
    400,
    "correct_input",
    { retrySafe: true },
  ),
  TEAM_ROSTER_STALE: def(
    "TEAMS",
    "Fingerprint nome/cognome/numero/taglia cambiato tra apertura e conferma.",
    409,
    "retry",
    { retrySafe: true },
  ),
  TEAM_ROSTER_REVIEW_INCOMPLETE: def(
    "TEAMS",
    "Caselle di controllo non coprono esattamente i giocatori attivi.",
    400,
    "correct_input",
    { retrySafe: true },
  ),
  TEAM_ROSTER_NOT_CONFIRMED: def(
    "TEAMS",
    "Revoca conferma su squadra senza lock attivo.",
    400,
    "none",
  ),
  TEAM_ROSTER_REVOKE_REASON_REQUIRED: def(
    "TEAMS",
    "Revoca conferma senza motivo di almeno 8 caratteri.",
    400,
    "correct_input",
    { retrySafe: true },
  ),

  EDITION_NOT_FOUND: def("SYSTEM", "Edition id admin inesistente.", 404, "none"),
  GUARDIAN_SAVE_FAILED: def("REGISTRATION", "PlayerProfile assente in saveGuardian.", 500, "retry", { retrySafe: true }),
  GUARDIAN_SECOND_EMAIL: def("REGISTRATION", "G3 altro genitore senza email valida.", 400, "correct_input", {
    retrySafe: true,
  }),
  GUARDIAN_SAME_EMAIL: def("REGISTRATION", "Email del secondo genitore uguale al primo.", 400, "correct_input", {
    retrySafe: true,
  }),
  GUARDIAN_EMAIL_CORRECTION_USED: def("REGISTRATION", "Email del secondo genitore già corretta una volta.", 400, "contact_org"),
  GUARDIAN_SELF: def("REGISTRATION", "Il minore ha indicato se stesso come genitore (stesso nome).", 400, "correct_input"),
  GUARDIAN_EMAIL_IS_PLAYER: def("REGISTRATION", "Email del genitore uguale a quella del minore.", 400, "correct_input"),
  GUARDIAN_AUTHORIZATION_REQUIRED: def(
    "REGISTRATION",
    "Manca GuardianAuthorization ENROLLMENT AUTHORIZED.",
    403,
    "wait",
    { severity: "warning" },
  ),
  GUARDIAN_AUTHORIZATION_REFUSED: def("REGISTRATION", "Il genitore ha rifiutato l’autorizzazione.", 409, "contact_org"),

  VALIDATION_INVALID_INPUT: def("VALIDATION", "Zod safeParse fallito.", 400, "correct_input", {
    severity: "info",
    retrySafe: true,
  }),
  VALIDATION_BIRTH_DATE_INVALID: def("VALIDATION", "parseDateOnly ha rifiutato la data.", 400, "correct_input", {
    retrySafe: true,
  }),
  RATE_LIMITED: def("SYSTEM", "Rate limit generico (profilo/altro).", 429, "wait", { severity: "warning" }),
  RESOURCE_NOT_FOUND: def("SYSTEM", "Risorsa inesistente o non autorizzata (anti-enumerazione).", 404, "none"),
  SYSTEM_UNEXPECTED: def("SYSTEM", "Errore non classificato in boundary UI.", 500, "retry", {
    severity: "critical",
    retrySafe: true,
  }),
  LCS_PASS_RATE_LIMITED: def("SYSTEM", "LCS Pass 429 su web-link o wallet-link.", 429, "wait", {
    severity: "warning",
  }),
  LCS_PASS_UNAVAILABLE: def("SYSTEM", "Link pass non emesso o URL non sicuro.", 503, "retry", { retrySafe: true }),
  LCS_PASS_NOT_READY: def("SYSTEM", "Pass non ancora inviato o non ACTIVE.", 409, "wait", { severity: "warning" }),

  LIFECYCLE_REMOVE_FORBIDDEN: def("LIFECYCLE", "team:remove_player denied (altra squadra o ruolo insufficiente).", 403, "none"),
  LIFECYCLE_REMOVE_NOT_PLAYER: def("LIFECYCLE", "Membership REPRESENTATIVE non rimuovibile con remove-player.", 403, "none"),
  LIFECYCLE_NOT_ON_TEAM: def("LIFECYCLE", "Membership assente sul team richiesto.", 404, "none"),
  LIFECYCLE_ACCOUNT_DELETED: def("LIFECYCLE", "User.lifecycleStatus = DELETED.", 410, "none"),
  LIFECYCLE_ACCOUNT_ANONYMIZED: def("LIFECYCLE", "User.lifecycleStatus = ANONYMIZED.", 410, "none"),
  LIFECYCLE_DELETE_FORBIDDEN: def("LIFECYCLE", "user:delete denied (non Super Admin).", 403, "none"),
  LIFECYCLE_ANONYMIZE_FORBIDDEN: def("LIFECYCLE", "user:anonymize denied (non Super Admin).", 403, "none"),
  LIFECYCLE_CANNOT_DELETE_SELF: def("LIFECYCLE", "Tentativo di chiudere l’account della sessione corrente.", 403, "none"),
  LIFECYCLE_CANNOT_ANONYMIZE_SELF: def("LIFECYCLE", "Tentativo di anonimizzare l’account della sessione corrente.", 403, "none"),
  LIFECYCLE_LAST_SUPER_ADMIN: def("LIFECYCLE", "Unico Super Admin ACTIVE: delete/anonymize bloccati.", 409, "none", {
    severity: "critical",
  }),
  LIFECYCLE_CONFIRM_MISMATCH: def("LIFECYCLE", "Parola o cognome di conferma non corrispondono.", 400, "correct_input", {
    retrySafe: true,
  }),
  LIFECYCLE_ALREADY_DELETED: def("LIFECYCLE", "Delete su account già DELETED.", 409, "none"),
  LIFECYCLE_ALREADY_ANONYMIZED: def("LIFECYCLE", "Anonymize su account già ANONYMIZED.", 409, "none"),
  LIFECYCLE_USER_NOT_FOUND: def("LIFECYCLE", "User id inesistente dopo authz super admin.", 404, "none"),
  LIFECYCLE_TARGET_NOT_ACTIVE: def("LIFECYCLE", "Remove-from-team su account non ACTIVE.", 409, "none"),
  LIFECYCLE_REGISTRATION_REMOVED: def("LIFECYCLE", "Registration.status = REMOVED: scritture wizard bloccate.", 409, "none"),
  LIFECYCLE_RESTORE_NOT_FOUND: def("LIFECYCLE", "Registration id assente nel reinserimento admin.", 404, "none"),
  LIFECYCLE_RESTORE_NOT_REMOVED: def(
    "LIFECYCLE",
    "Reinserimento rifiutato: lo stato non è REMOVED (incluso WITHDRAWN).",
    409,
    "none",
  ),
  LIFECYCLE_RESTORE_ROSTER_LOCKED: def(
    "LIFECYCLE",
    "Reinserimento giocatore con Team.rosterConfirmedAt valorizzato.",
    409,
    "none",
  ),
  SCHOOL_NOT_FOUND: def("LIFECYCLE", "School id inesistente.", 404, "none"),
  SCHOOL_DELETE_BLOCKED: def(
    "LIFECYCLE",
    "Pagamenti, bonifici o documenti impediscono la cancellazione della scuola.",
    409,
    "none",
  ),
  SCHOOL_ALREADY_ANONYMIZED: def("LIFECYCLE", "School.metadata.anonymized è già true.", 409, "none"),

  SCHOOL_ACCESS_DUPLICATE: def("SCHOOL_ACCESS", "Richiesta PENDING già presente per email o scuola+edizione.", 409, "wait", {
    severity: "info",
  }),
  SCHOOL_ACCESS_ALREADY_APPROVED: def(
    "SCHOOL_ACCESS",
    "Richiesta APPROVED non ancora attivata per email o scuola+edizione.",
    409,
    "none",
    { severity: "info" },
  ),
  SCHOOL_ACCESS_SCHOOL_EXISTS: def(
    "SCHOOL_ACCESS",
    "Esiste già un Team per scuola (nome+città) e edizione.",
    409,
    "contact_org",
  ),
  SCHOOL_ACCESS_EMAIL_TAKEN: def("SCHOOL_ACCESS", "User.email già presente: niente nuovo account rappresentante.", 409, "login"),
  SCHOOL_ACCESS_NOT_FOUND: def("SCHOOL_ACCESS", "SchoolRegistrationRequest id assente dopo authz.", 404, "none"),
  SCHOOL_ACCESS_NOT_PENDING: def("SCHOOL_ACCESS", "Approvazione/rifiuto su richiesta non PENDING.", 409, "none"),
  SCHOOL_ACCESS_EDITION_UNAVAILABLE: def("SCHOOL_ACCESS", "Edition assente o isActive=false.", 400, "correct_input"),
  SCHOOL_ACCESS_TOKEN_INVALID: def("SCHOOL_ACCESS", "Token attivazione sconosciuto o malformato.", 400, "contact_org"),
  SCHOOL_ACCESS_TOKEN_EXPIRED: def("SCHOOL_ACCESS", "activationExpiresAt superato.", 410, "contact_org"),
  SCHOOL_ACCESS_TOKEN_USED: def("SCHOOL_ACCESS", "Token già consumato (activatedAt).", 409, "login"),
  SCHOOL_ACCESS_ALREADY_ACTIVATED: def("SCHOOL_ACCESS", "User già con passwordHash.", 409, "login"),
  SCHOOL_ACCESS_RATE_LIMITED: def("SCHOOL_ACCESS", "Rate limit invio richiesta o attivazione.", 429, "wait", {
    severity: "warning",
  }),
  SCHOOL_ACCESS_RESEND_NOT_ALLOWED: def(
    "SCHOOL_ACCESS",
    "Reinvio attivazione solo se APPROVED e account senza password.",
    409,
    "none",
  ),

  MEDIA_PARTNER_FORBIDDEN: def("MEDIA_PARTNER", "Attore senza media:verify o media:manage.", 403, "none"),
  MEDIA_PARTNER_NOT_FOUND: def("MEDIA_PARTNER", "Organizzazione o account media partner assente.", 404, "none"),
  MEDIA_PARTNER_EMAIL_TAKEN: def(
    "MEDIA_PARTNER",
    "User.email già presente: niente nuovo account media partner.",
    409,
    "correct_input",
  ),
  MEDIA_PARTNER_ACCOUNT_EXISTS: def(
    "MEDIA_PARTNER",
    "L’utente ha già un MediaPartnerAccount.",
    409,
    "correct_input",
  ),
  MEDIA_PARTNER_COMPETITION_REQUIRED: def(
    "MEDIA_PARTNER",
    "Nessuna competitionId valida selezionata.",
    400,
    "correct_input",
  ),
  MEDIA_PARTNER_TOKEN_INVALID: def("MEDIA_PARTNER", "Token attivazione sconosciuto o malformato.", 400, "contact_org"),
  MEDIA_PARTNER_TOKEN_EXPIRED: def("MEDIA_PARTNER", "activationExpiresAt superato.", 410, "contact_org"),
  MEDIA_PARTNER_TOKEN_USED: def("MEDIA_PARTNER", "Token già consumato (activatedAt).", 409, "login"),
  MEDIA_PARTNER_ALREADY_ACTIVATED: def("MEDIA_PARTNER", "User già con passwordHash.", 409, "login"),
  MEDIA_PARTNER_RATE_LIMITED: def("MEDIA_PARTNER", "Rate limit ricerca, verifica o attivazione.", 429, "wait", {
    severity: "warning",
  }),
  MEDIA_PARTNER_RESEND_NOT_ALLOWED: def(
    "MEDIA_PARTNER",
    "Reinvio attivazione solo se account attivo senza password.",
    409,
    "none",
  ),
  MEDIA_PARTNER_SUSPENDED: def("MEDIA_PARTNER", "Account o organizzazione media partner sospesi.", 403, "contact_org"),
  MEDIA_PARTNER_PLAYER_NOT_FOUND: def(
    "MEDIA_PARTNER",
    "Registration assente, ritirata o fuori dalle competition autorizzate.",
    404,
    "none",
  ),

  LEAGUE_FORBIDDEN: def("LEAGUE", "Attore senza league:read o league:manage.", 403, "none"),
  LEAGUE_NOT_FOUND: def("LEAGUE", "Account supervisore assente.", 404, "none"),
  LEAGUE_EMAIL_TAKEN: def("LEAGUE", "User.email già presente: niente nuovo account supervisore.", 409, "correct_input"),
  LEAGUE_EDITION_NOT_FOUND: def("LEAGUE", "Edition assente.", 404, "correct_input"),
  LEAGUE_TOKEN_INVALID: def("LEAGUE", "Token attivazione sconosciuto o malformato.", 400, "contact_org"),
  LEAGUE_TOKEN_EXPIRED: def("LEAGUE", "activationExpiresAt superato.", 410, "contact_org"),
  LEAGUE_TOKEN_USED: def("LEAGUE", "Token già consumato (activatedAt).", 409, "login"),
  LEAGUE_ALREADY_ACTIVATED: def("LEAGUE", "User già con passwordHash.", 409, "login"),
  LEAGUE_RATE_LIMITED: def("LEAGUE", "Rate limit attivazione o reinvio supervisore.", 429, "wait", {
    severity: "warning",
  }),
  LEAGUE_RESEND_NOT_ALLOWED: def(
    "LEAGUE",
    "Reinvio attivazione solo se account attivo senza password.",
    409,
    "none",
  ),
  LEAGUE_SUSPENDED: def("LEAGUE", "Account supervisore sospeso.", 403, "contact_org"),

  EMAIL_WEBHOOK_INVALID: def("EMAILS", "Firma o payload webhook Resend invalidi.", 400, "none"),
  EMAIL_NOT_FOUND: def("EMAILS", "EmailMessage id assente dopo authz staff.", 404, "none"),
  EMAIL_RETRY_NOT_ALLOWED: def("EMAILS", "Retry solo se FAILED senza providerMessageId.", 409, "none"),
  EMAIL_CONFIRM_REQUIRED: def("EMAILS", "Invio manuale senza conferma esplicita.", 400, "correct_input", {
    retrySafe: true,
  }),
  EMAIL_TEMPLATE_INVALID: def("EMAILS", "Override template con variabili fuori allowlist.", 400, "correct_input", {
    retrySafe: true,
  }),
  EMAIL_RECIPIENT_REQUIRED: def("EMAILS", "Destinatario non è un User ACTIVE della piattaforma.", 400, "correct_input", {
    retrySafe: true,
  }),
  EMAIL_RESEND_COOLDOWN: def("EMAILS", "Reinvio utente ancora in cooldown.", 429, "wait", { severity: "warning" }),
  EMAIL_RESEND_EXHAUSTED: def("EMAILS", "Tentativi di reinvio utente esauriti.", 429, "contact_support"),
  EMAIL_UNDELIVERABLE: def("EMAILS", "Ultimo invio rimbalzato: stesso indirizzo non ritentabile.", 400, "correct_input", {
    retrySafe: true,
  }),
  EMAIL_SEND_FAILED: def("EMAILS", "Provider ha rifiutato l’invio prima dell’accettazione.", 502, "retry", {
    retrySafe: true,
  }),
};

export const ERROR_CODE_LIST = Object.values(ERROR_CODES);

export function getErrorDefinition(code: ErrorCode): ErrorDefinition {
  return ERROR_CATALOG[code];
}

export function codesInCategory(category: ErrorCategory): ErrorCode[] {
  return ERROR_CODE_LIST.filter((code) => ERROR_CATALOG[code].category === category);
}
