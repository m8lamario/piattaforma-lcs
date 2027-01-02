# Ecosistema LCS (Blocco 3–5)

Integrazione S2S con LegaCalcioStudenti, Leonessa App e pass on-demand verso LCS Pass. **Spenta di default.** Con i flag sotto vuoti il flusso attuale resta identico (mass sync, snapshot, CTA pass, consensi). Il cron Vercel pass-sync è sospeso dal 01/01/2027 (vedi **Retry**).

Dettaglio pass: [`lcs-pass.md`](lcs-pass.md). Privacy: [`08-privacy-and-consent.md`](08-privacy-and-consent.md).

## Flag e variabili

Accensione solo con `true` o `1`. Segreti: solo placeholder in `.env.example`. HMAC distinti in produzione (pass out, pass in, Lega out, Lega in, Leonessa out, Leonessa in). Se un segreto Leonessa coincide con uno Lega o lcs-pass, viene trattato come non configurato (fail-closed, nessun valore in log).

| Variabile | Default | Effetto se spenta |
|---|---|---|
| `LCS_LEAGUE_S2S_READ_ENABLED` | spento | roster/edizioni/squadre 503 `LEAGUE_S2S_DISABLED` |
| `LCS_LEAGUE_S2S_WRITE_ENABLED` | spento | ack, unack, match, OTP, unlink 503 |
| `LCS_LEAGUE_EVENTS_ENABLED` | spento | nessun POST eventi verso Lega |
| `LCS_LEAGUE_BASE_URL` | vuoto | outbound Lega spento |
| `LCS_LEAGUE_OUTBOUND_SERVICE_ID` | `piattaforma-lcs` | |
| `LCS_LEAGUE_OUTBOUND_HMAC_SECRET` | vuoto | firma solo chiave corrente |
| `LCS_LEAGUE_INBOUND_SERVICE_ID` | `lega-calcio-studenti` | |
| `LCS_LEAGUE_INBOUND_HMAC_SECRET` | vuoto | chiave corrente |
| `LCS_LEAGUE_INBOUND_HMAC_SECRET_PREVIOUS` | vuoto | rotazione inbound |
| `LCS_LEAGUE_OTP_PEPPER` | vuoto | OTP fail-closed (nessun invio reale) |
| `LCS_ECOSYSTEM_RETRY_ENABLED` | spento | job `/api/jobs/ecosystem-retry` no-op |
| `LCS_PUBLIC_PROFILE_CONSENT_ENABLED` | spento | M12/G15 e M13/G16 nascoste; `publicProfileAllowed`/`statsAllowed` = false |
| `LCS_PASS_ON_DEMAND_ENABLED` | spento | mass sync e snapshot attuali |
| `LCS_LEONESSA_ACCOUNT_LINK_ENABLED` | spento | account-link Leonessa 503 `LEONESSA_S2S_DISABLED` |
| `LCS_LEONESSA_EVENTS_ENABLED` | spento | nessun POST webhook verso Leonessa App |
| `LCS_LEONESSA_BASE_URL` | vuoto | outbound Leonessa spento |
| `LCS_LEONESSA_OUTBOUND_SERVICE_ID` | `piattaforma-lcs` | |
| `LCS_LEONESSA_OUTBOUND_HMAC_SECRET` | vuoto | firma outbound Leonessa |
| `LCS_LEONESSA_INBOUND_SERVICE_ID` | `leonessa-app` | |
| `LCS_LEONESSA_INBOUND_HMAC_SECRET` | vuoto | chiave corrente |
| `LCS_LEONESSA_INBOUND_HMAC_SECRET_PREVIOUS` | vuoto | rotazione inbound |
| `LCS_LEONESSA_OTP_PEPPER` | vuoto | OTP Leonessa 503 `OTP_UNAVAILABLE` |

## HMAC

Stessa signing string di LCS Pass: `${timestamp}.${nonce}.${method}.${pathWithQuery}.${sha256Hex(rawBody)}`. Timestamp Unix in secondi ±300, metodo maiuscolo, `pathWithQuery` così come arriva, firma hex minuscola, body max 16 KiB, nonce TTL 660 s. Inbound Lega e Leonessa accettano chiave corrente **e** precedente.

Mutazioni: `Idempotency-Key` 8–128 `[A-Za-z0-9._:-]`. Stessa key + stesso body → stessa risposta. Stessa key, body diverso → 409 `IDEMPOTENCY_CONFLICT`. Idempotenza Lega e Leonessa riusano `LeagueInboundNonce` / `LeagueInboundIdempotency` con `serviceId` distinto. Mai email o OTP in `responseBody` o nei log.

