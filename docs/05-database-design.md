# 05 — Database Design

PostgreSQL + Prisma 7. ID stringa `cuid()`. Ogni tabella di dominio ha `createdAt` / `updatedAt`. Relazioni sempre su entrambi i lati.

I file binari **non** stanno nel database.

## 1. Diagramma logico

```mermaid
erDiagram
  User ||--o| PlayerProfile : has
  User ||--o{ UserRole : grants
  User ||--o| MediaPartnerAccount : media
  MediaPartner ||--o{ MediaPartnerAccount : employs
  MediaPartner ||--o{ MediaPartnerCompetition : covers
  Competition ||--o{ MediaPartnerCompetition : grants
  User ||--o{ TeamMembership : member
  PlayerProfile ||--o{ Guardian : has
  PlayerProfile ||--o{ Registration : files
  Guardian ||--o{ GuardianAuthorization : authorizes
  GuardianAuthorization ||--o{ GuardianAuthorizationDecision : records
  GuardianAuthorization ||--o| GuardianLinkToken : uses
  Competition ||--o{ Edition : has
  Edition ||--o{ Team : has
  School ||--o{ Team : has
  School ||--o{ SchoolRegistrationRequest : requests
  Edition ||--o{ SchoolRegistrationRequest : target
  Team ||--o{ PlayerInvite : sends
  Team ||--o{ StaffInvite : staff
  Team ||--o{ Registration : roster
  Registration ||--o{ Document : attaches
  Registration ||--o{ Payment : pays
  Registration ||--o{ GuardianAuthorization : awaits
  LegalDocument ||--o{ LegalDocumentVersion : versions
  LegalDocumentVersion ||--o{ ConsentRecord : accepted
  Registration ||--o{ ConsentChoice : boxes
  Registration ||--o{ ConsentToken : tokens
  Document ||--o{ DocumentReview : reviewed
```

## 2. Auth.js

Tabelle `User`, `Account`, `Session`, `VerificationToken` secondo Auth.js Prisma adapter, estese con campi applicativi su `User` (`passwordHash`, relazioni). Non si duplica l’identità.

## 3. Identità e ruoli

**User** — account. Email unica.

**AdminViewSession** — visualizzazione in sola lettura di un account, separata dalla sessione Auth.js. `adminUserId`, `targetUserId`, `mode` (`READ_ONLY`), `startedAt`, `expiresAt`, `endedAt`, `endReason`. Non si cancella da UI. Lo storico degli atti (`VIEW_SESSION_START`, `VIEW_SESSION_END`, `VIEW_WRITE_BLOCKED`) sta su `AuditLog`. `onDelete: Restrict` verso `User`.

**UserRole** — `role` + scope opzionale.

| role | teamId | competitionId |
|---|---|---|
| PLAYER | null (lo scope giocatore è il proprio user) | null |
| TEAM_REPRESENTATIVE | required | null |
| ORGANIZATION_ADMIN | null | null |
| MEDICAL_REVIEWER | null | null |
| SUPER_ADMIN | null | null |
| COMPETITION_ORGANIZER | null | required |
| MEDIA_PARTNER | null | null (le coppe stanno su `MediaPartnerCompetition`) |
| LEAGUE_SUPERVISOR | null | null (l’edizione sta su `LeagueSupervisor`) |

Lo scope del rappresentante è la squadra: edizione e competition si leggono da `Team`, senza un `editionId` sul ruolo. L’organizer copre tutte le edizioni della propria competition. `ORGANIZATION_ADMIN` e `SUPER_ADMIN` restano di piattaforma (ESL/LCS), non di una singola coppa. Il media partner è scoped all’organizzazione: `MediaPartner` + `MediaPartnerAccount` + `MediaPartnerCompetition`. Account o organizzazione `SUSPENDED` toglie le grant.

