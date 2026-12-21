# Modelli di notifica degli incidenti

Testi pronti per le comunicazioni durante un incidente di sicurezza. Chi
gestisce l'installazione li copia, sostituisce i campi tra `{{ }}` e toglie
le righe che non servono. La procedura completa (rilevare, valutare,
contenere, notificare, ripristinare, relazione finale) e le fonti di ogni
termine sono nel runbook [Incident response](../../incident-response.md).

Non è un parere legale. Se il contratto con l'ente fissa termini più brevi,
valgono quelli del contratto.

Regole per tutti i modelli:

- Scrivere solo ciò che serve al destinatario: nessuna chiave, password o
  token, e non più dati personali del necessario.
- Non descrivere una vulnerabilità non ancora corretta oltre quanto serve
  all'ente per proteggersi.
- Indicare sempre data e ora con il fuso orario (per esempio `17/12/2026
  10:42 CET`).
- Annotare ogni invio nel registro degli incidenti: a chi, quando, con quale
  canale e l'eventuale numero di protocollo ricevuto.

Indice: [A. Prima notifica all'ente](#a-prima-notifica-allente-entro-1-ora) ·
[B. Aggiornamento](#b-aggiornamento) ·
[C. Relazione finale](#c-relazione-finale) ·
[D. Segnalazione volontaria al CSIRT Italia](#d-segnalazione-volontaria-al-csirt-italia) ·
[E. Fornitori a monte](#e-fornitori-a-monte) ·
[F. Risposta a chi segnala una vulnerabilità](#f-risposta-a-chi-segnala-una-vulnerabilità)

## A. Prima notifica all'ente (entro 1 ora)

Per i servizi cloud qualificati ACN, la notifica all'Amministrazione va fatta
entro 1 ora dalla registrazione e classificazione dell'evento (Regolamento
cloud ACN, Allegato 3, RS.CO-01.4_O). Inviarla anche se molto non è ancora
noto: si dice che cosa si sa, che cosa no e quando arriva il prossimo
aggiornamento.

```text
Oggetto: Incidente di sicurezza {{codice incidente}} – prima notifica – {{nome del servizio}}

Spett.le {{nome dell'ente}},
alla c.a. di {{referente dell'ente}}

ai sensi di {{articolo del contratto}} Vi comunichiamo un incidente di
sicurezza che riguarda il servizio {{nome del servizio}}.

- Registrato e classificato il: {{data e ora, fuso orario}}
- Rilevato il: {{data e ora, fuso orario}}, tramite {{come è stato rilevato}}
- Gravità: {{critica | alta | media | bassa}}
- Che cosa è successo, per quanto noto ora: {{descrizione breve}}
- Parti del servizio coinvolte: {{chat sul sito | console | canale | integrazione}}
- Dati personali coinvolti: {{no | sì | in verifica}}
  {{categorie di dati e numero approssimativo di persone, se noti}}
- Il servizio ora è: {{attivo | sospeso | degradato}} dalle {{ora}}
- Misure già adottate: {{per esempio: chat sospesa, chiave revocata}}
- Ancora da verificare: {{che cosa non è ancora noto}}

Se l'incidente riguarda dati personali di cui l'Ente è titolare, Vi
forniremo gli elementi necessari per le Vostre valutazioni, compresa
l'eventuale notifica al Garante per la protezione dei dati personali entro
72 ore (art. 33 GDPR). (Solo se l'Ente è soggetto NIS:) Vi ricordiamo il termine di pre-notifica
al CSIRT Italia entro 24 ore (art. 25 D.Lgs. 138/2024). (Solo se l'Ente rientra
nell'art. 1 della legge 90/2024:) Vi ricordiamo la segnalazione all'ACN entro 24 ore
e la notifica completa entro 72 ore.

Il prossimo aggiornamento sarà inviato entro le {{ora}} del {{data}}.

Referente tecnico: {{nome}}, {{e-mail}}, {{telefono}}
Sostituto: {{nome}}, {{e-mail}}, {{telefono}}

Distinti saluti
{{nome e ruolo}} – {{fornitore}}
```

## B. Aggiornamento

```text
Oggetto: Incidente di sicurezza {{codice incidente}} – aggiornamento n. {{numero}} – {{nome del servizio}}

Spett.le {{nome dell'ente}},
alla c.a. di {{referente dell'ente}}

facendo seguito alla nostra comunicazione del {{data e ora}}, Vi
aggiorniamo sull'incidente {{codice incidente}}.

- Novità dall'ultima comunicazione: {{che cosa si è scoperto}}
- Gravità: {{invariata | nuova gravità e motivo}}
- Dati personali coinvolti: {{aggiornamento}}
- Misure adottate: {{elenco con ora}}
- Stato del servizio: {{attivo | sospeso | ripristinato}} dalle {{ora}}
- Che cosa Vi chiediamo: {{nulla | per esempio: avvisare gli utenti, cambiare una chiave sul sito}}

Il prossimo aggiornamento sarà inviato entro le {{ora}} del {{data}}.
(Oppure, alla chiusura: invieremo la relazione finale entro il {{data}}.)

Distinti saluti
{{nome e ruolo}} – {{fornitore}}
```

## C. Relazione finale

```text
Oggetto: Incidente di sicurezza {{codice incidente}} – relazione finale – {{nome del servizio}}

Spett.le {{nome dell'ente}},
alla c.a. di {{referente dell'ente}}

Vi trasmettiamo la relazione finale sull'incidente {{codice incidente}},
chiuso il {{data e ora}}.

1. Sintesi: {{che cosa è successo, in tre frasi}}
2. Cronologia (fuso orario {{fuso}}): primo segnale {{…}}; rilevazione {{…}};
   classificazione {{…}}; notifiche {{…}}; contenimento {{…}};
   ripristino {{…}}; chiusura {{…}}
3. Rilevazione: {{come è stato trovato e come trovarlo prima}}
4. Impatto: {{enti, numero di persone, categorie di dati, durata}}
5. Causa: {{causa tecnica e ciò che l'ha resa possibile}}
6. Contenimento e ripristino: {{che cosa è stato fatto e quando}}
7. Notifiche effettuate: {{a chi, quando, numeri di protocollo}}
8. Azioni correttive: {{azione, responsabile, data}}
9. Evidenze conservate: {{che cosa, dove, fino a quando}}

Restiamo a disposizione per un incontro di approfondimento.

Distinti saluti
{{nome e ruolo}} – {{fornitore}}
```

## D. Segnalazione volontaria al CSIRT Italia

Al livello ordinario del Regolamento cloud la notifica al CSIRT Italia è
volontaria (Allegato 3, RS.RP-01.1_O); chiunque può farla (D.Lgs. 138/2024,
art. 26). Si fa dal [Portale Segnalazioni](https://segnalazioni.acn.gov.it),
non per e-mail: il sito del CSIRT Italia non indica un indirizzo e-mail per
le notifiche di incidente.

- Chi non è soggetto NIS sceglie la sezione **Ulteriori soggetti**: chiede
  nome, cognome, e-mail personale e un codice di sicurezza, poi i dettagli
  dell'incidente.
- I soggetti NIS notificano dal Portale dei Servizi ACN
  ([portale.acn.gov.it](https://portale.acn.gov.it/)), come indica il Portale
  Segnalazioni.
- La segnalazione non è una denuncia: per un reato ci si rivolge alla
  Polizia o all'Autorità giudiziaria.

Testo da preparare prima e incollare nel portale:

```text
Soggetto che segnala: {{fornitore}}, in qualità di fornitore del servizio
cloud {{nome del servizio}}, qualificato ACN con scheda {{codice della scheda, se c'è}}
Referente tecnico: {{nome}}, {{e-mail}}, {{telefono}}; sostituto: {{nome}}

Data e ora di rilevazione: {{data e ora, fuso orario}}
Data e ora di classificazione: {{data e ora, fuso orario}}
Tipo di incidente: {{per esempio: accesso non autorizzato, furto di credenziali,
indisponibilità, esfiltrazione di dati}}
Descrizione: {{che cosa è successo, per quanto noto}}
Sistemi e servizi coinvolti: {{componenti}}
Enti clienti coinvolti: {{numero; i nomi solo se necessario}}
Impatto: {{sul servizio e sui dati}}
Indicatori di compromissione: {{indirizzi IP, domini, hash, se disponibili}}
Misure adottate: {{elenco con ora}}
Supporto richiesto: {{nessuno | che cosa}}
```

## E. Fornitori a monte

Il testo è in inglese, la lingua in cui rispondono questi fornitori. Prima
di usarlo, controllare le condizioni del fornitore in vigore.

**Anthropic**: le Commercial Terms of Service (§D.5) chiedono di avvisare
«promptly» se si ritiene compromesso l'account con cui si usa il servizio, o
se è sotto un attacco di tipo denial of service. Indirizzo: quello delle
comunicazioni indicato nelle stesse condizioni (§M.1).

**AWS**: per una chiave di accesso compromessa, AWS indica di sostituirla e
cancellare la precedente
([documentazione AWS](https://docs.aws.amazon.com/IAM/latest/UserGuide/securing_access-keys.html));
per un aiuto, aprire una richiesta al supporto AWS dalla console.

Per gli altri fornitori (modelli, hosting, posta, archivio delle copie)
vale ciò che dicono le loro condizioni.

```text
Subject: Security notice – {{account or organization id}} – {{short title}}

Hello,

we are writing about the account {{account or organization id}} that
{{supplier}} uses for {{service name}}.

- What happened: {{for example: an API key of this account was exposed in
  a public place}}, at {{time, time zone}}
- When we became aware: {{time, time zone}}
- What we have done: {{for example: revoked the key, replaced it, reviewed
  its usage}}, at {{time, time zone}}
- Unusual activity seen: {{none so far | description}}
- What we ask you: {{for example: confirm the key is no longer valid; tell
  us of any use since it was exposed; help to block the attack}}

Contact for this case: {{name}}, {{e-mail}}, {{phone}}

Regards,
{{name, role}} – {{supplier}}
```

## F. Risposta a chi segnala una vulnerabilità

Risposta di presa in carico. Le regole di divulgazione sono in
[SECURITY.md](../../../SECURITY.md); per una vulnerabilità non ancora
pubblica coordinata dal CSIRT Italia, la politica nazionale prevede una
soluzione temporanea entro 7 giorni e la correzione entro 90 giorni dalla
validazione ([ACN](https://www.acn.gov.it/portale/csirt-italia/cvd)). Se chi
segnala scrive in inglese, rispondere in inglese.

```text
Oggetto: Re: {{oggetto della segnalazione}} – presa in carico {{codice}}

Gentile {{nome}},

grazie per la segnalazione del {{data}}. L'abbiamo registrata con il codice
{{codice}} e la stiamo verificando.

- Entro il {{data}} Le diremo se confermiamo il problema e come intendiamo
  procedere.
- Le invieremo aggiornamenti almeno ogni {{numero}} giorni fino alla correzione.
- Le chiediamo di non divulgare i dettagli finché la correzione non è
  disponibile; concorderemo con Lei la data di pubblicazione e, se lo
  desidera, il ringraziamento pubblico.

Per qualsiasi informazione può rispondere a questo messaggio.

Cordiali saluti
{{nome e ruolo}} – {{fornitore}}
```
