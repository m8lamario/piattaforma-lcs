# 04 — User Flows

## 1. Bootstrap organizzazione (pre-giocatore)

```mermaid
sequenceDiagram
  participant SA as SuperAdmin
  participant OA as OrgAdmin
  participant Sys as Hub
  participant TR as TeamRep
  SA->>OA: crea utente admin
  OA->>OA: crea Competition e Edition
  OA->>OA: configura requisiti e paymentMode
  OA->>OA: crea School e Team (percorso interno, invariato)
  OA->>TR: StaffInvite (email, team, token hashato) se la squadra esiste già
  TR->>Sys: apre /invito-staff/[token]
  TR->>TR: crea o collega account; ruolo TEAM_REPRESENTATIVE; niente Registration
```

Una scuola non ancora in piattaforma non scrive all’organizzazione per farsi creare l’account. Percorso pubblico:

```mermaid
sequenceDiagram
  participant TR as Richiedente
  participant Sys as Hub
  participant OA as OrgAdmin
  TR->>Sys: /richiedi-accesso (dati, edizione attiva)
  Sys->>Sys: duplicati, scuola già in edizione, email già User
  Sys->>OA: notifica in-app e email
  OA->>Sys: approva (admin:manage)
  Sys->>Sys: School (nuova o riusata), Team, User senza password, token hashato
  Sys->>TR: email Attiva il tuo account
  TR->>Sys: /attiva-account/[token] imposta la password
```

## 1b. Media partner

```mermaid
sequenceDiagram
  participant SA as SuperAdmin
  participant MP as MediaPartner
  participant Sys as Hub
  SA->>Sys: crea MediaPartner e grant su Competition
  SA->>Sys: crea account senza password
  Sys->>MP: email attiva account
  MP->>Sys: /attiva-media/[token]
  MP->>Sys: /media cerca nome
  Sys->>Sys: where competitionId in grant
  Sys->>MP: stati usi liberatoria, senza dossier
```

## 1c. Supervisore di lega

```mermaid
sequenceDiagram
  participant OA as OrgAdmin
  participant LS as LeagueSupervisor
  participant Sys as Hub
  OA->>Sys: invita email nuova su una Edition
  Sys->>LS: email attiva account
  LS->>Sys: /attiva-supervisore/[token]
  LS->>Sys: /lega scuole, giocatori e staff
  Sys->>Sys: where Team.editionId = assegnazione
  Sys->>LS: elenchi distinti, stati sintetici, senza file
  LS->>Sys: /lega/richieste della propria edizione
  LS->>Sys: approva o rifiuta
  Sys->>Sys: stessa creazione squadra e account del percorso staff
```

## 2. Link di iscrizione della squadra (ingresso unico v1)

```mermaid
sequenceDiagram
  participant TR as TeamRep
  participant Sys as Hub
  participant P as Player
  TR->>Sys: copia il link stabile della squadra (/iscrizione/token)
  TR->>P: condivide lo stesso link con tutti i giocatori
  P->>Sys: apre il link e indica la propria email e una password
  alt email nuova e finestra aperta
    Sys->>Sys: User PLAYER, Membership, Registration ACCOUNT_CREATED sulla squadra del token
  else email già registrata
    P->>Sys: login obbligatorio, poi conferma collegamento (niente takeover password)
  else token sconosciuto o finestra chiusa
    Sys->>P: errore chiaro, niente account
  end
```

Regole:

- Un link per squadra (`Team.registrationToken`), non un invito per calciatore.
- L’email è del giocatore, raccolta nel form di iscrizione, e resta collegata a User, membership e `Registration.teamId`.
- Non esiste registrazione senza quel token e senza finestra iscrizioni aperta.
- Se l’email ha già un account, il redeem collega membership/registration senza creare un secondo user.
- `PlayerInvite` per singolo giocatore non è più il percorso di ingresso. `StaffInvite` resta personale per una squadra già creata. Il primo rappresentante di una scuola nuova usa `SchoolRegistrationRequest`.

## 2b. Console del rappresentante

