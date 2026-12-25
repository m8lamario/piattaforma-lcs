# 01 — Product Specification

## 1. Problema

Oggi le iscrizioni a coppe studentesche locali sono frammentate. ESL/LCS opera a livello Italia e ha bisogno di una piattaforma unica in cui il giocatore capisca **chi è**, **a che punto è**, **cosa manca** e **cosa deve fare**, mentre l’organizzazione revisiona documenti e consensi in modo tracciabile.

## 2. Utenti

| Persona | Obiettivo | Paura |
|---|---|---|
| Giocatore (anche giovane) | Iscriversi senza perdersi | Non capire cosa manca, sbagliare un upload |
| Genitore/tutore (contatto, non login) | Essere rintracciabile e informato | Consensi poco chiari sul minore |
| Rappresentante di squadra | Costruire il roster e vedere chi è in regola | Vedere dati sanitari che non gli spettano |
| Organization Admin | Revisionare e sbloccare le iscrizioni | Documenti sparsi, nessuna traccia |
| Super Admin | Configurare piattaforma, ruoli, informative | Errori di configurazione su dati sensibili |
| Media Partner | Verificare in campo se un giocatore è autorizzato a foto, video e social | Vedere dati non necessari o coppe non assegnate |
| Supervisore di lega | Capire lo stato delle iscrizioni della propria edizione e far entrare le scuole che chiedono accesso | Vedere altre leghe, file medici o dati dei giocatori non necessari |

## 3. Promessa v1

Il giocatore entra **solo con il link della propria squadra**, indica la propria email, crea l’account e completa un percorso guidato (dati, eventuale genitore, certificato, privacy, liberatorie, pagamento se dovuto) e ha una dashboard con stato e checklist. Il rappresentante condivide un unico link. L’organizzazione revisiona.

## 4. Fuori scope v1 / M0

| In scope dopo la documentazione | Fuori dalla foundation M0 | Fuori dal prodotto (per ora) |
|---|---|---|
| Docs complete | Wizard iscrizione | Sito vetrina della coppa |
| App Next.js, auth, schema | Upload reale su cloud | Live scoring / tabellini |
| Design tokens | Pagamento live | App nativa |
| RBAC e adapter stub | Review admin UI completa | Integrazione codice Leonessa Cup |
| | Notifiche email reali | Multi-lingua UI |

## 5. Capacità del giocatore (prodotto, non M0)

- Creare l’account **dal link della squadra** (email + password).
- Completare la registrazione a passi, con salvataggio e ripresa.
- Vedere i propri dati e lo stato.
- Caricare/sostituire il certificato medico agonistico.
- Gestire i consensi versionati.
- Vedere la propria squadra (dati minimi dei compagni).
- Completare il pagamento online quando l’edizione lo richiede al giocatore.
- Ricevere comunicazioni in-app (email quando il provider sarà scelto).
- Correggere dati/documenti richiesti dall’organizzazione.
- Capire chiaramente cosa manca.

## 6. Capacità del rappresentante

- Accedere alla propria squadra (invito da Organization/Super Admin, o dopo approvazione della richiesta scuola).
- All’accesso, in `/area`, capire squadra e competizione, avanzamento iscrizioni, urgenze e come copiare il link.
- Condividere l’unico link di iscrizione della squadra dalla panoramica e da `/squadra/inviti`. L’email del giocatore si raccoglie nel form, non in un invito separato.
- Vedere la rosa con stato di registrazione, pubblicabilità e **stato** del certificato (caricato / in revisione / approvato / rifiutato / scaduto), **mai il file**.
- Scegliere in dashboard se restare **solo referente**, oppure aggiungere **un solo** ruolo tra giocatore e staff tecnico, sullo stesso account. Non può essere giocatore e staff insieme finché l’iscrizione è attiva; per cambiare deve ritirarla o farla rimuovere.
- Se è anche giocatore, completare la propria iscrizione e i consensi da una sezione distinta (dati, certificato, taglia, pagamento previsto). Se è anche staff tecnico, completa liberatorie e quota senza certificato e conta nel limite di 5. Altrimenti quelle voci non stanno nel menu.
- Vedere lo staff tecnico (massimo 5, referente compreso se partecipa) con stato iscrizione, consensi e pagamento, mai un certificato e mai la taglia maglia.
- In PLAYER e BOTH, pagare in un’unica sessione Stripe le quote residue di giocatori e staff selezionati (`/squadra/pagamenti`). Non vede CF, fatturazione, recapiti o dati del genitore delle altre persone.
- Designare un allenatore tra lo staff della propria squadra. Senza allenatore idoneo la squadra è incompleta.
- Non vedere codice fiscale, telefono, email completa dei compagni oltre quanto strettamente necessario al roster (vedi ruoli).

