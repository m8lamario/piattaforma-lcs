Obiettivo: estendere il server MCP già esistente "esl-certificate-review" della piattaforma LCS (https://registration.legacalciostudenti.com/mcp, trasporto Streamable HTTP su HTTPS, autenticazione Bearer token statico MCP_REVIEW_TOKEN, stack Prisma). I tool già presenti restano invariati nel contratto: list_pending_certificates, get_certificate_file, approve_certificate, flag_certificate. Pannello admin attuale: /admin/documenti (filtro certificati segnalati, annullamento approvazione AI).

Questa estensione deve consentire a un assistente AI esterno di: (A) vedere lo stato di iscrizioni di scuole e studenti; (B) leggere i pagamenti per aggiornare ogni venerdì mattina il foglio Google "Dati Pagamento Stripe"; (C) preparare email dal sistema noreply automatico della piattaforma e inviarle SOLO dopo conferma esplicita dell'admin; (D) proporre correzioni anagrafiche e applicarle SOLO dopo conferma; (E) esporre nella dashboard superadmin una sezione "Assistente AI" con il log di tutte le azioni. L'agente non deve mai rifiutare un certificato né cancellare dati: i rifiuti e le cancellazioni restano a un admin umano.

Contesto del foglio pagamenti da alimentare (già esistente, non ricrearlo):
- URL: https://docs.google.com/spreadsheets/d/1uGZg75v8Dr2tb6u4oY5vVH00mdgOwg_XSV_n5gptEDY
- Drive di it@estudentsleague.com, titolo "Dati Pagamento Stripe".
- Un solo tab: "Foglio1". Riga 1 intestazioni congelata. Dati grezzi in A:Q (oggi 574 righe, A2:Q575). Colonna R vuota. Colonne S:T: riquadro riepilogo con FORMULE, da non toccare mai. Colonne U:AA oggi vuote.
- Granularità: UNA RIGA = un obbligo di pagamento / iscritto (giocatore o staff), NON una riga per scuola e NON una riga per bonifico di gruppo.
- L'aggiornamento settimanale (ogni venerdì mattina, timezone Europe/Rome) fa UPSERT senza duplicati: aggiorna le righe già presenti se i dati sono cambiati, aggiunge le nuove e lascia intatte le formule in S:T. Non cancellare automaticamente le righe scomparse: al massimo segnalarle.

Chiave: oggi "ID transazione" NON è una chiave unica. Per Stripe è un PaymentIntent `pi_…`. Per i bonifici è un'etichetta condivisa fra tanti iscritti dello stesso pagamento di gruppo (es. "Pagamento Foppa", "Pagamento Petrarca", "Staff e Giocatori"). Per "In attesa" è vuoto. Quindi i tool pagamenti DEVONO esporre un payment_id interno, stabile e unico, più player_id e school_id. Per l'upsert aggiungere in Foglio1 una colonna tecnica "payment_id" (colonna U, eventualmente nascosta), senza spostare né sovrascrivere A–T.

Valori enumerati già usati nel foglio (rispettarli alla lettera):
- Ruolo: "Giocatore" | "Staff tecnico"
- Stato pagamento: "Riuscito" | "In attesa" | "Rimborsato"
- Metodo: "Stripe" | "Bonifico"
- Valuta: "EUR"
- Importi osservati: 5,00 / 20,00 / 31,00 / 32,00 / 40,00. Restituire l'importo reale addebitato, non un listino fisso.
- Data pagamento solo se "Riuscito" o "Rimborsato", vuota se "In attesa". Nel foglio formato dd/MM/yyyy, importo 0.00. CAP come stringa. Codice fiscale come testo.

Formule riassuntive già presenti in S:T (get_payments_summary deve poter ricalcolare gli stessi aggregati, ma l'updater NON le scrive):
- T2 Totale (pagato + in attesa) = T5+T6
- T5 Pagato = SUMIF(O;"Riuscito";K) ; T6 In attesa = SUMIF(O;"In attesa";K)
- T9/T10 per ruolo = SUMIFS(K; N=ruolo; O<>"Rimborsato")
- T13/T14 per metodo = SUMIFS(K; Q=metodo; O<>"Rimborsato")
- T16 righe = COUNTA(A2:A) ; T17 pagate = COUNTIF(O;"Riuscito") ; T18 in attesa = COUNTIF(O;"In attesa")
- T19 Rimborsato = SUMIF(O;"Rimborsato";K)
Le righe "Rimborsato" RESTANO nel foglio.

A) Tool di sola lettura su scuole e studenti (nessun CF, telefono, indirizzo, email né dato sanitario)
- list_schools({ edizione?, cursor? }) -> { school_id, nome, referente (solo nome), n_iscritti, n_certificati_approvati, n_in_attesa, n_segnalati, n_mancanti, n_liberatorie_mancanti, n_liberatorie_presenti, stato_iscrizione }
- get_school_status({ school_id }) -> riepilogo scuola + elenco giocatori/staff con stato di ogni documento (certificato, liberatoria, altri) e scadenze.
- list_incomplete_players({ school_id?, tipo_mancanza?: "certificato_mancante"|"certificato_scaduto"|"certificato_segnalato"|"certificato_in_scadenza"|"liberatoria_mancante", days?: N (default 30), cursor? })
- get_registration_stats({ edizione? }) -> totali globali per dashboard.

B) Tool di sola lettura sui pagamenti
- list_payments({ from?, to?, updated_since?, school_id?, stato?, metodo?, ruolo?, cursor?, limit? }) con TUTTI i campi sotto, paginati; updated_since obbligatorio da supportare.
- get_payment({ payment_id })
- get_payments_summary({ from?, to?, edizione? }) -> aggregati equivalenti alle formule S:T, più breakdown per scuola.

