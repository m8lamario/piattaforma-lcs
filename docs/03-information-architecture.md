# 03 — Information Architecture

## 1. Aree

| Area | Audience | Prefisso | Auth |
|---|---|---|---|
| Pubblica | non autenticati | `/` `/accedi` `/invito` `/invito/[token]` `/invito-staff/[token]` `/richiedi-accesso` `/attiva-account/[token]` `/recupera-password` `/privacy` | no |
| Giocatore | Player | `/area` | sì |
| Rappresentante | Team Representative | `/area` (console) e `/squadra` | sì + ruolo |
| Organizzazione | Org Admin / Super Admin | `/admin` | sì + ruolo |
| Media partner | Media Partner | `/media` | sì + ruolo + org attiva |
| Supervisore di lega | League Supervisor | `/lega` | sì + ruolo + assegnazione attiva |

Un utente può avere più ruoli (es. rappresentante che è anche giocatore). La navigazione mostra solo le aree per cui è autorizzato.

## 2. Sitemap v1 (prodotto)

```
/                              landing minima (non vetrina coppa)
/accedi
/recupera-password
/recupera-password/[token]
/invito                        incolla link/codice invito giocatore
/invito/[token]                redeem invito giocatore
/invito-staff/[token]          redeem invito rappresentante (squadra già creata)
/richiedi-accesso              landing e richiesta pubblica di accesso/candidatura per scuole e rappresentanti
/richiedi-accesso/inviata      conferma invio richiesta (nessun dato in URL)
/scuole                        alias pubblico con redirect a /richiedi-accesso
/attiva-account/[token]        il rappresentante imposta la password dopo l’approvazione
/privacy                       informative versionate (moduli LCS adattati; restano [INSERIRE …] organizzativi)
/liberatorie                   liberatoria foto/video (stesso testo del passo wizard)

/area                          giocatore: checklist; rappresentante: console operativa
/area/registrazione            wizard
/area/registrazione/[step]
/area/dati                     redirige al passo dati
/area/squadra                  compagni (solo giocatore): nome, maglia, ruolo
/area/comunicazioni
/area/consensi                 solo se l’utente ha un’iscrizione da giocatore
/area/consensi/export
/area/account
/area/pagamento/esito
/conferma-genitore/[token]
/conferma-marketing/[token]

/squadra                       rosa (filtro `?stato=`), pagamento TEAM/BOTH, card quote residue PLAYER/BOTH
/squadra/pagamenti             pagamento cumulativo Stripe del referente (PLAYER/BOTH)
/squadra/conferma              conferma rosa (rappresentante, `team:update_roster`)
/squadra/inviti                link stabile di iscrizione
/squadra/scuola                dati scuola, referente, squadre/competizioni

/admin                         hub organizzazione
/admin/richieste               coda richieste di accesso scuole
/admin/richieste/[id]
/admin/registrazioni
/admin/giocatori/[id]
/admin/documenti               coda certificati; «Inizia la revisione» apre il primo
/admin/documenti/[id]          certificato, dati e decisione nella stessa pagina; dopo il salvataggio si apre il successivo ancora in coda
/admin/squadre
/admin/squadre/[id]            stato conferma rosa, riepilogo taglie, riapertura Super Admin, reinserimento di chi è stato tolto dalla rosa
/admin/edizioni
/admin/edizioni/[id]
/admin/edizioni/[id]/export     CSV scuole/squadre dell’edizione (`admin:manage`)
/admin/edizioni/[id]/quote      quote predefinite e per squadra (`fee:manage`, solo Super Admin)
/admin/informative             versioni correnti; avviso a chi ha una versione superata (azione confermata)
/admin/comunicazioni           storico invii, filtri, retry
/admin/comunicazioni/nuova     invio manuale a un User esistente
/admin/comunicazioni/template  lettura staff; modifica Super Admin
/admin/comunicazioni/[id]      dettaglio, eventi, corpo redatto
/admin/pagamenti
/admin/pagamenti/bonifico    bonifico di squadra (`payment:record_transfer`, solo Super Admin)
/admin/pagamenti/bonifico/[id] dettaglio: persone associate, residuo, aggiunte successive
/admin/utenti                  Super Admin: chiusura / anonimizzazione account
/admin/utenti/[id]
/admin/audit
/admin/media-partner
/admin/media-partner/[id]
/admin/supervisori             account supervisore di lega (`league:manage`)

/media                         verifica liberatorie (media partner)
/attiva-media/[token]          password del media partner

/lega                          panoramica edizione del supervisore
/lega/scuole                   consultazione
/lega/scuole/[schoolId]
/lega/giocatori                consultazione: elenco giocatori e, a parte, elenco staff
/lega/giocatori/[registrationId] scheda giocatore o staff (senza file)
/lega/richieste                richieste di accesso della propria edizione
/lega/richieste/[id]           approva, rifiuta, reinvia attivazione
/lega/export/giocatori
/lega/export/riepilogo
/lega/export/rose                 Excel rose: un foglio per scuola (query `schoolId` opzionale)
/attiva-supervisore/[token]    password del supervisore di lega
```

