# 06 — Roles and Permissions

Principio: **deny by default**. Se un controllo non è esplicito, la risposta è 403. L’esistenza di un record non autorizza.

## 1. Ruoli

| Ruolo | Scope | Assegnazione v1 |
|---|---|---|
| PLAYER | proprio userId / playerProfileId | membership su team dopo redeem invito |
| TEAM_REPRESENTATIVE | teamId | invito admin |
| ORGANIZATION_ADMIN | globale piattaforma | Super Admin |
| MEDICAL_REVIEWER | globale, solo certificati | Super Admin |
| SUPER_ADMIN | globale | bootstrap |
| COMPETITION_ORGANIZER | competitionId | schema pronto, UI non in v1 |
| MEDIA_PARTNER | competitionId[] via organizzazione | Super Admin |
| LEAGUE_SUPERVISOR | editionId via `LeagueSupervisor` | Org Admin / Super Admin |

Lo staff tecnico non è un ruolo di questa tabella. È `Registration.category = STAFF`. Il referente che partecipa come giocatore o come staff tiene `TEAM_REPRESENTATIVE` e lo stesso account, con una sola `Registration` per edizione. L’allenatore è una designazione sulla squadra, non un permesso. Chi non è referente usa il permesso già esistente sulla propria iscrizione.

Lo scope dell’organizer è la competition intera, non una singola edition. `authorize` consente `team:read` solo se `resource.competitionId` arriva dal record caricato e coincide col ruolo. Senza quell’id l’accesso è negato. Non riceve `admin:manage` né il file medico. Non c’è `editionId` sul ruolo: sarebbe una copia di `Team.editionId`.

## 2. Matrice (sì / stato / no)

| Azione | Player | Team Rep | Org Admin | Medical Reviewer | Super Admin |
|---|---|---|---|---|---|
| Login proprio account | sì | sì | sì | sì | sì |
| Modificare dati propri | sì | se anche player | no | no | sì tecnico |
| Visualizzare un account in sola lettura (`user:view_as`) | no | no | no | no | sì, 30 minuti, senza scritture |
| Vedere roster propria squadra (minimo) | sì | sì | sì | no | sì |
| Invitare giocatori | no | sì (proprio team) | sì | no | sì |
| Vedere stato certificato del roster | no (né dei compagni) | **stato** | **stato** | sì | sì |
| Aggiornare maglia/ruolo rosa | no | sì (proprio team, finché la rosa non è confermata) | sì (finché aperta) | no | sì (finché aperta) |
| Confermare la rosa | no | sì (proprio team, `team:update_roster`) | no | no | no (non sostituisce il referente) |
| Riaprire la rosa confermata | no | no | no | no | sì, motivo obbligatorio |
| Ritirare iscrizione | la propria (giocatore: no se rosa confermata) | no | sì (staff; giocatore no se rosa confermata) | no | sì (stesso vincolo) |
| Rimuovere giocatore dalla rosa | no | sì (proprio team, solo PLAYER, finché aperta) | sì (finché aperta) | no | sì (finché aperta) |
| Chiudere account (`user:delete`) | no | no | no | no | sì (policy piattaforma) |
| Anonimizzare account (`user:anonymize`) | no | no | no | no | sì |
| Cancellare audit log | no | no | no | no | no (retention futura, non UI) |
| Invitare rappresentante | no | no | sì | no | sì |
| Vedere/scaricare file certificato | solo il proprio via signed URL | **no** | **no** | sì + audit | sì + audit |
| Approvare/rifiutare documento | no | no | no | sì | sì |
| Caricare certificato al posto del giocatore (`document:upload_for_player`) | no | no | no | no | sì, già approvato |
| Pagare quota individuale | se paymentMode lo richiede | no (salvo anche player) | no | no | no |
| Pagare quota squadra | no | se paymentMode TEAM/BOTH | sì override | no | sì |
| Pubblicare informative | no | no | sì | no | sì |
| Leggere storico email (`email:read`) | no | no | sì | no | sì |
| Inviare da template (`email:send`) | no | no | sì | no | sì |
| Corpo libero / override template (`email:compose`) | no | no | no | no | sì |
| Gestire ruoli e adapter | no | no | no | no | sì |
| Audit log | no | no | lettura | no | lettura + config retention |
| Dashboard Assistente AI (`/admin/assistente`) | no | no | no | no | sì |
| Gestire account media partner (`media:manage`) | no | no | no | no | sì |
| Verificare liberatorie (`media:verify`) | no | no | no | no | supporto: sì; il partner solo sulle coppe grant |