Mapping colonna foglio -> campo MCP:
| Colonna foglio | Campo MCP | Note |
|---|---|---|
| (tecnica, col. U) | payment_id | ID interno stabile e unico, chiave di upsert |
| (non in foglio) | player_id | obbligatorio |
| (non in foglio) | school_id | obbligatorio |
| (non in foglio) | school_name | solo controllo e dashboard |
| (non in foglio) | updated_at | ISO-8601, per updated_since |
| A Nome | first_name | anagrafica iscritto |
| B Cognome | last_name | |
| C Email | email | |
| D Codice fiscale | tax_code | testo; solo nei tool pagamenti |
| E Nome fatturazione | billing_name | spesso il genitore |
| F Indirizzo fatturazione | billing_address | |
| G CAP fatturazione | billing_postal_code | stringa |
| H Comune fatturazione | billing_city | |
| I Provincia fatturazione | billing_province | valore salvato |
| J Paese fatturazione | billing_country | es. "IT" |
| K Importo | amount | decimale, importo reale |
| L Valuta | currency | "EUR" |
| M Data pagamento | paid_at | YYYY-MM-DD, null se In attesa |
| N Ruolo | role | "Giocatore" / "Staff tecnico" |
| O Stato pagamento | payment_status | "Riuscito" / "In attesa" / "Rimborsato" |
| P ID transazione | transaction_id | Stripe `pi_…`; Bonifico etichetta di gruppo esistente; null se In attesa |
| Q Metodo | payment_method | "Stripe" / "Bonifico" |

C) Email tramite il sistema di invio automatico noreply della piattaforma, con conferma a due passaggi OBBLIGATORIA
- prepare_email({ destinatari: { tipo: "player"|"school_referent"|"segment", ids? | filtro? }, template_id | { oggetto, corpo }, variabili? }) -> BOZZA con draft_id, destinatari risolti, anteprima renderizzata, confirmation_code, expires_at. NON invia nulla.
- send_email({ draft_id, confirmation_code }) -> invia solo se la bozza esiste, non è scaduta (24h), non è già stata inviata e il codice coincide. Idempotente.
- list_email_drafts / get_email_draft / cancel_email_draft.
- Template: certificato_segnalato (nome, motivo, istruzioni per ricaricare; al giocatore), certificato_mancante, certificato_in_scadenza (30 giorni prima), liberatoria_mancante, liberatorie_aggiornate (liberatorie aggiornate, altri aggiornamenti in arrivo), comunicazione_generale.
- Limiti: max N destinatari per bozza (es. 200), rate limit, footer obbligatori, log di preparazione e invio. Nessun invio a indirizzi non presenti in piattaforma.

D) Correzioni anagrafiche con conferma a due passaggi
Casi tipici: nome e cognome invertiti, cifre nel nome (es. "Barbierin762"), trattini al posto del cognome, maiuscole sporche.
- propose_player_fix({ player_id, fields, motivo }) -> proposta pending con valori attuali vs proposti, confirmation_code, expires_at. Non modifica nulla.
- apply_player_fix({ proposal_id, confirmation_code }) -> idempotente.
- list_player_fix_proposals / cancel_player_fix_proposal.
- Solo anagrafica visibile; vietato per CF, dati sanitari, pagamenti. Ogni applicazione annullabile dal superadmin.

E) Nuova sezione "Assistente AI" nella dashboard SUPERADMIN
- Timeline di ogni azione AI: revisioni (approvato/segnalato, motivo, date, link al file), bozze e invii email (destinatari, anteprima, esito), proposte e correzioni anagrafiche, aggiornamenti del foglio pagamenti. Letture nascoste di default, filtro "includi letture".
- Filtri per tipo, date, scuola, esito, chi ha confermato.
- Contatori: certificati approvati/segnalati (oggi, settimana, totale), email inviate, proposte aperte, errori.
- Undo: revocare un'approvazione AI, cancellare una bozza non inviata, annullare una correzione anagrafica.
- Export CSV. Visibile solo ai superadmin; le conferme possono avvenire anche da questa UI.

F) Regole generali
- Audit log per TUTTI i tool: chi, quando, tool, input, esito, id coinvolti.
- Nessun tool di rifiuto o cancellazione; nessun invio email o scrittura anagrafica senza il secondo passo.
- Least privilege: i tool scuola/studenti non restituiscono dati personali sensibili; i tool pagamenti restituiscono email, CF e fatturazione solo per il foglio.
- Idempotenza su approve/flag/send/apply.
- Dopo ogni migrazione Prisma eseguire `npx prisma migrate deploy` sul database di PRODUZIONE (in passato mancava la colonna Document.aiReviewState) e fare uno smoke test post-deploy.

Output richiesto: piano di implementazione adattato al repo (Prisma + endpoint MCP esistente) con file da creare/modificare, migrazioni, collegamento al sistema email noreply esistente, mapping dei modelli pagamento/iscritto/scuola sui campi del foglio, test (contratti tool, idempotenza, divieto di invio senza codice, minimizzazione dati, aggregati allineati alle formule) e checklist di deploy. Segnalare i campi il cui sorgente nel codice è incerto, senza inventarli.
