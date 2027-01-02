# OPEN_DECISIONS

Ogni voce: problema, opzioni, decisione necessaria, conseguenze, impatto sullo sviluppo. Finché è aperta, si usa il **workaround** indicato e si va avanti.

## OD-056 Ecosistema LCS (chiusa)

- **Cognome adulti in export Lega:** `fullSurnameAllowed=true` per i maggiorenni; minori seguono G5.
- **Due consensi distinti:** M12/G15 profilo pubblico e M13/G16 statistiche; non si inferiscono da G9/M7.
- **Cron:** retry orario `/api/jobs/ecosystem-retry`; cron `*/15` su `/api/jobs/lcs-pass-sync` sospeso dal 01/01/2027 (vedi [`lcs-ecosystem.md`](lcs-ecosystem.md#retry)).
- **Activate pass:** titolare da `/area` e admin per una singola persona.
- **OTP collegamento Lega:** 6 cifre, 10 minuti, 5 tentativi, resend 60 s, pepper dedicato, solo email account verificata.

## OD-057 Testi legali M12/G15 e M13/G16

- **Problema:** le quattro caselle nuove non hanno testo firmato.
- **Workaround:** placeholder `[INSERIRE CLAUSOLA …]` in `it.ts` e `content/legal/`; flag `LCS_PUBLIC_PROFILE_CONSENT_ENABLED` spento ⇒ caselle nascoste e flag export false.
- **Decisione necessaria:** approvazione organizzazione/legale. Fino ad allora il flag resta spento.

---

## OD-051 Pagamento cumulativo del referente (Issue #74)

- **Problema:** in PLAYER/BOTH il referente deve saldare più quote in un’unica sessione Stripe, senza copiare fatturazione o dati del genitore sulle schede dei giocatori.
- **Workaround:** `TeamPaymentBatch` + `Payment` figlie (`registrationId` + `teamId` + `batchId`). Un solo batch `OPEN` per squadra. Snapshot della quota al lock. Nessuna lista di `registrationId` nei metadata Stripe: solo `batchId` su sessione, PaymentIntent e `client_reference_id`.
- **Aperto:** se in futuro si vogliono due batch OPEN disgiunti in parallelo. Scelta attuale: uno solo.

## OD-052 Pagamento del referente senza autorizzazione genitore

- **Problema:** il checkout individuale del minore richiede `GuardianAuthorization AUTHORIZED`. Il referente può voler saldare comunque la quota.
- **Workaround:** il batch non richiede il genitore. `projectRegistrationStatus` resta invariato: `APPROVED` continua a saltare `MEDICAL_CERT` come oggi; restano vincolanti autorizzazione genitore (minori) e consensi. Non si inventano testi legali su chi paga per il minore (OD-001).
- **Decisione necessaria:** conferma legale della base del pagamento per conto del minore.

## OD-053 Batch a finestra di iscrizione chiusa

- **Problema:** il checkout giocatore e il checkout quota squadra sono bloccati a finestra chiusa.
- **Workaround:** il batch paga solo quote già dovute, anche a finestra chiusa. Non si iscrivono persone nuove da questa pagina.

## OD-054 BOTH e quota squadra già pagata

- **Problema:** in BOTH un `Payment` `SUCCEEDED` con `registrationId` nullo copre già la rosa (`teamSucceeded`).
- **Workaround:** card e `/squadra/pagamenti` mostrano 0 da pagare; l’avvio del batch è rifiutato.

## OD-055 Completamento stub delle figlie batch

- **Problema:** `completeStubPayment` autorizza `payment:create_team` se `teamId` è valorizzato, e le figlie ce l’hanno.
- **Workaround:** se `payment.batchId != null` il completamento isolato è rifiutato. Si passa da `completeStubTeamPaymentBatch`.

## OD-050 Base giuridica della visualizzazione amministrativa

- **Contesto:** il Super Admin può aprire l’interfaccia di un account in sola lettura (`user:view_as`), con audit e senza usare le credenziali. Il testo in `content/legal/` è una bozza.
- **Decisione tecnica:** il permesso non è un consenso. Non si aggiunge una casella. Org Admin e revisore non lo ricevono. Il file medico non si sblocca con la sola visualizzazione.
- **Aperto:** base giuridica (artt. 6 e 9 GDPR), se il permesso vada esteso ad altri ruoli, conservazione di IP/UA della sessione oltre OD-022.
- **Bloccante per:** pubblicazione del paragrafo verso interessati reali. Il resto della piattaforma non dipende da questa scelta.

## OD-049 Elenco taglie maglia

- **Problema:** l’organizzazione deve definire le taglie da gioco. Non c’è un listino firmato in `docs/`.
- **Workaround operativo:** taglie `XS S M L XL XXL`, salvate in `PlayerProfile.shirtSize`. Campo obbligatorio solo per `PLAYER`; `NULL` = da inserire al prossimo accesso. Lo staff tecnico non lo usa. Taglie già salvate fuori elenco (es. numeri ragazzo o `3XL`) non sono più valide: il giocatore deve scegliere una taglia ammessa.
- **Decisione necessaria:** conferma (o sostituzione) dell’elenco da parte dell’organizzazione.
- **Impatto:** se l’elenco cambia si aggiorna il dominio `shirtSize.ts`, non lo schema.

## OD-047 Staff tecnico: testi e quota

- **Problema:** non esiste un testo legale distinto per lo staff tecnico. Le caselle M3/G4 autorizzano la copia del certificato medico agonistico. Lo staff non carica quel documento.
- **Workaround:** stessi placeholder di privacy, regolamento e liberatorie foto/video. M3/G4 non sono mostrate né richieste allo staff e al genitore di uno staff minore. Non si inventa un nuovo testo. `Edition.staffFeeAmount` default 5 EUR; l’organizzazione può cambiarlo per edizione. Il certificato resta obbligatorio solo per `PLAYER`.
- **Decisione necessaria:** conferma che M3/G4 restano solo per i giocatori e che 5 EUR è la quota staff di ciascuna edizione attiva.
- **Impatto:** se il legale vuole un’informativa staff, si versiona in `content/legal/` senza cambiare il motore consensi.

## OD-001 Testi legali ufficiali

- **Problema:** I dati di `docs/pack-dati-da-compilare.md` (5 ottobre 2026, Pietro Filippo Turolla) sono stati copiati nei testi. Foro: Torino. Nessun medico esterno accede ai certificati. Cookie della piattaforma: tecnici strettamente necessari, banner disattivato. Neon: Francoforte. Cloudflare R2: giurisdizione UE. Resta da leggere nei DPA se Neon o Cloudflare trattano dati fuori da quella regione. Partner: nessuno al go-live. La cancellazione automatica della copia a 90 giorni non è ancora un job.
- **Opzioni:** (a) placeholder versionati in `content/legal`; (b) attendere i testi prima di ogni UI.
- **Decisione necessaria:** firma di organizzazione/legale sui campi `[INSERIRE …]` ancora aperti. Compilare [`docs/pack-dati-da-compilare.md`](pack-dati-da-compilare.md); mappa in `docs/08-privacy-and-consent.md`.
- **Conseguenze:** senza quei campi il prodotto non è pubblicabile verso utenti reali.
- **Impatto:** nessuno su schema/UI structure. Workaround: `[INSERIRE …]` solo sui campi ancora vuoti.

## OD-002 Validità del consenso digitale del minore

- **Problema:** L’account è del minore. Non è chiaro se il click del minore (o un flusso genitore) abbia valore.
- **Opzioni:** email genitore con conferma; SPID/CIE genitore; carta identità; solo tracciamento + processo offline.
- **Decisione necessaria:** parere legale + processo organizzativo.
- **Conseguenze:** può aggiungere entità `GuardianVerification`.
- **Workaround:** tracciare le caselle con attore esplicito. Per i minorenni gli atti riservati al genitore passano da `GuardianAuthorization` (link email, senza SPID/CIE). La **validità** giuridica del click resta aperta.

## OD-003 Email del minore come login

- **Problema:** Molti under-18 non hanno email stabile.
- **Opzioni:** email minore obbligatoria; alias genitore; username non email (sconsigliato).
- **Decisione necessaria:** organizzazione.
- **Impatto:** Auth.js è email-based. Workaround v1: email obbligatoria sul User (spec). Guardian.email è comunque raccolta.

## OD-004 Soglia di età e giurisdizione

- **Problema:** 18 anni Italia è un’assunzione.
- **Opzioni:** 18 fissi; per-edizione; per nazione.
- **Decisione necessaria:** legale.
- **Impatto:** `isMinor` usa config `AGE_OF_MAJORITY=18`.

## OD-005 Regole certificato agonistico

- **Problema:** Validità, tipo visita, sport, scadenza, cosa rifiutare. Ogni edizione sceglie `COMPETITIVE` o `NON_COMPETITIVE`.
- **Opzioni:** sola presenza file; scadenza obbligatoria; controlli manuali admin; pre-validazione locale.
- **Decisione necessaria:** organizzazione sanitaria/regolamenti. La durata di 12 mesi sul non agonistico è una regola di prodotto configurabile (`NON_COMPETITIVE_VALIDITY_MONTHS`), non una norma certificata.
- **Impatto:** `Edition.medicalCertificateKind` default `COMPETITIVE`. Workaround: metadata + review umana, expiry obbligatoria in approvazione. Pre-validazione locale (text layer PDF) **non** equivale a validità medico-legale.
- **Server MCP (tecnico):** esiste `/mcp` Streamable HTTP, spento di default (`MCP_REVIEW_ENABLED=true` e `MCP_REVIEW_TOKEN`). L’agente può solo approvare o segnalare; non rifiuta. In approvazione registra `data_rilascio` (data della visita). Sul non agonistico la scadenza è `visita + NON_COMPETITIVE_VALIDITY_MONTHS` (default 12), calcolata dal server. Sull’agonistico `data_scadenza` è obbligatoria e deve essere quella scritta sul certificato. I tool scuole/pagamenti/email/anagrafica si registrano solo con `MCP_OPS_ENABLED=true`. I tool pagamenti espongono email, CF e fatturazione per il foglio; i tool scuola no. Email e anagrafica richiedono conferma a due passaggi (codice o sessione superadmin). **L’endpoint in produzione resta illecito rispetto alle informative** (`content/legal/document-processing.md`, `terms.md`) e all’art. 9 finché l’organizzazione non aggiorna i testi e la base giuridica. I placeholder in `content/legal/` non si riscrivono da questo lavoro.
- **Testo certificato non agonistico:** DA VALIDARE LEGALMENTE (riferimenti D.M. 24/4/2013 e D.M. 8/8/2014).

## OD-006 Provider pagamenti

- **Problema:** Non scelto (Nexi, Stripe, PayPal, Satispay, altro).
- **Opzioni:** adapter per ciascuno; uno solo.
- **Decisione necessaria:** organizzazione (DPA, commissioni, metodi IT). **Scelta implementativa M11:** Stripe Checkout hosted (`PAYMENT_DRIVER=stripe`), webhook fonte di verità.
- **Conseguenze:** OD-034 resta aperto (DPA/extra-SEE). Default `stub` se manca config.
- **Impatto:** adapter live in `src/shared/adapters/live/stripe.ts`. Stub confirm solo con `PAYMENT_DRIVER=stub`.

## OD-010 Object storage

- **Problema:** S3, R2, GCS, altro.
- **Opzioni:** adapter.
- **Decisione necessaria:** hosting/ops + DPA. **Scelta implementativa M11:** Cloudflare R2 (`STORAGE_DRIVER=r2`), bucket privato.
- **Conseguenze:** accesso file resta HMAC interno (M3-D1). Fail closed a stub se manca config. Locale: `STORAGE_DRIVER=local`.
- **Impatto:** adapter `live/r2.ts`.

## OD-011 Email provider

- **Problema:** Resend, SES, Mailgun, altro.
- **Opzioni:** adapter.
- **Decisione necessaria:** ops + DPA. **Scelta implementativa M11:** Resend (`EMAIL_DRIVER=resend`).
- **Conseguenze:** template con `title` / URL; mai CF o motivo medico. Default stub. Lo storico `EmailMessage` è dato personale: DPA/informativa fornitori restano al legale. HTML di presentazione sì; tracking aperture (pixel) non si attiva (G12).
- **Impatto:** adapter `live/resend.ts`.

## OD-007 Modalità BOTH (doppio canale)

- **Problema:** Se entrambi possono pagare, chi vince e come evitare doppio addebito.
- **Opzioni:** il primo SUCCEEDED copre; il team prevale e rimborsa il player; solo uno abilitato per volta in UI.
- **Decisione necessaria:** prodotto + pagamenti.
- **Impatto:** motore checklist PAYMENT. Workaround proposto: **il primo pagamento SUCCEEDED utile copre**; UI sconsiglia il secondo; rimborsi manuali admin.

## OD-008 Importi quota

- **Problema:** Importo giocatore/squadra per edizione sconosciuto.
- **Opzioni:** campi Edition già in schema.
- **Decisione necessaria:** organizzazione per ogni edizione.
- **Impatto:** la quota effettiva è quella della squadra, se c’è, altrimenti quella dell’edizione. Gli importi di squadra stanno in centesimi. Un pagamento `PENDING` segue la quota corrente al prossimo avvio. Un `SUCCEEDED` e un bonifico restano l’importo incassato. Se non c’è una quota positiva, il checkout non parte (`PAYMENT_FEE_MISSING`): non si usa più un placeholder da 40 EUR.

## OD-048 Registro pagamenti e residenza

- **Problema:** la SRL vuole un CSV dei paganti. Il modulo di iscrizione ha nome, cognome ed email, non l’indirizzo di residenza. Stripe può raccogliere l’indirizzo di fatturazione.
- **Workaround:** nome, cognome ed email del CSV vengono dall’account LCS. Il codice fiscale viene da `PlayerProfile.fiscalCode` già in anagrafica, non dalla fatturazione Stripe; resta vuoto su quota squadra o se il profilo non lo ha. L’indirizzo di fatturazione si salva solo dal webhook `checkout.session.completed` con `payment_status=paid` (o pagamento asincrono riuscito). Le colonne di residenza restano vuote. Un rimborso parziale non diventa «rimborsato». Nessuna fatturazione elettronica.
- **Decisione necessaria:** se la residenza va raccolta nel modulo, è un campo nuovo da approvare. Fino ad allora non si inventa.

## OD-009 Ricevuta

- **Problema:** PDF nostro vs ricevuta provider.
- **Opzioni:** solo `receiptUrl` provider; PDF interno.
- **Impatto:** M5. Workaround: campo `receiptUrl` nullable.

## OD-012 Hosting e database

- **Problema:** Vercel+Neon, VPS, altro.
- **Impatto:** CI/CD, adapter pg vs neon. Workaround: `DATABASE_URL` generico Postgres.

## OD-013 Error tracking

- **Problema:** Sentry vs altro.
- **Impatto:** monitoring adapter. Workaround: stub console.

## OD-014 HEX brand

- **Problema:** blu / chiaro / teal definitivi mancanti.
- **Impatto:** un file token. Workaround: placeholder in guidelines.
- **Decisione implementata:** palette ufficiale in `src/shared/ui/tokens.css`: blu `#011674`, azzurro `#012BFD`, verde acqua `#00EDAF`. Dark canvas carbone `#0E1016` (non nero puro, con un accenno di blu); in chiaro l’accento testuale è un acqua più scuro (`#007A62`) per AA, mentre sideline e gradiente usano `#00EDAF`.

## OD-015 Nome pubblico prodotto

- **Problema:** “ESL Player Hub” è nome repo/prodotto interno.
- **Impatto:** copy. Workaround: costante i18n.

## OD-016 Precompilazione anagrafica da rappresentante

- **Problema:** L’invito può portare nome/cognome. Può il rep compilare CF o altri dati?
- **Opzioni:** solo email; email+nome; anagrafica completa (sconsigliata per CF).
- **Decisione necessaria:** prodotto/privacy.
- **Workaround:** invito con email + firstName/lastName opzionali; CF solo dal giocatore.
- **Implementato in M1:** form rappresentante email obbligatoria, nome/cognome opzionali.

## OD-017 Conflitto giocatore già in altra edizione/squadra

- **Problema:** v1 una edition alla volta, ma l’email può già esistere.
- **Opzioni:** collegare account e bloccare seconda edition; permettere coda; supporto.
- **Workaround:** redeem su user esistente solo se non ha registration attiva su altra edition; altrimenti errore chiaro. Dettaglio UX da confermare.
- **Implementato in M1:** login obbligatorio se l’email esiste; blocco se c’è un’altra edition non `WITHDRAWN`. UX: messaggi in italiano sulla pagina invito.

## OD-018 Competition Organizer in v1

- **Problema:** Realtà locali potrebbero aver bisogno di admin scoped.
- **Opzioni:** solo Org Admin nazionale; introdurre UI organizer.
- **Workaround:** ruolo in schema, nessuna UI.

## OD-019 Rapporto ESL nazionale vs coppa locale

- **Problema:** Competition = coppa locale (Leonessa Cup) o campionato nazionale con sotto-eventi?
- **Opzioni:** Competition piatta; albero parentId; Organization extra.
- **Workaround:** Competition piatta + Edition. `parentId` nullable riservato se serve dopo.
- **Confermato nel modello:** `parentId` è un sotto-torneo, non l’edizione. L’annata è `Edition`.

## OD-020 Validazione codice fiscale

- **Problema:** Solo regex vs checksum ufficiale vs integrazione Agenzia.
- **Workaround:** formato base in Zod; checksum come TODO testabile.

## OD-021 Antivirus sugli upload

- **Problema:** ClamAV, provider, nessuno.
- **Workaround:** MIME+size ora; interfaccia `scan(file)` stub ok.

## OD-022 Retention audit e IP nei consensi

- **Problema:** Quanto conservare IP/user agent.
- **Workaround:** campi presenti, policy di purge non automatica. Stesso spirito per lo storico email: nessun job di cancellazione; all’anonimizzazione si redigono destinatario, oggetto e corpo. Lo storico `EmailMessage` segue la stessa logica: niente cancellazione automatica; all’anonimizzazione account si redigono destinatario, oggetto e corpo.

## OD-023 Magic link / OAuth / SPID

- **Problema:** Auth oltre password.
- **Workaround:** email+password+verifica. Auth.js consente di aggiungere provider dopo.

## OD-024 Re-consent su nuova versione informativa

- **Problema:** Forzare nuova accettazione a iscrizione già approvata?
- **Workaround:** re-consent solo se edition requirement punta a `isCurrent` e registration non approvata; approvati = processo admin. Un cambio file in `content/legal/` (`ensureLegalDocuments`) non invia email. L’avviso `LEGAL_VERSION_NOTICE` è un’azione staff confermata (parola AVVISA) verso chi ha accettato una versione non più corrente.

## OD-025 Scan virus e PWA

Scan virus: OD-021. L’installazione sul dispositivo è consentita: manifest e service worker senza cache di dati personali. Non è un’app offline.

## OD-026 Titolare, DPO, contatti e registro

- **Problema:** Mancano denominazione del titolare, sede, PEC, email privacy, eventuale DPO, e se esiste un registro dei trattamenti.
- **Opzioni:** titolare unico ESL/LCS; contitolarità con coppe locali; DPO interno / esterno / non nominato.
- **Decisione necessaria:** organizzazione + legale. Compilare i placeholder in `privacy-policy` sezioni 2–3.
- **Conseguenze:** senza questi dati nessuna informativa è pubblicabile.
- **Impatto:** solo testi e footer/contatti. Workaround: `[INSERIRE NOME TITOLARE DEL TRATTAMENTO]`, `[INSERIRE EMAIL PRIVACY]`.

## OD-027 Cookie banner, analytics e tracciamenti

- **Problema:** Esistono cookie tecnici Auth.js, `eph-team` e, dopo una scelta, `eph-cookie-consent`. Il tema UI segue `prefers-color-scheme` e non usa cookie. Adobe Fonts è caricato su ogni pagina (font dell’interfaccia; le risposte verificate non impostano `Set-Cookie`).
- **Opzioni:** solo cookie tecnici senza banner; banner se si aggiungono analitici; niente terze parti.
- **Decisione tecnica (codice, 11 ottobre 2026):** Vercel Web Analytics e Speed Insights sono in `OPTIONAL_TECHNOLOGIES` (categoria `analytics`). Non impostano cookie propri; restano spenti senza una scelta. Il banner Accetta / Rifiuta / Preferenze viene mostrato. `eph-cookie-consent` (180 giorni) memorizza la scelta. Durata sessione 30 giorni. `eph-team` Secure su HTTPS e cancellato al logout.
- **Decisione dell’organizzazione (6 ottobre 2026):** i cookie di piattaforma (sessione, protezione del login, ritorno dopo il login, squadra selezionata) sono tecnici strettamente necessari. Niente cookie di statistica, profilazione o pubblicità. Prima di introdurre analytics o pixel: aggiornare `cookie-policy` e l’inventario. Gli SDK Vercel sono cookieless e passano dal blocco del consenso, come richiesto dai moduli LCS e da `cookie-policy` §6.
- **Conseguenze:** un nuovo consenso cookie non è un `ConsentRecord` del wizard.
- **Impatto:** pagina `/cookie` con inventario. Il banner resta visibile finché manca una scelta.

## OD-028 Condizioni di iscrizione (`terms`) nel wizard

- **Problema:** Esiste la struttura `terms` e la pagina `/termini`, ma lo step privacy non la presentava.
- **Opzioni:** (a) solo pagina pubblica; (b) aggiungerla al pacchetto privacy required; (c) step proprio.
- **Decisione di prodotto (b, OD-046):** casella T1 nel passo privacy, documento `terms` versionato, nessuna colonna `termsAccepted`. In `terms` c’è il funzionamento della piattaforma; quota, rimborsi e disciplina di gara restano `[INSERIRE]` (compito del consulente, non sono nei quattro moduli).
- **Impatto:** `wizardStep: "privacy"` su `terms`; `requiredByDefault: true`.

## OD-029 Processo esercizio diritti

- **Problema:** Non c’è un flusso self-service di accesso/export/cancellazione. L’audit non si cancella dalla UI.
- **Opzioni:** solo processo email/PEC; tool admin; portabilità automatica.
- **Decisione necessaria:** legale + organizzazione (tempi, verifica identità, limiti su certificati e log).
- **Conseguenze:** può richiedere UI admin e policy di redazione.
- **Impatto:** non blocca lo sviluppo del wizard. Workaround: canale `[INSERIRE EMAIL PRIVACY]`, niente delete-all in prodotto.
- **Implementazione (sviluppo, non chiude OD-029):** Super Admin può chiudere o anonimizzare un account da `/admin/utenti`. Il rappresentante può solo rimuovere un giocatore dalla propria rosa. Purge file medici e cancellazione audit restano aperti (OD-022/030). `/area/consensi` espone revoca delle caselle facoltative, export JSON/testo e una richiesta di cancellazione che scrive solo audit: non è l’esercizio completo del diritto.

## OD-030 Retention certificati e file sostituiti

- **Problema:** In v1 il replace non cancella il blob precedente. Mancano periodi per file approvati, rifiutati, sostituiti, hash, motivi di rifiuto.
- **Opzioni:** purge a fine edizione; N anni; obbligo sportivo più lungo; cancellazione su richiesta con eccezioni.
- **Decisione necessaria:** legale + organizzazione sanitaria/regolamenti (lega OD-005).
- **Conseguenze:** job di purge e regole storage.
- **Impatto:** job invocabile (route protetta da segreto): 90 giorni da `endsAt`, ritiro, sostituiti/rifiutati. L’esito di verifica resta. Backup Neon: **DA DEFINIRE/VALIDARE LEGALMENTE**.

## OD-031 Ritiro liberatoria media e materiale già pubblicato

- **Problema:** Il hub registra le caselle in append e ricalcola il flag pubblicabile, ma non rimuove contenuti da social, siti locali o stampa.
- **Opzioni:** revoca = stop alle nuove uscite; tentativo di rimozione sui canali propri; nessuna rimozione dell’archivio.
- **Decisione necessaria:** legale + comunicazione. Chi può revocare per un minore (OD-040).
- **Conseguenze:** processo operativo (chi toglie cosa, in quanto tempo) più eventuale stato visibile al rep.
- **Impatto:** revoca uso-per-uso da `/area/consensi`; il flag in rosa/admin si aggiorna. Rimozione dai canali esterni resta organizzativa.

## OD-032 Comunicazioni al genitore/tutore

- **Problema:** Si raccoglie email/telefono del contatto, ma v1 non ha un login genitore e l’email è stub.
- **Opzioni:** nessuna email al genitore; elenco eventi obbligatori (invito, rifiuto certificato, approvazione); copia di tutte le comunicazioni.
- **Decisione necessaria:** organizzazione + legale (informativa al genitore come interessato).
- **Conseguenze:** template e adapter email; mai dettaglio sanitario nel canale.
- **Impatto:** M10: copia del `title` della notifica di servizio all’email tutore se il giocatore è minore. Non è firma del genitore. DPA/testi restano OD-001.

## OD-033 Titolarità hub nazionale vs coppe locali

- **Problema:** ESL/LCS è nazionale; le coppe locali hanno siti distinti non gestiti da questo repo. Chi è titolare di anagrafica, certificati, foto?
- **Opzioni:** titolare unico; contitolarità; titolari distinti per finalità (iscrizione vs vetrina).
- **Decisione necessaria:** legale + organizzazione (lega OD-019).
- **Conseguenze:** testi, DPA, e se i siti locali possono riprendere foto dal hub.
- **Impatto:** nessuno sullo schema. Workaround: placeholder in `privacy-policy` § 2 e `media-release` § 5 e § 7.

## OD-034 Elenco responsabili, DPA e trasferimenti extra-SEE

- **Problema:** Hosting, DB, storage, email, pagamenti, monitoring, antivirus non sono scelti (OD-006/010/011/012/013/021). Senza fornitori non si chiude la sezione trasferimenti.
- **Opzioni:** stack tutto SEE; fornitori extra-SEE con SCC/adeguatezza; elenco pubblico aggiornato a ogni cambio.
- **Decisione necessaria:** ops + legale, prima del lancio con dati reali.
- **Conseguenze:** DPA firmati; aggiornamento `privacy-policy` § 11–12 e `cookie-policy` § 6.
- **Impatto:** adapter già previsti. Workaround: tabelle placeholder, nessuno claim di conformità.

## OD-035 Base giuridica del certificato medico

- **Problema:** Il certificato è (o può essere) dato sanitario. Non è deciso se la base è obbligo di legge sportivo, contratto, consenso, o altro, né se lo *stato* in rosa è dato sanitario.
- **Opzioni:** da far scrivere al legale; non copiare formule da altri siti.
- **Decisione necessaria:** legale, con OD-005 e OD-030. I moduli 2026-27 usano il consenso esplicito art. 9.2.a e vietano la copia; il hub conserva il file.
- **Conseguenze:** testo in `document-processing` e visibilità stato al rappresentante.
- **Impatto:** casella salute M3/G4 nel passo privacy, distinta dalla presa visione. Workaround: copy operativa sulla copia in piattaforma; `[INSERIRE BASE GIURIDICA PER DATI SANITARI / CERTIFICATO]`. Per un’edizione `NON_COMPETITIVE` le caselle mostrano un placeholder `[INSERIRE CLAUSOLA … NON AGONISTICO]`; non si inventa un testo legale e non si riscrivono i consensi già salvati.

## OD-036 Marketing e comunicazioni non di servizio

- **Problema:** Oggi esistono comunicazioni di servizio. I moduli chiedono marketing ESL, cessione ai partner nominati e opt-out edizioni successive, tutti distinti.
- **Opzioni:** non introdurre marketing; se si introduce, documento e consenso **separati**, mai obbligatori per l’iscrizione.
- **Decisione di prodotto (OD-046):** caselle M4/G6, M5/G7, M6/G8 nel passo privacy, mai pre-spuntate, non bloccano l’iscrizione. Marketing attivo solo dopo doppio opt-in. Partner nascosti se l’elenco nominativo è vuoto. Per i minori i recapiti del giocatore non vanno a marketing/partner.
- **Decisione ancora dell’organizzazione:** se e quando si inviano davvero quelle comunicazioni; elenco partner; consultazione Registro opposizioni prima delle telefonate.
- **Impatto:** caselle + token opt-in + registro scelte. I canali WhatsApp/SMS/telefono restano nel testo della casella: non attivarli finché non esistono.

## OD-037 Liberatoria obbligatoria per edizione

- **Problema:** `MEDIA_RELEASE` poteva essere marcata required e allora il rifiuto bloccava l’iscrizione, in contrasto coi moduli (gli usi immagini non sono mai condizione per giocare).
- **Opzioni:** sempre facoltativa; obbligatoria per tutte le edizioni; per-edizione.
- **Decisione di prodotto (OD-046):** gli usi (canali, promozione, sponsor, stampa, interviste) sono sempre facoltativi. Completare il passo significa aver letto e registrato le caselle, anche tutte vuote. `MEDIA_RELEASE` required in edizione significa «il passo va inviato», non «devi autorizzare le foto».
- **Impatto:** checklist e form liberatorie. Copie in campo per i non pubblicabili restano OD-031.

## OD-038 Pubblicazione nuove versioni informative

- **Problema:** Chi firma il testo, chi marca `isCurrent`, come si avvisano gli iscritti.
- **Opzioni:** solo Super Admin; Org Admin; processo legale esterno + upload file in `content/legal/`.
- **Decisione necessaria:** organizzazione. `/admin/informative` è in IA, non è il flusso ufficiale finché non esiste.
- **Conseguenze:** allinea OD-024 (re-consent).
- **Impatto:** oggi `ensureLegalDocuments` crea una nuova versione se il file markdown cambia. Workaround: file + seed/sync, niente CMS.

## OD-039 Durata e canali media (nazionale vs edizione)

- **Problema:** Una liberatoria unica vs testi/canali diversi per coppa o anno.
- **Opzioni:** un `media-release` nazionale; versioni per edizione; documenti distinti (foto vs social) come previsto da docs/08.
- **Decisione necessaria:** organizzazione + legale.
- **Conseguenze:** se servono più documenti, nuovi slug nel catalogo, stesso pattern versionato. Non si affastellano checkbox nascoste.
- **Impatto:** nessuno ora (un solo slug). Workaround: un testo placeholder con sezioni canale da compilare.

## OD-040 Chi esercita i diritti del minore

- **Problema:** Account del minore; genitore senza login. Chi chiede accesso, rettifica, cancellazione, revoca media.
- **Opzioni:** solo genitore; minore e genitore; minore da una certa età.
- **Decisione necessaria:** legale (lega OD-002, OD-029, OD-031).
- **Conseguenze:** processo di verifica della legittimazione, non necessariamente un secondo account.
- **Impatto:** nessuno sul wizard. Workaround: `[INSERIRE SE GENITORE, MINORE, ENTRAMBI]` in `minor-privacy`.

## OD-041 Informativa per rappresentanti e amministratori

- **Problema:** Rep e admin hanno account (email, ruoli, pagamenti di squadra). I testi visibili in wizard sono calibrati sul giocatore.
- **Opzioni:** stessa informativa `ALL`; addendum; slug dedicato con audience diversa.
- **Decisione necessaria:** legale + organizzazione.
- **Workaround:** `privacy-policy` § 4 elenca già rep/admin tra gli interessati; nessun secondo checkbox finto.

## OD-042 Foto profilo, logo squadra, streaming in piattaforma

- **Problema:** Schema con `User.image` e `Team.logoStorageKey`; niente gallery né live in v1.
- **Opzioni:** non usarli; se si attivano upload volto/logo o embed, aggiornare `media-release` e `cookie-policy` **prima**.
- **Decisione necessaria:** prodotto + legale.
- **Workaround:** placeholder in `media-release` § 2 e § 5.

## OD-043 Checklist go-live legale (non esaustiva)

- **Problema:** I placeholder visibili e i provider stub impediscono un lancio verso interessati reali anche se il software funziona.
- **Da chiudere almeno:** OD-001 testi firmati; OD-026 titolare/DPO; OD-002/040 minori; OD-029 diritti; OD-030/031 retention e revoca media; OD-034/010/006 fornitori live e DPA; OD-035 base sanitaria; OD-037 obbligatorietà liberatoria.
- **Workaround:** ambiente di sviluppo con avviso placeholder in UI. Non rimuovere `[INSERIRE …]` finché i testi non sono ufficiali.

## OD-044 Face display temporaneo (Barlow Condensed)

- **Problema:** Il lockup ESL e i numeri di passo usano Barlow Condensed (`--font-brand`) come face sportivo-istituzionale. I HEX e il wordmark ufficiali non sono ancora disponibili.
- **Opzioni:** tenere Barlow fino al brand kit; sostituire con la face ufficiale; usare solo Geist.
- **Decisione necessaria:** organizzazione / identità visiva.
- **Conseguenze:** si cambia `layout.tsx` e `--font-brand` in `tokens.css`, non i componenti.
- **Impatto:** nessuno strutturale. Workaround: Barlow Condensed + Geist, placeholder cromatici in `tokens.css`.

---

## OD-045 Conflitto codice fiscale / due account

- **Problema:** Una persona può riscattare due inviti con due email. Il CF unique emerge solo al passo anagrafica: il secondo account ha già User + Registration e restava bloccato in loop sul wizard.
- **Opzioni:** (a) merge automatico col CF; (b) takeover del primo account; (c) un account = un CF, niente merge in prodotto, recovery esplicita; (d) unique solo per edizione.
- **Decisione implementata (c, provvisoria):** User resta il login; PlayerProfile 1:1; CF unique globale già in schema (no migration 0004). Classificazione dominio (`new_player` / `own_identity` / `foreign_identity` con duplicate account, duplicate registration, already on team). Fail utente sempre `IDENTITY_FISCAL_CODE_ASSOCIATED` senza PII dell’altro account. Recovery: correggere il CF, usare l’account originale, ritirare *questa* iscrizione, contattare l’org. Persistenza del blocco in `PlayerProfile.metadata.identityConflict` solo se il secondo profilo non ha ancora un CF.
- **Decisione ancora dell’organizzazione:** merge dei due User, quale email è canonica, riuso del CF dopo ritiro / rimozione rosa / chiusura (`DELETED` tiene il CF). L’anonimizzazione azzera già il CF (unique libero). Non è self-service.
- **Impatto:** nessuna unione account in v1; unique DB come rete di sicurezza.

---

## OD-046 Modello consenso hub vs moduli LCS 2026-27

- **Problema:** I moduli in `Moduli_privacy_LCS_2026-27` chiedono che per i minorenni compili un genitore. La constitution §2.9 dice che l’account è del giocatore. Attribuire le caselle alla sessione del minore registra l’attore sbagliato.
- **Opzioni:** (a) login del genitore (rompe constitution §2.9); (b) far riscrivere i moduli sul modello account-del-minore; (c) account del minore + **link di autorizzazione** del genitore per gli atti riservati, senza login del genitore.
- **Decisione di prodotto (c), aggiornata:** constitution vince su *chi ha l’account*. Il minore inserisce i propri dati e i **contatti** del genitore. Quell’inserimento non è un’autorizzazione. G1, T1/G2, G4, G5–G13 e marketing del minore li registra il genitore su `/autorizzazione-genitore/[token]` come `GuardianAuthorization` + `ConsentChoice` con `guardianId` e `actorKind=GUARDIAN_LINK`. G14 resta sull’account del minore. C1 resta il link `PUBLICATION` del secondo genitore. Per giocare basta `ENROLLMENT` del contatto principale. Se anche l’iscrizione richieda entrambi: **DA VALIDARE LEGALMENTE**.
- **Certificato:** la copia resta 90 giorni dopo `endsAt` e si cancella al ritiro; i sostituiti si purgano. Casella salute G4 sul link genitore. Base giuridica della copia: OD-035.
- **Liberatoria:** i cinque usi restano facoltativi e separati. Completare il passo del minore = G14 (se applicabile) + attesa o esito del genitore.
- **Non si afferma** che il click abbia valore di firma genitoriale. OD-002 resta aperto. Non si introduce SPID/CIE/documento d’identità.
- **Conseguenze:** `GuardianAuthorization`, token monouso, email dedicate, revoca dal link, audit fail-closed, ruolo `MEDICAL_REVIEWER`.
- **Impatto:** wizard, schema, email, rosa, scheda admin, `/admin/audit`.

---

## Decisioni autonome chiuse in M6 (2026-09-19)

| ID | Decisione |
|---|---|
| M6-D1 | Rosa: firstName, lastName, status registrazione, stato certificato. Mai CF/email/telefono/storageKey |
| M6-D2 | Notifiche in-app + email stub con `template=type` e solo `title` nelle variables |
| M6-D3 | Testo rifiuto certificato non va in notifica (niente dettaglio sanitario nel canale) |

## Decisioni autonome chiuse in M7 (2026-09-19)

| ID | Decisione |
|---|---|
| M7-D1 | CSP incrementale con `'unsafe-inline'` / `'unsafe-eval'` per Next; da inasprire con nonce |
| M7-D2 | Playwright E2E non introdotto in questo ciclo: happy path verificato in browser agente; da aggiungere in CI dopo un env E2E dedicato |
| M7-D3 | Retention purge e error tracking live restano OD-022 / OD-013 |
| M7-D4 | Rate limit login 20/15min dopo validazione schema; Permissions-Policy camera/mic/geo/payment vuote |

## Decisioni autonome chiuse in M5 (2026-09-19)

| ID | Decisione |
|---|---|
| M5-D1 | Importo mancante: niente placeholder. Checkout bloccato con `PAYMENT_FEE_MISSING` (OD-008) |
| M5-D2 | Stub: success URL interno `/area/pagamento/esito` marca SUCCEEDED dopo authorize sul pagatore |
| M5-D3 | Webhook `/api/webhooks/payments` ignora eventi stub PENDING; provider live in seguito |
| M5-D4 | BOTH: primo SUCCEEDED copre (OD-007); secondo checkout bloccato |
| M5-D5 | Nessun campo carta nel DOM |

## Decisioni autonome chiuse in M4 (2026-09-19)

| ID | Decisione |
|---|---|
| M4-D1 | Step privacy = pacchetto `privacy-policy` + `document-processing` + `minor-privacy` se minore |
| M4-D2 | Liberatoria: bottoni Accetto / Non accetto; rifiuto esplicito completa se `required=false` |
| M4-D3 | ConsentRecord in append; `guardianId` null (OD-002: non si finge firma del genitore) |
| M4-D4 | Accettazione su versione non `isCurrent` rifiutata |
| M4-D5 | Checkbox mai preselezionate; niente “accetta tutto” |
| M4-D6 | Copy UI: presa visione della versione, nessun valore legale |
| M4-D7 | Versioni `placeholder-1` da `content/legal/` |

## Decisioni autonome chiuse in M3 (2026-09-19)

| ID | Decisione |
|---|---|
| M3-D1 | Accesso file: token HMAC `documentId.userId.exp` servito da `/api/documents/file`. Mai storage key in URL. |
| M3-D2 | `STORAGE_DRIVER=local` fuori produzione (directory `.local-storage`); in produzione resta lo stub (OD-010). |
| M3-D3 | MIME dichiarato vuoto o `application/octet-stream`: si accetta il MIME rilevato dai magic bytes. Mismatch dichiarato vs magic = rifiuto. |
| M3-D4 | Antivirus: `stubScan` sempre ok (OD-021). |
| M3-D5 | Review da `PENDING_REVIEW` o `PREVALIDATED`. Rifiuto senza motivo trim rifiutato. La pre-validazione non è un’approvazione. |
| M3-D6 | Il gate del wizard blocca solo i **dati personali** ancora `todo`. Certificato, tutore e passi successivi sono apribili; `APPROVED` resta vietato finché i required non sono completi. |
| M3-D7 | Storage key opaca `documents/{registrationId}/{random}`. Replace marca il precedente `REPLACED` e non cancella il blob. |
| M3-D8 | Audit `DOCUMENT_VIEW` sul GET del file, non sulla sola emissione del token. |
| M3-D9 | La scadenza di approvazione la inserisce il revisore. La pre-validazione può leggere date dal foglio; per il non agonistico propone il minimo tra scadenza scritta e rilascio + mesi configurabili (`NON_COMPETITIVE_VALIDITY_MONTHS`, OD-005), senza valore medico-legale. |
| M3-D10 | Upload consentito solo con `emailVerified`. |
| M3-D11 | Requisito medico per edizione (`COMPETITIVE` default). Cambio kind: riallinea solo documenti aperti; gli `APPROVED` restano idonei. |

## Decisioni autonome chiuse in M1 (2026-09-19)

| ID | Decisione |
|---|---|
| M1-D1 | TTL invito 14 giorni (`INVITE_TTL_DAYS`) |
| M1-D2 | Nuovo invito alla stessa email+squadra revoca il pending precedente |
| M1-D3 | Il token non consente di impostare una nuova password su un account esistente |
| M1-D4 | Redeem non marca `emailVerified`: la verifica è un codice a 6 cifre |
| M1-D5 | Con email stub il rappresentante vede il link una sola volta (oltre al log adapter) |
| M1-D6 | Rate limit in-process (non distribuito) su create/redeem |
| M1-D7 | Attach non sovrascrive `TeamMembership.role` esistente |
| M1-D8 | Pagina `/invito` per incollare link/codice; landing CTA non va più a `/accedi` |
| M1-D9 | Nuovo invito bloccato se email già in squadra o in altra edizione attiva |
| M1-D10 | Sessione con email diversa dall’invito: logout che riporta a `/invito/[token]` |

## Decisioni autonome chiuse in M2 (2026-09-19)

| ID | Decisione |
|---|---|
| M2-D1 | Data di nascita `DATE` UTC date-only; `isMinor` ricalcolato a ogni lettura |
| M2-D2 | v1 un solo Guardian per profilo (upsert del primo) |
| M2-D3 | Passi certificato/privacy/liberatorie/pagamento nel wizard come placeholder, `implemented: false` (certificato sbloccato in M3) |
| M2-D4 | Codice fiscale: formato + checksum (OD-020), senza anagrafe |
| M2-D5 | Rapporto tutore: `GENITORE` \| `TUTORE` \| `AFFIDATARIO` \| `ALTRO` |
| M2-D6 | Data nascita nel passato e non oltre 100 anni: qualità dati, non regola di ammissione |

## Decisioni autonome chiuse in M8–M12 (2026-09-20)

| ID | Decisione |
|---|---|
| M8-D1 | Invito rappresentante = `StaffInvite` hashato; redeem senza `Registration` |
| M8-D2 | `/admin/informative` sola lettura; CMS resta `content/legal/` (OD-038) |
| M8-D3 | Status iscrizione resta proiezione del motore; niente bottone admin “approva iscrizione” |
| M9-D1 | Reinvio = revoca pending + nuovo token (M1-D2); plaintext una volta |
| M9-D2 | CSV max 50 righe `email,firstName,lastName`; CF mai |
| M9-D3 | Cookie `eph-team` per selettore squadra; ogni action riautorizza `teamId` |
| M10-D1 | Vista compagni: nome, maglia, ruolo; niente stato medico |
| M10-D2 | Ritiro `WITHDRAWN` senza cancellazione dati |
| M10-D3 | Reset password: messaggio generico, token monouso su `VerificationToken` |
| M10-D4 | Fuori finestra edizione: no nuovi inviti/wizard/checkout; redeem già emesso fino a TTL |
| M11-D1 | Stripe webhook fonte di verità; stub confirm solo se `PAYMENT_DRIVER=stub` |
| M11-D2 | File medici: HMAC interno anche con R2 |
| M11-D3 | Rate limit su tabella `RateLimitHit` |
| M12-D1 | CSP nonce sul bootstrap tema; Playwright in CI |
