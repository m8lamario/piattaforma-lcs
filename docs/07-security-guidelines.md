# 07 — Security Guidelines

## 1. Obiettivi

Proteggere identità, dati anagrafici, dati di minori, documenti sanitari, consensi e pagamenti. Ogni feature nuova si valuta contro questo elenco.

## 2. Autenticazione

- Auth.js, cookie di sessione httpOnly, `Secure` su HTTPS, `SameSite=Lax`, durata fissata a 30 giorni. I webhook non usano cookie.
- Cookie `eph-team`: httpOnly, SameSite=Lax, Secure su HTTPS, cancellato al logout. Non autorizza da solo: ogni action ricalcola il permesso.
- Password: hash (Argon2id o bcrypt, scelta in foundation: Argon2 se disponibile, altrimenti bcrypt).
- Verifica email prima di upload documenti e consensi vincolanti.
- Rate limit su `/accedi`, redeem invito, reset password, upload, richiesta accesso scuola, attivazione account, ricerca e verifica media partner, attivazione supervisore di lega, `/mcp` (e prepare/send/fix MCP).
- `AUTH_SECRET` e DB URL solo in env. Nessun secret in client bundle. `MCP_REVIEW_TOKEN` e `MEDICAL_REVIEW_WEBHOOK_SECRET` solo in env. `MCP_OPS_ENABLED` è fail-closed.

## 3. Autorizzazione

Vedi [06-roles-and-permissions.md](06-roles-and-permissions.md). Sempre server-side. Deny by default.

## 4. Input

- Zod su ogni mutazione, client e server. Lo schema server è la fonte.
- Codice fiscale: validazione formato in M0; checksum ufficiale OPEN_DECISIONS.
- Date: respingere date future di nascita, età implausibili (es. < 10 o > 80: soglie config, non hardcode magico sparso).
- Output HTML: React di default escapa. Vietato `dangerouslySetInnerHTML` sui testi utente. I testi legali CMS sono markdown sanitizzato quando arriveranno.

## 5. Upload

- Allowlist MIME: `application/pdf`, `image/jpeg`, `image/png`.
- Verifica magic bytes, non solo `Content-Type`.
- Max size da `DocumentType` (default 10 MB).
- Nome file sanitizzato; storage key opaca (`documents/{documentId}`).
- Nessuna bucket policy pubblica.
- Antivirus: OPEN_DECISIONS; stub passa.

## 6. Documenti medici

- Mai URL pubbliche o path statici `/uploads`.
- Signed URL TTL breve (default 60 secondi), incluso `/api/mcp/file`.
- Ogni `DOCUMENT_VIEW` e `DOCUMENT_DOWNLOAD` in AuditLog. Accessi MCP: `DOCUMENT_AI_LIST`, `DOCUMENT_AI_VIEW`, `DOCUMENT_AI_APPROVE`, `DOCUMENT_AI_FLAG`, `DOCUMENT_AI_APPROVAL_REVOKED`. Metadata senza file, token o header `Authorization`.
- `/mcp` Streamable HTTPS, Bearer statico, fail closed se `MCP_REVIEW_ENABLED` non è `true` o manca `MCP_REVIEW_TOKEN`. 401 senza token valido. I tool ops (scuole, pagamenti, email, anagrafica) restano spenti senza `MCP_OPS_ENABLED=true`. Metadata audit MCP senza CF, email, corpo, fatturazione, file o token.
- Export CSV organizzazione (`PAYMENT_EXPORT`, `EDITION_TEAMS_EXPORT`) solo con `admin:manage`, audit append-only, senza PII medica.
- Export CSV del supervisore (`LEAGUE_EXPORT`) solo con `league:read` sulla propria edizione: giocatori e poi staff, con colonna ruolo. Per lo staff la documentazione è «Non richiesto». Excel rose (`kind: "rose"`): un foglio per scuola, nome/cognome/squadra/taglia/numero/ruolo, senza certificati, recapiti o CF. `editionId` dal record, non dal client.
- Il rappresentante non ottiene la key.

## 7. CSRF / XSS / sessioni

