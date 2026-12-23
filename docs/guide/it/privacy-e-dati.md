# Privacy e dati

Scheda per il responsabile della protezione dei dati (RPD/DPO) o per il referente privacy dell'organizzazione che gestisce l'assistente, sia essa una pubblica amministrazione o un'azienda privata. Descrive che cosa fa il software con i dati personali e quali scelte restano a carico tuo.

> **Le informazioni che seguono servono a supportare la tua valutazione e non costituiscono una consulenza legale.** Descrivono il software così come viene fornito (versione 1.0.46). La tua installazione può differire per luogo di esecuzione, fornitori utilizzati e durata dei backup: l'assistenza tecnica può confermarti i dettagli.

Indice: [In sintesi](#in-sintesi) · [Dati trattati](#quali-dati-vengono-trattati) · [Oscuramento automatico](#oscuramento-automatico-e-suoi-limiti) · [Dove sono conservati](#dove-sono-conservati-i-dati) · [Chi riceve i dati](#chi-riceve-i-dati) · [Conservazione](#tempi-di-conservazione) · [Richieste degli interessati](#richieste-degli-interessati) · [Accessi e registro](#controllo-degli-accessi-e-registro-delle-attività) · [Misure di sicurezza](#misure-di-sicurezza) · [Nel browser](#nel-browser-del-visitatore) · [Trasparenza sull'IA](#trasparenza-sulluso-dellia) · [Lista di controllo](#lista-di-controllo-per-il-rpddpo) · [Decisioni](#che-cosa-deve-decidere-lorganizzazione) · [Che cosa scrivere nell'informativa](#che-cosa-scrivere-nellinformativa)

## In sintesi

| Domanda | Risposta breve |
| --- | --- |
| Chi è il titolare del trattamento? | Di norma l'organizzazione che pubblica l'assistente sul proprio sito. Il fornitore dell'hosting, il fornitore del modello di IA e l'eventuale fornitore che gestisce il servizio sono di norma responsabili del trattamento. |
| Quali dati si trattano? | Ciò che i visitatori scrivono, le risposte, l'indirizzo della pagina in cui si trovano, un identificativo casuale (o l'identificativo utente fornito dal sito), gli allegati se consentiti. |
| Dove sono conservati? | Nel database del server che fa funzionare il servizio, scelto da voi o dal vostro fornitore. |
| Chi altro riceve i testi? | Il fornitore del modello di IA che collegate, per scrivere le risposte. Con un modello installato sui vostri server non esce nulla. Altri destinatari solo se li configurate. |
| Per quanto tempo? | Per il numero di giorni che stabilite; la cancellazione è automatica e definitiva. |
| Cookie? | Nessuno. Alcuni piccoli elementi nella memoria del browser, elencati in [Nel browser del visitatore](#nel-browser-del-visitatore). |
| Si possono cancellare i dati di una persona? | Sì, dalla console, con un'unica operazione. |

## Quali dati vengono trattati

| Dati | Che cosa contengono | Note |
| --- | --- | --- |
| **Domande e risposte** | Ciò che scrive il visitatore, le risposte dell'assistente con le fonti, le valutazioni e i commenti, il motivo indicato quando chiede un operatore, un riepilogo della conversazione per chi la prende in carico, le risposte scritte dal personale | Qualsiasi cosa il visitatore scelga di scrivere, compresi dati personali |
| **Contesto della pagina** | L'indirizzo della pagina in cui si trova il visitatore, **senza la query string** (la parte dopo il `?`) né il frammento; il titolo della pagina; la lingua; il fuso orario del browser; eventuali etichette aggiunte dal sito | Il percorso dell'indirizzo viene conservato: evitate dati personali nei percorsi delle pagine. Il sito può disattivare l'invio |
| **Identificativo del visitatore** | Visitatori anonimi: un identificativo casuale creato nel browser (`anon:…`). Utenti autenticati: l'identificativo assegnato dal vostro sito (`user:…`) | L'identificativo anonimo non dice nulla della persona. Il sito può aggiungere al token di accesso un nome, un indirizzo e-mail o dei gruppi, usati durante la sessione |
| **Allegati** (solo se attivati per il widget) | Immagini e file (PDF, Word, testo) allegati dal visitatore, per l'assistente o, con **File agli operatori** attivo, per la persona del vostro ufficio che segue la conversazione, e il testo estratto dai file | Le immagini sono salvate senza i dati nascosti (posizione, data, fotocamera); un'immagine danneggiata è conservata solo fino al punto in cui si interrompe, oppure rifiutata. I file agli operatori sono disattivati di base e restano con la conversazione. Con l'oscuramento attivo, il testo estratto da un file viene oscurato prima di essere salvato; i file stessi sono conservati così come sono stati inviati. Disattivati per impostazione predefinita |
| **Memoria a lungo termine** (solo se attivata, solo utenti autenticati) | Brevi informazioni condivise dall'utente, come la lingua preferita | Visibile all'utente, che può cancellarla. Disattivata per impostazione predefinita |
| **Ricerche** | Le parole cercate nella sezione di aiuto, con il numero di risultati, a fini statistici | Senza identificativo del visitatore |
| **Note interne** | Ciò che i colleghi si scrivono accanto a una conversazione, con chi l'ha scritto e chi viene menzionato (dalla versione 1.0.58) | Non vanno mai al visitatore, al modello di IA, ad altri sistemi o nelle esportazioni; oscurate come i messaggi se l'assistente oscura i dati personali; eliminate con la conversazione |
| **Report per argomento** | Gruppi di domande simili con alcuni esempi | Seguono il periodo di conservazione |
| **Dati del personale** | Nome, e-mail, ruolo e accessi degli utenti della console (con indirizzo IP e browser); per chi accede con la password, la password in forma di hash non reversibile e i dati della verifica in due passaggi (segreto dell'app di autenticazione cifrato, passkey con il loro nome, codici di recupero in forma non reversibile); il registro delle attività con le modifiche di ciascuno e l'indirizzo IP | Dati dei vostri dipendenti o collaboratori |
| **Contatori tecnici** | I limiti per visitatore e per indirizzo IP sono conteggiati con un codice non reversibile, non con l'indirizzo in chiaro | Conservati al massimo 2 giorni |
| **Totali di consumo** | Per widget e per giorno: i token del modello usati e il numero di risposte | Solo numeri: nessun testo, nessun identificativo del visitatore. Restano quando una conversazione viene eliminata, così il limite giornaliero di token e i dati di consumo continuano a contarla |
| **Esportazione dei consumi** (**Panoramica → Esporta**) | Conteggi, token e costo stimato per periodo e per assistente, widget o modello | Solo numeri: nessun testo, nessun identificativo dei visitatori |
| **Log del server** | Registri tecnici del server, che possono contenere indirizzi IP | Conservati secondo le scelte di chi gestisce il server |

Non vengono raccolti: cookie, dati di navigazione su altri siti, profili a fini pubblicitari. Gli indirizzi IP non vengono salvati insieme alle conversazioni.

## Oscuramento automatico e suoi limiti

Ogni assistente ha l'opzione **Oscura i dati personali: indirizzi e-mail, numeri di telefono, codici fiscali, partite IVA, numeri di carta e IBAN** (in **Assistenti → Modifica → Comportamento**; all'inizio è disattivata). Se è attiva, i dati seguenti vengono sostituiti da un segnaposto **prima** che il testo sia salvato e prima che sia inviato al modello di IA:

- indirizzi e-mail;
- numeri di telefono (da 8 a 15 cifre, compresi i formati italiani di cellulari e fissi, con o senza +39);
- numeri di carte di pagamento (verificati con la cifra di controllo);
- IBAN (verificati con la cifra di controllo);
- codici fiscali e partite IVA.

L'oscuramento vale per le domande, i messaggi al personale, i commenti alle valutazioni, le ricerche, la memoria e il testo estratto dai file. Anche le risposte del personale, il contesto della pagina (indirizzo, titolo, etichette), i nomi dei file e ciò che restituiscono gli strumenti della vostra pagina arrivano al modello di IA oscurati. Al posto del dato il visitatore vede «[dato oscurato]»; nella console compare il tipo di dato, ad esempio «[e-mail oscurata]». Vengono oscurati anche i dati scritti con spazi, trattini o punti tra i caratteri, attaccati alla propria etichetta o a una parola breve come «al» («al3331234567») o spezzati su due righe (anche i numeri di carta). Un numero isolato da 8 a 15 cifre conta come numero di telefono, tranne subito dopo una parola che indica un riferimento (numeri di pratica, protocollo, fattura, ordine e simili, come in «pratica n. 12345678») o un codice tecnico (numeri di serie, codici articolo, lotti, cespiti, firmware, versioni o modelli, come in «S/N 12345678»): restano leggibili, salvo che abbiano la forma di un numero di telefono italiano (anche dopo un numero breve, come in «modello 730 3479876543») o che una parola come «tel» o «mio numero» sia più vicina (i codici del tipo «CIG ZA03123456» restano sempre leggibili); dopo «numero» o «n.» viene oscurato anche un numero estero che inizia con 00; un numero che supera il controllo delle carte viene sempre oscurato. Date, anni (2025-2026), orari, importi (1.234.567, oppure 12.500 accanto a € o euro), indirizzi IP, numeri di versione, codici di libri e prodotti e riferimenti come 2024/0012345 non vengono toccati; negli indirizzi e nei titoli delle pagine un numero conta come numero di telefono solo se è scritto come tale (con +39 o a gruppi di cifre) o segue una parola come «tel».

L'IA non vede mai il dato oscurato, quindi non può trasmetterlo: se prova a inviare un segnaposto ai vostri altri sistemi o alla pagina (ad esempio per compilare un modulo), la richiesta viene rifiutata e l'IA indirizza il visitatore al modulo o al canale ufficiale. Questo vale anche dopo aver disattivato l'oscuramento, finché la conversazione, la pagina, i file o la memoria contengono segnaposto.

**Limiti.** L'oscuramento riconosce degli schemi ricorrenti: è una rete di sicurezza, non una garanzia.

- **Non** riconosce nomi e cognomi, indirizzi postali, date di nascita, numeri di documenti d'identità, informazioni sulla salute né descrizioni libere;
- i dati scritti in modo insolito (ad esempio un'e-mail scritta «mario chiocciola esempio punto it» o «mario @ esempio.it», un numero di telefono in lettere o come 347.123.456) possono sfuggire, e altri numeri lunghi possono essere oscurati (numeri di conto, date come 01011980 o una matricola INPS simile a un numero fisso come numeri di telefono, numeri di serie che superano il controllo delle carte come numeri di carta);
- **le immagini non vengono oscurate**; i file stessi, i loro nomi e le risposte del personale vengono salvati così come sono stati inviati (il modello di IA riceve nomi e risposte oscurati: non può ripetere i recapiti scritti dal personale, che il visitatore invece vede);
- ciò che restituiscono i vostri altri sistemi (azioni, server MCP) arriva al modello di IA così com'è, senza oscuramento;
- l'opzione è **disattivata** nell'assistente da zero (alcuni modelli di partenza la attivano).

Per questo la chat dovrebbe anche invitare i visitatori a non inserire dati personali non necessari (vedi il [testo di esempio](#testo-di-esempio)) e gli operatori non dovrebbero chiederli.

## Dove sono conservati i dati

- **In un unico database** sul server che fa funzionare il servizio, più i relativi backup. Il server appartiene alla vostra organizzazione o al fornitore che gestisce il servizio per vostro conto; il Paese e il data center sono quelli dell'hosting scelto. Nulla viene conservato nei sistemi di chi ha sviluppato il software.
- **Cifratura.** Le connessioni sono cifrate (HTTPS). Le chiavi e le password dei servizi collegati sono salvate cifrate (AES-256-GCM); le chiavi di amministrazione solo in forma di hash. **Il testo delle conversazioni non viene cifrato dall'applicazione**: chiedete all'hosting di cifrare il disco o il database a riposo.
- **Backup.** I dati cancellati dal database restano nei backup fino alla loro scadenza. La durata dipende dall'installazione (nella configurazione standard su un singolo server: 14 giorni sul server, 35 giorni fuori sede). Chiedete conferma all'assistenza tecnica.

## Chi riceve i dati

I dati escono dal server solo verso i servizi configurati.

| Destinatario | Che cosa riceve | Quando |
| --- | --- | --- |
| **Il fornitore del modello di IA che collegate** (ad esempio Anthropic, OpenAI o un altro servizio compatibile con l'interfaccia di OpenAI) | Le istruzioni dell'assistente, la conversazione, gli estratti trovati nelle fonti, indirizzo e titolo della pagina, data e ora, gli allegati (immagini, testo dei file), le informazioni in memoria, le risposte delle azioni e dei server MCP | A ogni risposta e per i compiti di supporto: interpretazione delle domande successive, suggerimenti, riepiloghi per gli operatori, controllo degli argomenti bloccati, analisi per argomento, bozze per gli operatori, test di qualità |
| **Un modello installato sui vostri server** («modello locale») | Gli stessi dati, che però restano nella vostra infrastruttura | Come sopra. **Non esce nulla dai vostri server** |
| Modalità *Solo citazioni* (nessun modello) | Niente | — |

Solo se li attivate voi nella console o se li configura l'assistenza tecnica:

| Destinatario | Che cosa riceve |
| --- | --- |
| Servizio per la ricerca «per significato» (embeddings) o per il riordino dei risultati (reranker), se distinto dal precedente | Estratti delle fonti, domande e ricerche. Può funzionare anche in locale. I vostri contenuti vanno al servizio di embeddings a ogni aggiornamento delle fonti, anche per gli assistenti che tengono i dati nella vostra rete: questi proteggono le domande dei visitatori, non i contenuti. Se nemmeno i contenuti devono uscire, fate funzionare questo servizio sui vostri server |
| Webhook (ad esempio il vostro helpdesk) | Gli eventi scelti. Quelli su risposte, messaggi, valutazioni e protezioni includono le domande, le risposte e i commenti; le richieste di un operatore, la conversazione, la pagina e il recapito lasciato dal visitatore, e quando terminano anche il titolo della conversazione (di solito le prime parole della domanda) e il motivo. Tutti questi, e l'avviso di una nuova conversazione, dicono anche chi è l'utente, se ha effettuato l'accesso. Il riepilogo settimanale include alcune domande di esempio; il registro delle attività, il nome e l'indirizzo IP del personale |
| Azioni e server MCP (altri vostri sistemi) | I dati che l'assistente compila per interrogarli (ad esempio un numero di pratica o d'ordine). Un'azione riservata agli utenti autenticati riceve anche chi è l'utente (identificativo, e-mail, nome, gruppi) |
| Il servizio di messaggistica dei canali accesi: Telegram, Meta (WhatsApp, Messenger, Instagram) o, per WhatsApp, il gateway di un partner se il canale passa da lì | Tutti i messaggi nei due sensi, il numero o l'identificativo e il nome di chi scrive |
| La ricerca sul web del fornitore del modello di IA, per gli assistenti che cercano nei siti ufficiali | Le parole cercate, senza indirizzi e-mail, numeri di telefono, codici fiscali, IBAN, partite IVA e numeri di carta, e senza il nome dell'utente che ha effettuato l'accesso. Gli altri nomi scritti nella domanda possono restare |
| Normattiva e i siti ufficiali, per gli assistenti che li consultano | La legge e l'articolo cercati, oppure la pagina da aprire. Nulla dei visitatori |
| Il servizio di notifiche del browser (Google, Microsoft, Mozilla, Apple), quando un operatore attiva le notifiche sul suo dispositivo | Una notifica cifrata, che il servizio non può leggere, e l'ora di invio. Nella notifica non c'è mai ciò che ha scritto il visitatore |
| Sistema di single sign-on | Gli accessi del personale alla console |
| Archivio dei backup fuori sede | Copie complete del database |
| Pagina delle versioni del prodotto (per impostazione GitHub: `api.github.com` e `raw.githubusercontent.com`), solo se è attivo il controllo delle versioni nuove (`UPDATE_CHECK`, spento per impostazione predefinita) | Nulla delle organizzazioni né dei visitatori: una richiesta al giorno con il numero di versione del server. Come ogni connessione, mostra l'indirizzo IP del server e l'ora |
| Tracciamento (monitoraggio) | Identificativi, nomi dei modelli, tempi; nessun testo dei messaggi |
| Server di posta (`SMTP_URL`) | Le e-mail della console al personale, l'e-mail all'ufficio sulle richieste di un operatore (senza testo del visitatore) e, dove l'organizzazione risponde per e-mail (**Impostazioni → Risposta per e-mail**, attiva per impostazione predefinita), l'indirizzo e-mail del visitatore e la risposta scritta per lui |

**Dettatura vocale** (disattivata per impostazione predefinita): se il widget offre il microfono, il parlato viene riconosciuto dal servizio del browser del visitatore, che può inviare l'audio ai server del suo produttore (Chrome ed Edge lo fanno). Il server dell'assistente riceve solo il testo risultante. L'ascolto si ferma quando il visitatore preme Fatto o Annulla, dopo 8 secondi di silenzio, dopo 2 minuti o quando la domanda viene inviata.

**Lettura ad alta voce delle risposte** (impostazione del widget, attiva di base con lo stile Istituzionale): la risposta viene letta da una voce installata sul dispositivo del visitatore; il widget non la invia altrove e, se il dispositivo ha solo voci online, il pulsante non compare. La dimensione del testo scelta dal visitatore nel menu della chat resta nel suo browser con gli altri dati del widget.

Per sapere quale fornitore risponde: pagina **Modelli di IA** della console, sezione **Ordine dei modelli**. I modelli contrassegnati «configurazione del server» sono impostati dall'assistenza tecnica, che può indicarti fornitore e regione. Ogni modello mostra dove tratta i dati (**UE**, **fuori dall'UE**, **area non nota**): ricavato dal suo indirizzo, oppure impostato da un amministratore in base al contratto del fornitore.

## Tempi di conservazione

| Dati | Conservazione | Dove si imposta |
| --- | --- | --- |
| Conversazioni, messaggi, allegati | Il numero di giorni che scegliete, contati dall'ultimo messaggio. Campo vuoto: conservati finché non vengono eliminati (oppure secondo il valore predefinito del server, se l'assistenza tecnica lo ha impostato) | **Impostazioni → Elimina le conversazioni dopo (giorni)** (lo cambia il **Proprietario**) |
| Memoria a lungo termine | Lo stesso periodo, contato dall'ultimo utilizzo dell'informazione | Come sopra |
| Ricerche e report per argomento | Lo stesso periodo | Come sopra |
| Totali di consumo | Lo stesso periodo, a giorni interi | Come sopra |
| Allegati caricati ma mai inviati | 24 ore | Fisso |
| Frammenti di una risposta conservati mentre viene scritta | 1 ora dopo la fine della risposta | Fisso |
| Registro delle attività | 400 giorni, salvo diversa impostazione | Configurazione del server |
| Contatori tecnici | 2 giorni | Fisso |
| Backup e log del server | Dipende dall'installazione | Assistenza tecnica |

I dati scaduti vengono eliminati definitivamente da un'attività che gira ogni ora; non vengono semplicemente nascosti. Per le conversazioni una scelta frequente è tra 90 e 180 giorni.

## Richieste degli interessati

| Richiesta | Come procedere |
| --- | --- |
| **Accesso e portabilità** (artt. 15 e 20 GDPR) | L'assistenza tecnica esporta in un file leggibile da una macchina le conversazioni della persona tramite l'interfaccia di amministrazione (`GET /v1/admin/conversations/export?subjectId=…`), ciascuna con il momento e la versione dell'informativa privacy di cui la persona ha confermato la lettura, e ciò che l'assistente ricorda (`GET /v1/admin/subjects/{id}/memories`). La console offre solo l'esportazione di tutte le conversazioni degli ultimi 30 giorni. Gli utenti autenticati possono consultare da soli la propria memoria nella chat |
| **Note interne** nella richiesta di accesso | Le note che i colleghi si scrivono accanto a una conversazione (dalla versione 1.0.58) non sono nel file esportato né nella copia che la persona chiede in chat, ma possono contenere dati personali che la riguardano. L'esportazione dice quante ce ne sono (intestazione `Internal-Notes` della risposta): chi risponde alla richiesta le legge nella conversazione e valuta, con il responsabile della protezione dei dati, se vanno comprese |
| **Cancellazione** (art. 17) | **Impostazioni → Cancella i dati di un visitatore**: elimina con un'unica operazione tutte le conversazioni, gli allegati e la memoria della persona. Il visitatore può anche eliminare da sé una conversazione nella chat, e l'utente autenticato può cancellare la propria memoria. Su un canale di messaggistica (WhatsApp, Telegram…) la persona può chiedere in chat una copia delle sue conversazioni degli ultimi 30 giorni e cancellarle, se nelle impostazioni del canale è accesa **Copia e cancellazione con un comando in chat** (spenta in partenza): si cancellano solo i dati di quella chat. Una cancellazione da **Impostazioni → Cancella i dati di un visitatore**, da **Canali → Trova una persona** o con il comando in chat può essere comunicata ai sistemi che hanno ricevuto i dati tramite webhook, come un help desk (art. 19): un webhook con l'evento **Vengono cancellati i dati di una persona**, inviato a cancellazione avvenuta. L'eliminazione di una conversazione da parte del visitatore e la cancellazione della memoria non inviano alcun evento |
| **Rettifica** (art. 16) | L'utente corregge un'informazione in memoria dicendolo all'assistente, oppure la elimina. La cronologia delle conversazioni è un documento e non si modifica |
| **Opposizione e limitazione** (artt. 18 e 21) | Cancellate i dati; per gli utenti autenticati, il sito può smettere di identificarli |

**Come trovare la persona.** Un utente autenticato è `user:` seguito dall'identificativo che gli assegna il vostro sito. Un visitatore anonimo è `anon:` seguito da un codice casuale che conosce solo il suo browser: chiedete data e ora della conversazione e qualche parola del testo, poi cercatela in **Conversazioni**. Le copie inviate altrove (helpdesk, esportazioni, e-mail) vanno gestite anche lì. Ogni esportazione e cancellazione resta nel registro delle attività.

## Controllo degli accessi e registro delle attività

- Il personale accede con **account personali**: con e-mail e password, e proprietari e amministratori devono usare anche la verifica in due passaggi (app di autenticazione o passkey, con codici di recupero monouso), oppure con il single sign-on della vostra organizzazione, che per l'autenticazione a più fattori si affida al vostro sistema di autenticazione. Ognuno ha un ruolo (proprietario, amministratore, redattore, analista, operatore, visualizzatore) che concede solo ciò che serve; il visualizzatore vede le statistiche, mai ciò che hanno scritto i visitatori. Il cambio di ruolo o la disattivazione di un account chiudono subito le sue sessioni.
- Le **chiavi di amministrazione** (per installazione e integrazioni) hanno tutti i permessi; vengono mostrate una sola volta e conservate solo in forma di hash. Tenetene poche e revocate quelle inutilizzate.
- Il **registro delle attività** annota ogni modifica della configurazione, ogni esportazione e cancellazione, ogni accesso alla console e ogni accesso negato, con chi, quando e da quale indirizzo IP. Le voci non si possono modificare né eliminare; si conservano per 400 giorni salvo diversa impostazione e possono essere inoltrate a un sistema di monitoraggio della sicurezza. Di una risposta di un operatore annota che è stata inviata e quanto era lunga, non il testo (dalla versione 1.0.58; le voci precedenti ne contengono l'inizio finché non scadono o finché non si cancellano i dati della persona). La semplice lettura di una conversazione non viene registrata.

## Misure di sicurezza

- Connessioni cifrate (HTTPS); chiavi dei servizi collegati cifrate; chiavi di amministrazione conservate come hash.
- Ogni widget funziona solo sui siti autorizzati.
- I contenuti riservati vengono filtrati nel database prima che il modello di IA veda il testo: un visitatore non riceve mai estratti che non può leggere.
- I token di accesso del vostro sito sono firmati e durano al massimo un'ora; le sessioni di chat hanno durata limitata.
- Limiti per visitatore e per indirizzo IP e un limite giornaliero di token per widget, contro gli abusi e i costi fuori controllo.
- Protezioni facoltative: argomenti e termini bloccati, rifiuto delle richieste dannose e dei tentativi di manipolare l'assistente.
- Le risposte vengono visualizzate in modo sicuro (nessun codice prodotto dal modello viene eseguito nella pagina); gli allegati vengono controllati nel tipo e nella dimensione e non vengono mai eseguiti; il server non accede a indirizzi di reti private se non è autorizzato.
- Nessun cookie; la chat è isolata dalla pagina che la ospita.

Dettagli tecnici, in inglese: [security](../../security.md) e [privacy (tecnico)](../../privacy.md).

## Nel browser del visitatore

La chat **non imposta cookie**. Nella memoria locale del browser, con chiavi che iniziano con `m-ai-a:` e l'identificativo del widget (gli elementi conservati con il nome precedente del progetto, prima della versione 1.0.45, vengono spostati qui una volta), conserva:

- un identificativo casuale del visitatore e un token di sessione che dura alcune ore (non per gli utenti autenticati, il cui accesso viene dal vostro sito);
- una breve sigla che indica di chi sono questi elementi (anonimo, autenticato, uscito), così chi usa dopo lo stesso computer condiviso non vede la conversazione di chi c'era prima;
- l'identificativo della conversazione aperta e gli avvisi mostrati nelle ultime 5 conversazioni (ad esempio la conferma della richiesta di un operatore);
- finché una richiesta di un operatore è aperta, a quale conversazione si riferisce e quante risposte non sono ancora state lette (dimenticata 24 ore dopo l'ultima attività);
- se il widget chiede di confermare la lettura dell'informativa privacy, quale versione è stata confermata e quando;
- la lingua scelta dal visitatore nel menu della chat, se ne ha scelta una;
- con **Solo nella scheda aperta** e **I visitatori possono conservare una conversazione sul proprio dispositivo** attivi (disattivato di norma, attivo nei widget creati dal modello **Servizi pubblici** dalla 1.0.56): la conversazione che il visitatore ha scelto di conservare, dal menu della chat o rispondendo «Sì» alla chiusura, per i giorni di calendario impostati (7 di norma) da quando l'ha scelta, nel suo fuso orario, salvo che smetta prima; cancellata al primo caricamento della chat dopo la scadenza. Se ne conserva una alla volta, e ciò che resta sul dispositivo apre solo quella: il server lo verifica prima e, alla scadenza o quando il visitatore smette di conservarla, non la apre più. Nel frattempo chiunque usi lo stesso browser può aprirla, per cui l'opzione non è mai offerta ai visitatori autenticati. Chi chiude la scheda o il browser senza scegliere non lascia nulla della conversazione. Se il visitatore ha lasciato una richiesta al team, «No» non cancella nulla: la conversazione resta nella scheda, dove arriva la risposta, finché la scheda non viene chiusa. Sul server le conversazioni restano per il periodo di conservazione, a parte;
- quali passaggi di una risposta questo browser ha già gestito, così che ricaricando la pagina non vengano ripetuti (cancellati la prima volta che la chat si carica dopo un'ora, quindi possono restare più a lungo);
- solo nella scheda aperta, se il messaggio di invito accanto al pulsante è già stato mostrato.

Nessuno di questi elementi contiene ciò che il visitatore ha scritto. I nomi degli elementi e per quanto tempo viene conservato ciascuno, in inglese: [privacy (tecnico)](../../privacy.md#in-the-visitors-browser).

Servono a fornire il servizio richiesto dal visitatore (ritrovare la propria conversazione, seguire una richiesta a un operatore), per cui di solito i siti li indicano nella cookie policy come strumenti tecnici strettamente necessari, senza chiedere il consenso. Le regole su cookie e strumenti analoghi valgono anche per la memoria locale del browser: decidete secondo la vostra policy. Se il widget è impostato su **Solo nella scheda aperta**, questi elementi vengono cancellati alla chiusura della scheda (scelta consigliata sui computer condivisi); resta solo la traccia dei passaggi già gestiti, fino al primo caricamento della chat dopo un'ora, e le conversazioni che il visitatore ha scelto di conservare, per i giorni impostati.

## Trasparenza sull'uso dell'IA

Le persone devono sapere che stanno interagendo con un sistema di intelligenza artificiale: il Regolamento (UE) 2024/1689 sull'intelligenza artificiale (AI Act), art. 50, lo prevede per i sistemi che interagiscono con le persone, salvo che sia evidente.

- Ogni assistente ha un'**Avvertenza**, l'avviso sull'IA della chat. Se il campo resta vuoto, la chat mostra un avviso predefinito nella lingua del visitatore: una riga breve (in italiano: «L'IA può sbagliare») che apre il testo completo («Le risposte sono generate dall'intelligenza artificiale e possono contenere errori. Verificare le informazioni importanti.»). Se la vostra informativa chiede di più, scrivete un testo vostro: viene mostrato così come lo scrivete.
- Ogni widget sceglie dove mostrarlo, in **Widget → Modifica → Testi per i visitatori → Avviso sull'IA**: una volta all'inizio della conversazione, sempre sotto la casella di testo (come nei widget creati prima della 1.0.56) oppure mai (un widget nuovo). Quando non è mostrato, i visitatori vedono la sigla «IA» accanto al nome dell'assistente, in alto nella chat: nessuna impostazione la toglie; manca solo mentre risponde un operatore.
- La chat mostra sempre la dicitura **IA** nella lingua del visitatore (AI, KI…) sotto ogni risposta dell'assistente («Assistente virtuale · IA · 11:39»); i lettori di schermo leggono «Assistente con intelligenza artificiale», anche all'apertura della chat. Non si può disattivare. I messaggi scritti dagli operatori riportano il loro nome, senza la dicitura.
- Il titolo della chat è il nome dell'assistente: un nome come «Assistente virtuale» aiuta.
- **Informativa privacy** (**Widget → Modifica**) aggiunge il collegamento alla vostra informativa nel menu della chat (⋯) e, quando l'avviso sull'IA è sotto la casella di testo, anche lì.
- **Chiedi ai visitatori di confermare di aver letto l'informativa privacy** (stesso punto, spenta di default) mostra prima della prima domanda un breve testo con il link e il pulsante **Confermo**: una volta per visitatore e widget, di nuovo quando cambiano l'indirizzo dell'informativa o il testo che quel visitatore legge (un testo in una lingua viene chiesto di nuovo solo a chi lo legge), oppure dopo i giorni che scegliete. Fino ad allora domande, file, richieste di un operatore e messaggi all'operatore vengono rifiutati e non vengono salvati. Ricerche e nuove conversazioni la attendono solo se le spuntate in **Chiedila anche prima di** (entrambe spente di default): altrimenti le parole cercate sono conservate a fini statistici e vanno al servizio di ricerca, come ogni ricerca (vedi [Dati trattati](#quali-dati-vengono-trattati) e [Chi riceve i dati](#chi-riceve-i-dati)). Ogni conversazione registra quando è iniziata con la presa visione; il momento in cui il visitatore l'ha data la prima volta nel browser non viene salvato sul server. È una presa visione, non un consenso, e non è una base giuridica del trattamento. Il testo predefinito è «Ho letto l'informativa privacy» nella lingua del visitatore; potete scriverne uno vostro per ogni lingua, con link ad altre pagine, oppure una variante per i minori approvata dal RPD/DPO. Non sostituisce l'avviso sull'intelligenza artificiale.
- Le risposte indicano le fonti, e quelle basate su risposte controllate dalla redazione sono contrassegnate come «Verificata dal team» («Verificata dalla redazione» per una pubblica amministrazione).

## Lista di controllo per il RPD/DPO

- [ ] **Ruoli**: individuato il titolare; nominati i responsabili del trattamento (hosting, fornitore del modello di IA, eventuale fornitore che gestisce il servizio) ai sensi dell'art. 28 GDPR.
- [ ] **Base giuridica** individuata. Per una pubblica amministrazione è di norma l'esecuzione di un compito di interesse pubblico (art. 6, par. 1, lett. e); per un'azienda spesso il legittimo interesse (lett. f, con il relativo bilanciamento) o l'esecuzione di un contratto (lett. b). L'assistente non è pensato per categorie particolari di dati (art. 9): va detto ai visitatori.
- [ ] **Accordo sul trattamento** con il fornitore del modello di IA: finalità, sub-responsabili, divieto di usare i dati per addestrare i modelli, cancellazione di quanto conservato dal fornitore.
- [ ] **Trasferimenti fuori dallo Spazio economico europeo**: dove tratta i dati il fornitore; decisione di adeguatezza o clausole contrattuali tipo; quando possibile, preferire regioni UE o un modello installato sui vostri server.
- [ ] **Registro delle attività di trattamento** (art. 30) aggiornato.
- [ ] **Dati del fornitore** compilati (**Impostazioni → Dati del fornitore**: chi fornisce e gestisce l'installazione, contatti, periodo di supporto, fornitore e paese dell'hosting), per il registro dei trattamenti e le gare.
- [ ] **Conservazione** decisa e impostata in **Impostazioni**; nota la durata dei backup.
- [ ] **Informativa** aggiornata (vedi [Che cosa scrivere nell'informativa](#che-cosa-scrivere-nellinformativa)) e collegata nel widget.
- [ ] **Trasparenza sull'IA**: l'avvertenza predefinita, o una vostra, in ogni assistente il cui widget la mostra; altrove lo dice la sigla «IA» accanto al nome.
- [ ] **Oscuramento** attivato; decisi allegati, dettatura vocale e memoria.
- [ ] **Valutazione d'impatto** (DPIA, art. 35): valuta se è necessaria. Elementi da considerare: l'uso di una tecnologia nuova (l'IA), il numero di persone coinvolte, i servizi con accesso che trattano dati personali, la possibile presenza di persone vulnerabili, l'elenco dei trattamenti soggetti a valutazione pubblicato dall'autorità di controllo nazionale.
- [ ] **Accessi**: account personali (password con verifica in due passaggi, oppure single sign-on con autenticazione a più fattori nel vostro sistema di autenticazione), ruolo minimo per ciascuno, revisione periodica; verifica nel registro delle attività di esportazioni e cancellazioni.
- [ ] **Procedura per le richieste degli interessati**: chi le riceve, chi cancella o esporta, in quali tempi.
- [ ] **Procedura per le violazioni dei dati** (data breach) che comprenda questo servizio e la sua assistenza tecnica.
- [ ] **Operatori istruiti** a non chiedere dati personali non necessari ([guida per gli operatori](guida-operatori.md)).
- [ ] **Cookie policy** che elenca gli elementi conservati dalla chat nel browser.

## Che cosa deve decidere l'organizzazione

| Decisione | Possibilità | Dove |
| --- | --- | --- |
| Fornitore e regione del modello di IA, o modello sui vostri server | Fornitore cloud con accordo sul trattamento; modello locale; solo citazioni | **Modelli di IA**, con l'assistenza tecnica |
| Per quanto tempo conservare le conversazioni | Numero di giorni | **Impostazioni** |
| Oscuramento dei dati personali | Attivo / disattivo per ogni assistente | **Assistenti → Modifica** |
| Chi può usare l'assistente | Tutti / solo chi ha effettuato l'accesso al sito | **Widget → Modifica** |
| Allegati, dettatura vocale | Attivi / disattivi per ogni widget | **Widget → Modifica** |
| Memoria a lungo termine | Attiva / disattiva per ogni assistente (solo utenti autenticati) | **Assistenti → Modifica** |
| Computer condivisi | Conversazione conservata nel browser oppure solo nella scheda aperta | **Widget → Modifica** |
| Inoltro a un operatore e destinazione delle trascrizioni | Richieste all'operatore nella console; helpdesk tramite webhook | **Assistenti**, **Webhook** |
| Avvertenza e collegamento all'informativa | Testo e indirizzo | **Assistenti**, **Widget** |
| Conferma di lettura dell'informativa, e se anche una nuova conversazione o una ricerca la attendono | Spenta / accesa; **Chiedila anche prima di**: una nuova conversazione, una ricerca (entrambe spente di default) | **Widget → Modifica** |
| Ruoli nella console | Proprietario, amministratore, redattore, analista, operatore, visualizzatore | **Utenti e accesso** |
| Contenuti pubblici e riservati | **Chi può leggerla**, per ogni fonte | **Base di conoscenza** |
| Ubicazione del server, cifratura dei dischi, backup, log | Secondo l'hosting | Assistenza tecnica |

## Che cosa scrivere nell'informativa

Nell'informativa privacy del sito serve una sezione sull'assistente: parti dal [testo di esempio](#testo-di-esempio) qui sotto. Poi, per ogni funzione attiva, aggiungi la frase della tabella e sostituisci le parti tra parentesi quadre. L'elenco completo di chi riceve i dati è in [Chi riceve i dati](#chi-riceve-i-dati).

| Se è attivo | Frase da aggiungere all'informativa |
| --- | --- |
| Un modello di IA che tratta i dati fuori dall'UE | Le domande sono elaborate da [fornitore] in [paese], fuori dall'Unione europea, con queste garanzie: [garanzie previste dal contratto]. |
| Un altro fornitore per la ricerca «per significato» o per il riordino dei risultati | Domande e ricerche sono elaborate anche da [fornitore], in [luogo], per trovare i contenuti utili alla risposta. |
| La ricerca nei siti ufficiali | Quando l'assistente cerca nei siti ufficiali, le parole cercate vengono inviate a [fornitore del modello di IA], che le usa per una ricerca sul web. |
| **Allegati** | I visitatori possono allegare file e immagini: l'assistente li legge per rispondere e li conserva con la conversazione. |
| **File agli operatori** | I file inviati a un operatore sono letti dal personale incaricato e conservati con la conversazione. |
| **Dettatura vocale** | La voce viene riconosciuta dal servizio del browser, che può inviare l'audio ai server del suo produttore (Chrome ed Edge lo fanno). L'assistente riceve solo il testo. |
| **Ricorda gli utenti autenticati tra una conversazione e l'altra** | L'assistente ricorda brevi informazioni che l'utente condivide, per le conversazioni successive. L'utente può vederle e cancellarle nella chat. |
| Il passaggio a un operatore | Se si chiede di parlare con un operatore, la conversazione viene letta dal personale incaricato. |
| **Modulo per lasciare un recapito** | L'indirizzo e-mail o il numero di telefono lasciato serve al personale per rispondere. Nell'assistente viene cancellato con la conversazione. |
| **Risposta per e-mail** a chi lascia un indirizzo (**attiva per impostazione predefinita**; si spegne in **Impostazioni**) | A chi lascia un indirizzo e-mail il personale può rispondere per e-mail. L'indirizzo e la risposta passano dal servizio di posta [fornitore]; l'e-mail inviata non viene cancellata con la conversazione. |
| Un webhook, ad esempio verso il vostro helpdesk | Le richieste di un operatore, con la conversazione, il recapito lasciato e, per chi ha effettuato l'accesso, il nome e l'e-mail, arrivano anche a [nome del sistema], che le conserva per [durata]. [Se invii anche gli eventi su risposte, messaggi, valutazioni o protezioni: Lo stesso sistema riceve anche le domande e le risposte.] [Se invii altri eventi: indica quali dati.] |
| Azioni e server MCP | Per rispondere su [argomento, ad esempio lo stato di una pratica], l'assistente invia a [nome del sistema] i dati necessari, come [ad esempio il numero di pratica]. [Se l'azione è riservata agli utenti autenticati: Il sistema riceve anche l'identificativo, l'e-mail, il nome e i gruppi dell'utente.] |
| I canali **Telegram**, **WhatsApp**, **Messenger** e **Instagram** | Chi scrive da [servizio] usa una piattaforma di [Telegram / Meta], che riceve tutti i messaggi e li conserva secondo le proprie condizioni. |
| WhatsApp attraverso il gateway di un partner | I messaggi di WhatsApp passano anche da [nome del partner], che riceve il testo, il numero e il nome di chi scrive. |
| Copie di sicurezza fuori sede | Le copie di sicurezza sono conservate da [fornitore], in [luogo], per [durata]. |

### Testo di esempio

Sostituisci le parti tra parentesi quadre e adatta il testo alla vostra organizzazione.

> **Assistente virtuale**
>
> Su questo sito è disponibile un assistente virtuale basato sull'intelligenza artificiale, che risponde utilizzando i contenuti pubblicati sul sito. Le risposte sono generate automaticamente e possono contenere errori: si raccomanda di verificare le informazioni importanti nelle pagine indicate come fonti.
>
> **Dati trattati.** Il testo delle domande e delle risposte, l'indirizzo della pagina da cui si scrive e un identificativo casuale salvato nel browser [per gli utenti che hanno effettuato l'accesso: l'identificativo utente]. [Se attivo: i file e le immagini allegati.] Si raccomanda di non inserire dati personali non necessari e in particolare informazioni sulla salute, password o dati di pagamento. [Se l'oscuramento è attivo: alcuni dati, come indirizzi e-mail e numeri di telefono, vengono oscurati automaticamente.]
>
> **Finalità e base giuridica.** Rispondere alle domande degli utenti e migliorare il servizio [base giuridica, ad esempio: esecuzione di un compito di interesse pubblico / legittimo interesse del titolare a offrire un servizio di informazione].
>
> **Destinatari.** Le domande sono elaborate dai fornitori dei modelli di IA, nominati responsabili del trattamento: [nome di ogni fornitore collegato, compresi quelli di riserva, e luogo del trattamento; in caso di trasferimento fuori dallo Spazio economico europeo, le garanzie adottate]. [Se si chiede di parlare con un operatore: la conversazione viene letta dal personale incaricato.]
>
> **Conservazione.** Le conversazioni sono conservate per [numero] giorni e poi cancellate automaticamente.
>
> **Browser.** L'assistente non utilizza cookie. Conserva nella memoria locale del browser un identificativo casuale, il riferimento alla conversazione e alcune impostazioni necessarie al suo funzionamento (ad esempio la lingua scelta e la conferma di lettura di questa informativa). [Sui computer condivisi vengono cancellati alla chiusura della scheda.]
>
> **Diritti.** [Se la cronologia delle conversazioni è attiva: è possibile eliminare in qualsiasi momento una conversazione direttamente dall'assistente.] Per accedere ai propri dati, chiederne la cancellazione o esercitare gli altri diritti previsti dal GDPR è possibile rivolgersi a [contatti del titolare e, se nominato, del responsabile della protezione dei dati]. È inoltre possibile proporre reclamo al Garante per la protezione dei dati personali [o all'autorità di controllo competente].