Il Media Partner non compare nella matrice delle azioni interne (rosa, certificati, pagamenti): tutte deny, tranne `media:verify` sulla propria organizzazione attiva. Un consenso mancante non è un’autorizzazione. Fuori dalle competition grant: 404 uniforme.

## 3. IDOR

Ogni server action / route:

1. Sessione obbligatoria (salvo pubbliche).
2. Carica la risorsa.
3. `authorize(actor, action, resource)` deve tornare `allow`.
4. Filtra i campi in output (il rappresentante non riceve `storageKey`).

Vietato: `findUnique({ where: { id } })` poi restituire il record senza check.

Test obbligatori: tentativo di accesso a registrazione/documento di un altro userId deve essere 403, non 404 leak se 404 rivela esistenza di documenti medici — per i documenti sanitari usare **403 uniforme** oppure 404 consistente senza distinguere. Decisione: **404 per risorse inesistenti o non autorizzate** verso player/rep (anti-enumerazione); gli admin possono ricevere 404 onesti. Documentato qui.

## 4. Campi visibili in rosa (Team Rep e compagni)

Consentiti al **rappresentante**: firstName, lastName, shirtSize (solo giocatori), jerseyNumber, rosterRole, registration status, medical **status only**, payment **status only**. Il numero maglia lo gestisce solo il rappresentante; lo staff tecnico non ha taglia né numero.

Consentiti ai **compagni** (`/area/squadra`, solo giocatore senza ruolo rappresentante): firstName, lastName, shirtSize (solo se valida), jerseyNumber, rosterRole. Non stato certificato, non pagamento, non checklist. Compare anche il referente iscritto come giocatore. Il rappresentante usa la rosa.

Negati: fiscalCode, phone, email (rep può vedere email dell’invito che ha creato), birthDate, storageKey, consent bodies, guardian details (OPEN: il rep vede se “dati genitore completi” sì/no, non i dati).

## 5. Implementazione

Modulo `src/shared/authz`:

```ts
type Action =
  | "registration:read"
  | "registration:write"
  | "document:read_status"
  | "document:read_file"
  | "document:review"
  | "document:upload_for_player"
  | "team:invite"
  | "team:read"
  | "team:update_roster"
  | "registration:withdraw"
  | "staff:invite"
  | "payment:create_player"
  | "payment:create_team"
  | "payment:record_transfer"
  | "fee:manage"
  | "admin:manage"
  | "platform:admin"
  | "team:remove_player"
  | "user:delete"
  | "user:anonymize"
  | "audit:delete"
  | "email:read"
  | "email:send"
  | "email:compose"
  | "media:manage"
  | "media:verify"
  | "user:view_as"
  | "league:read"
  | "league:manage"
  | "school_access:review";

function authorize(actor: Actor, action: Action, resource: Resource): Decision
```

Nessun bypass `if (role === SUPER_ADMIN) return true` sparso nelle pagine: il super admin è un caso dentro `authorize`.

Le mutazioni del pagamento cumulativo (`start` / `cancel` / `resume` / stub complete del batch) richiedono **TEAM_REPRESENTATIVE** sulla `teamId` bersaglio (`UserRole` o `Team.representativeUserId`, dopo `followMergedTeam`) **più** `viewWriteDenial()`. `payment:create_team` da solo non basta: SUPER_ADMIN e ORG_ADMIN escono da `authorize` con `{ allow: true }` prima dello switch. Gli admin con `team:read` possono aprire `/squadra/pagamenti` in sola lettura (checkbox e CTA disabilitati).

## 6. Privilege escalation