- Mutazioni via Server Actions o route con protezione CSRF Auth.js.
- CSP con nonce sul script tema in `proxy.ts`; residuo `'unsafe-inline'`/`'unsafe-eval'` solo se richiesto da Next.
- Logout invalida sessione server-side.
- Reset password: token hashato, monouso, messaggio generico, rate limit.

## 8. Pagamenti

- Adapter; webhook con verifica firma Stripe (`STRIPE_WEBHOOK_SECRET`) quando `PAYMENT_DRIVER=stripe`.
- Idempotenza su `providerPaymentId`.
- Nessun campo carta nel DOM nostro (Stripe Checkout hosted).
- Non loggare payload webhook grezzi.
- Pagina `/area/pagamento/esito` non marca SUCCEEDED se il driver non è stub.
- Checkout cumulativo: metadata Stripe solo `batchId` (sessione, PaymentIntent, `client_reference_id`). Mai elenchi di `registrationId`. Nessuna chiamata HTTP a Stripe dentro `BEGIN … FOR UPDATE … COMMIT`. `expireStaleCheckoutSessions` e `claimCheckoutPayment` ignorano le righe `PENDING` con `batchId`.
- Completamento stub: una figlia con `batchId` non si marca SUCCEEDED da sola.

## 9. Logging

Loggabile: request id, user id, action, entity type/id, status code.

Non loggare: password, token, CF completo (mascherare), body documenti, Authorization headers, cookie.

## 10. Segreti

`.env` gitignored. `.env.example` senza valori reali. CI con secrets del provider.

## 11. Dipendenze e CI

- `npm audit` in CI (fail su high se praticabile).
- Typecheck e lint in CI.
- Nessuno `--no-verify`.

## 12. Checklist review sicurezza (ogni milestone)

- [ ] Nuove route protette?
- [ ] Output filtrato per ruolo?
- [ ] Upload/download sicuri?
- [ ] Segreti ok?
- [ ] Audit sulle azioni sensibili?
- [ ] Nessun dato sanitario in log/notifiche?

## 13. Esito review M0

- Route `/area` protette da `proxy.ts` + `auth()` nella pagina.
- HEX solo in `src/shared/ui/tokens.css`.
- Segreti in `.env` / `.env.example` senza valori reali.
- Logger con redazione password/token/CF/storageKey.
- Nessun upload e nessun certificato in M0.
- Residual: advisory Prisma CLI (vedi architecture §12). Non si downgrade a Prisma 6.

## 14. Esito review M1

- `/squadra` dietro sessione + `team:invite` / `team:read`.
- Token invito hashed (SHA-256); plaintext una tantum in UI rappresentante (email stub).
- Rate limit in-process su create/redeem (M7: store condiviso).
- Email già registrata: login obbligatorio, niente account takeover.
- Race redeem: `updateMany` su `PENDING`.
- Audit `INVITE_CREATE`, `INVITE_REVOKE`, `INVITE_REDEEM`, `INVITE_ATTACH`.
- Unique parziale un pending per `(teamId, email)`.
- Attach a un account esistente non degrada `TeamMembership.role` (es. rappresentante che gioca).
- Invito rifiutato in creazione se il destinatario è già in squadra o ha un’altra edizione attiva.
- `/invito` pubblico per incollare link/codice; CTA landing «Ho un invito».

## 15. Esito review M2

- `registration:write` solo sul proprio `userId`; l’ID in form è ignorato.
- CF unique: conflitto = errore, niente overwrite di un altro profilo.
- Email account in sola lettura sul passo anagrafica.
- Passi futuri visibili ma non completabili (niente false complete).
- Audit `PROFILE_UPDATE`, `GUARDIAN_SAVE`.

## 16. Esito review M3