All’accesso `/area` è la panoramica operativa, non un’area giocatore vuota. Mostra scuola, competizione, conteggi rosa cliccabili, copia del link `/iscrizione/{token}` e le azioni richieste. Il referente sceglie un solo ruolo aggiuntivo, giocatore **oppure** staff: la scelta si registra subito e non si cambia finché l’iscrizione è attiva. Subito dopo compare il modulo dei dati. Si può interrompere: modulo e passi escono dalla dashboard e ricompaiono solo con “Riprendi iscrizione”. La rosa resta in `/squadra`.

Il riquadro **Prossimo passo** propone la prima azione che il referente può davvero completare, in quest’ordine. La checklist sotto resta completa (l’allenatore resta obbligatorio); cambia solo il titolo, la destinazione e la CTA.

1. Verifica email del referente, se manca.
2. Allenatore. Senza almeno uno staff tecnico il modulo di designazione è vuoto: se il referente non è ancora iscritto, il passo è iscriversi come staff (oppure condividere il link se l’allenatore è un’altra persona). Se è già giocatore, il passo è condividere il link: non può essere anche staff. Con almeno uno staff in rosa, il passo è indicare l’allenatore.
3. Quota di squadra, se l’edizione la chiede alla scuola e l’importo è configurato. Importo assente: attesa dell’organizzazione, non un passo cliccabile.
4. Iscrizione personale del referente, **solo se ha già scelto** giocatore o staff e gli restano adempimenti. Finché può ancora scegliere «solo referente», il passo non compare e non si apre `/area/registrazione` (senza iscrizione personale quella pagina torna in dashboard). Dopo la scelta il modulo resta in dashboard (`#ruolo`); i buchi del referente non si contano di nuovo tra i giocatori della rosa.
5. Buchi della rosa: dati, autorizzazione del genitore, privacy, liberatorie, quote. Se un’email al genitore è rimbalzata, il titolo lo dice (senza mostrare l’indirizzo). I certificati restano fuori dal passo amministrativo.
6. Conferma della rosa su `/squadra/conferma`, ultimo adempimento amministrativo della squadra. Il certificato, l’allenatore, lo staff e la quota di squadra non bloccano questo passo.

## 2d. Conferma della rosa

La conferma vive sulla **squadra**, non sulla scuola: un referente con più squadre conferma ciascuna dal selettore. Ruolo: `team:update_roster`.

Gate: ogni giocatore attivo ha chiuso gli adempimenti amministrativi (dati, genitore, privacy, liberatorie, quota individuale); ogni numero maglia è presente e univoco; la taglia è una di XS–XXL. Serve almeno un giocatore. Non contano ritirati e rimossi. Il referente iscritto come giocatore sì. Non bloccano: certificato mancante, rifiutato o scaduto; attesa del secondo genitore per foto e video; staff, allenatore, quota di squadra.

Se la rosa non è pronta, `/squadra/conferma` elenca i buchi con i filtri già usati in `/squadra` (dati, genitore, quota, numero). Nessun pulsante di conferma. Se è pronta: avviso su cosa si blocca (anagrafica, numeri, composizione) e cosa resta aperto (certificato); un giocatore alla volta con casella «Questi dati sono esatti»; riepilogo taglie e dichiarazione finale. Il server ricalcola il gate in transazione: se i dati sono cambiati, rifiuta (`TEAM_ROSTER_STALE`) e ripropone il controllo. Le caselle devono coprire esattamente i giocatori attivi.

Dopo la conferma: banner con data e nome di chi ha confermato; moduli di modifica anagrafica, numero, genitore, rimozione e nuove iscrizioni giocatore spariscono. Restano aperti upload/sostituzione certificato (anche Super Admin al posto del giocatore), revisione staff, designazione allenatore, inviti staff, revoca consensi facoltativi, pagamento quota di squadra. Gli inviti giocatore pending si revocano.

Riapertura: solo Super Admin da `/admin/squadre/[id]`, motivo obbligatorio (≥ 8 caratteri). Azzera il lock, conserva la riga di conferma con snapshot e `revokedAt`, audit `ROSTER_CONFIRMATION_REVOKED`. La scuola rifà il controllo.

