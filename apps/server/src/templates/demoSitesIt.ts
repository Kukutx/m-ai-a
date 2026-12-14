/**
 * The Italian demo gallery: fictional Italian organizations, one per assistant template, with the
 * same depth as the English sites (demoSites.ts). Shown at /demo to browsers in Italian, or with ?lang=it.
 */
import type { DemoSite } from "./demoSites.js";

export const DEMO_SITES_IT: DemoSite[] = [
  {
    template: "customer-support",
    brand: "Nimbo Cloud",
    kind: "Centro assistenza SaaS",
    nav: ["Prodotto", "Prezzi", "Centro assistenza"],
    headline: "Condivisione di file per i team",
    lead: "Archivia, condividi e sincronizza i file del tuo team, con un piano per ogni dimensione.",
    accent: "#2563eb",
    docs: [
      {
        slug: "piani-fatturazione",
        title: "Piani e fatturazione",
        content: `# Piani e fatturazione

## Piani
Nimbo Cloud ha tre piani: Free (5 GB, fino a 3 utenti), Team (1 TB, il piano Team costa 9 euro per utente al mese) e Business (spazio illimitato, 18 euro per utente al mese, include il single sign-on).

## Cambiare piano
I proprietari dell'account cambiano piano da Impostazioni > Fatturazione > Cambia piano. Il passaggio a un piano superiore vale subito ed è addebitato in proporzione. Il passaggio a un piano inferiore vale dalla data di fatturazione successiva.

## Fatture
Le fatture arrivano per e-mail al referente per la fatturazione e si scaricano da Impostazioni > Fatturazione > Fatture.

## Rimborsi
Il rimborso di un piano annuale si può chiedere entro 14 giorni dall'acquisto. I piani mensili non sono rimborsati, ma si possono disdire in qualsiasi momento.`,
      },
      {
        slug: "account-accesso",
        title: "Account e accesso",
        content: `# Account e accesso

## Password dimenticata
Nella pagina di accesso scegli "Password dimenticata" e inserisci la tua e-mail. Il link per reimpostare la password vale 1 ora.

## Verifica in due passaggi
Si attiva da Profilo > Sicurezza, con un'app di autenticazione o una chiave di sicurezza. Conserva i codici di recupero in un posto sicuro.

## Account bloccato
Dopo 10 tentativi di accesso falliti l'account resta bloccato per 30 minuti. Se poi non riesci ancora ad accedere, contatta l'assistenza.

## Single sign-on
Il single sign-on (SAML e OpenID Connect) è disponibile con il piano Business.`,
      },
      {
        slug: "problemi-sincronizzazione",
        title: "Risolvere i problemi di sincronizzazione",
        content: `# Risolvere i problemi di sincronizzazione

## Stato del servizio
I disservizi in corso sono elencati su stato.nimbocloud.example.

## File che non si sincronizzano
Controlla che l'app desktop sia aggiornata e che tu abbia effettuato l'accesso. Non si sincronizzano i file più grandi di 50 GB né i nomi di file con i caratteri < > : " | ? *.

## Sospendere e riprendere
Sospendere e riprendere la sincronizzazione dal menu dell'app risolve la maggior parte dei problemi temporanei.`,
      },
    ],
    evals: [
      { question: "Quanto costa il piano Team?", mustInclude: ["9"] },
      { question: "Entro quanti giorni posso chiedere il rimborso di un piano annuale?", mustInclude: ["14"] },
      { question: "Quale piano include il single sign-on?", mustInclude: ["Business"] },
    ],
  },
  {
    template: "online-store",
    brand: "Ulivo & Lino",
    kind: "Negozio online",
    nav: ["Novità", "Casa", "Cucina", "Saldi"],
    headline: "Oggetti per una casa più serena",
    lead: "Ceramiche, lino e utensili da cucina, fatti per durare.",
    accent: "#0f766e",
    docs: [
      {
        slug: "spedizioni",
        title: "Spedizioni e consegna",
        content: `# Spedizioni e consegna

## Quanto tempo ci vuole per la consegna?
Gli ordini fatti entro le 14 di un giorno lavorativo partono dal magazzino lo stesso giorno. La consegna richiede da 2 a 4 giorni lavorativi in Italia e nell'UE e da 5 a 8 giorni lavorativi nel resto del mondo.

## Costi
La spedizione è gratuita per ordini sopra i 50 euro in Italia e nell'UE. Altrimenti la spedizione costa 4,90 euro in Italia e nell'UE e 14,90 euro fuori dall'UE.

## Tracciamento
Quando il pacco lascia il magazzino ricevi per e-mail il link per seguire la spedizione.`,
      },
      {
        slug: "resi",
        title: "Resi e rimborsi",
        content: `# Resi e rimborsi

## Tempi per il reso
Puoi restituire un articolo entro 30 giorni dalla consegna, non usato e nella confezione originale. Anche gli articoli in saldo si possono restituire.

## Come fare un reso
Avvia il reso dal tuo account in Ordini > Restituisci articoli, stampa l'etichetta di reso gratuita e consegna il pacco in un qualsiasi punto di ritiro convenzionato.

## Rimborsi
Il rimborso arriva sul metodo di pagamento usato per l'ordine entro 5 giorni lavorativi da quando riceviamo il pacco.`,
      },
      {
        slug: "pagamenti-ordini",
        title: "Pagamenti e ordini",
        content: `# Pagamenti e ordini

## Metodi di pagamento
Accettiamo carte di credito e di debito, PayPal, Satispay, Apple Pay e Google Pay.

## Modificare o annullare un ordine
Puoi modificare o annullare un ordine entro 1 ora dall'acquisto, dall'e-mail di conferma. Dopo, l'ordine è già in preparazione.

## Buoni regalo
I buoni regalo valgono 2 anni e si possono usare per qualsiasi prodotto.`,
      },
    ],
    evals: [
      { question: "Quanto tempo ci vuole per la consegna?", mustInclude: ["2 a 4 giorni"] },
      { question: "La spedizione è gratuita?", mustInclude: ["50"] },
      { question: "Entro quanti giorni posso restituire un articolo?", mustInclude: ["30"] },
      { question: "Posso pagare con PayPal?", mustInclude: ["PayPal"] },
    ],
  },
  {
    template: "developer-docs",
    brand: "Staffetta API",
    kind: "Documentazione per sviluppatori",
    nav: ["Documentazione", "Riferimento API", "Novità", "Stato"],
    headline: "API di messaggistica per sviluppatori",
    lead: "Invia e-mail, SMS e notifiche push con un'unica API.",
    accent: "#7c3aed",
    docs: [
      {
        slug: "autenticazione",
        title: "Autenticazione",
        content: `# Autenticazione

## Chiavi API
Le chiavi API si creano nella dashboard in Sviluppatori > Chiavi API. Le chiavi che iniziano con sk_test_ funzionano solo in modalità di prova; quelle che iniziano con sk_live_ inviano messaggi reali.

## Come autentico le richieste all'API?
Per autenticare una richiesta, invia la chiave nell'intestazione Authorization: \`Authorization: Bearer sk_live_...\`. Le richieste senza una chiave valida ricevono l'errore 401 unauthorized.

## Sostituire le chiavi
Crea una nuova chiave, mettila in produzione, poi revoca quella vecchia. Una chiave revocata smette di funzionare entro 60 secondi.`,
      },
      {
        slug: "limiti-richieste",
        title: "Limiti di richieste",
        content: `# Limiti di richieste

## Limiti
Ogni account può fare 100 richieste al secondo in modalità reale e 25 richieste al secondo in modalità di prova.

## Superare il limite
Quando superi il limite di richieste, l'API risponde con lo stato 429 e l'intestazione Retry-After, che indica quanti secondi aspettare. Riprova con un'attesa esponenziale.

## Invii massivi
Usa POST /v1/batches per inviare fino a 1000 messaggi in una sola richiesta; un batch conta come una richiesta.`,
      },
      {
        slug: "webhook",
        title: "Webhook",
        content: `# Webhook

## Eventi
Staffetta invia al tuo endpoint eventi come message.delivered, message.bounced e message.opened, come richieste POST in JSON.

## Verificare la firma
Ogni richiesta ha l'intestazione X-Staffetta-Signature, che porta la firma del webhook: un HMAC SHA-256 del corpo grezzo della richiesta, calcolato con il segreto del webhook. Calcola lo stesso HMAC e confrontalo in tempo costante prima di fidarti dell'evento.

## Nuovi tentativi
Se il tuo endpoint non risponde con uno stato 2xx entro 10 secondi, Staffetta riprova con attese crescenti per un massimo di 24 ore.`,
      },
    ],
    evals: [
      { question: "Come autentico le richieste all'API?", mustInclude: ["Authorization"] },
      { question: "Cosa succede se supero il limite di richieste?", mustInclude: ["429"] },
      { question: "Quale intestazione porta la firma del webhook?", mustInclude: ["X-Staffetta-Signature"] },
    ],
  },
  {
    template: "it-helpdesk",
    brand: "Intranet Cometa Lab",
    kind: "Helpdesk IT interno",
    nav: ["Home", "Persone", "IT", "Servizi generali"],
    headline: "Assistenza IT per chi lavora in Cometa Lab",
    lead: "Account, dispositivi, software e accesso da remoto.",
    accent: "#0369a1",
    docs: [
      {
        slug: "password",
        title: "Password e account",
        content: `# Password e account

## Reimpostare la password
Per reimpostare la password vai su id.cometalab.example e scegli "Reimposta password". Ti serve il telefono con l'app di autenticazione.

## Regole per le password
Le password devono avere almeno 14 caratteri. Il personale IT non chiede mai la tua password, né per e-mail né per telefono.

## Blocco dell'account
Dopo 5 tentativi errati l'account resta bloccato per 15 minuti.`,
      },
      {
        slug: "vpn",
        title: "VPN e accesso da remoto",
        content: `# VPN e accesso da remoto

## Collegarsi alla VPN
Per la VPN si usa l'app VarcoVPN: installala dal Centro software, accedi con l'account di lavoro e approva la richiesta nell'app di autenticazione.

## Se la VPN non si collega
Controlla la connessione a internet, riavvia VarcoVPN e verifica che l'orologio del portatile sia corretto. Se non funziona ancora, apri un ticket su help.cometalab.example.`,
      },
      {
        slug: "software-dispositivi",
        title: "Software e dispositivi",
        content: `# Software e dispositivi

## Installare software
Il software approvato è disponibile nel Centro software. Per tutto il resto fai una richiesta su help.cometalab.example in Richieste > Software; l'approvazione richiede fino a 3 giorni lavorativi.

## Portatile nuovo o guasto
Segnala i guasti su help.cometalab.example. Un portatile sostitutivo di solito è pronto in 2 giorni lavorativi.`,
      },
    ],
    evals: [
      { question: "Come reimposto la password?", mustInclude: ["id.cometalab.example"] },
      { question: "Quale app uso per la VPN?", mustInclude: ["VarcoVPN"] },
      { question: "Per quanto resta bloccato l'account dopo tentativi errati?", mustInclude: ["15"] },
    ],
  },
  {
    template: "hr-policies",
    brand: "Campolieto Persone",
    kind: "Portale delle risorse umane",
    nav: ["Regolamenti", "Benefit", "Buste paga", "Contatti"],
    headline: "Tutto sul lavoro in Campolieto",
    lead: "Ferie, note spese, lavoro da remoto e benefit in un unico posto.",
    accent: "#b45309",
    docs: [
      {
        slug: "ferie",
        title: "Ferie",
        content: `# Ferie

## Giorni di ferie
Chi lavora a tempo pieno ha 26 giorni di ferie retribuite per anno solare. Chi lavora a tempo parziale ha gli stessi giorni di ferie in proporzione.

## Chiedere le ferie
Le ferie si chiedono nel portale HR almeno 2 settimane prima. Le approva il tuo responsabile.

## Ferie non godute
Fino a 5 giorni di ferie non godute passano all'anno successivo e vanno usati entro il 31 marzo.`,
      },
      {
        slug: "note-spese",
        title: "Note spese",
        content: `# Note spese

## Presentare le note spese
Le note spese si presentano nel portale HR entro 30 giorni dalla spesa, con la foto di ogni scontrino o ricevuta.

## Trasferte
Prenota il treno in seconda classe e i voli in classe economica. Gli hotel fino a 150 euro a notte sono approvati automaticamente.

## Rimborso
Le note spese approvate sono rimborsate con lo stipendio successivo.`,
      },
      {
        slug: "lavoro-da-remoto",
        title: "Lavoro da remoto",
        content: `# Lavoro da remoto

## Quanti giorni
Si può lavorare da remoto fino a 3 giorni a settimana, d'accordo con il proprio responsabile.

## Attrezzatura
Ogni dipendente può chiedere una volta un contributo di 300 euro per la postazione a casa.

## Lavorare dall'estero
Lavorare da un altro paese richiede l'approvazione dell'ufficio del personale in anticipo ed è limitato a 20 giorni all'anno.`,
      },
    ],
    evals: [
      { question: "Quanti giorni di ferie ha chi lavora a tempo pieno?", mustInclude: ["26"] },
      { question: "Quanti giorni a settimana posso lavorare da remoto?", mustInclude: ["3"] },
      { question: "Entro quando devo presentare le note spese?", mustInclude: ["30"] },
    ],
  },
  {
    template: "public-services",
    brand: "Comune di Valfiorita",
    kind: "Servizi pubblici",
    nav: ["Servizi", "Rifiuti", "Eventi", "Contatti"],
    headline: "Servizi per chi vive a Valfiorita",
    lead: "Trova servizi, requisiti, scadenze e orari degli uffici comunali.",
    accent: "#15803d",
    docs: [
      {
        slug: "carta-identita",
        title: "Carta d'identità elettronica",
        content: `# Carta d'identità elettronica

## Rinnovare la carta d'identità
Per rinnovare la carta d'identità elettronica (CIE) prenota un appuntamento all'Anagrafe su agenda.valfiorita.example. Porta la carta scaduta (o la denuncia di smarrimento) e una fototessera recente. Il costo è di 22,21 euro, da pagare allo sportello con carta o bancomat.

## Quando è pronta
La nuova carta arriva per posta all'indirizzo di residenza entro 6 giorni lavorativi.

## Chi può farla
La carta d'identità si fa nel Comune di residenza. Chi risiede all'estero ed è iscritto all'AIRE si rivolge al consolato.`,
      },
      {
        slug: "anagrafe",
        title: "Anagrafe e appuntamenti",
        content: `# Anagrafe e appuntamenti

## Prenotare un appuntamento
Gli appuntamenti all'Anagrafe si prenotano su agenda.valfiorita.example o al numero 0123 456789, dal lunedì al venerdì dalle 9 alle 12. Lo sportello riceve solo su appuntamento.

## Orari dello sportello
L'Anagrafe, in Piazza Grande 1, è aperta il lunedì, il mercoledì e il venerdì dalle 8:30 alle 12:30 e il giovedì anche dalle 15 alle 17.

## Certificati
I certificati anagrafici (residenza, stato di famiglia, nascita) si scaricano gratis dai servizi online, senza andare allo sportello.`,
      },
      {
        slug: "servizi-online",
        title: "Servizi online con SPID e CIE",
        content: `# Servizi online con SPID e CIE

## Come accedere
Ai servizi online su servizi.valfiorita.example si accede con SPID, con la carta d'identità elettronica (CIE) e l'app CieID, oppure con la CNS.

## Cosa si può fare
Online si scaricano i certificati anagrafici, si chiede il permesso di sosta per residenti, si iscrivono i figli alla mensa scolastica e si controllano i pagamenti della TARI.

## Permesso di sosta per residenti
Il permesso di sosta per residenti costa 60 euro all'anno e vale dal giorno del pagamento. Lo chiede chi ha l'auto intestata a un indirizzo in una zona di sosta a pagamento.`,
      },
      {
        slug: "rifiuti-tari",
        title: "Rifiuti e TARI",
        content: `# Rifiuti e TARI

## Calendario della raccolta
La carta viene raccolta il lunedì, plastica e metalli il mercoledì, l'indifferenziato il venerdì. Esponi i contenitori entro le 7 del mattino.

## Ingombranti
Il ritiro degli ingombranti (mobili, elettrodomestici) è gratuito: si prenota online, fino a 4 pezzi al mese.

## Pagare la TARI
L'avviso della TARI arriva a casa con i moduli PagoPA. La TARI si paga in due rate, entro il 16 luglio e il 2 dicembre, online con PagoPA, dall'app IO, in banca, alle poste o in tabaccheria.`,
      },
      {
        slug: "segnalazioni",
        title: "Segnalazioni",
        content: `# Segnalazioni

## Come fare una segnalazione
Buche, lampioni spenti, rifiuti abbandonati e altri problemi si segnalano su segnala.valfiorita.example, con una foto e la posizione. Ogni segnalazione riceve un numero di pratica per seguirne lo stato.

## Tempi
L'ufficio competente risponde entro 30 giorni.

## Urgenze
Per pericoli immediati non usare le segnalazioni: chiama la Polizia Locale allo 0123 456700 o il 112.`,
      },
      {
        slug: "eventi",
        title: "Eventi e manifestazioni",
        content: `# Eventi e manifestazioni

## Ogni fine settimana
Il sabato mattina c'è il mercato in Piazza Grande, dalle 8 alle 13. Il sabato alle 10:30 la Biblioteca comunale propone letture per bambini, gratis e senza prenotazione.

## Ogni mese
La prima domenica del mese c'è il mercatino dell'antiquariato sotto i portici di Via Roma.

## Calendario completo
Il calendario di tutti gli eventi è su valfiorita.example/eventi.`,
      },
    ],
    evals: [
      { question: "Cosa serve per rinnovare la carta d'identità?", mustInclude: ["fototessera"] },
      { question: "Quando viene raccolta la carta?", mustInclude: ["lunedì"] },
      { question: "Quanto costa il permesso di sosta per residenti?", mustInclude: ["60"] },
      { question: "Entro quando si paga la TARI?", mustInclude: ["16 luglio"] },
    ],
  },
  {
    template: "education",
    brand: "Ateneo di Lagoverde",
    kind: "Servizi agli studenti",
    nav: ["Studiare", "Iscrizioni", "Campus", "Biblioteca"],
    headline: "Studiare a Lagoverde",
    lead: "Informazioni per studenti e futuri studenti.",
    accent: "#be123c",
    docs: [
      {
        slug: "iscrizioni",
        title: "Iscrizioni e tasse",
        content: `# Iscrizioni e tasse

## Scadenze
L'iscrizione al semestre autunnale è aperta dal 1° luglio al 15 settembre. L'iscrizione in ritardo, fino al 30 settembre, costa 50 euro in più.

## Tasse
La tassa di iscrizione è di 1.200 euro all'anno, da pagare in due rate.`,
      },
      {
        slug: "esami",
        title: "Esami",
        content: `# Esami

## Iscriversi a un esame
Ci si iscrive a ogni esame nel portale dello studente almeno 14 giorni prima della data dell'esame.

## Ripetere un esame
Ogni esame si può sostenere fino a 3 volte. Ritirarsi almeno 3 giorni prima dell'esame non conta come tentativo.`,
      },
      {
        slug: "biblioteca",
        title: "Biblioteca",
        content: `# Biblioteca

## Orari
La biblioteca è aperta dal lunedì al venerdì dalle 8 alle 22 e il sabato dalle 9 alle 18.

## Prestito
Gli studenti possono prendere in prestito fino a 10 libri per 3 settimane e rinnovare il prestito due volte online.`,
      },
    ],
    evals: [
      { question: "Quando scade l'iscrizione al semestre autunnale?", mustInclude: ["15 settembre"] },
      { question: "Quante volte posso sostenere un esame?", mustInclude: ["3"] },
      { question: "Per quanto tempo posso prendere in prestito un libro della biblioteca?", mustInclude: ["3 settimane"] },
    ],
  },
];
