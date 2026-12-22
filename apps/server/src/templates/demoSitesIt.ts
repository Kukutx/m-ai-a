/**
 * The Italian demo gallery: fictional Italian organizations, one per assistant template, with the
 * same depth as the English sites (demoSites.ts). Shown at /demo to browsers in Italian, or with ?lang=it.
 * Names, addresses (.example) and facts are invented; the only real names are public services every
 * Italian site cites (SPID, CIE, pagoPA, app IO, 112). Each suggested question is also an evaluation question,
 * so the tests prove its answer is in the site's own knowledge.
 */
import type { DemoSite } from "./demoSites.js";

export const DEMO_SITES_IT: DemoSite[] = [
  {
    template: "customer-support",
    brand: "Nembo Cloud",
    kind: "Centro assistenza SaaS",
    nav: ["Prodotto", "Prezzi", "Centro assistenza"],
    headline: "Condivisione di file per i team",
    lead: "Archivia, condividi e sincronizza i file del tuo team, con piani per team piccoli e grandi.",
    accent: "#2563eb",
    docs: [
      {
        slug: "piani-fatturazione",
        title: "Piani e fatturazione",
        content: `# Piani e fatturazione

## Piani
Nembo Cloud offre tre piani: Free, Team e Business. Free è gratuito: 5 GB per un massimo di 3 utenti. Team costa 9 euro al mese per utente e include 1 TB. Business costa 18 euro al mese per utente, con spazio illimitato e single sign-on.

## Cambiare piano
Il proprietario dell'account cambia piano da Impostazioni > Fatturazione > Cambia piano. Il passaggio a un piano superiore è immediato, con addebito proporzionale ai giorni restanti. Il passaggio a un piano inferiore ha effetto dalla data di fatturazione successiva.

## Fatture
Le fatture vengono inviate per e-mail al referente amministrativo e si scaricano da Impostazioni > Fatturazione > Fatture.

## Rimborsi
Il rimborso di un piano annuale si può chiedere entro 14 giorni dall'acquisto. I piani mensili non sono rimborsabili, ma si possono disdire in qualsiasi momento.`,
      },
      {
        slug: "account-accesso",
        title: "Account e accesso",
        content: `# Account e accesso

## Password dimenticata
Nella pagina di accesso scegli "Password dimenticata" e inserisci il tuo indirizzo e-mail. Il link per reimpostare la password è valido per un'ora.

## Verifica in due passaggi
Si attiva da Profilo > Sicurezza, con un'app di autenticazione o una chiave di sicurezza. Conserva i codici di recupero in un luogo sicuro.

## Account bloccato
Dopo 10 tentativi di accesso non riusciti, l'account viene bloccato per 30 minuti. Se trascorso questo tempo non riesci ancora ad accedere, contatta l'assistenza.

## Single sign-on
Il single sign-on (SAML e OpenID Connect) è incluso nel piano Business.`,
      },
      {
        slug: "problemi-sincronizzazione",
        title: "Risolvere i problemi di sincronizzazione",
        content: `# Risolvere i problemi di sincronizzazione

## Stato del servizio
Gli eventuali disservizi in corso sono riportati su stato.nembocloud.example.

## File che non si sincronizzano
Verifica che l'app desktop sia aggiornata e di aver effettuato l'accesso. Non vengono sincronizzati i file più grandi di 50 GB né quelli con i caratteri < > : " | ? * nel nome.

## Mettere in pausa la sincronizzazione
Mettere in pausa e riprendere la sincronizzazione dal menu dell'app risolve la maggior parte dei problemi temporanei.`,
      },
    ],
    suggestions: ["Quanto costa il piano Team?", "Quale piano include il single sign-on?", "Entro quando posso chiedere un rimborso?"],
    evals: [
      { question: "Quanto costa il piano Team?", mustInclude: ["9"] },
      { question: "Quale piano include il single sign-on?", mustInclude: ["Business"] },
      { question: "Entro quando posso chiedere un rimborso?", mustInclude: ["14"] },
      { question: "Ho dimenticato la password: cosa faccio?", mustInclude: ["Password dimenticata"] },
    ],
  },
  {
    template: "online-store",
    brand: "Ulivo & Lino",
    kind: "Negozio online",
    nav: ["Novità", "Casa", "Cucina", "Saldi"],
    headline: "Una casa accogliente, ogni giorno",
    lead: "Ceramiche, biancheria in lino e utensili da cucina fatti per durare.",
    accent: "#0f766e",
    docs: [
      {
        slug: "spedizioni",
        title: "Spedizioni e consegna",
        content: `# Spedizioni e consegna

## Tempi di consegna
Gli ordini effettuati entro le 14 di un giorno lavorativo partono dal magazzino in giornata. La consegna richiede da 2 a 4 giorni lavorativi in Italia e nell'Unione europea e da 5 a 8 giorni lavorativi nel resto del mondo.

## Costi di spedizione
La spedizione è gratuita in Italia e nell'Unione europea per gli ordini a partire da 50 euro. Per gli altri ordini costa 4,90 euro in Italia e nell'Unione europea e 14,90 euro nel resto del mondo.

## Tracciamento
Quando il pacco lascia il magazzino ricevi un'e-mail con il link per seguire la spedizione.`,
      },
      {
        slug: "resi",
        title: "Resi e rimborsi",
        content: `# Resi e rimborsi

## Termini per il reso
Puoi restituire un articolo entro 30 giorni dalla consegna, purché non usato e nella confezione originale. Anche gli articoli in saldo si possono restituire.

## Come fare un reso
Avvia il reso dal tuo account, in Ordini > Restituisci articoli, stampa l'etichetta di reso gratuita e consegna il pacco in uno dei punti di ritiro convenzionati.

## Rimborsi
Rimborsiamo l'importo sullo stesso metodo di pagamento usato per l'ordine, entro 5 giorni lavorativi dal ricevimento del pacco.`,
      },
      {
        slug: "pagamenti-ordini",
        title: "Pagamenti e ordini",
        content: `# Pagamenti e ordini

## Metodi di pagamento
Puoi pagare con carta di credito, di debito o prepagata, con bonifico bancario oppure in contrassegno, cioè in contanti alla consegna, con un supplemento di 3 euro.

## Modificare o annullare un ordine
Puoi modificare o annullare un ordine entro un'ora dall'acquisto, dal link nell'e-mail di conferma. Trascorsa l'ora, l'ordine è già in preparazione.

## Buoni regalo
I buoni regalo sono validi 2 anni e si possono usare per qualsiasi prodotto.`,
      },
    ],
    suggestions: ["Quali sono i tempi di consegna?", "Come faccio un reso?", "Quali metodi di pagamento accettate?"],
    evals: [
      { question: "Quali sono i tempi di consegna?", mustInclude: ["2 a 4 giorni"] },
      { question: "La spedizione è gratuita?", mustInclude: ["50"] },
      { question: "Come faccio un reso?", mustInclude: ["etichetta di reso"] },
      { question: "Entro quanti giorni posso restituire un articolo?", mustInclude: ["30"] },
      { question: "Quali metodi di pagamento accettate?", mustInclude: ["contrassegno"] },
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
Le chiavi API si creano nella dashboard, in Sviluppatori > Chiavi API. Le chiavi che iniziano con sk_test_ funzionano solo in modalità test; quelle che iniziano con sk_live_ inviano messaggi reali.

## Autenticare le richieste
Ogni richiesta all'API si autentica inviando la chiave nell'intestazione Authorization: \`Authorization: Bearer sk_live_...\`. Le richieste senza una chiave valida ricevono la risposta 401 Unauthorized.

## Ruotare le chiavi
Crea una nuova chiave, usala in produzione, poi revoca quella vecchia. Una chiave revocata smette di funzionare entro 60 secondi.`,
      },
      {
        slug: "limiti-richieste",
        title: "Limiti di richieste",
        content: `# Limiti di richieste

## Limiti
Ogni account può inviare fino a 100 richieste al secondo in modalità live e 25 in modalità test.

## Superare il limite
Se superi il limite di richieste, l'API risponde con lo stato 429 e l'intestazione Retry-After, che indica quanti secondi attendere. Riprova aumentando l'attesa a ogni tentativo (backoff esponenziale).

## Invii in blocco
Con POST /v1/batches puoi inviare fino a 1.000 messaggi in una sola richiesta: un batch conta come una sola richiesta.`,
      },
      {
        slug: "webhook",
        title: "Webhook",
        content: `# Webhook

## Eventi
Staffetta invia al tuo endpoint eventi come message.delivered, message.bounced e message.opened, sotto forma di richieste POST in JSON.

## Verificare la firma
Ogni richiesta contiene l'intestazione X-Staffetta-Signature con la firma del webhook: un HMAC SHA-256 del corpo grezzo della richiesta, calcolato con il segreto del webhook. Calcola lo stesso HMAC e confrontalo in tempo costante prima di considerare valido l'evento.

## Nuovi tentativi
Se il tuo endpoint non risponde con uno stato 2xx entro 10 secondi, Staffetta ripete l'invio con attese crescenti per un massimo di 24 ore.`,
      },
    ],
    suggestions: ["Come autentico le richieste all'API?", "Cosa succede se supero il limite di richieste?", "Come verifico la firma di un webhook?"],
    evals: [
      { question: "Come autentico le richieste all'API?", mustInclude: ["Authorization"] },
      { question: "Cosa succede se supero il limite di richieste?", mustInclude: ["429"] },
      { question: "Come verifico la firma di un webhook?", mustInclude: ["X-Staffetta-Signature"] },
    ],
  },
  {
    template: "it-helpdesk",
    brand: "Intranet Cometa Lab",
    kind: "Helpdesk IT interno",
    nav: ["Home", "Persone", "IT", "Servizi generali"],
    headline: "Assistenza IT per il personale di Cometa Lab",
    lead: "Account, dispositivi, software e accesso da remoto.",
    accent: "#0369a1",
    docs: [
      {
        slug: "password",
        title: "Password e account",
        content: `# Password e account

## Reimpostare la password
Per reimpostare la password vai su id.cometalab.example e scegli "Reimposta password". Ti servirà il telefono con l'app di autenticazione.

## Regole per le password
La password deve avere almeno 14 caratteri. Il personale IT non ti chiederà mai la password, né per e-mail né per telefono.

## Account bloccato
Dopo 5 tentativi di accesso errati l'account viene bloccato per 15 minuti.`,
      },
      {
        slug: "vpn",
        title: "VPN e accesso da remoto",
        content: `# VPN e accesso da remoto

## Collegarsi alla VPN
Per collegarti alla VPN usa l'app VarcoVPN: installala dal Centro software, accedi con l'account aziendale e approva la richiesta nell'app di autenticazione.

## Se la VPN non si collega
Controlla la connessione a internet, riavvia VarcoVPN e verifica che data e ora del portatile siano corrette. Se il problema persiste, apri un ticket su help.cometalab.example.`,
      },
      {
        slug: "software-dispositivi",
        title: "Software e dispositivi",
        content: `# Software e dispositivi

## Chiedere un nuovo software
I programmi approvati si installano dal Centro software. Per chiedere un nuovo software apri una richiesta su help.cometalab.example, in Richieste > Software: l'approvazione richiede fino a 3 giorni lavorativi.

## Portatile nuovo o guasto
Segnala i guasti su help.cometalab.example. Di solito un portatile sostitutivo è pronto in 2 giorni lavorativi.`,
      },
    ],
    suggestions: ["Come reimposto la password?", "Come mi collego alla VPN?", "Come chiedo un nuovo software?"],
    evals: [
      { question: "Come reimposto la password?", mustInclude: ["id.cometalab.example"] },
      { question: "Come mi collego alla VPN?", mustInclude: ["VarcoVPN"] },
      { question: "Come chiedo un nuovo software?", mustInclude: ["Richieste > Software"] },
      { question: "Per quanto tempo resta bloccato l'account?", mustInclude: ["15"] },
    ],
  },
  {
    template: "hr-policies",
    brand: "Pratochiaro Persone",
    kind: "Portale delle risorse umane",
    nav: ["Regolamenti", "Benefit", "Buste paga", "Contatti"],
    headline: "Tutto quello che serve a chi lavora in Pratochiaro",
    lead: "Ferie, note spese, lavoro da remoto e benefit, in un unico posto.",
    accent: "#b45309",
    docs: [
      {
        slug: "ferie",
        title: "Ferie",
        content: `# Ferie

## Giorni di ferie
Chi lavora a tempo pieno ha diritto a 26 giorni di ferie retribuite all'anno. Per chi lavora a tempo parziale i giorni sono proporzionali all'orario.

## Chiedere le ferie
Le ferie si chiedono dal portale HR almeno 2 settimane prima e le approva il proprio responsabile.

## Ferie non godute
Si possono riportare all'anno successivo fino a 5 giorni di ferie non godute, da usare entro il 31 marzo.`,
      },
      {
        slug: "note-spese",
        title: "Note spese",
        content: `# Note spese

## Presentare le note spese
Le note spese si presentano dal portale HR entro 30 giorni dalla spesa, allegando la foto di ogni scontrino o ricevuta.

## Trasferte
Per i treni si prenota la seconda classe, per i voli la classe economica. Gli hotel fino a 150 euro a notte sono approvati automaticamente.

## Rimborso
Le note spese approvate vengono rimborsate con lo stipendio del mese successivo.`,
      },
      {
        slug: "lavoro-da-remoto",
        title: "Lavoro da remoto",
        content: `# Lavoro da remoto

## Quanti giorni
Si può lavorare da remoto fino a 3 giorni a settimana, in accordo con il proprio responsabile.

## Postazione a casa
Ogni dipendente può chiedere, una sola volta, un contributo di 300 euro per allestire la postazione di lavoro a casa.

## Lavorare dall'estero
Per lavorare da un altro Paese serve l'approvazione preventiva dell'ufficio del personale, per un massimo di 20 giorni all'anno.`,
      },
    ],
    suggestions: ["Quanti giorni di ferie ho all'anno?", "Quanti giorni a settimana posso lavorare da remoto?", "Entro quando devo presentare le note spese?"],
    evals: [
      { question: "Quanti giorni di ferie ho all'anno?", mustInclude: ["26"] },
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
    accent: "#0066cc",
    docs: [
      {
        slug: "carta-identita",
        title: "Carta d'identità elettronica",
        content: `# Carta d'identità elettronica

## Rinnovare la carta d'identità
Per rinnovare la carta d'identità elettronica (CIE) prenota un appuntamento all'Anagrafe su agenda.valfiorita.example. Porta la carta in scadenza (o la denuncia di smarrimento o furto) e una fototessera recente. Il costo è di 22,21 euro, da pagare allo sportello con carta di pagamento.

## Quando è pronta
La nuova carta viene spedita all'indirizzo di residenza entro 6 giorni lavorativi.

## Dove si richiede
La carta d'identità si richiede al Comune di residenza. Chi vive all'estero ed è iscritto all'AIRE si rivolge al proprio consolato.`,
      },
      {
        slug: "anagrafe",
        title: "Anagrafe e appuntamenti",
        content: `# Anagrafe e appuntamenti

## Prenotare un appuntamento
Gli appuntamenti all'Anagrafe si prenotano su agenda.valfiorita.example oppure di persona all'Ufficio Relazioni con il Pubblico (URP). Lo sportello riceve solo su appuntamento.

## Orari dello sportello
L'Anagrafe, in Piazza Grande 1, è aperta il lunedì, il mercoledì e il venerdì dalle 8:30 alle 12:30 e il giovedì dalle 15 alle 17.

## Certificati
I certificati anagrafici (residenza, stato di famiglia, nascita) si scaricano gratuitamente dai servizi online, senza andare allo sportello.`,
      },
      {
        slug: "servizi-online",
        title: "Servizi online con SPID e CIE",
        content: `# Servizi online con SPID e CIE

## Come accedere
Ai servizi online su servizi.valfiorita.example si accede con SPID, con la carta d'identità elettronica (CIE) tramite l'app CieID oppure con la CNS.

## Cosa si può fare
Online si scaricano i certificati anagrafici, si chiede il permesso di sosta per residenti, si iscrivono i figli alla mensa scolastica e si controllano i pagamenti della TARI.

## Permesso di sosta per residenti
Il permesso di sosta per residenti costa 60 euro all'anno e vale dal giorno del pagamento. Possono chiederlo i residenti nelle zone di sosta a pagamento, per un'auto intestata a sé o a un familiare convivente.`,
      },
      {
        slug: "rifiuti-tari",
        title: "Rifiuti e TARI",
        content: `# Rifiuti e TARI

## Calendario della raccolta
Carta e cartone si raccolgono il lunedì, l'umido il martedì e il sabato, plastica e metalli il mercoledì, l'indifferenziato il venerdì. I contenitori vanno esposti entro le 7 del mattino.

## Ingombranti
Il ritiro degli ingombranti (mobili, elettrodomestici) è gratuito: si prenota su servizi.valfiorita.example, fino a 4 pezzi al mese.

## Pagare la TARI
L'avviso della TARI arriva a casa con i bollettini pagoPA. La TARI si paga in due rate, con scadenza il 16 luglio e il 2 dicembre: online con pagoPA, dall'app IO, in banca, negli uffici postali o nelle tabaccherie abilitate.`,
      },
      {
        slug: "segnalazioni",
        title: "Segnalazioni",
        content: `# Segnalazioni

## Come fare una segnalazione
Buche, lampioni spenti, rifiuti abbandonati e altri problemi si segnalano su segnala.valfiorita.example, con una foto e la posizione. Ogni segnalazione riceve un numero di pratica per seguirne lo stato.

## Tempi di risposta
L'ufficio competente risponde entro 30 giorni.

## Emergenze
Per un pericolo immediato non usare le segnalazioni: chiama il 112, il numero unico di emergenza.`,
      },
      {
        slug: "eventi",
        title: "Eventi e manifestazioni",
        content: `# Eventi e manifestazioni

## Ogni fine settimana
Il sabato mattina c'è il mercato in Piazza Grande, dalle 8 alle 13. Il sabato alle 10:30 la Biblioteca comunale organizza letture per bambini, gratuite e senza prenotazione.

## Ogni mese
La prima domenica del mese c'è il mercatino dell'antiquariato sotto i portici di Via Roma.

## Calendario completo
Il calendario di tutti gli eventi è su valfiorita.example/eventi.`,
      },
    ],
    suggestions: [
      "Cosa serve per rinnovare la carta d'identità?",
      "Quando passa la raccolta di carta e cartone?",
      "Entro quando si paga la TARI?",
      "Come faccio una segnalazione?",
    ],
    evals: [
      { question: "Cosa serve per rinnovare la carta d'identità?", mustInclude: ["fototessera"] },
      { question: "Quando passa la raccolta di carta e cartone?", mustInclude: ["lunedì"] },
      { question: "Quanto costa il permesso di sosta per residenti?", mustInclude: ["60"] },
      { question: "Entro quando si paga la TARI?", mustInclude: ["16 luglio"] },
      { question: "Come faccio una segnalazione?", mustInclude: ["segnala.valfiorita.example"] },
    ],
  },
  {
    template: "education",
    brand: "Ateneo di Lagoverde",
    kind: "Servizi agli studenti",
    nav: ["Studiare", "Iscrizioni", "Campus", "Biblioteca"],
    headline: "Studiare a Lagoverde",
    lead: "Tutte le informazioni per studenti e futuri studenti.",
    accent: "#be123c",
    docs: [
      {
        slug: "iscrizioni",
        title: "Iscrizioni e tasse",
        content: `# Iscrizioni e tasse

## Scadenze
Le iscrizioni al nuovo anno accademico sono aperte dal 1° luglio al 15 settembre. Chi si iscrive in ritardo, entro il 30 settembre, paga una mora di 50 euro.

## Tasse universitarie
Le tasse universitarie sono di 1.200 euro all'anno, da pagare in due rate.`,
      },
      {
        slug: "esami",
        title: "Esami",
        content: `# Esami

## Iscriversi agli esami
Agli appelli d'esame ci si iscrive dal portale dello studente, almeno 14 giorni prima della data dell'appello.

## Ripetere un esame
Ogni esame si può sostenere fino a 3 volte. Chi si cancella dall'appello almeno 3 giorni prima non perde il tentativo.`,
      },
      {
        slug: "biblioteca",
        title: "Biblioteca",
        content: `# Biblioteca

## Orari
La biblioteca è aperta dal lunedì al venerdì dalle 8 alle 22 e il sabato dalle 9 alle 18.

## Prestito
Ogni libro si può tenere in prestito per 3 settimane, fino a 10 libri alla volta. Il prestito si rinnova online fino a due volte.`,
      },
    ],
    suggestions: ["Quando scadono le iscrizioni?", "Come mi iscrivo a un esame?", "Che orari ha la biblioteca?"],
    evals: [
      { question: "Quando scadono le iscrizioni?", mustInclude: ["15 settembre"] },
      { question: "Come mi iscrivo a un esame?", mustInclude: ["portale dello studente"] },
      { question: "Quante volte posso ripetere un esame?", mustInclude: ["3"] },
      { question: "Per quanto si può tenere un libro in prestito?", mustInclude: ["3 settimane"] },
      { question: "Che orari ha la biblioteca?", mustInclude: ["22"] },
    ],
  },
];