**LeagueSupervisor** — account dedicato, 1:1 con `User`. `editionId` obbligatorio (`onDelete: Restrict`). `status` ACTIVE | SUSPENDED. Attivazione come il media partner: token SHA-256, `activatedAt`, niente plaintext in DB. Check SQL: `UserRole` con `LEAGUE_SUPERVISOR` ha `teamId` e `competitionId` null. Più supervisori per la stessa edizione; un utente ha al più una riga. La scuola resta globale: l’isolamento filtra `Team.editionId` e `SchoolRegistrationRequest.editionId`, non `School`. Lettura della lega e decisione sulle richieste di accesso solo se `status` è ACTIVE e `activatedAt` è valorizzato.

Un rappresentante che è anche giocatore ha `TEAM_REPRESENTATIVE` + membership `PLAYER` (e profilo).

**TeamMembership** — presenza nel roster: `PLAYER` | `REPRESENTATIVE` | `STAFF`. È il fatto anagrafico di squadra; `UserRole` è l’autorizzazione. `STAFF` qui non è un permesso: è la presenza di un componente dello staff tecnico che non è il referente. Il referente che partecipa come giocatore o come staff mantiene `REPRESENTATIVE` e una sola `Registration` (`category` `PLAYER` **oppure** `STAFF`) per edizione.

`StaffInvite` resta l’invito personale per un altro referente. Non iscrive lo staff tecnico.

## 4. Giocatore e tutore

**PlayerProfile** (1:1 User)

- firstName, lastName, birthDate, fiscalCode (unique, nullable finché incompleto), phone, shirtSize (nullable; obbligatorio in dominio solo per `Registration.category = PLAYER`; taglie OD-049)
- `metadata Json` per extra futuri
- `isMinor` **non** è persistito come fonte di verità: si calcola da `birthDate` sul calendario civile Europe/Rome. Lo stato di revisione 18 anni (`majority_review_pending` / `complete`) è derivato, non una colonna. Indice `PlayerProfile.birthDate` (migrazione `0032_majority_notice_indexes`) per il cron `/api/jobs/majority-notice`.

**Guardian** (N:1 PlayerProfile)

- firstName, lastName, relationship, email, phone
- `kind` PRIMARY | SECONDARY
- `soleResponsibility` sul contatto primario se il minore indica unico esercente (dato, non autorizzazione)
- `metadata Json`
- Unique `(playerProfileId, email)`
- Relazioni: `GuardianAuthorization`, `GuardianLinkToken`, consensi

**GuardianAuthorization** — prova dell’intervento del genitore

- guardianId, playerProfileId, registrationId, tokenId
- status PENDING | OPENED | AUTHORIZED | REFUSED | EXPIRED | SUPERSEDED | REVOKED
- authorizationType ENROLLMENT | PUBLICATION
- requestedAt, openedAt, authorizedAt, revokedAt
- ipAddress, userAgent, legalDocumentVersionId
- Cambio genitore: nuova riga, precedente SUPERSEDED. Nessun overwrite di una riga già autorizzata.
- Correzioni del genitore sulla **stessa** riga finché il token AUTHORIZE/PUBLICATION non è scaduto. `REVOKED` resta chiuso. Reset admin: stessa riga a PENDING e nuovo token, senza nuova iscrizione.

**GuardianAuthorizationDecision** — append-only: code, accepted, value, previousAccepted, previousValue, clauseText, legalDocumentVersionId, createdAt. Le correzioni aggiungono righe; le scelte precedenti restano.

**GuardianLinkToken** — hash SHA-256, expiresAt, usedAt, purpose (AUTHORIZE | REVOKE | PUBLICATION), guardianId, playerProfileId. Plaintext solo nell’email.

## 5. Competizione e squadra

**Competition** — realtà (es. una coppa locale o un campionato). name, slug unique, description.

**Edition** — stagione/anno di una competition.