M0: `/`, `/accedi`, layout token, shell autenticata.
M1: `/squadra` (inviti rappresentante), `/invito`, `/invito/[token]` (redeem/account), `/area` con stato account collegato alla squadra.
M2: `/area` dashboard checklist; `/area/registrazione` e `/area/registrazione/[step]` (dati, tutore, placeholder passi successivi, riepilogo). `/area/dati` redirige al passo dati.
M3: `/area/registrazione/certificato`; `/admin/documenti` e `/admin/documenti/[id]` (revisione continua); `/api/documents/file`.
M4: `/area/registrazione/privacy` e `/liberatorie`; `/liberatorie` pubblica.
M5: `/area/registrazione/pagamento`; `/area/pagamento/esito`; `/api/webhooks/payments`.
M6: `/squadra` rosa PII minima; `/area/comunicazioni`.
M8: `/admin` hub e CRUD; `/invito-staff/[token]`.
M9: `/squadra/inviti`; selettore squadra.
M10: `/area/account`, `/area/squadra`, `/recupera-password`.
Gestione invii: `/admin/comunicazioni`; webhook `/api/webhooks/resend` (fuori da `/admin`: autenticazione = firma).
`POST /api/webhooks/resend` è pubblico: autentica la firma, non la sessione.

Job cron (Bearer `CRON_SECRET` / `JOB_SECRET`, fail-closed se assente): `/api/jobs/medical-retention` 04:00 UTC, `/api/jobs/medical-deadline` 05:00 UTC, `/api/jobs/majority-notice` 06:00 UTC (notifica al giocatore al 18° compleanno civile Europe/Rome; idempotente su `Notification`), `/api/jobs/ecosystem-retry` ogni ora (no-op se `LCS_ECOSYSTEM_RETRY_ENABLED` spento). `/api/jobs/lcs-pass-sync` non è schedulato dal 01/01/2027 (sospensione costi Neon; riattivazione in `vercel.json`, vedi [`lcs-ecosystem.md`](lcs-ecosystem.md#retry)).

## 3. Navigazione giocatore

Priorità visiva:

1. Stato iscrizione + CTA “cosa fare ora” (assente se in regola / ritirato)
2. Checklist (ogni voce apre il passo; progresso N/M completati)
3. Percorso registrazione
4. Squadra (compagni)
5. Comunicazioni (con badge non lette)
6. Consensi (revoca, export)
7. Account
8. Ritiro iscrizione (fondo del menu laterale, secondario)

Le liberatorie foto/video **non** sono un link minore in footer. Hanno uno step nel percorso e una voce in consensi.

## 4. Navigazione rappresentante

Menu principale:

1. **Panoramica** (`/area`) — prossimo passo, cose da fare della squadra, riepilogo rosa, link di iscrizione, eventuale iscrizione personale
2. **Rosa** (`/squadra`) — giocatori e staff, allenatore, quota squadra. Lo stato iscrizioni non è una pagina a parte: sono le schede filtro della rosa (`/squadra?stato=open|ok|invited|inProgress|attention|withdrawn`; le cause usano lo stesso parametro: `unverified`, `guardian`, `unpaid`, `medical`, `jersey`). Conferma della rosa da `/squadra/conferma` (ingresso anche dalla panoramica).
3. **Inviti** (`/squadra/inviti`) — link di squadra (azione principale), invito per email o CSV, inviti inviati. Con rosa confermata il link resta per lo staff tecnico; non si invitano altri giocatori.
4. **Comunicazioni** — archivio; le non lette compaiono anche in panoramica
5. **Scuola** (`/squadra/scuola`) — istituto, referente, squadre/competizioni accessibili
6. **Account**

Su mobile le prime cinque voci stanno nella barra in basso, le altre nel foglio “Menu”. Rosa e Inviti sono voci di primo livello: non c’è più una sotto-navigazione della squadra.

`Consensi` compare solo se il rappresentante ha un’iscrizione da giocatore. `Compagni` non è nel menu del rappresentante: maglia, taglia e ruolo si assegnano nella rosa, unica fonte di verità (stato iscrizione, certificato, pubblicabilità). Il giocatore senza ruolo rappresentante continua a vedere i compagni in `/area/squadra` senza stato medico.

Nessuna voce “apri certificato”. Pagamento squadra se `paymentMode` TEAM/BOTH resta sulla rosa.

## 5. Contenuti pubblici privacy

Pagine pubbliche con il contenuto della **versione corrente** del file in `content/legal/`. I campi `[INSERIRE …]` organizzativi restano visibili. Il footer punta a Privacy; le accettazioni avvengono nel percorso autenticato con snapshot della versione.

## 6. Dati in pagina squadra (giocatore)

Visibili: nome squadra, logo, competizione, edizione, nome referente (se previsto), elenco compagni con **nome e cognome** e, se inseriti, taglia, ruolo e numero maglia. Il referente iscritto come giocatore compare tra i compagni.

Non visibili: email, telefono, CF, età esatta, documenti, **stato certificato**, pagamenti altrui, consensi altrui. Lo stato medico resta sulla rosa del rappresentante (`/squadra`). Lo staff tecnico non ha taglia né numero.
