# CONSENTS

| Codice | Categoria | Significato | Causa | Cosa vede l'utente | Recovery | Dove viene generato |
|---|---|---|---|---|---|---|
| CONSENT_REQUIRED_UNCHECKED | CONSENTS | Checkbox required mancanti | Form incompleto | Conferma ogni informativa | Correggi | privacy step |
| CONSENT_VERSION_STALE | CONSENTS | Versione non isCurrent | Testo aggiornato | Rileggi la versione corrente | Riprova | `recordConsent` |
| CONSENT_MEDIA_DECISION_REQUIRED | CONSENTS | Né accept né refuse | Form | Scegli se accettare o no | Correggi | media step |
| CONSENT_MEDIA_REQUIRED | CONSENTS | Refuse su required=true | Edizione | Liberatoria obbligatoria | Correggi | media step |
| CONSENT_VERSION_MISSING | CONSENTS | versionId assente | Pagina stale | Ricarica la pagina | Riprova | media step |
| CONSENT_RATE_LIMITED | CONSENTS | Rate limit | Troppe conferme | Riprova più tardi | Attendi | consent actions |
| CONSENT_BOX_REQUIRED | CONSENTS | Casella obbligatoria o salute | Form incompleto | Spunta le caselle obbligatorie | Correggi | privacy step |
| CONSENT_REVOKE_FORBIDDEN | CONSENTS | Casella non revocabile | Codice obbligatorio | Questa casella non si toglie da qui | Nessuno | `/area/consensi` |
| CONSENT_TOKEN_INVALID | CONSENTS | Token C1/opt-in invalido | Scaduto o malformato | Link non valido o scaduto | Nessuno | conferma pubblica |
| CONSENT_TOKEN_USED | CONSENTS | Token già usato | Double submit | Link già usato | Nessuno | conferma pubblica |
| CONSENT_GUARDIAN_REQUIRED | CONSENTS | Il minore ha tentato un atto riservato al genitore | Sessione minore su privacy/media/marketing | Questo passo lo completa il genitore dal link ricevuto via email | Nessuno | consent actions |
| CONSENT_PLAYER_NOW_ADULT | CONSENTS | Link o azione genitore dopo i 18 anni | Compleanno o token C1/genitore ancora aperto | Il giocatore ha compiuto 18 anni. Questo link non è più utilizzabile | Nessuno | link genitore, C1, admin resend |
| CONSENT_MAJORITY_REVIEW_REQUIRED | CONSENTS | Toggle adulto con revisione 18 anni ancora aperta | `/area/consensi` prima della conferma M1/M2 | Conferma prima i consensi da maggiorenne | Correggi | setOptionalConsentAction |