Reinserimento: Org Admin e Super Admin, da `/admin/giocatori/[id]` e da `/admin/squadre/[id]`, rimettono in rosa un’iscrizione `REMOVED` (tolta dal rappresentante). Non riapre un `WITHDRAWN`. Ricrea la membership, ricalcola lo stato sui dati già presenti (certificato, consensi, pagamento), riassegna i posti del bonifico e scrive audit `PLAYER_RESTORE`. Il numero maglia non torna: lo riassegna il rappresentante. Con rosa confermata il giocatore resta bloccato finché un Super Admin non riapre. Lo staff si reinserisce anche a rosa confermata, entro il limite di 5.

## 2c. Email del genitore non raggiungibile

Un bounce (`BOUNCED`) sull’email al contatto principale o all’altro genitore è un avviso per **quell’indirizzo**, indipendente dall’altro genitore. Il minore lo vede in dashboard e nel passo tutore, con l’indirizzo in chiaro e il modo per correggerlo. In attesa senza bounce, in dashboard l’attesa sta sul passo tutore (riga arancio e reinvio dell’email, stessi limiti), non in un banner; nel passo tutore un avviso più leggero mostra l’indirizzo indicato e invita a verificarlo: non si afferma che sia sbagliato se il servizio di invio non l’ha rifiutato. Dopo la consegna all’altro genitore, il minore continua a vedere l’attesa del clic (foto, video e cognome): non chiude l’iscrizione. Il rappresentante non vede l’email: in rosa la chip diventa «Email del genitore non raggiungibile» o «Email dell’altro genitore non raggiungibile». Sulla riga chiusa compare anche «In attesa dell’altro genitore» se manca C1; non è un passo amministrativo della scuola. La seconda email resta correggibile una sola volta, come oggi, salvo quando l’invio precedente è rimbalzato. Nel passo tutore, correggere l’indirizzo dell’altro genitore invia il link al nuovo indirizzo se la richiesta di pubblicazione è già aperta; il reinvio dello stesso indirizzo non usa un campo non salvato.

## 3. Percorso giocatore (post-M0)

Passi guidati, uno schermo alla volta, salvataggio per passo. L’account si crea dal link di squadra; l’email va verificata con un codice numerico a 6 cifre **prima** di anagrafica, consensi, upload e pagamento. Su `/verifica-email` l’indirizzo è visibile per intero: se è un refuso, si corregge da lì e il codice parte solo verso il nuovo indirizzo. Un reinvio non cambia la casella.

### Maggiorenne

1. Verifica email
2. Dati personali e controllo età (per i giocatori anche taglia maglia; il numero lo assegna il rappresentante)
3. Informative e condizioni necessarie (T1, presa visione, casella salute M3)
4. Upload del certificato
5. Revisione del file da `MEDICAL_REVIEWER` (o Super Admin)
6. Liberatorie per canale (M7–M11)
7. Marketing separato (M4/M5/M6)
8. Pagamento (se dovuto al giocatore)
9. Riepilogo e email di riepilogo

### Minorenne (account del minore)

1. Verifica email
2. Dati personali e controllo età (per i giocatori anche taglia maglia; il numero lo assegna il rappresentante)
3. Contatti del genitore (nome, cognome, email, telefono; altro genitore o unico esercente come **dato inserito**, non come autorizzazione)
4. Lettura delle informative (senza chiudere gli atti riservati al genitore)
5. Upload del certificato (la revisione resta allo staff)
6. Assenso immagini G14 (dai 14 anni), sull’account del minore
7. Pagamento solo **dopo** l’autorizzazione di iscrizione del genitore
8. Riepilogo: dati del minore, atti del minore, attesa o esito del genitore

Il wizard del minore **non** registra G1, G2, G4, G5–G13 né marketing. Quelle caselle le compie il genitore sul link. Il frontend non è una barriera: le server action rifiutano la sessione del minore.

L’utente può uscire, **aprire ogni passo dalla dashboard** e riprendere. Dopo i dati personali, i passi successivi (incluso il certificato ancora da caricare) sono navigabili, salvo i gate server. La dashboard mostra il progresso **N/M completati** e il prossimo passo **finché** restano voci da fare o in attenzione. Se lo stato è `APPROVED` o `WITHDRAWN`, o la checklist è completa, non c’è CTA “Continua” verso il wizard. L’attesa del secondo genitore per foto e video resta sul passo tutore, in arancio, con reinvio dell’email nei limiti già previsti.