## 7. Capacità organizzazione

- CRUD competizioni, edizioni, istituti, squadre, requisiti.
- Nella scheda edizione: elenco delle squadre iscritte e export CSV (scuola, squadra, account giocatore avviati, registrazioni completate). I conteggi usano lo stato in database: account avviato da `ACCOUNT_CREATED` in poi, registrazione completata solo `APPROVED`. Staff, inviti non accettati e rimossi non entrano nei due conteggi.
- Revisionare documenti: approvare, rifiutare con motivazione, richiedere nuovo caricamento.
- Consultare consensi (versione, timestamp, tipo).
- Vedere pagamenti (stato, id transazione, importo) senza dati carta.
- Pubblicare versioni di informative.
- Audit log.
- Reinserire in squadra un giocatore o uno staff tolto per errore (`REMOVED`). Non riapre un ritiro (`WITHDRAWN`). Con rosa confermata, il giocatore si reinserisce solo dopo la riapertura Super Admin.
- Creare, modificare, sospendere e riattivare organizzazioni e account Media Partner (solo Super Admin).

## 7.1 Capacità Media Partner

- Accedere a `/media` dopo attivazione account.
- Cercare per nome o cognome i giocatori (e lo staff tecnico) delle sole competizioni autorizzate.
- Vedere nome, cognome, squadra, competizione, edizione, fascia età e lo stato degli usi della liberatoria già previsti in registrazione.
- Non aprire certificati, testi delle liberatorie, recapiti, CF, tutori, né esportare elenchi.

## 7.2 Capacità Supervisore di lega

- Accedere a `/lega` dopo attivazione, sulla sola edizione assegnata.
- Vedere le scuole di quell’edizione. I conteggi di avanzamento restano sui giocatori `PLAYER`.
- Vedere, in due elenchi distinti, i giocatori `PLAYER` e lo staff tecnico `STAFF`. Per i giocatori: stato iscrizione, stato medico sintetico e stato pagamento sintetico. Per lo staff: stato iscrizione e stato pagamento. Il certificato non è richiesto e non compare.
- Esportare CSV delle stesse informazioni, con una colonna ruolo. Per lo staff la documentazione è «Non richiesto».
- Esportare Excel delle rose (`/lega/export/rose`): un foglio per scuola, colonne nome, cognome, squadra, taglia, numero maglia e ruolo. Solo giocatori `PLAYER` attivi; celle vuote se un dato non è stato inserito. Dalla scheda scuola lo stesso file con il solo foglio di quella scuola. Non aprire file medici, recapiti, CF, tutori, importi o ricevute. Non modificare rose, pagamenti o documenti.
- Vedere le richieste di accesso scuola della propria edizione, con i recapiti del richiedente, e approvarle o rifiutarle. L’approvazione crea squadra e account rappresentante. Può reinviare il link di attivazione finché l’account non ha una password.
- Salvare l’hub sul dispositivo dal pulsante in panoramica. L’app installata non conserva una copia offline dei dati.

## 8. Dati giocatore (minimi)

