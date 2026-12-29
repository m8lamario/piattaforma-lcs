# Ecosistema LCS (Blocco 3)

Integrazione S2S con LegaCalcioStudenti e pass on-demand verso LCS Pass. **Spenta di default.** Con i flag sotto vuoti il flusso attuale resta identico (mass sync, snapshot, cron `*/15`, CTA pass, consensi).

Dettaglio pass: [`lcs-pass.md`](lcs-pass.md). Privacy: [`08-privacy-and-consent.md`](08-privacy-and-consent.md).

## Flag e variabili

Accensione solo con `true` o `1`. Segreti: solo placeholder in `.env.example`. Quattro HMAC distinti in produzione (pass out, pass in, Lega out, Lega in).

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

## HMAC

Stessa signing string di LCS Pass: `${timestamp}.${nonce}.${method}.${pathWithQuery}.${sha256Hex(rawBody)}`. Timestamp Unix in secondi ±300, metodo maiuscolo, `pathWithQuery` così come arriva, firma hex minuscola, body max 16 KiB, nonce TTL 660 s. Inbound Lega accetta chiave corrente **e** precedente.

Mutazioni: `Idempotency-Key` 8–128 `[A-Za-z0-9._:-]`. Stessa key + stesso body → stessa risposta. Stessa key, body diverso → 409 `IDEMPOTENCY_CONFLICT`.

## Contratti inbound (Lega → piattaforma)

Prefisso `/api/s2s/lega-calcio-studenti/`. Lettura: `GET /editions`, `GET /editions/:editionId/teams`, `GET /roster`. Scrittura: `POST /roster/import-ack`, `POST /roster/import-unack`, `POST /account-links/match`, `POST /account-links/otp/request`, `POST /account-links/otp/verify`, `POST /account-links/status` (GET), `POST /account-links/unlink`.

`import-unack` senza link `LINKED` → `revokedAt` e stop eventi. Con link `LINKED` il recipient resta attivo per `ACCOUNT_ERASED` / `ACCOUNT_LINK_REVOKED`.

Match: solo `{ result: "linked" | "not_matched" }`. OTP 6 cifre / 10 min / 5 tentativi / resend 60 s, solo `User.email` verificata, mai al genitore. Verify in conflitto → 409 `LINK_UNAVAILABLE`.

## Eventi outbound (piattaforma → Lega)

`POST {LCS_LEAGUE_BASE_URL}/api/v1/ecosystem/events`. Un evento per POST. 2xx = `SENT`.

Busta: `{ eventId, type, occurredAt, externalUserId, editionId|null, registrationId|null, category|null, sourceVersion, data }`.

`type` iscrizione: `ROSTER_UPSERT`, `REGISTRATION_SUSPENDED`, `REGISTRATION_REVOKED`, `CONSENT_UPDATED`, `MAJORITY_REVIEW_PENDING`, `MAJORITY_REVIEW_COMPLETED`. User-level: `ACCOUNT_ERASED`, `ACCOUNT_LINK_REVOKED` (`editionId`/`registrationId`/`category` null).

Niente email, CF, telefono, tutore nel payload.

## Pass on-demand — ordine di attivazione

1. Su lcs-pass: `PIATTAFORMA_LCS_BASE_URL` + HMAC. Su piattaforma: `LCS_PASS_S2S_READ_ENABLED=true`.
2. Su lcs-pass: `LCS_ON_DEMAND_PASS_ENABLED="true"`.
3. Su piattaforma: `LCS_PASS_ON_DEMAND_ENABLED=true`.

Activate: timeout ≥ 15 s, TX breve → HTTP senza lock → TX esito. Snapshot on-demand: 200 `APPROVED`+`ACTIVE` anche se il target non è ACTIVE; niente `keepSnapshotQueued`. CTA titolare da `/area`; admin per una singola persona.

## Retry

Cron `*/15 * * * *` su `/api/jobs/lcs-pass-sync` **resta**. Si aggiunge `/api/jobs/ecosystem-retry` alle `0 * * * *` (Bearer `CRON_SECRET`). Con `LCS_ECOSYSTEM_RETRY_ENABLED` spento è no-op. Admin: avviso pending/dead e pulsante riprova.