Fuori dalla finestra `registrationOpensAt`/`registrationClosesAt`: il link di squadra non crea nuovi account, e scritture wizard e checkout sono bloccati.

## 4. Minore e autorizzazione del genitore

1. Data di nascita → `isMinor = age < 18` (assunzione, da validare).
2. Il passo tutore salva solo il contatto e apre una `GuardianAuthorization` `PENDING`. Email del genitore uguale a quella del minore, e nome-cognome identici al minore, sono rifiutati.
3. Il sistema invia al contatto un’email di **richiesta di autorizzazione** (non una copia delle email del minore) con token crittografico, hashato, con scadenza, senza PII nel token.
4. La pagina `/autorizzazione-genitore/[token]` mostra minore, torneo, finalità, documenti della versione corrente, trattamento del certificato, liberatorie distinte. Il genitore dichiara il ruolo (G1) e compie gli atti. La scelta G3 (altro genitore o unico esercente) è obbligatoria e arriva già impostata dai dati inseriti dal ragazzo, con nome ed email del secondo contatto visibili. Ogni scelta è un atto del `guardianId`, non del `userId` del minore. Il link resta valido fino a `expiresAt`: dopo l’invio mostra le scelte attuali e consente di correggerle (accettazione o rifiuto). Un rifiuto chiede conferma esplicita. Lo storico precedente non si cancella. Un token già consumato (casi esistenti) o scaduto non si riapre da solo: l’admin reimposta la **stessa** riga a `PENDING` e reinvia il link, senza ricreare l’iscrizione. Il Super Admin, dalla scheda giocatore, può reinviare in modo distinto l’email al contatto principale e quella all’altro genitore, senza i limiti di reinvio del minore e senza reimpostare le scelte.
5. `GUARDIAN_IF_MINOR` e `PRIVACY` (percorso minore) sono completi solo con autorizzazione `ENROLLMENT` in stato `AUTHORIZED`. Senza, niente `APPROVED` e niente checkout giocatore.
6. Se il contatto indica un altro genitore, il secondo riceve un link `PUBLICATION` (evoluzione di C1) per foto/video e cognome completo. Per giocare basta l’atto del contatto principale. Se anche l’iscrizione richieda entrambi: **DA VALIDARE LEGALMENTE**. In dashboard l’attesa sta sul passo tutore (chip arancio e reinvio), non in un banner; in rosa il rappresentante vede la stessa attesa. Non blocca `APPROVED`. Un bounce o un indirizzo ancora da verificare su quel secondo contatto non chiude l’autorizzazione di iscrizione del primo; resta un avviso distinto, anche dopo che il primo ha accettato. Correggere l’email nel passo tutore, con la richiesta già aperta, spedisce il link al nuovo indirizzo; il reinvio dello stesso indirizzo parte dal valore salvato, non da un campo ancora da confermare.
7. G14 resta l’assenso del minore dai 14 anni, distinto dall’autorizzazione del genitore.
8. Revoca: link dedicato `/revoca-genitore/[token]` senza login del minore. Lo storico precedente resta. Notifica interna con i canali da ritirare. La rimozione da social esterni resta organizzativa (OD-031).
9. Non si introduce SPID, CIE o upload di documento d’identità. Non si afferma che il click abbia valore legale: OD-002 resta aperto.

## 5. Documento medico