- name, year, date finestre iscrizione
- `playerFeeAmount` Decimal, `currency` default `EUR`
- `paymentMode` PLAYER | TEAM | BOTH
- `teamFeeAmount` opzionale
- `staffFeeAmount` Decimal, default `5`: quota individuale dello staff tecnico per quell’edizione. Il partecipante non la invia. `0` è ammesso solo sulla quota staff (predefinita o override di squadra): lo staff è gratuito, il pagamento risulta coperto senza checkout. Giocatore e squadra restano importi maggiori di zero.
- Queste tre quote sono la **predefinita dell’edizione**. Una squadra può sostituirle con `playerFeeCents`, `staffFeeCents`, `teamFeeCents` (interi, centesimi, null = usa la predefinita). Cambiare la predefinita non riscrive le quote già personalizzate. La risoluzione è: quota squadra, altrimenti quota edizione. Senza un importo positivo il checkout non parte, salvo quota staff a `0` (gratuita).
- `isActive`
- `medicalCertificateKind` `COMPETITIVE` | `NON_COMPETITIVE`, default `COMPETITIVE`: tipo di certificato medico richiesto ai giocatori di quell’edizione. Non è duplicato sulla squadra né sul documento come requisito corrente: al caricamento si fotografa `Document.requiredKindAtUpload`. Un cambio successivo non riscrive i documenti già `APPROVED` / `REJECTED` / `EXPIRED` / `REPLACED`.

**EditionRequirement**

- editionId, code, required boolean, appliesTo ALL|MINOR|ADULT
- unique `(editionId, code, appliesTo)`

**School** — istituto, riusabile tra edizioni. name, city, extras. `status` ACTIVE | ARCHIVED, `mergedIntoId` opzionale: unione duplicati (MCP `prepare_school_merge` / `execute_school_merge`) senza cancellazione fisica.

**Team** — edition + school. Una squadra senza edition non esiste. `@@unique([id, editionId])` è il bersaglio delle foreign key composte.

- name, logoStorageKey nullable, inviteCode unique (codice interno), registrationToken unique (link pubblico `/iscrizione/[token]`, uno per squadra, non per giocatore). Dopo un’unione la squadra source resta ARCHIVED con `mergedIntoTeamId`: il token originario, i ruoli referente e le membership risolvono la squadra target. I referenti della source hanno gli stessi permessi `team:*` sulla squadra tenuta; la source vuota non resta in dashboard.
- contactName / contactEmail placeholder referente
- `playerFeeCents`, `staffFeeCents`, `teamFeeCents` opzionali: override in centesimi per quella squadra e quella edizione. Null segue la quota dell’edizione. CHECK: giocatore e squadra `NULL` o `> 0`; staff `NULL` o `>= 0` (`0` = gratuito).
- `coachRegistrationId` opzionale: uno staff tecnico della stessa squadra, ancora in rosa. Se l’iscrizione diventa `WITHDRAWN` o `REMOVED`, o cambia squadra o categoria, il puntatore si azzera e la squadra risulta senza allenatore.
- `rosterConfirmedAt` / `rosterConfirmedByUserId` opzionali: lock rapido della rosa confermata dal rappresentante. Null = rosa ancora modificabile. La riapertura Super Admin azzera questi campi e non cancella lo storico.

**RosterConfirmation** — conferma append-only della rosa. Snapshot Json solo `registrationId`, nome, cognome, numero maglia, taglia (niente CF, email, file). `confirmedByUserId`; in riapertura `revokedAt`, `revokedByUserId`, `revokeReason`. Indice unico parziale Postgres: una riga attiva (`revokedAt` IS NULL) per `teamId`. Audit `ROSTER_CONFIRMED` e `ROSTER_CONFIRMATION_REVOKED` senza PII extra.

**PlayerInvite** e **StaffInvite** — scope TEAM. Non hanno `editionId`: l’edizione è `team.editionId` e la competition è `team.edition.competitionId`. Il redeem usa solo il token; il client non sceglie la squadra.

