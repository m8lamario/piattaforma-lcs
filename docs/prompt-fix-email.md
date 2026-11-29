# Correzioni al sistema email MCP (prepare_email / send_email)

Contesto: l'assistente AI usa i tool MCP `prepare_email` e `send_email` per inviare email dal noreply della piattaforma, sempre dopo la conferma dell'admin. Durante i test sono emersi questi problemi. Correggili senza cambiare il flusso a due passaggi (bozza + confirmation_code, idempotente, scadenza 24h) e senza aggiungere un invio senza conferma.

## 1. Segnaposto nel corpo personalizzato
Oggi il `corpo` personalizzato viene inviato così com'è: `{nome}`, `{{nome}}` ecc. non vengono sostituiti.
- Supporta i segnaposto `{{nome}}`, `{{cognome}}`, `{{scuola}}`, `{{link_area}}` in `oggetto` e `corpo`, sostituiti per ogni destinatario al momento dell'invio.
- Se il dato manca, usa un default sensato (es. `{{nome}}` -> stringa vuota, togliendo lo spazio in più prima della virgola: "Ciao," invece di "Ciao ,").
- L'anteprima di `prepare_email` deve mostrare il testo già sostituito per il primo destinatario.
- Escapa i valori in HTML.

## 2. Template `liberatorie_aggiornate` (e gli altri template)
Oggi il template antepone sempre "Ciao {nome}, Le liberatorie sono state aggiornate. Altri aggiornamenti arriveranno in area personale." e poi aggiunge il `corpo`: la frase si ripete e il testo personalizzato non lo sostituisce.
- Regola per tutti i template: se viene passato `corpo`, il corpo del template viene sostituito interamente (resta solo layout, firma e link all'area). Se `corpo` non c'è, usa il testo di default del template.
- Aggiorna il testo di default di `liberatorie_aggiornate` così:
  "Ciao {{nome}}, ti informiamo che le liberatorie della Lega Calcio Studenti sono state modificate. Puoi rivedere i consensi che hai dato e, se vuoi, modificarli in qualsiasi momento dall'apposita sezione della tua area personale. Nei prossimi giorni ti invieremo altri aggiornamenti. Lo staff LCS"
- Il link in fondo deve puntare direttamente alla sezione dei consensi/liberatorie dell'area personale (non solo a /area), se esiste una route dedicata.

## 3. Limite di 200 destinatari
Per una comunicazione a tutti gli iscritti (circa 940) oggi servono molte bozze.
- Aggiungi `destinatari.tipo = "all_players"` (con `edizione` opzionale) e `filtro` senza `tipo_mancanza` per il tipo `segment` (es. tutti gli iscritti di una scuola).
- Alza il limite per bozza (es. 2000) mantenendo l'invio a lotti lato server (coda, rate limit del provider, retry), oppure lascia 200 per bozza ma permetti una bozza "campagna" con un solo confirmation_code che il server spezza in lotti.
- `prepare_email` deve restituire il numero totale di destinatari e un campione (non per forza tutta la lista).
- `send_email` resta idempotente: un secondo invio con lo stesso draft non rimanda a nessuno; per le campagne registra lo stato per destinatario (inviato/fallito) e restituisci un riepilogo.

## 4. `school_referent`
`prepare_email` con `tipo: "school_referent"` senza `ids` restituisce NO_RECIPIENTS anche se le scuole hanno un referente. Senza `ids` (o con `filtro.school_id`) deve selezionare i referenti di tutte le scuole dell'edizione attiva (o di quella scuola).

## 5. Id dei destinatari
In `destinatari.ids` con `tipo: "player"` oggi funziona il `player_id` ma l'anteprima restituisce lo `user_id`. Documenta nella descrizione del tool quale id accetta e accetta entrambi (player_id e user_id) senza duplicare la stessa persona.

## 6. Utility
- Tool in lettura `find_player({ query })` per cercare un iscritto per email o nome (restituisce player_id, user_id, nome, scuola; email mascherata). Serve per gli invii di prova senza scorrere tutti i pagamenti.
- Opzione `test_recipient_player_id` in `prepare_email`: crea una bozza identica ma indirizzata solo a quell'utente, per l'invio di prova.

## Vincoli
- Nessun invio senza confirmation_code valido. Audit su ogni bozza, annullamento e invio, visibile nella sezione "Assistente AI" della dashboard superadmin.
- Dopo eventuali migrazioni Prisma ricordati `npx prisma migrate deploy` in produzione.
- Aggiungi test: sostituzione segnaposto, corpo che sostituisce il template, campagna > 200 destinatari, idempotenza, school_referent senza ids.