1. Upload (PDF/JPEG/PNG, limite size — valori in config, default proposto 10 MB).
2. Validazione MIME reale + estensione; virus scanning è OPEN_DECISIONS.
3. Metadata persistiti; blob privato.
4. Stato `UPLOADED` → `PROCESSING` → `PREVALIDATED` o `PENDING_REVIEW`. L’idoneità resta solo dopo `APPROVED`.
5. Solo `MEDICAL_REVIEWER` e Super Admin aprono il file via signed URL (TTL breve), audit `DOCUMENT_VIEW`. Org Admin e rappresentante vedono lo stato. L’ispezione automatica scrive `DOCUMENT_INSPECT` senza testo del file.
6. Approve oppure reject + motivo obbligatorio (incluso «contenuto sanitario eccedente il certificato richiesto») da `PENDING_REVIEW` o `PREVALIDATED` → giocatore vede CTA “carica di nuovo”. La pre-validazione locale (text layer PDF) segnala anomalie e **non** approva né rifiuta. Un agente MCP, se abilitato, può approvare i casi chiari (con date) o segnalare «da verificare manualmente»; **non rifiuta**. Sul non agonistico la data sul foglio è quella della visita e vale un anno da quel giorno; sull’agonistico la scadenza è quella scritta. Con `MCP_OPS_ENABLED` l’agente può leggere scuole e pagamenti, preparare email e proporre correzioni di nome/cognome: l’invio e l’applicazione restano a conferma (codice 24h o superadmin in `/admin/assistente`). Il rifiuto e l’annullamento di un’approvazione AI restano umani. Un certificato segnalato o rimesso in coda non torna all’AI.
7. Replace: il documento precedente passa a `REPLACED`. Il blob sostituito o rifiutato si cancella dallo storage; la riga di esito resta (`blobPurgedAt`).
8. A 90 giorni da `Edition.endsAt` (e in anticipo sul ritiro) il job di retention cancella il file approvato e conserva l’esito di verifica. `EXPIRED` quando `expiresAt` è passato.
9. Un Super Admin può caricare il file dalla scheda giocatore (`document:upload_for_player`) quando il ragazzo non riesce a farlo. Il certificato risulta `APPROVED`: sull’agonistico indica la scadenza scritta; sul non agonistico indica la data della visita (scadenza = visita + N mesi). Non entra in coda AI. Org Admin e revisore non caricano al posto del giocatore. Lo staff tecnico non ha certificato. Iscrizione ritirata o rimossa: no.

La base giuridica della **copia** del certificato resta OD-035: **DA VALIDARE LEGALMENTE**.

Il rappresentante vede solo lo stato, mai l’URL.

Sul passo upload compare un **avviso operativo**: la piattaforma conserva una copia per la revisione. L’informativa resta in `document-processing`; la casella salute M3 (adulto) o G4 (genitore del minore) è distinta dalla presa visione. La decisione di **rifiuto** sul file è **umana**. Se il server MCP è acceso, un agente può approvare o segnalare, mai rifiutare. Una pre-validazione locale e sostituibile può segnalare anomalie; non è una verifica medico-legale. L’uso in produzione di un agente esterno resta subordinato all’aggiornamento delle informative (OD-005).

## 6. Review organizzazione

Admin lista registrazioni filtrabili per edizione, squadra, stato.

- `PENDING_REVIEW` quando i requisiti “di contenuto” sono soddisfatti e resta la revisione umana (certificato).
- `CHANGES_REQUESTED` se un requisito è rifiutato.
- `APPROVED` quando tutti i requisiti required sono ok **e** il pagamento dovuto è coperto (proiezione del motore, niente bottone admin “approva iscrizione”).
- `WITHDRAWN` se giocatore o staff ritira: i dati restano; non è un delete-all (OD-029).

## 6b. Assistente AI

`/admin/assistente` è solo Super Admin (`platform:admin`). Timeline delle azioni MCP (letture nascoste salvo filtro), contatori (approvati/segnalati oggi e settimana `Europe/Rome`, email inviate, proposte aperte, errori), conferma o annullo delle bozze email, applicazione/annullo/undo delle correzioni nome-cognome, export CSV. Org Admin non vede la voce. L’agente non scrive il foglio Google: legge `payment_id` e l’upsert in colonna U resta fuori da questa repo.

## 6c. Compleanno 18 anni

```mermaid
flowchart TD
  birthday["Compleanno civile Europe/Rome"] --> state["majorityConsentState"]
  state -->|atti G* o enrollment| pending["majority_review_pending"]
  state -->|nessun atto minore| wizard["adult_wizard"]
  pending --> banner["Banner /area e /area/consensi"]
  pending --> cron["Job /api/jobs/majority-notice"]
  cron --> mail["Email e notifica solo al giocatore"]
  banner --> review["Conferma M1/M2/(M3)/M4-M11"]
  review --> complete["majority_review_complete"]
  complete --> toggle["On/off M4-M11"]
```

I link genitore e C1 si chiudono lo stesso giorno. `APPROVED` resta `APPROVED`. Durante la revisione i media partner vedono gli usi effettivi ereditati, non uno sblocco silenzioso.

## 7. Pagamento