- teamId, email, token hash, status PENDING|ACCEPTED|EXPIRED|REVOKED
- optional firstName, lastName precompilati
- expiresAt
- invitedByUserId

Il token in chiaro sta solo nell’URL/email; in DB si salva **hash**.

**StaffInvite** — come PlayerInvite ma per rappresentanti: teamId, email, token hash, status, expiresAt, invitedBy. Il redeem **non** crea `Registration`. Se l’email ha già un User, si aggiunge `TEAM_REPRESENTATIVE` + membership `REPRESENTATIVE`. Serve una squadra già creata.

**SchoolRegistrationRequest** — coda pubblica per una scuola non ancora in edizione. Campi: richiedente (nome, cognome, email, telefono), scuola (name, city, `schoolNameKey` normalizzato), `requesterRole` (`INSTITUTE_REPRESENTATIVE` | `TEACHER` | `OTHER`, solo dato di revisione), email istituzionale opzionale, `editionId`, status `PENDING` | `APPROVED` | `REJECTED`, `rejectionReason`, `reviewedAt`, `reviewedByUserId`. Dopo l’approvazione: `schoolId`, `teamId`, `userId`, hash del token di attivazione, scadenza, `activatedAt`. Indici unici parziali Postgres: una `PENDING` per email e una `PENDING` per (`schoolNameKey`, `editionId`). Il token in chiaro sta solo nell’URL/email. L’account approvato riceve `TEAM_REPRESENTATIVE` sullo `teamId` creato o riusato, mai ruoli di piattaforma.

## 6. Registrazione

**Registration**

- playerProfileId, teamId, editionId
- `status` proiezione persistita per query (ricalcolata dal motore, non editata dal giocatore)
- `category` `PLAYER` | `STAFF`. Non è un ruolo. Lo staff tecnico non ha il requisito `MEDICAL_CERT`. Al massimo 5 iscrizioni `STAFF` non `WITHDRAWN`/`REMOVED` per squadra: il conteggio è in transazione con lock sulla squadra e un trigger Postgres (`STAFF_LIMIT_REACHED`).
- unique `(playerProfileId, editionId)` — v1 una squadra/edizione alla volta. Resta corretto: la persona non ha due partecipazioni nella stessa edizione. Un referente già giocatore non diventa staff con un secondo account.
- unique `(id, editionId)` — bersaglio della foreign key composta dei pagamenti
- submittedAt, reviewedAt nullable

Vincolo di database, non solo applicativo: `Registration (teamId, editionId)` → `Team (id, editionId)`. Una registrazione non può citare la squadra di un’altra edizione. `onUpdate: Restrict` impedisce di spostare la squadra di edizione lasciando le iscrizioni indietro.

## 7. Documenti

**DocumentType** — code (es. `MEDICAL_CERTIFICATE`), name, allowedMime[], maxSizeBytes, requiresExpiry.

**Document**

- registrationId, playerProfileId, typeId
- storageKey, mimeType, sizeBytes, checksumSha256
- originalFilename (sanitizzato)
- status UPLOADED|PROCESSING|PENDING_REVIEW|PREVALIDATED|APPROVED|REJECTED|EXPIRED|REPLACED
- `requiredKindAtUpload` fotografia del requisito dell’edizione al caricamento
- `aiReviewState` `NONE` | `FLAGGED` | `APPROVED` | `RETURNED` (esito dell’agente MCP, distinto da `Document.status`)
- `aiFlagReason` motivo della segnalazione, visibile solo in admin
- uploadedAt, expiresAt, replacedById, blobPurgedAt
- **nessun byte del file**

`PROCESSING` e `PREVALIDATED` sono evidenza di pre-validazione, non di idoneità. L’idoneità sportiva resta `APPROVED` con scadenza. `PREVALIDATED` è in coda di revisione umana insieme a `PENDING_REVIEW`. L’agente MCP agisce solo su `aiReviewState = NONE` in quella coda. `FLAGGED` resta in coda umana. `RETURNED` è un’approvazione AI annullata: torna `PENDING_REVIEW` e l’AI non lo rilista.