- Nome, cognome, data di nascita, codice fiscale, email obbligatoria, telefono.
- Taglia maglia obbligatoria **solo per i giocatori** (`PLAYER`). Lo staff tecnico non la vede né la compila. Elenco taglie: OD-049.
- Numero di maglia: lo assegna e lo modifica solo il rappresentante di squadra (`TeamMembership.jerseyNumber`). Non è un campo di registrazione del giocatore.
- Estensione futura: colonna `metadata Json` su `PlayerProfile` + eventuali colonne tipizzate. Non si riscrive l’architettura per un campo nuovo.
- Giocatori già iscritti senza `shirtSize`: al prossimo accesso `PERSONAL_DATA` torna da completare (avviso in dashboard, wizard bloccato su `dati`) senza toccare pagamenti, consensi o certificato. Chi ha già una taglia valida non la reinserisce.

Campi **non** mostrati ai compagni di squadra: CF, email, telefono, data di nascita completa, documenti, consensi. Taglia, numero maglia e ruolo compaiono se sono stati inseriti.

## 9. Minori

- Minorenne se età < 18 alla data di valutazione (assunzione IT, da validare).
- Flusso guardian obbligatorio: nome, cognome, rapporto, email, telefono; per i minorenni anche G3 (secondo genitore o unico esercente) e, se serve, conferma C1.
- Informative/consensi con audience `MINOR` e caselle G* sull’account del minore.
- Account del minore, non del genitore.
- Validità legale del consenso digitale e dell’email del minore: **OPEN_DECISIONS**, non inventata (OD-002, OD-046).

## 10. Certificato medico

Sistema documentale, non un’immagine di profilo.

- Obbligatorio per i giocatori. Lo staff tecnico non lo carica e non lo vede in checklist.
- Upload, validazione formato, limite dimensione.
- Metadata in DB: tipo, storage key, MIME, size, hash, stato, date, scadenza, revisore, motivo rifiuto.
- Blob su storage privato; accesso solo via signed URL breve + audit.
- Sostituzione e richiesta di nuovo caricamento.

## 11. Privacy e media

- Sezione Privacy evidente, versionata, placeholder ufficiali.
- Liberatorie foto/video/social: **step proprio**, visibile, senza nasconderle in fondo.
- Registrazione accettazione: utente, documento, versione, datetime, tipo consenso, traccia tecnica (IP, user agent) secondo quanto consentito e documentato.
- Consensi opzionali restano opzionali.

## 12. Pagamento

- Importo e modalità (`PLAYER` | `TEAM` | `BOTH`) per edizione.
- Stati: pending, succeeded, failed, refunded.
- Id transazione, data, utente/squadra, webhook, eventuale ricevuta (placeholder).
- Nessun PAN/CVV.
- Provider via adapter, non hardcoded.
- Doppia addebito vietata: se la squadra ha un pagamento `SUCCEEDED` che copre il roster, il giocatore non paga di nuovo (dettaglio `BOTH` in OPEN_DECISIONS).

## 13. Dashboard

Stato registrazione (proiezione dei requisiti):

`INVITED` → `ACCOUNT_CREATED` → `IN_PROGRESS` → `PENDING_REVIEW` | `CHANGES_REQUESTED` | `PAYMENT_PENDING` → `APPROVED`

Checklist con voci complete / da fare / attenzione / non applicabile e copy che dice **cosa fare adesso**.

## 14. Squadra

Pagina squadra: nome, logo, competizione/edizione, info principali, referente, componenti con dati minimi (nome e, se inseriti, taglia, ruolo in campo e numero maglia). Niente PII superflua.

## 15. Lingua e brand

- UI v1: italiano. Chiavi di copy centralizzate per i18n futuro.
- Brand: ESL/LCS. Colori: token (blu, chiaro, teal) con HEX placeholder.
- Nome prodotto UI: **ESL Player Hub** (finché l’organizzazione non fornisce il nome pubblico).