- Un player non può auto-assegnarsi TEAM_REPRESENTATIVE (solo `StaffInvite`, approvazione di `SchoolRegistrationRequest` da Org/Super Admin, o Super Admin).
- Il form `/richiedi-accesso` non concede ruoli. Approvare o rifiutare richiede `admin:manage`, oppure `school_access:review` se la richiesta appartiene all’edizione del supervisore attivo. Il richiedente non può auto-approvarsi né ricevere `ORGANIZATION_ADMIN` / `SUPER_ADMIN`.
- Il codice invito giocatore non concede admin né ruolo rappresentante.
- Le API admin vivono sotto `/admin` **e** sotto check ruolo, entrambi necessari.
- `staff:invite` e `admin:manage` per Org/Super Admin; `platform:admin`, `user:delete`, `user:anonymize`, `email:compose`, `media:manage`, `fee:manage`, `payment:record_transfer`, `document:upload_for_player` solo Super Admin. `fee:manage` crea e modifica le quote di edizione e di squadra. `payment:record_transfer` registra un bonifico di squadra. `document:upload_for_player` carica il certificato sulla scheda giocatore e lo chiude come `APPROVED`.
- `media:verify` per account Media Partner attivo sulla competition della risorsa; Super Admin per supporto. Org Admin, revisore, rappresentante e giocatore: no.
- `document:read_file` e `document:review` per il titolare (proprio file), `MEDICAL_REVIEWER` e Super Admin. Org Admin e rappresentante: solo `document:read_status`. `document:upload_for_player` solo Super Admin.
- L’agente MCP non è un ruolo `UserRole`. Autenticazione Bearer di sistema (`actorKind SYSTEM`, `actorRole MCP_REVIEW`). Può elencare e leggere i file ancora in coda AI, approvare (con data visita e, se agonistico, scadenza scritta) o segnalare. Non rifiuta. Con `MCP_OPS_ENABLED` legge scuole (senza PII sensibile) e pagamenti (email/CF/fatturazione per il foglio), cerca iscritti (`find_player`), prepara email (fino a 2000 destinatari, `all_players` / referenti senza ids, prova con `test_recipient_player_id`), proposte anagrafiche, unione scuole duplicate (`prepare_school_merge` / `execute_school_merge`) e aggiunta referente (`add_school_referent`). Invio, applicazione e unione: confirmation_code o sessione `platform:admin` in `/admin/assistente`. Dopo un’unione i referenti delle due scuole hanno gli stessi permessi sulla squadra tenuta. L’annullamento di un’approvazione AI richiede `document:review`.
- `email:read` e `email:send` allo staff (Org Admin / Super Admin). Rep, giocatore, organizer e revisore certificati no.
- `team:remove_player` scoped a `teamId`: il rappresentante non tocca altre squadre né account altrui. Con `Team.rosterConfirmedAt` valorizzato il server rifiuta anagrafica e taglia del giocatore, contatti genitore collegati, numero/ruolo in rosa, ritiro/rimozione giocatore e nuove iscrizioni/inviti giocatore (`TEAM_ROSTER_LOCKED`). Restano aperti certificato (upload, sostituzione, `document:upload_for_player`), staff, allenatore, consensi facoltativi e quota di squadra. Riapertura solo `platform:admin`.
- Reinserimento in rosa (`admin:manage`): solo iscrizione `REMOVED` sulla stessa squadra. Ricrea la membership e ricalcola lo stato. `WITHDRAWN` no. Rosa confermata: il giocatore no (`LIFECYCLE_RESTORE_ROSTER_LOCKED`), lo staff sì, entro 5 posti. Il numero maglia non viene ripristinato.
- `audit:delete` è sempre deny, Super Admin compreso: i log non si cancellano da prodotto.
- `user:view_as` solo Super Admin. Apre l’interfaccia dell’account scelto senza sostituire la sessione Auth.js e senza usare la password dell’utente. Ogni scrittura Prisma è rifiutata. Il file medico resta su `document:read_file` dell’amministratore, non del soggetto visualizzato. Org Admin e revisore non ricevono il permesso.
- `league:read` solo se `resource.editionId` arriva dal record caricato e coincide con `LeagueSupervisor.editionId` dell’account ACTIVE e attivato. Senza quell’id l’accesso è negato. Non riceve `admin:manage`, `registration:read`, `document:read_status`, `document:read_file`. Fuori dalla propria edizione: 404 uniforme. Consulta giocatori `PLAYER` e staff tecnico `STAFF` in elenchi distinti: nome, scuola, stato iscrizione, stato pagamento; per i giocatori anche lo stato medico sintetico. Lo staff non ha certificato. Nessun file, recapito, CF o importo. Export Excel rose (`LEAGUE_EXPORT` kind `rose`): nome, cognome, squadra, taglia, numero maglia, ruolo, un foglio per scuola, solo giocatori attivi. Rose, pagamenti e documenti restano in consultazione.
- `school_access:review` con lo stesso vincolo di edizione. Consente di elencare, approvare, rifiutare e reinviare l’attivazione delle `SchoolRegistrationRequest` di quell’edizione. Un id di un’altra edizione è non trovato. Lo staff nazionale continua a decidere tutte le richieste con `admin:manage`.
- `league:manage` per Org Admin e Super Admin: invito, associazione all’edizione, sospensione (cancella le sessioni), riattivazione. Il supervisore non crea altri supervisori e non cambia la propria edizione.