**MedicalInspection** (1:1 Document)

- adapter, inspectedKind, recognizedKind, issuedAt, expiresAt, nameMatch, stampPresence, anomalies[], inspectedAt
- Nessun testo OCR, nessun byte. Serve al revisore per confrontare il file con il requisito dell’edizione.

**DocumentReview**

- documentId, reviewerId nullable (assente sulle decisioni `SYSTEM`), `actorKind` USER|SYSTEM, decision APPROVED|REJECTED, reason, note, issuedAt, `requiredKindAtDecision` nullable (le review precedenti restano `null`), revokedAt, revokedById, createdAt
- Lo storico AI non si cancella: un annullamento marca `revokedAt`

## 8. Consensi

**LegalDocument** — slug (`privacy-policy`, `media-release`, …), title, audience, requiredByDefault.

**LegalDocumentVersion** — version string/int, body (markdown/placeholder), effectiveAt, isCurrent.

**ConsentRecord**

- userId, legalDocumentVersionId, registrationId nullable
- consentType REQUIRED|OPTIONAL
- accepted, acceptedAt, ipAddress, userAgent
- clauseText, actorKind USER|GUARDIAN_LINK, actorRole
- guardianId nullable: valorizzato sugli atti del link genitore

**ConsentChoice** — registro caselle (append-only)

- userId, registrationId, code (`T1`, `M1`…`M11`, `G1`…`G14`, `C1`)
- accepted, value opzionale (G3: `OTHER_PARENT` | `SOLE`)
- source (`WEB` | `GUARDIAN_LINK` | `EMAIL_C1` | `EMAIL_OPTIN` | `REVOKE` | `AREA`)
- legalDocumentVersionId, clauseText, guardianId, actorKind, actorRole, ip, userAgent, createdAt
- Nessun `updatedAt`: le revoche sono un nuovo evento

**ConsentToken** — C1 e doppio opt-in marketing (hash del token, scadenza, usedAt, reminderSentAt)

Mai un flag denormalizzato `privacyAccepted` sul User come unica prova.

## 9. Pagamenti

**Payment**

- registrationId nullable, teamId nullable, editionId
- amount, currency, status PENDING|SUCCEEDED|FAILED|REFUNDED
- provider (stringa libera, es. `stub` | `stripe` | `bank_transfer`)
- providerPaymentId, providerSessionId
- paidAt, failureCode, receiptUrl nullable
- indirizzo di **fatturazione** (`billingName`, `billingEmail`, `billingLine1`, `billingLine2`, `billingPostalCode`, `billingCity`, `billingState`, `billingCountry`): solo ciò che Stripe conferma nel webhook di un pagamento riuscito. Non è la residenza. La residenza non è nel modulo di iscrizione e non si copia dalla fatturazione.
- `amount` è lo snapshot addebitato. Un `PENDING` segue la quota corrente al prossimo avvio del checkout; un `SUCCEEDED` e un bonifico restano l’importo incassato.
- `User.stripeCustomerId` opzionale, per non chiedere di nuovo nome ed email già presenti in anagrafica
- raw webhook **non** si salva intero se contiene PII; si salva event id + tipo

`editionId` resta sulla riga perché lista e copertura si filtrano per edizione. Non è una seconda fonte libera:

- quota giocatore: `registrationId` valorizzato, `teamId` nullo. FK `(registrationId, editionId)` → `Registration (id, editionId)`. In PostgreSQL, se `registrationId` è nullo il controllo non scatta.
- quota squadra: `teamId` valorizzato, `registrationId` nullo. FK `(teamId, editionId)` → `Team (id, editionId)`.
- check `registrationId IS NOT NULL OR teamId IS NOT NULL`.
- se entrambi sono valorizzati, il trigger `payment_scope_guard` esige che la registrazione appartenga a quella squadra e a quella edizione.
- `batchId` opzionale → `TeamPaymentBatch`. Check: se valorizzato servono `registrationId` e `teamId`. Unique parziale: un solo `PENDING` con `batchId` per `registrationId`. L’indice `Payment_one_succeeded_registration` resta invariato.