- Upload solo con sessione, `registration:write` sul proprio profilo e `emailVerified`.
- Magic bytes PDF/JPEG/PNG; size da `DocumentType`; filename sanitizzato; blob fuori da `public/`.
- Token HMAC TTL 60s; URL senza storage key; GET 404 opaco se sessione/token/authz non coincidono.
- `DOCUMENT_UPLOAD` / `DOCUMENT_INSPECT` / `DOCUMENT_VIEW` / `DOCUMENT_APPROVE` / `DOCUMENT_REJECT` in AuditLog. View sul GET. `DOCUMENT_INSPECT` registra solo id, adattatore, stato e codici anomalia, mai il testo del certificato.
- Rappresentante: nessuna voce admin, `document:read_file` denied, `/admin/documenti` redirige a `/area`.
- Lista admin senza `storageKey` nel select.
- Rate limit upload 20/h (in-process).

## 17. Esito review M4

- Consensi solo con sessione, `registration:write` e `emailVerified`.
- Persistito `legalDocumentVersionId` (non un booleano isolato).
- Checkbox non preselezionate; media rifiutabile se non required.
- Audit `CONSENT_ACCEPT` / `CONSENT_REFUSE` senza body legale nei metadata.
- Testi da `content/legal/` con avviso placeholder. `guardianId` non usato come firma.

## 18. Esito review M5

- Checkout via adapter; nessun input carta.
- Conferma stub solo se pagatore autorizzato (`payment:create_player` / `payment:create_team`).
- Webhook pubblico senza cookie; payload non loggato grezzo.
- Doppio checkout rifiutato se già coperto.
- Audit `PAYMENT_CHECKOUT` / `PAYMENT_SUCCEEDED` / `PAYMENT_WEBHOOK`.

## 19. Esito review M6

- Rosa rappresentante senza CF, email, telefono, storageKey, file.
- Notifiche: niente motivo medico nel body; email stub senza payload sanitario.
- `/area/comunicazioni` autenticata.

## 20. Esito review M7

- CSP + nosniff, referrer, frame deny, permissions policy.
- Rate limit Postgres (`RateLimitHit`) su login/invito/upload/consensi/profilo/reset/CSV/invio email admin.

## 21. Esito review M8–M12

- `/admin` dietro sessione + `admin:manage`; liste senza storageKey.
- `StaffInvite` hashato; redeem senza Registration.
- `SchoolRegistrationRequest`: token di attivazione SHA-256, monouso, con scadenza; User creato senza `passwordHash`; nessuna password in email.
- Withdraw senza delete; reset password anti-enumerazione.
- Stripe webhook firmato; R2 bucket privato; HMAC file invariato.
- Email Resend: HTML di presentazione + testo, variabili allowlist, mai CF o motivo medico. Permalink `/documenti-legali/{slug}/{version}` invece di allegati.
- Webhook Resend firmato (`svix-id` / `svix-timestamp` / `svix-signature`). Evento duplicato: HTTP 200. Messaggio sconosciuto: HTTP 200. Firma invalida: 400.
- Snapshot `EmailMessage.textBody` senza URL di reset/invito/C1; i log non riportano destinatario né corpo.
- `/admin/comunicazioni` solo staff (`email:read` / `email:send`); corpo libero e override template solo Super Admin (`email:compose`).
- Audit `EMAIL_VIEW` (solo id), `EMAIL_SEND`, `EMAIL_RETRY`, `EMAIL_TEMPLATE_UPDATE`. La lista non scrive un audit per riga.
- Playwright happy path in CI; nonce CSP sul bootstrap tema.

## 22. Visualizzazione amministrativa in sola lettura

- Cookie `eph-view` firmato con `AUTH_SECRET`, HttpOnly, SameSite=Lax, 30 minuti. Il payload non è autorità: ogni richiesta ricarica `AdminViewSession` e confronta `adminUserId` con la sessione Auth.js.
- Auth.js non viene sostituita. Le scritture di sessione Auth.js passano da `unguardedPrisma`. Il client applicativo `prisma` rifiuta le mutazioni, `$executeRaw` e `$queryRaw` finché la visualizzazione è attiva. Eccezioni: `AuditLog.create` e `RateLimitHit.create`.
- `user:view_as` solo Super Admin. Il file medico usa `document:read_file` dell’amministratore autenticato.
- Logout e «Termina visualizzazione» chiudono la riga e cancellano il cookie.