```mermaid
flowchart TD
  mode[Edition.paymentMode]
  mode -->|PLAYER| playerPay[Checkout giocatore]
  mode -->|PLAYER| batchPay[Checkout cumulativo referente]
  mode -->|TEAM| teamPay[Checkout quota squadra]
  mode -->|BOTH| either[Uno dei due copre]
  mode -->|BOTH| batchPay
  playerPay --> webhook[Webhook provider]
  teamPay --> webhook
  batchPay --> webhook
  either --> webhook
  webhook --> status[Payment status]
  status -->|SUCCEEDED squadra| covered[Giocatori roster coperti]
  status -->|SUCCEEDED giocatore| self[Solo quella registration]
  status -->|SUCCEEDED batch| kids[Figlie con registrationId]
```

In PLAYER e BOTH il referente apre `/squadra/pagamenti`, seleziona giocatori e staff scoperti, paga in un’unica sessione Stripe (`TeamPaymentBatch` + figlie). Un solo batch `OPEN` per squadra. A finestra chiusa si saldano solo quote già dovute. Il minore senza genitore può essere coperto; `APPROVED` resta vincolato a genitore e consensi. Org/Super Admin vedono la pagina in sola lettura se `team:read` lo consente.

Nessun dato carta nel nostro DB. Con `PAYMENT_DRIVER=stripe` il webhook firmato è la fonte di verità; la pagina esito non marca SUCCEEDED. Con `stub` resta la conferma interna sul return URL. Idempotenza su `providerPaymentId`. Metadata Stripe del batch: solo `batchId` (sessione, PaymentIntent, `client_reference_id`).

Quota staff a `0`: lo staff non apre il checkout, la checklist pagamento è completa e l’iscrizione può arrivare a `APPROVED` se il resto è a posto. In modalità TEAM la quota individuale resta `not_due` (si aspetta il pagamento della scuola).

Bonifico in modalità PLAYER/BOTH: oltre all’associazione per nome, il Super Admin può coprire un numero di posti giocatore e, se la quota staff non è gratuita, di posti staff. Chi si iscrive dopo è coperto in automatico, in ordine di iscrizione, finché i posti bastano. Un bonifico di squadra in modalità TEAM copre già tutta la rosa.

```mermaid
flowchart TD
  join[Nuova iscrizione]
  pool[Posti residui del bonifico]
  cover[Payment bank_transfer]
  open[Quota ancora dovuta]
  join --> pool
  pool -->|entro il numero| cover
  pool -->|oltre il numero| open
```

## 8. Correzioni

Se l’admin chiede modifiche:

- Dashboard: stato `CHANGES_REQUESTED` + elenco voci da correggere con motivo.
- Il giocatore modifica solo ciò che è richiesto (e può sempre aggiornare documenti rifiutati).
- Non si resetta l’intera iscrizione.

## 9. Comunicazioni

Eventi (da notificare in-app; email quando provider scelto): invito, account creato, documento rifiutato, pagamento riuscito/fallito, iscrizione approvata, reminder requisiti mancanti.

I template hanno placeholder e non includono CF o link firmati lunghi in chiaro oltre il necessario.

## 10. Invito rappresentante e reinvio giocatore

- Scuola nuova: form pubblico `/richiedi-accesso`. Approva o rifiuta Org/Super Admin, oppure il supervisore di lega attivo di quell’edizione. L’account nasce senza password e si attiva su `/attiva-account/[token]`. Nessuna password in email. Il ruolo assegnato è solo `TEAM_REPRESENTATIVE`. Il supervisore riceve notifica e email con link a `/lega/richieste/[id]`; lo staff resta su `/admin/richieste/[id]`.
- Staff: `StaffInvite` per email+squadra già esistente; redeem su `/invito-staff/[token]`; account unico se l’email è già giocatore.
- Reinvio giocatore: revoca il pending precedente e emette un nuovo token (visibile una volta in UI). Il plaintext non si rimostra.
- CSV rappresentante: `email,firstName,lastName`, max 50, CF mai.

## 11. Recupero password

`/recupera-password` invia (se l’account esiste) un token hashato. Messaggio UI **sempre** generico. Token monouso. Rate limit. Cambio password da loggato su `/area/account` richiede la password attuale.