**TeamPaymentBatch** — sessione cumulativa Stripe del referente, non un Payment padre (`registrationId` nullo resterebbe la quota squadra).

- `editionId` + `teamId` con FK composta verso `Team(id, editionId)`
- `payerUserId` SET NULL, `amount` > 0, `currency`, `status` OPEN|SUCCEEDED|FAILED|EXPIRED|CANCELLED|REFUNDED
- `providerSessionId` unique, `providerPaymentId`, `checkoutUrl`, `expiresAt` (~30 minuti)
- snapshot fatturazione del referente solo sul batch, mai copiato sulle figlie in `/area` o nel CSV
- unique parziale: un solo `OPEN` per `teamId`

**TeamBankTransfer** — bonifico confermato dal Super Admin, senza sessione Stripe.

- teamId + editionId, con la stessa FK composta di Payment
- `amount` è l’importo ricevuto. `expectedAmount` è lo storico del totale scoperto alla registrazione, non il residuo aggiornato
- reference unico per squadra, paidAt, recordedByUserId
- I Payment collegati (`bankTransferId`, `recordedByUserId`) segnano la copertura.
- In modalità TEAM una riga di squadra con l’importo ricevuto copre la rosa, anche le iscrizioni successive. Le quote individuali sono `not_due` e non si associano una per una.
- In modalità PLAYER o BOTH il Super Admin sceglie i giocatori e lo staff. Ogni nuova riga fotografa la quota di quella persona (giocatore o staff, override di squadra altrimenti predefinita di edizione). Si possono aggiungere persone iscritte dopo la registrazione del bonifico, finché la somma degli snapshot non supera `amount`. Le righe già collegate restano anche se una conferma precedente superava l’importo ricevuto: si possono rimuovere, non se ne aggiungono altre finché il residuo non basta. Rimuovere cancella solo quel Payment `bank_transfer` e lo stato iscrizione si ricalcola. Un `SUCCEEDED` di un altro provider non si modifica e impedisce una seconda copertura. Un solo `SUCCEEDED` per `registrationId`.
- Sullo stesso bonifico si possono indicare `playerSlots` e `staffSlots` (interi, entrambi valorizzati). Null su entrambi = bonifico solo a nomi. L’importo ricevuto deve coincidere con `posti giocatore × quota giocatore + posti staff × quota staff` del momento. Quota staff gratuita: i posti staff non si impostano. I posti si riassegnano in transazione a ogni registrazione, iscrizione, ritiro o rimozione: due code distinte, primi attivi per `createdAt` ancora scoperti, Payment `bank_transfer` `SUCCEEDED` sul bonifico più vecchio che ha ancora posti. Chi ha già un `SUCCEEDED` di un altro provider o di un bonifico a nomi non occupa un posto. Ritiro o rimozione cancella solo quel pagamento di posto e il posto passa al successivo attivo.
- `expectedAmount` resta il totale scoperto al momento della registrazione (o l’importo ricevuto, se allora non c’era nessuno da coprire). Non si ricalcola quando si associano persone in seguito.

Documenti, consensi e token di consenso restano sulla Registration: edition e competition si raggiungono da lì, senza duplicare le FK. Notification è per utente. AuditLog è append-only (`entityType` + `entityId`), senza scope duplicato. School resta globale e riusabile tra edizioni. `Competition.parentId` è un sotto-torneo opzionale, non un’edizione.

## 10. Notifiche e audit

**Notification** — userId, type, title, body, readAt, metadata Json (senza dati sanitari).

