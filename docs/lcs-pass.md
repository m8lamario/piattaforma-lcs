# LCS Pass

Integrazione S2S con LCS Pass. **Spenta di default**: senza le variabili sotto l’app si comporta come prima (nessuna chiamata, nessun pulsante).

## Variabili (piattaforma-lcs)

| Variabile | Default | Note |
|---|---|---|
| `LCS_PASS_BASE_URL` | vuoto | Base URL LCS Pass, senza slash finale |
| `LCS_PASS_SERVICE_ID` | `piattaforma-lcs` | Id servizio in uscita |
| `LCS_PASS_HMAC_SECRET` | vuoto | Segreto HMAC in uscita |
| `LCS_PASS_SYNC_ENABLED` | spento | `true`/`1` per inviare sync/status/erase |
| `LCS_PASS_S2S_READ_ENABLED` | spento | Snapshot e ricerca in ingresso |
| `LCS_PASS_ON_DEMAND_ENABLED` | spento | Mass sync attuale; snapshot richiede target ACTIVE |
| `LCS_PASS_INBOUND_SERVICE_ID` | `lcs-pass` | Service id atteso in ingresso |
| `LCS_PASS_INBOUND_HMAC_SECRET` | vuoto | Segreto in ingresso |
| `LCS_PASS_INBOUND_HMAC_SECRET_PREVIOUS` | vuoto | Rotazione |
| `CRON_SECRET` | (esistente) | Bearer per `/api/jobs/lcs-pass-sync` e `/api/jobs/ecosystem-retry` |

Con `LCS_PASS_SYNC_ENABLED` spento la coda `PassSyncTarget` si aggiorna comunque; non partono chiamate in uscita.

## Attivazione

1. Impostare `Edition.endsAt` (Europe/Rome) nel form edizione. Avvia i 90 giorni di retention dei certificati approvati.
2. In admin **LCS Pass** verificare `Edition.id` (pass manuali in LCS Pass devono usare lo stesso id).
3. Anteprima (nessuna chiamata in uscita) → **Avvia pass per questa edizione**.
4. Accendere lettura S2S, poi sync. **Prima** ripristinare in `vercel.json` il cron `*/15 * * * *` su `/api/jobs/lcs-pass-sync` (sospeso dal 01/01/2027 per costi Neon; dettaglio in [`lcs-ecosystem.md`](lcs-ecosystem.md#retry)) oppure invocare la route a mano con `CRON_SECRET`. Job orario retry: `0 * * * *` su `/api/jobs/ecosystem-retry` (no-op se `LCS_ECOSYSTEM_RETRY_ENABLED` spento). Ecosistema Lega: [`lcs-ecosystem.md`](lcs-ecosystem.md).

## Pass on-demand

Con `LCS_PASS_ON_DEMAND_ENABLED` spento il comportamento resta quello di oggi. Acceso: nessuna creazione massiva di `ACTIVE` per chi non ha mai chiesto il pass; `POST /api/v1/passes/activate` (timeout ≥ 15 s) dal titolare su `/area` o da admin per una singola persona; snapshot inbound 200 con `eligibility=APPROVED` e `userLifecycle=ACTIVE` anche se il target non è ancora ACTIVE, senza `keepSnapshotQueued` e senza bump di `sourceVersion` se i dati sono invariati.

Ordine di cutover (obbligatorio): lettura S2S piattaforma + HMAC snapshot su lcs-pass → `LCS_ON_DEMAND_PASS_ENABLED="true"` su lcs-pass → `LCS_PASS_ON_DEMAND_ENABLED` su piattaforma. `eligible-members` resta per i pass manuali.

## Contratto (allineato a pass-integration in corso)

- `POST /api/v1/passes/sync` con `sourceVersion` intero 32 bit ≥ 1; `applied:false` non è successo (nuova versione, backoff, `STALE_VERSION`).
- `POST /api/v1/passes/status` e `POST /api/v1/passes/erase` (`{ applied, erased }`); 404 `PASS_NOT_FOUND` ok, 404 nudo da ritentare. Erase riuscito azzera `queuedPayload`.
- `POST /api/v1/passes/web-link` con `revokeExisting:false` (300/min lato LCS Pass); wallet con ripiego su web se `WALLET_NOT_CONFIGURED` / `WALLET_NOT_READY`.
- In ingresso: `GET /api/s2s/lcs-pass/pass-snapshot` e `.../eligible-members` (HMAC, snapshot + `sourceVersion` ≥ 1). HTTP: 503 `SNAPSHOT_DISABLED`, 409 `EDITION_ENDS_AT_MISSING`, 404 `SNAPSHOT_NOT_ELIGIBLE`. Ricerca: il cursore avanza solo sulle righe esaminate (anche se filtrate), non sulla riga extra `limit+1`.
- Limitatore locale 60/min per path sync/status/erase. Nonce e rate limit S2S fail-closed.

Prova locale: `npx tsx tests/lcs-pass-fake-server.ts` (verifica HMAC). Non risincronizzare nomi anonimizzati; cancellazione account → erase.

## Protezione di massa

Una retrocessione (`ACTIVE` → `SUSPENDED` / `REVOKED` / `ERASED`) va in `pendingDesiredStatus` (conteggiata per la soglia) **solo** se deriva dalla proiezione live: `Registration.status` memorizzato è ancora `APPROVED` ma il ricalcolo dice di no.

Si applica subito, chiunque la rilevi (hook, riconciliazione, worker):

- status memorizzato ≠ `APPROVED` (ritiro, rimozione, rimborso/documento già persistiti, …)
- account cancellato o anonimizzato
- iscrizione assente
- cambio categoria
- fine edizione (`now > endsAt`)
- mai inviato né tentato (`firstAttemptAt` e `lastSentStatus` nulli): niente pass nuovo a chi non è idoneo

Un nome non mascherabile (`playerFixes`) non emette un pass nuovo: blocca con `PRIVACY` solo l’`ACTIVE` (sync con nome/squadra/scuola). Revoca, sospensione, scadenza e erase restano status-only / erase, senza dati personali. `PASS_TOMBSTONED` ferma tutto tranne `ERASED` (LCS Pass risponde `{ applied: true, erased: false }` e pulisce i dati in conflitto). `AUTH` resta globale, sblocco da admin.

Con `pendingDesiredStatus` valorizzato il worker non invia sync né status `ACTIVE` e non gira in loop; riprende quando la sospesa è applicata o annullata. La protezione di massa vale anche sulle righe `PRIVACY`.

L’update di `PassSyncTarget` è condizionato a `sourceVersion`: un upsert con dati vecchi non sovrascrive uno stato più recente (create concorrente `P2002` ritenta dal DB).