## Contratti inbound (Lega → piattaforma)

Prefisso `/api/s2s/lega-calcio-studenti/`. Lettura: `GET /editions`, `GET /editions/:editionId/teams`, `GET /roster`. Scrittura: `POST /roster/import-ack`, `POST /roster/import-unack`, `POST /account-links/match`, `POST /account-links/otp/request`, `POST /account-links/otp/verify`, `POST /account-links/status` (GET), `POST /account-links/unlink`.

`import-unack` senza link `LINKED` → `revokedAt` e stop eventi. Con link `LINKED` il recipient resta attivo per `ACCOUNT_ERASED` / `ACCOUNT_LINK_REVOKED`.

Match: solo `{ result: "linked" | "not_matched" }`. OTP 6 cifre / 10 min / 5 tentativi / resend 60 s, solo `User.email` verificata, mai al genitore. Verify in conflitto → 409 `LINK_UNAVAILABLE`.

## Contratti inbound (Leonessa App → piattaforma)

Prefisso `/api/s2s/leonessa-app/account-links/`. Flag spento → 503 `{ error: { code: "LEONESSA_S2S_DISABLED" } }`. `leonessaUserId` = UUID RFC 4122.

Idoneità: `User` ACTIVE, `emailVerified` valorizzato, almeno una `Registration` `APPROVED` (PLAYER o STAFF) in edizione `isActive` e non conclusa (`endsAt == null || endsAt > now`). Lo staff senza voce in rosa Lega è idoneo. Match e OTP usano solo `User.email` verificata, mai `Guardian.email` come destinazione (come Lega). Se `User.email` coincide con `Guardian.email` l’utente resta idoneo: la registrazione non vieta quella coincidenza e un blocco escluderebbe anche i maggiorenni.

Shape `registrations` (identica in match, otp/verify, status):

```
[{ editionId, editionLabel, category, registrationStatus, passAvailable }]
```

`editionLabel` = `edition.name` + anno. `passAvailable` è indicativo: on-demand + sync + outbound + S2S read + `passSyncStartedAt` + edizione non scaduta + `APPROVED` + `ACTIVE` + display name mascherabile. False se il `PassSyncTarget` corrispondente ha `blockedReason` valorizzato.

| Endpoint | Body / query | Risposta |
|---|---|---|
| `POST /match` | `{ leonessaUserId, email, emailVerified }` | `200 { result: "linked", externalUserId, registrations }` o `{ result: "not_matched" }`. Rate 10/h per account e emailHash. `emailVerified !== true` → `not_matched`. REVOKED (stesso `leonessaUserId` o coppia) → `not_matched` (serve OTP). Conflitto 1:1 → `not_matched`. |
| `POST /otp/request` | `{ leonessaUserId, email }` | `200 { challengeId, expiresInSeconds: 600, resendAfterSeconds: 60 }`. Pepper assente → 503 `OTP_UNAVAILABLE`. Rate 5/15min e 10/24h per account e emailHash → 429 `RATE_LIMITED`. Cooldown 60s per coppia → 200 identico senza email e senza 429. Non idoneo → 200 dummy. Email in `after()`. |
| `POST /otp/verify` | `{ leonessaUserId, challengeId, code }` | `200 { result: "linked", externalUserId, registrations }`. Non valido/scaduto/dummy → **400** `OTP_INVALID` (max 5 tentativi). Conflitto 1:1 **solo dopo codice valido** → 409 `LINK_UNAVAILABLE`. |
| `GET /status?leonessaUserId=` | query | `LINKED` (+ `externalUserId`, `registrations` di tutte le iscrizioni in edizioni attive non concluse) / `REVOKED` (senza dati) / `NOT_LINKED`. Rate 60/min. |
| `POST /unlink` | `{ leonessaUserId }` | `200 { unlinked: true }` idempotente. LINKED → REVOKED (`revokedBy: LEONESSA_S2S`), bump `User.ecosystemVersion`, outbox `ACCOUNT_LINK_REVOKED` anche a flag spenti. |

## Eventi outbound (piattaforma → Lega)

`POST {LCS_LEAGUE_BASE_URL}/api/v1/ecosystem/events`. Un evento per POST. 2xx = `SENT`. Dispatcher preleva **solo** `service = LEGA_CALCIO_STUDENTI`.