**EmailMessage** — un destinatario per riga. `idempotencyKey` unique; purpose/templateKey; status (`QUEUED`/`SENT`/`DELIVERED`/`DELIVERY_DELAYED`/`BOUNCED`/`COMPLAINED`/`FAILED`); `userId` opzionale `onDelete: SetNull`; `recipientKind` USER/GUARDIAN; snapshot `toAddress`/`fromAddress`/`replyTo`/`subject`/`textBody` (URL con token già redatti); l’HTML si genera all’invio dal layout comune e non è persistito; provider + `providerMessageId`; errore breve; origine (`sourceEntityType`/`sourceEntityId`); `notificationId` e `actorUserId` opzionali; `queuedAt`/`sentAt`/`lastEventAt`.

**EmailEvent** — unique `(provider, providerEventId)`; type grezzo (`email.delivered`, `local.queued`, …); `occurredAt`; sommario bounce. Non si salva il JSON del webhook.

**EmailTemplateOverride** — `key` unique, subject, textBody, `updatedById`. Se manca la riga vale il template in i18n/codice.

Indici: `EmailMessage` status+queuedAt, purpose+queuedAt, userId, actorUserId, provider+providerMessageId, lastEventAt, notificationId.

**AiEmailDraft** / **AiEmailDraftRecipient** — bozza MCP a due passaggi. `confirmationCodeHash`, TTL 24h, status PENDING|SENT|CANCELLED, `variables` Json senza CF. Un destinatario = un `User` già in piattaforma. Massimo 2000 destinatari; `prepare` restituisce `n_destinatari` e un campione. L’invio crea `EmailMessage` con `idempotencyKey` `ai-draft:{draftId}:{userId}` a lotti; su ogni riga `sendStatus` PENDING|SENT|FAILED. Un secondo `send_email` non rimanda.

**AiPlayerFixProposal** — proposta nome/cognome. Before/after, motivo, hash codice, status PENDING|APPLIED|CANCELLED|REVERTED. Undo solo se i valori correnti coincidono ancora con after.

**AiSchoolMergeDraft** — unione scuole a due passaggi. Source/target school e team, edizione, hash codice, TTL 24h, preview Json (senza CF), `movedRegistrationIds` dopo l’esecuzione. Status PENDING|APPLIED|CANCELLED.

**AiSchoolReferentDraft** — aggiunta referente a due passaggi (`add_school_referent`). School, team, email, userId, hash codice.

**AiAction** — indice timeline `/admin/assistente`. `toolName`, `isRead`, `outcome`, `schoolId`/`editionId` opzionali, `confirmedById`. Niente CF, email, corpo o file in `metadata`.

**AuditLog**

- actorUserId nullable (sistema)
- actorKind USER|GUARDIAN_LINK|SYSTEM, actorRole, guardianId, authorizationId, legalDocumentVersionId
- action (enum string: DOCUMENT_VIEW, DOCUMENT_INSPECT, DOCUMENT_AI_LIST, DOCUMENT_AI_VIEW, DOCUMENT_AI_APPROVE, DOCUMENT_AI_FLAG, DOCUMENT_AI_APPROVAL_REVOKED, CONSENT_ACCEPT, GUARDIAN_AUTHORIZE, ROSTER_CONFIRMED, ROSTER_CONFIRMATION_REVOKED, …). `DOCUMENT_INSPECT` non contiene testo OCR. I log AI non contengono file, token o header Authorization. `ROSTER_CONFIRMED` / `ROSTER_CONFIRMATION_REVOKED` senza CF, email o file; la riapertura porta il motivo in metadata.
- entityType, entityId
- metadata Json redatto
- ip, userAgent
- createdAt
- Nessuna API di update o delete. `writeAuditLog` fail-closed.

Indici: `actorUserId`, `entityType+entityId`, `createdAt`.

**RateLimitHit** — `key`, `createdAt`. Sliding window per login, inviti, upload, reset password, CSV, MCP. Non è un store in-process. La chiave MCP è l’hash del Bearer, non il token. Prepare/send/fix MCP hanno finestre dedicate.

## 11. Indici previsti

- User.email unique
- PlayerProfile.fiscalCode unique
- PlayerInvite.email + teamId
- Registration (playerProfileId, editionId) unique
- Registration.status
- Document.registrationId, Document.status
- Team.inviteCode unique
- ConsentRecord (userId, legalDocumentVersionId)
- PlayerProfile.birthDate
- Notification (userId, type)
- User.lifecycleStatus
- EmailMessage.idempotencyKey unique; (status, queuedAt); (purpose, queuedAt); (provider, providerMessageId); (sourceEntityId, purpose)
- EmailEvent (provider, providerEventId) unique
- Registration (editionId, category, status) — liste `/lega` per categoria
- Document (status, uploadedAt) — coda certificati
- Document (aiReviewState, status, uploadedAt) — coda AI e filtro admin «da verificare manualmente»
- SchoolRegistrationRequest FK: editionId, schoolId, teamId, userId
- Payment.payerUserId — piani di cancellazione

## 12. Cosa non sta nel DB

- File certificati
- PAN/CVV
- Password in chiaro (solo hash)
- Token invito / reset password / C1 in chiaro (nello storico email restano `[link omesso]`)
- Privacy policy come unico booleano

## 13. Ciclo di vita account (non `DELETE FROM users`)

Tre operazioni distinte. Il ritiro (`WITHDRAWN`) resta un quarto stato, già esistente, e **non** equivale a togliere dalla rosa né a chiudere l’account.

**User**

- `lifecycleStatus` `ACTIVE` | `DELETED` | `ANONYMIZED` (default `ACTIVE`)
- `deletedAt`, `anonymizedAt` nullable
- Indice su `lifecycleStatus`
- La riga User **non** si cancella: FKs `Restrict` (inviti creati, review documenti) e audit lo impedirebbero in modo sicuro

**Registration.status** aggiunge `REMOVED`: rimosso dalla rosa, distinta da `WITHDRAWN`. Unique `(playerProfileId, editionId)` resta. Un re-invito sulla **stessa** squadra può riattivare la registration `REMOVED`/`WITHDRAWN`; un’altra squadra sulla stessa edizione resta conflitto v1. L’admin (`admin:manage`) reinserisce un `REMOVED` sulla stessa squadra senza riportarlo a `ACCOUNT_CREATED`: lo stato si ricalcola sui dati già presenti. `WITHDRAWN` non si riapre da lì.

| Operazione | Chi | Cosa si toglie | Cosa si tiene |
|---|---|---|---|
| `REMOVE_FROM_TEAM` | Rep del team (e staff) | `TeamMembership` PLAYER, inviti pending, visibilità rosa | Account, PII, documenti, pagamenti, consensi, audit; registration → `REMOVED` |
| `RESTORE_TO_TEAM` | Org Admin e Super Admin | — | Ricrea la membership, registration da `REMOVED` allo stato ricalcolato, notifica, audit `PLAYER_RESTORE`. Non tocca `WITHDRAWN`. Il numero maglia non torna. |
| `DELETE_ACCOUNT` | Super Admin | Login (password, sessioni, Account OAuth, ruoli, membership, notifiche); redazione storico email; email tombstone; iscrizioni non terminali → `REMOVED` | Riga User, PII profilo incluso CF (fino ad anonymize), Document+blob, Payment, ConsentRecord, AuditLog |
| `ANONYMIZE_ACCOUNT` | Super Admin | PII (nome, email, CF, tutore, filename, IP/UA consensi); destinatario/oggetto/corpo dello storico email; iscrizioni non terminali → `REMOVED` | Id, stati, pagamenti, blob medici (niente purge OD-030), audit |

Audit: `PLAYER_REMOVE`, `PLAYER_RESTORE`, `ACCOUNT_DELETE`, `ACCOUNT_ANONYMIZE`. Metadata senza CF, storageKey, motivi medici. L’audit non è cancellabile dalla UI.