Busta: `{ eventId, type, occurredAt, externalUserId, editionId|null, registrationId|null, category|null, sourceVersion, data }`.

`type` iscrizione: `ROSTER_UPSERT`, `REGISTRATION_SUSPENDED`, `REGISTRATION_REVOKED`, `CONSENT_UPDATED`, `MAJORITY_REVIEW_PENDING`, `MAJORITY_REVIEW_COMPLETED`. User-level: `ACCOUNT_ERASED`, `ACCOUNT_LINK_REVOKED` (`editionId`/`registrationId`/`category` null).

Niente email, CF, telefono, tutore nel payload.

## Eventi outbound (piattaforma → Leonessa App)

`POST {LCS_LEONESSA_BASE_URL}/api/integrations/piattaforma-lcs/webhooks`. Dispatcher dedicato: solo `service = LEONESSA_APP`. Invio solo se `LCS_LEONESSA_EVENTS_ENABLED` e outbound configurato (segreti distinti). Accodamento anche a flag spenti.

Busta senza PII: `{ eventId, type, occurredAt, externalUserId, leonessaUserId, sourceVersion }`.

`ACCOUNT_ERASED` (erase account, anche staff senza rosa Lega) e `ACCOUNT_LINK_REVOKED` (unlink S2S o admin).

## Pass on-demand — ordine di attivazione

Prima del passo 3 (`LCS_PASS_SYNC_ENABLED`) ripristinare il cron in `vercel.json`, vedi [Retry](#retry).

1. Su lcs-pass: `PIATTAFORMA_LCS_BASE_URL` + HMAC. Su piattaforma: `LCS_PASS_S2S_READ_ENABLED=true`.
2. Su lcs-pass: `LCS_ON_DEMAND_PASS_ENABLED="true"`.
3. Su piattaforma: `LCS_PASS_SYNC_ENABLED=true` + outbound (`LCS_PASS_BASE_URL` + `LCS_PASS_HMAC_SECRET`).
4. Su piattaforma: `LCS_PASS_ON_DEMAND_ENABLED=true`.

Snapshot on-demand (`GET /api/s2s/lcs-pass/pass-snapshot` con on-demand acceso): richiede anche sync + outbound, altrimenti 503 `SNAPSHOT_DISABLED`. `now > endsAt` → 404 `SNAPSHOT_NOT_ELIGIBLE` (mai 409). Target con `blockedReason=AUTH` → 503; altri blocchi → 404. Calcola lo stato con `projectWorkspaceDesired` (non forza ACTIVE). Valorizza `firstAttemptAt` prima del 200, `dirtyAt` null in create così non partono `/activate` o retry spurii. Una revoca/sospensione/scadenza/erase successiva parte senza attendere il reconcile.

Activate: timeout ≥ 15 s, TX breve → HTTP senza lock → TX esito. Se durante l’HTTP arriva una revoca, i fatti di invio si salvano senza sovrascrivere `desiredStatus`/`dirtyAt`. `SOURCE_VERSION_STALE` non ritenta `/activate` se nel frattempo lo stato è REVOKED/SUSPENDED/EXPIRED/ERASED.

CTA titolare da `/area`; admin per una singola persona.

## Retry

**Sospensione cron pass-sync (dal 01/01/2027, costi Neon):** la voce `{ "path": "/api/jobs/lcs-pass-sync", "schedule": "*/15 * * * *" }` è stata rimossa da `vercel.json`. La route resta deployata: riconcilia e ritenta revoche, cancellazioni e sync verso LCS Pass quando viene invocata. **Prima** di accendere `LCS_PASS_SYNC_ENABLED` o usare i pass in produzione, ripristinare il cron in `vercel.json`; in alternativa chiamare manualmente `GET` o `POST /api/jobs/lcs-pass-sync` con `Authorization: Bearer CRON_SECRET`.

Cron orario `0 * * * *` su `/api/jobs/ecosystem-retry` (Bearer `CRON_SECRET`). Con `LCS_ECOSYSTEM_RETRY_ENABLED` spento è no-op. Pass-sync (quando eseguito) e ecosystem-retry (quando il retry è acceso) chiamano entrambi `realignOnDemandSnapshotTargets` (righe on-demand pregresse con `firstAttemptAt` null). Solo il job orario, con `LCS_ECOSYSTEM_RETRY_ENABLED` acceso, flusha l’outbox Leonessa. Admin: avviso pending/dead e pulsante riprova; unlink Leonessa visibile se il flag è acceso o esistono già link.
