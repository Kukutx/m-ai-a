# Guida per gli amministratori

La console pagina per pagina, per proprietari, amministratori e redattori. Per ogni pagina trovi a che cosa serve, le operazioni più comuni passo per passo, che cosa dovresti vedere, gli errori frequenti e che cosa **non** fare. Le voci sono riportate come compaiono nella console in italiano; se usi la console in inglese, consulta la [guida in inglese](../en/admin-guide.md).

Indice: [Prima di cominciare](#prima-di-cominciare) · [Panoramica](#panoramica) · [Assistenti](#assistenti) · [Widget](#widget) · [Messaggistica](#messaggistica) · [Base di conoscenza](#base-di-conoscenza) · [Modelli di IA](#modelli-di-ia) · [Conversazioni](#conversazioni) · [Richieste all'operatore](#richieste-alloperatore) · [Test di qualità](#test-di-qualità) · [Analisi](#analisi) · [Utenti e accesso](#utenti-e-accesso) · [Impostazioni](#impostazioni) · [Registro delle attività](#registro-delle-attività) · [Altre pagine](#altre-pagine) · [Aiuto e novità](#aiuto-e-novità) · [Una routine settimanale](#una-routine-settimanale)

## Prima di cominciare

- **Salvare significa pubblicare.** Non esistono bozze né un passaggio di pubblicazione separato: quando premi **Salva**, i visitatori ricevono la modifica entro un minuto, nelle pagine che aprono da quel momento. Prova prima le modifiche (con il riquadro **Prova** dell'assistente o con il pulsante **Apri la prova** del widget).
- **Le operazioni distruttive chiedono conferma.** Una finestra pone la domanda (ad esempio «Eliminare il widget …?») e spiega che cosa succederà: leggila prima di premere il pulsante rosso. In questa guida le operazioni che non si possono annullare sono indicate con **Non si può annullare**.
- **Il ruolo decide che cosa funziona.** La maggior parte delle pagine nasconde i pulsanti che il tuo ruolo non può usare e, dove puoi solo consultare, mostra **Visualizza** al posto di **Modifica**. Se un pulsante del genere compare comunque, premendolo ottieni solo un messaggio di errore. Vedi i [ruoli](per-iniziare.md#ruoli).
- **Ogni modifica viene registrata** nel **Registro delle attività**, con chi l'ha fatta e quando.

## Panoramica

**A che cosa serve.** È la prima pagina della console: dice come sta andando l'assistente e che cosa richiede un intervento. In alto scegli **7 giorni**, **30 giorni** o **90 giorni**; ogni valore è confrontato con il periodo di pari durata immediatamente precedente. Il verde e il rosso indicano se la variazione è positiva, non se il numero è salito.

Dall'alto verso il basso trovi:

1. **Primi passi** (per chi può modificare la configurazione, finché non è completa): otto passaggi contrassegnati «da fare» o «completato» e il pulsante **Configurazione rapida**, finché un assistente non ha un widget autorizzato sul tuo sito. Quando i visitatori scrivono già, il riquadro non compare più: ciò che resta da completare è in **Da controllare**. Conta solo ciò che è della tua organizzazione: quello che l'installazione ha creato per provare il prodotto ha il contrassegno **Esempio** negli elenchi e diventa tuo quando lo modifichi, o quando i visitatori lo usano (domande in giorni diversi, oppure una conversazione passata a un operatore). Il **Proprietario** può provarlo con **Prova l'esempio**, eliminare tutti gli esempi con **Elimina gli esempi**, che prima mostra l'elenco, oppure premere **Tienili**: in seguito si eliminano da **Impostazioni → Esempi**.
2. **Cinque indicatori principali**, ognuno con il collegamento al dettaglio; le prove fatte con gli esempi non contano:
   - **Conversazioni**, con il numero di domande;
   - **Risolte dall'assistente**: la quota di conversazioni con almeno una risposta che l'assistente ha gestito da solo (nessuna richiesta di un operatore, nessuna risposta valutata non utile, l'ultima domanda ha avuto risposta);
   - **Passate a un operatore**;
   - **Domande senza risposta**: domande per cui non sono stati trovati contenuti (per una breve domanda di seguito come «e il passaporto?», nulla oltre all'argomento della domanda precedente, e la risposta non ne cita nulla), o per cui l'assistente ha cercato di nuovo nei contenuti senza poterne citare nessuno (ha risposto di non saperlo), o la cui risposta si apre dicendo che le fonti non contengono quanto chiesto, anche se accanto cita una pagina. Un saluto o un ringraziamento conta quando la ricerca non trova nulla per esso o, senza la riscrittura della query, subito dopo una domanda trova solo l'argomento di quella domanda («perfetto»);
   - **Valutazioni positive**: la quota di valutazioni favorevoli. Sotto le dieci valutazioni, quando una sola in più cambierebbe molto la percentuale, quante sono («3 su 4»), senza confronto.
3. **Conversazioni al giorno**: passando sopra una barra vedi le conversazioni risolte e quelle passate a un operatore in quel giorno.
4. **Da controllare**: visitatori in attesa di un operatore, domande senza risposta, risposte valutate non utili, risposte non riuscite, richieste all'operatore di cui nessuno verrebbe avvisato con la console chiusa (lo vedono **Proprietario** e **Amministratore**), fonti non aggiornate, server MCP non raggiungibili, modelli di IA vicini o oltre la data di fine, widget sospesi e canali spenti, widget o canali con punti da completare prima della pubblicazione. Ogni riga porta alla pagina in cui intervenire: un canale si apre in **Messaggistica**.
5. **Stato e previsioni**: vedi sotto.
6. **Consumi e prestazioni** (chiuso per impostazione predefinita): token, tempi di risposta ed elenco dei tipi di modello. Interessa soprattutto l'assistenza tecnica.

**Esporta** (accanto ai pulsanti del periodo; sul telefono è l'icona accanto al titolo) scarica i dati del periodo come foglio di calcolo (CSV), una riga per giorno: conversazioni, passate a un operatore, risolte dall'assistente, domande e quelle non riuscite (una domanda interrotta perché il widget è in pausa non conta come errore), token in entrata e in uscita e il costo stimato, se i tuoi modelli hanno un prezzo. Per righe diverse apri **Consumi e prestazioni**, scegli **Una riga per ora**, **giorno** o **mese** e **Per tutta l'organizzazione**, **Per assistente**, **Per widget** o **Per modello di IA**, poi premi **Esporta**. I token comprendono anche le chiamate ai modelli fuori dalle domande dei visitatori (analisi degli argomenti, bozze di risposta, test di qualità, anteprime), che non appartengono a nessun assistente o widget: con quelle suddivisioni stanno in una riga senza nome. Le ore coprono al massimo 31 giorni: per 90 giorni scegli una riga per giorno o per mese. I giorni seguono il fuso orario del tuo computer, quindi il giorno del cambio dell'ora dura 23 o 25 ore. La prima e l'ultima riga contano solo la parte che rientra nel periodo: con una riga per mese, di solito solo una parte del mese. Le chiamate fuori dalle domande dei visitatori sono registrate per ora UTC, quindi nei fusi orari sfasati di mezz'ora o di un quarto d'ora (India, Nepal) una parte di esse, fino a quello sfasamento, può finire nella riga precedente. Con la console in italiano il file usa il punto e virgola e la virgola decimale, come si aspetta Excel in italiano.

### Stato e previsioni

È pensato per chi segue l'assistente, tecnico o no, e risponde a due domande: *funziona tutto?* e *che cosa richiederà attenzione a breve?*

Prima compaiono gli **avvisi**. Ognuno spiega che cosa è successo, che cosa significa e, dopo **Cosa fare:**, come intervenire, con un collegamento. Sono contrassegnati come **urgente** (i visitatori ne risentono già) oppure **da seguire** (richiederà attenzione a breve).

| Avviso (inizio del testo) | Che cosa significa | Che cosa fare |
| --- | --- | --- |
| «Il …% delle risposte è stato dato da un sistema di riserva» | Il modello principale è andato spesso in errore (chiave rifiutata, credito esaurito, troppe richieste, modello non trovato, nessuna risposta in tempo, errori del fornitore) e ha risposto un altro modello o la modalità «Solo citazioni» | **Modelli di IA** → **Prova** su quel modello; verifica la chiave e il credito residuo presso il fornitore |
| «La ricerca per significato non ha funzionato … volte nell'ultima ora» | Il modello di ricerca (embedding) non ha risposto, quindi le risposte hanno cercato solo per parole chiave e possono essere meno precise | Chiedi all'assistenza tecnica di controllare il modello di ricerca nella configurazione del server (non si imposta dalla console) |
| «Il …% delle risposte non è riuscito» | I visitatori hanno ricevuto un messaggio di errore al posto della risposta | Controlla le risposte non riuscite in **Conversazioni**; se la quota continua a crescere, avvisa l'assistenza tecnica |
| «Le risposte tardano a partire» | Il 5% più lento delle risposte aspetta troppo prima delle prime parole (oltre 10 secondi, salvo diversa impostazione) | Scegli un modello più veloce, oppure chiedi all'assistenza tecnica di aumentare le risorse |
| «La tua organizzazione ha esaurito il limite di token di oggi» | Le risposte di tutti i siti sono solo citazioni finché il conteggio non riparte | Il limite lo decide il fornitore del servizio: se capita spesso, chiedigli di aumentarlo |
| «Di questo passo la tua organizzazione raggiungerà il limite di token di oggi verso le …» | Il limite si esaurirà nel corso della giornata | Chiedi al fornitore di aumentarlo, oppure avvisa i colleghi che per il resto del giorno le risposte saranno solo citazioni |
| «… ha esaurito il limite di token di oggi» | Quel widget risponde solo con citazioni fino al ripristino del limite | Se capita spesso, alza il limite giornaliero di token del widget |
| «Di questo passo, … esaurirà il limite di token di oggi verso le …» | Il limite si esaurirà nel corso della giornata | Alza il limite, oppure avvisa i colleghi che per il resto del giorno le risposte saranno solo citazioni |
| «… usa in media il …% del suo limite giornaliero di token» / «… usa ogni giorno più token» | Negli ultimi 7 giorni il consumo è vicino al limite o cresce verso di esso | Prevedi per tempo un limite più alto, oppure verifica perché le domande aumentano |
| «Lo spazio per gli allegati è occupato al …%» | I file allegati dai visitatori stanno riempiendo lo spazio disponibile | Chiedi all'assistenza tecnica di alzare il limite, oppure riduci il periodo di conservazione |
| «Non è stato possibile aggiornare la fonte …» | Le risposte continuano a usare l'ultima copia letta; se non è mai stata letta nessuna pagina, l'assistente non ha contenuti da questa fonte | **Base di conoscenza** → **Aggiorna ora**; se non riesce di nuovo, verifica che il sito o l'API siano raggiungibili |
| «Gli assistenti con il tipo di modello … non hanno un modello che tenga i dati nella tua rete» | Rispondono solo con citazioni dai tuoi contenuti, così nulla esce dalla tua rete | In **Modelli di IA** collega un modello nella tua rete per questo tipo, oppure chiedi all'assistenza tecnica di configurarne uno |
| «Nessun modello serve il tipo …» | Gli assistenti con questo tipo (l'avviso li nomina) rispondono con i modelli del tipo **Standard**: nessun modello lo serve, oppure nessuno dei suoi modelli può essere chiamato | Collega un modello per questo tipo (se un suo modello è «non chiamabile», vedi quell'avviso), oppure assegna a quegli assistenti un altro tipo. Solo **Privato** tiene i dati nella tua rete |
| «Nessun modello della tua rete può più rispondere per il tipo …» | Le domande di questo tipo vanno ai servizi esterni autorizzati ai dati riservati | Collega un modello nella tua rete per questo tipo, oppure controlla il suo ordine in **Modelli di IA**. L'avviso resta finché un modello della tua rete risponde a una domanda: **Prova** non lo toglie, salvare il modello con un altro indirizzo, modello o chiave sì |
| «Un modello esterno alla tua rete risponde per primo per il tipo …» | Con l'ordine salvato, le sue domande vanno prima a un servizio esterno autorizzato ai dati riservati | Se vuoi che risponda prima un modello della tua rete, spostalo al primo posto in **Modelli di IA**; altrimenti non serve fare nulla |
| «Il modello … non viene usato per il tipo …» | Il modello è fuori dalla tua rete e non è indicato come autorizzato ai dati riservati, quindi non riceve mai le domande di questo tipo | Togli il tipo dal modello oppure, se questo fornitore può ricevere dati riservati, spunta **Autorizzato ai dati riservati**. Se il modello viene dalla configurazione del server, chiedilo all'assistenza tecnica |
| «Il modello … non può essere chiamato da questo server» | Questo server rifiuta il suo indirizzo, quindi non risponde mai, per nessun tipo di modello (compresi i compiti di supporto); in **Modelli di IA** è indicato come «non chiamabile» | Se l'indirizzo è nella tua rete, chiedi a chi gestisce il server di consentirlo (l'impostazione da indicargli è sotto **Dettagli tecnici**); se l'avviso dice che questo server non lo chiama mai (ad esempio un servizio di metadati cloud), assegna al modello un altro indirizzo. Oppure **Scollega** il modello |
| «L'ordine salvato del tipo … non viene usato» | Con quell'ordine nessun modello può rispondere adesso (ad esempio uno ha perso la chiave), quindi vale l'ordine predefinito | In **Modelli di IA** controlla l'ordine del tipo, oppure premi **Torna all'ordine predefinito** |
| «… autorizza …, che non abilita nessun sito» | Un `*` su una terminazione condivisa come `.co.uk` o `.github.io` coprirebbe i siti di chiunque, quindi viene ignorato | In **Widget** sostituiscilo con il tuo dominio, ad esempio `https://*.example.co.uk` |

Seguono i **valori** del periodo:

- **Risposte**, con quante non sono riuscite;
- **Chi ha risposto**: **Modello cloud**, **Modello locale**, **Solo citazioni** (e **Non più configurato** per i modelli rimossi nel frattempo);
- **Risposte di riserva**: risposte in cui un modello è andato in errore ed è subentrato il successivo, e risposte con sole citazioni perché nessun modello poteva rispondere o il limite era esaurito; anche le attività di supporto (come i suggerimenti di domande o il riepilogo per l'operatore) passate a un modello di riserva, senza effetti sulle risposte;
- **Attesa delle prime parole**: l'attesa tipica e quella del 5% più lento;
- **Limite giornaliero di token**: il consumo di oggi del widget più vicino al suo limite, quando si esaurirà di questo passo e la media degli ultimi 7 giorni; se il fornitore ha fissato un limite per tutta l'organizzazione, compare quello quando è più vicino a esaurirsi;
- **Allegati archiviati**, con il numero di fonti, documenti ed estratti;
- **Costo stimato**, solo se hai inserito i prezzi dei modelli (vedi [Modelli di IA](#modelli-di-ia)).

**Per modello e per widget** (chiuso per impostazione predefinita) riporta gli stessi valori suddivisi per modello e per widget.

**Che cosa dovresti vedere.** «tutto a posto». In **Chi ha risposto**, quasi tutte le risposte date da un modello cloud o locale e poche o nessuna con sole citazioni. Le prime parole entro pochi secondi.

**Errori frequenti.**

- Trarre conclusioni da poche conversazioni. Gli avvisi su risposte di riserva, errori e lentezza compaiono solo dopo almeno 10 risposte nel periodo.
- Scambiare il **Costo stimato** per una fattura. È il prodotto dei token per i prezzi che hai inserito e non conta i piccoli compiti di supporto. Il costo reale è quello fatturato dal fornitore.
- Dimenticare che i limiti di token ripartono ogni giorno alle 00:00 UTC, cioè all'1 o alle 2 di notte ora italiana: la console indica l'ora sul tuo orologio.

**Che cosa non fare.** In questa pagina nulla modifica o elimina dati.

## Assistenti

**A che cosa serve.** Un assistente è l'insieme di istruzioni che sta dietro una chat: che cosa sa, come si esprime, che cosa rifiuta, quando propone un operatore. Lo stesso assistente può servire più widget, cioè più siti.

L'elenco mostra **Nome** (con il numero di versione), **Tipo di modello**, **Fonti**, **Modalità** (**Solo fonti** oppure **Fonti e conoscenze generali**) e **Aggiornato**, con i pulsanti **Modifica**, **Cronologia** ed **Elimina** (**Elimina** solo per il **Proprietario**; l'**Amministratore** legge il motivo sotto l'elenco). In alto: **Nuovo assistente** e **Configurazione rapida**.

### Creare un assistente

1. Premi **Nuovo assistente**.
2. **Modello di partenza**: scegli quello più vicino al tuo caso (assistenza clienti, servizi pubblici, negozio online, istruzione, helpdesk IT, risorse umane, documentazione per sviluppatori; per una pubblica amministrazione i servizi pubblici vengono per primi) oppure **Assistente generico**. Il modello compila istruzioni, messaggio di benvenuto, domande suggerite, avvertenza, inoltro a un operatore, tono e argomenti bloccati, con i testi nella lingua dei testi principali (in inglese se il modello non li ha in quella lingua); puoi cambiare tutto.
3. **Nome**: i visitatori lo vedono come titolo della chat e accanto alle risposte. Scegline uno chiaro, ad esempio «Assistente virtuale – Servizio clienti».
4. **Istruzioni**: in parole semplici, a chi si rivolge l'assistente, di che cosa si occupa, come comportarsi in caso di dubbio. Le regole di sicurezza e di citazione delle fonti valgono sempre: non serve scriverle. I link sono scritti con un testo che dice dove portano («Prenota l'appuntamento») e quello dell'azione principale di una risposta appare come un pulsante nel colore dei link del sito (un link da solo sulla sua riga, oppure l'unico link dopo i due punti a fine paragrafo; i link dentro una frase o un elenco restano normali); per scegliere quel testo scrivilo qui, per esempio «Scrivi i link di prenotazione come: Prenota online».
5. **Tipo di modello**: lascia **Standard**, salvo diversa indicazione dell'assistenza tecnica.
6. **Testi per i visitatori**: **Lingua dei testi principali** (un nuovo assistente parte con la lingua dell'installazione, impostata da chi gestisce il server; **Non impostata** vuol dire la lingua di ogni widget), **Messaggio di benvenuto**, **Domande suggerite** (una per riga, al massimo 6) e **Testo segnaposto del campo di domanda** (il testo grigio nel campo vuoto). Le schede sopra contengono gli stessi testi in altre lingue: vedi [Testi in altre lingue](#testi-in-altre-lingue).
7. **Avvertenza**: l'avviso sull'IA della chat. Ogni widget sceglie dove mostrarlo (**Testi per i visitatori → Avviso sull'IA**, più sotto). Usala per dire che le risposte sono generate dall'intelligenza artificiale e possono contenere errori. Un testo lasciato come lo propone il prodotto diventa una riga breve («L'IA può sbagliare») che lo apre per intero; il tuo è mostrato così come lo scrivi. L'assistente da zero ne ha già una breve nella lingua dell'installazione («Questo è un assistente basato sull'intelligenza artificiale, che può commettere errori: verificare le informazioni importanti.»), che puoi adattare (vedi la [guida su privacy e dati](privacy-e-dati.md#trasparenza-sulluso-dellia)).
8. **Fonti**: seleziona le fonti che l'assistente può usare. Lascia selezionata l'opzione **Rispondi solo in base alle fonti (consigliato)**. Nel riquadro **Procedure** sotto le fonti seleziona le procedure che l'assistente può seguire (si scrivono nella pagina **Procedure**). **Risposte senza modello di IA** decide che cosa cita l'assistente quando nessun modello risponde (solo citazioni): lascia **Impostazione del server** (di norma **Permissivo**); scegli **Rigoroso** se cita ancora pagine che non c'entrano con la domanda, **Permissivo** se risponde troppo spesso di non aver trovato nulla.
9. **Tono**, **Lunghezza delle risposte** e **Fuso orario** (ad esempio `Europe/Rome`; se vuoto, si usa quello del visitatore). **Forma di cortesia**: **Usuale per ogni lingua** (la scelta predefinita), **Formale (Lei)** oppure **Informale (tu)**. Vale per le risposte dell'IA e per il saluto dell'operatore che risponde nella chat; i testi predefiniti per i visitatori (il messaggio di rifiuto, l'inoltro a un operatore, gli errori) sono impersonali e vanno bene con entrambe le scelte, e un testo scritto da voi resta com'è. Un servizio pubblico di solito sceglie **Formale**.
10. **Inoltro a un operatore**: seleziona **Offri il pulsante «Parla con un operatore»…** solo se qualcuno seguirà la pagina **Richieste all'operatore**. Poi compila il **Messaggio mostrato alla persona**, il **Testo del pulsante «Parla con un operatore»** e il **Nome del team mostrato alle persone** (compare quando chi risponde non ha un nome proprio, ad esempio «Servizio clienti»; se vuoto, compare «Operatore»). Il messaggio, il testo del pulsante, il testo del link di contatto e il nome del team in altre lingue si scrivono nelle schede delle lingue di **Testi per i visitatori**: chi scrive in una lingua che ha un messaggio proprio, o non ha ancora scritto e usa il sito in quella lingua, legge quel testo; chi scrive in una lingua diversa da quella del **Messaggio mostrato alla persona** e non ha un messaggio proprio legge prima una riga nella sua lingua (nelle tredici lingue della chat), che dice che la richiesta è stata inoltrata al personale e che il suo messaggio segue nella lingua originale, poi il tuo messaggio così com'è scritto; tutti gli altri leggono il **Messaggio mostrato alla persona**. Sotto:
    - **Chiedi conferma prima di passare a un operatore** (attiva di base): il pulsante, un messaggio che chiede soltanto un operatore e la proposta dell'assistente mostrano una scheda, «Parlare con un operatore?», con **Sì** e **No**. Al personale non arriva nulla prima del Sì.
    - **Uffici tra cui scegliere** (se ne esiste almeno uno e la conferma è attiva, o la scelta dell'ufficio è automatica): **Tutti, anche quelli aggiunti in seguito** (di base) o **Solo questi**. Vedi [Uffici e gruppi](#uffici-e-gruppi).
    - **Attesa massima (minuti)** (da 1 a 60, di base 3): se nessuno prende in carico la richiesta in tempo, la richiesta si chiude e il visitatore legge che gli operatori sono tutti occupati (con gli **Orari degli operatori** impostati e nessuno del team collegato: che nessuno ha potuto rispondere in tempo) e che può continuare a scrivere all'assistente. Fino ad allora il visitatore vede da quanto aspetta, legge che nel frattempo può continuare a scrivere all'assistente e può annullare la richiesta.
    - **Dopo l'attesa**: **Mostra i contatti dell'ufficio** (per ora l'unica scelta): l'**Indirizzo del link di contatto (facoltativo)** (un modulo di contatto, una pagina di prenotazione; compare anche sotto il messaggio) con il suo **Testo del link di contatto (facoltativo)** (come si chiama il link, ad esempio il nome del modulo dell'ufficio; se vuoto: «Pagina dei contatti» nella lingua del visitatore), il **Telefono dell'ufficio (facoltativo)** e l'**E-mail dell'ufficio (facoltativa)**, ciascuno come pulsante (solo quelli compilati).
11. **Protezioni**: **Termini bloccati** (le domande che ne contengono uno vengono rifiutate senza interpellare il modello), **Argomenti bloccati**, rifiuto delle richieste dannose e dei tentativi di aggirare le istruzioni, sostituzione delle risposte che contengono un termine bloccato, **Messaggio di rifiuto**.
12. **Comportamento**: domande di approfondimento dopo le risposte; **Oscura i dati personali: indirizzi e-mail, numeri di telefono, codici fiscali, partite IVA, numeri di carta e IBAN** (all'inizio è disattivata: attivala ovunque i visitatori possano scrivere dati personali); **Ricorda gli utenti autenticati tra una conversazione e l'altra** (disattivata di base: se la attivi, l'assistente ricorda brevi informazioni condivise dall'utente, che può vederle e cancellarle).
13. **Impostazioni avanzate**: lasciale come sono, salvo richiesta dell'assistenza tecnica.
14. Scrivi una **Nota della modifica** (cosa è cambiato e perché) e premi **Crea** o **Salva**.

### Testi in altre lingue

Sopra **Testi per i visitatori** c'è una barra con una scheda per lingua. La prima contiene i testi principali e porta il nome della loro lingua (**Testi principali** finché non ne è scelta una); ogni scheda successiva contiene gli stessi testi in un'altra lingua.

1. Premi **+ Aggiungi una lingua**. Se la **Lingua dei testi principali** non è impostata, la console chiede prima quella.
2. Scegli una lingua dall'elenco: le lingue in cui la chat ha un'interfaccia e che non hanno ancora testi.
3. Nella sua scheda scrivi i testi in quella lingua: nome, messaggio di benvenuto, domande suggerite, testo segnaposto e avvertenza, messaggio, testo del pulsante e nome del team dell'inoltro a un operatore, messaggio di rifiuto. Sotto ogni campo vedi il testo principale; un campo lasciato vuoto mostra il testo principale. Per il messaggio dell'inoltro a un operatore, chi scrive in una lingua diversa da quella del testo principale legge anche una riga nella sua lingua prima del messaggio (nelle tredici lingue della chat), che dice solo che la richiesta è stata inoltrata al personale: scrivi la sua versione quando il tuo messaggio dice che cosa fare. Fanno eccezione le **Domande suggerite**: se le lasci vuote, chi usa quella lingua non ne vede nessuna, perché una domanda viene inviata così com'è scritta e porterebbe una risposta in un'altra lingua.
4. Il numero su una scheda conta i testi principali che non hanno ancora un testo in quella lingua. L'avvertenza conta solo se un widget o un canale di questo assistente mostra l'avviso sull'IA.
5. **Rimuovi questa lingua**, in fondo alla scheda, elimina i suoi testi al salvataggio, dopo una conferma.

I visitatori leggono i testi della loro lingua quando ne ha di propri, altrimenti i testi principali. Sopra **Salva**, **Prima di salvare, verifica:** elenca ciò che potrebbe non comparire come ti aspetti: testi solo nella lingua principale, una lingua in cui la chat non ha un'interfaccia (i testi restano salvati ma non vengono mostrati), nessuna lingua scelta per i testi principali, testi nella stessa lingua dei testi principali (non usati), oppure un widget in un'altra lingua senza testi in quella lingua. Il salvataggio funziona comunque. La [verifica prima della pubblicazione](#verifica-prima-della-pubblicazione) di ogni widget elenca gli stessi punti, per ciò che è salvato, come consiglio.

### Domande suggerite e fonti

Il server verifica in background ogni domanda suggerita sulle fonti dell'assistente: dopo una modifica delle domande, delle fonti o dei loro contenuti, e una volta al giorno. Apri **Cosa vedono ora i visitatori**, sotto **Testi per i visitatori**, per vedere per ogni lingua a quali domande rispondono le fonti (**Le fonti rispondono**, oppure **Nessuna risposta nelle fonti**: riformula la domanda o aggiungi il contenuto) e quali si vedono quando nessun modello di IA risponde (**Mostrata** o **Nascosta quando nessun modello di IA risponde**). Quando risponde un modello, i visitatori le vedono tutte; quando le risposte sono solo citazioni delle fonti, solo quelle a cui le fonti rispondono, anche cercando soltanto per parole. Mostra l'assistente come è salvato: dopo una modifica, le indicazioni si aggiornano entro pochi minuti. La [verifica prima della pubblicazione](#verifica-prima-della-pubblicazione) di ogni widget dà consigli sugli stessi punti, nelle lingue che quel widget offre: una domanda scritta dal team a cui le fonti non rispondono, una lingua che resta senza domande suggerite quando le risposte sono solo citazioni, e un feed la cui lettura non riesce da un giorno o i cui elementi stanno per sparire (restano visibili 7 giorni dall'ultima lettura riuscita, quindi un feed aggiornato solo a mano va aggiornato entro quel termine).

In **Domande suggerite: mostra anche** l'assistente può aggiungere, dopo le domande scritte dal team: gli elementi di un **Feed di domande suggerite** (una fonte aggiunta in Base di conoscenza, vedi [Feed di domande suggerite](#feed-di-domande-suggerite)) e **Le risposte verificate più usate dalle persone** (citate per almeno 3 persone negli ultimi 30 giorni, con la domanda come l'ha scritta il team; solo risposte di fonti che chiunque può leggere). Le risposte salvate prima della versione 1.0.43 non sono segnate come parole di una persona, anche se copiate da una persona: prima di selezionare l'opzione, rileggi la prima riga della domanda delle tue risposte verificate, perché i visitatori la vedono così com'è scritta. Si vedono solo se le fonti vi rispondono, fino a 6 domande suggerite in tutto. In **Cosa vedono ora i visitatori**, **Nascondi** ne toglie una definitivamente, anche quando il feed la riporta; **Mostra di nuovo** la ripristina. Nascondere un elemento del feed lo nasconde per tutti gli assistenti che mostrano quel feed.

### Leggi nazionali e siti ufficiali

Quando i documenti dell'ente non rispondono a una domanda regolata da una legge nazionale (l'autocertificazione, i termini per il cambio di residenza, il ricorso contro una multa), l'assistente può leggere il testo in vigore dell'articolo su Normattiva e rispondere da lì, con il link all'articolo. Si accende in **Modifica** → **Base di conoscenza** → **Leggi nazionali** → **Consulta le leggi su Normattiva**. A Normattiva arrivano solo la legge e il numero dell'articolo, mai quello che scrivono i visitatori.

- **Aggiungi l'elenco di partenza per un Comune** inserisce con un clic 16 articoli su cui i cittadini chiedono spesso; quelli già presenti non vengono duplicati.
- **Aggiungi un articolo**: in **Che cosa chiedono le persone** scrivi l'argomento come lo direbbe un cittadino; in **Link all'articolo su Normattiva** incolla il link dell'articolo (contiene «urn:nir:»). Questi articoli vengono letti per primi quando una domanda corrisponde; per le altre domande l'assistente trova da sé l'articolo.
- **Articoli letti al massimo in una conversazione** (predefinito 6) e **in un giorno** (predefinito 300, tutte le conversazioni insieme).

Una risposta cita solo le leggi che ha letto: ogni altra legge viene tolta prima di mostrarla. Alla domanda successiva l'assistente ha di nuovo gli articoli su cui si basava la risposta precedente.

**Siti ufficiali** → **Cerca nei siti ufficiali** permette all'assistente di cercare nei siti pubblici elencati (ministeri, INPS, Agenzia delle Entrate…) quando i documenti dell'ente non rispondono. **Aggiungi l'elenco di partenza per la pubblica amministrazione italiana** inserisce 17 siti di enti nazionali; il sito della tua Regione va aggiunto a mano, uno per riga. Le parole della ricerca arrivano alla ricerca web del fornitore di IA e ogni ricerca ha un costo: **Ricerche al massimo in una conversazione** (predefinito 3) e **in un giorno** (predefinito 100) lo tengono sotto controllo. Con il tipo di modello **Privato** non cerca mai.

Spegnendo una delle due funzioni, gli articoli e i siti scelti restano salvati per quando la riaccendi.

### Provare una modifica prima di salvarla

Accanto al modulo, il riquadro **Prova** risponde con le impostazioni presenti nel modulo, salvate o no. Fai le domande dei visitatori e premi **Chiedi**; **Ricomincia** azzera la prova. Non viene salvato nulla e le azioni non vengono eseguite, ma si consumano token del modello. Sotto ogni risposta trovi le fonti ed eventuali indicazioni come **Rifiutata** o **Ha chiesto un operatore**.

### Annullare una modifica

**Cronologia** elenca ogni salvataggio come una versione, con chi l'ha salvata e che cosa è cambiato. **Confronta** mostra le differenze con la versione pubblicata (i testi in altre lingue, una riga per lingua); **Ripristina** riporta in uso una versione precedente salvandola come nuova versione, pubblicata come un salvataggio.

**Che cosa dovresti vedere.** Nel riquadro **Prova** le risposte citano le pagine che ti aspetti, gli argomenti bloccati vengono rifiutati con cortesia e, per una domanda non coperta dalle fonti, l'assistente dichiara di non avere l'informazione invece di inventarla.

**Errori frequenti.**

- Non selezionare nessuna fonte: l'assistente non ha nulla su cui basarsi.
- Deselezionare **Rispondi solo in base alle fonti (consigliato)**: il modello può rispondere con conoscenze generali, magari superate o non valide per la tua organizzazione.
- Istruzioni lunghe e contraddittorie. Brevi e precise funzionano meglio.
- Attivare l'inoltro a un operatore senza che nessuno segua le richieste: ogni visitatore aspetta invano per tutta l'**Attesa massima** e poi riceve solo i tuoi contatti.

**Che cosa non fare.**

- **Eliminare** un assistente in uso. **Non si può annullare**: vengono eliminati i suoi widget (la chat sparisce da tutti i siti che li usano) e con essi tutte le relative conversazioni, oltre ai test di qualità e alla cronologia delle versioni. Il messaggio di conferma elenca tutto questo. Può farlo solo il **Proprietario**. Per fermare la chat per un periodo, usa piuttosto **Sospendi** sui suoi widget (vedi [Sospendere la chat](#sospendere-la-chat)): il codice resta nel sito.
- Ripristinare una versione precedente senza averla prima confrontata: viene pubblicata come un salvataggio, senza bozza.

## Widget

**A che cosa serve.** Il widget è la chat così come appare su uno o più siti: quale assistente risponde, dove può comparire, chi può usarla, l'aspetto, la schermata iniziale, il limite giornaliero e le funzioni disponibili. L'elenco mostra **Nome** (con l'identificativo `wgt_…`), **Assistente** e **Siti autorizzati** (in rosso «nessuno (bloccato ovunque)» se l'elenco è vuoto), con i pulsanti **Incorpora**, **Apri la prova**, **Modifica**, **Sospendi** (**Riprendi** mentre è sospeso, vedi [Sospendere la chat](#sospendere-la-chat)), **Rigenera il segreto** ed **Elimina** (**Elimina** solo per il **Proprietario**).

### Creare un widget

1. Premi **Nuovo widget** (serve almeno un assistente).
2. **Nome** e **Assistente**.
3. **Siti autorizzati**: un indirizzo per riga, solo protocollo e dominio, ad esempio `https://www.example.com`, senza percorso di pagina. Inserisci l'indirizzo con e senza `www` se il sito risponde a entrambi, e aggiungi il sito di prova. L'indirizzo della console è già presente perché il pulsante **Apri la prova** funzioni: lascialo. Usa `*` solo per una prova veloce, mai su un widget pubblicato.
4. **Chi può usare l'assistente**: vedi sotto.
5. Imposta l'aspetto e la schermata iniziale (più avanti), poi premi **Crea**.
6. La finestra **Widget creato** mostra il **Codice di incorporamento** e il **Segreto di identità (mostrato una sola volta)**. Copia il codice per il gruppo web. Consegna il segreto, con un canale sicuro, solo agli sviluppatori che collegheranno l'accesso al sito: non verrà più mostrato.

### Chi può usare l'assistente

- **Tutti i visitatori** (impostazione predefinita): chiunque si trovi su un sito autorizzato può usare la chat.
- **Solo chi ha effettuato l'accesso**: l'assistente risponde solo ai visitatori che il sito ha riconosciuto. Gli altri vedono un breve messaggio («Per usare l'assistente occorre accedere al sito.») e, se compili **Indirizzo della pagina di accesso**, un pulsante **Accedi** che porta alla pagina di accesso del sito; non possono scrivere domande. Puoi sostituire il testo con **Messaggio per chi non ha effettuato l'accesso**. Le chat già avviate da visitatori anonimi si interrompono entro pochi secondi: alla domanda successiva compare lo stesso messaggio.

Scegli la seconda opzione per gli assistenti che trattano dati personali o servizi riservati, oppure per contenere traffico e costi. Funziona solo dopo che il gruppo web ha collegato l'accesso del sito alla chat (vedi [integrazione nel sito](integrazione-sito.md#utenti-autenticati)). Di norma, le informazioni pubblicate per tutti dovrebbero restare accessibili a ogni visitatore.

### Aspetto e schermata iniziale

- **Stile**: **Predefinito**, **Istituzionale** (aspetto da pubblica amministrazione, prende il colore dal sito), **Essenziale**, **Arrotondato**, **Mascotte** (un personaggio sul pulsante, il suo marchio nell'intestazione e accanto alle risposte, il personaggio sopra il saluto: le immagini indicate per il pulsante e per la schermata iniziale, altrimenti quelle fornite dall'installazione; sceglierlo porta l'avvio sulla pagina di benvenuto). Le impostazioni successive lo personalizzano; il **Raggio degli angoli** vale solo per lo stile **Predefinito**.
- **Colore principale**, **Tema** (chiaro, scuro o come il sistema del visitatore), **Valutazione delle risposte** (icone, oppure il testo «La risposta è stata utile? Sì / No»), **Sotto i messaggi del visitatore** (solo l'ora, oppure il nome e l'ora; risposte e repliche mostrano sempre sotto il testo chi le ha scritte e quando), **Titoli nella schermata iniziale**. Sotto il colore compare un avviso giallo quando è poco leggibile: il testo bianco sopra di esso ha un contrasto inferiore a 4,5:1 (il widget allora scrive in scuro sui suoi pulsanti, da solo) oppure, con il tema scuro, il colore si distingue poco dallo sfondo scuro (meno di 3:1). Il testo sui pulsanti viene sempre scelto in modo che resti leggibile.
- **Carattere**: **Come previsto dallo stile** (il carattere dello stile), **Come nel sito** (il carattere della pagina in cui si trova la chat, così la chat sembra parte del sito), **Il carattere del dispositivo**, oppure **Altri caratteri** con i **Nomi dei caratteri** separati da virgole (ad esempio `"Titillium Web", Arial`; il sito deve caricarli, e dove mancano si usa il carattere del dispositivo). **Dimensione del testo**: **Piccolo**, **Normale**, **Grande** o **Molto grande**, per tutto il testo della chat, del pulsante e dell'invito. La chat segue inoltre sempre la dimensione del testo che ogni visitatore ha impostato nel browser, così chi legge con il testo più grande lo trova più grande anche nella chat.
- **Icona del pulsante e dell'intestazione**: un'icona predefinita (**Fumetto**, **Punto interrogativo**, **Cuffie con microfono**, **Stella**); **Logo dell'organizzazione (da Aspetto della console)**, cioè il logo impostato in **Impostazioni → Aspetto della console**, che questo server fornisce al widget, quindi non serve pubblicarlo altrove (se lì non c'è un logo, il widget mostra il fumetto e il modulo lo segnala); oppure **Immagine da un indirizzo web**, un'immagine quadrata a un indirizzo `https://`. L'anteprima accanto mostra il pulsante e l'intestazione con i colori e l'icona del modulo, senza sottotitolo, pulsanti dell'intestazione e invito: per vedere la chat completa usa **Apri la prova**. Se un'immagine non si carica, il widget mostra l'icona predefinita.
- Tre immagini facoltative, ciascuna a un indirizzo `https://`, qualunque sia l'icona: **Immagine dell'intestazione (facoltativa)**, mostrata nell'intestazione della chat al posto dell'icona (ad esempio il marchio senza scritta, mentre il pulsante mostra la mascotte); **Immagine accanto alle risposte (facoltativa)**, una piccola immagine rotonda accanto a ogni risposta dell'assistente, non accanto alle risposte di un operatore; **Immagine nel messaggio di benvenuto (facoltativa)**, un'immagine fissa sopra il saluto nella schermata iniziale (ad esempio la mascotte, quadrata, mostrata alta al massimo 96 pixel). L'anteprima mostra ciascuna dove compare, caricata dal suo sito come sul tuo sito web (1.0.55), quando smetti di scriverne l'indirizzo; un indirizzo che non è `https://`, o una console aperta in semplice `http://`, vi mostra una cornice, con una riga sotto l'anteprima. Quel sito vede il tuo indirizzo IP quando l'anteprima ne carica l'immagine, come vede quello dei visitatori. Un'immagine che non si carica viene tralasciata: l'intestazione mostra l'icona, le risposte e la schermata iniziale compaiono senza. Come per l'icona, un'immagine all'indirizzo di un altro sito viene caricata da quel sito, che vede l'indirizzo IP del visitatore.
- **Testo del pulsante** (ad esempio «Hai domande?», per rendere il pulsante più visibile), **Forma del pulsante**, **Messaggio di invito** (un breve invito accanto al pulsante, una volta per visita) e **Mostra l'invito dopo (secondi)**.
- **Stile del pulsante**: **Rotondo, o con testo se impostato** (come prima), **Rotondo**, **Con testo**, **Immagine** (l'icona o l'immagine riempie un pulsante rotondo con un bordo nel colore principale) oppure **Immagine con testo** (accanto all'immagine, il testo del pulsante in un fumetto; l'invito compare sopra il pulsante, come con ogni stile); senza testo del pulsante, gli stili con testo mostrano il nome predefinito nella lingua del visitatore. **Dimensione del pulsante**: 56 (normale), 64 o 72 pixel. Con **Immagine da un indirizzo web** o con il **Logo dell'organizzazione**, **Immagine animata (facoltativa)** è l'indirizzo della stessa immagine in movimento (ad esempio un WebP animato riprodotto una volta): il pulsante la mostra per 5 secondi all'apertura della prima pagina della visita; negli altri casi, e per chi ha ridotto le animazioni, mostra l'immagine fissa. **Mostra il testo del pulsante**: **Sempre** oppure **Al passaggio del mouse e al focus** (con lo stile con testo o immagine con testo). Con l'immagine con testo sempre visibile, una × alla fine del testo lo nasconde per il resto della visita; sul telefono compare solo l'immagine. Un'immagine all'indirizzo di un altro sito viene caricata da quel sito a ogni pagina con la chat, e quel sito vede l'indirizzo IP del visitatore; le icone predefinite e il logo dell'organizzazione no (la scelta predefinita non fa richieste ad altri siti).
- **Come compare l'invito**: **Una volta per visita** (come prima) oppure **A rotazione con le domande suggerite**: il messaggio di invito, poi le domande suggerite dell'assistente nella lingua del visitatore, 4 secondi ciascuna, al massimo tre giri, solo nella prima pagina della visita (nelle pagine successive il pulsante resta fermo); una domanda resta finché il puntatore è sopra, e un clic la invia. Se il visitatore chiude l'invito, ci fa clic o apre la chat, la rotazione si ferma; chi ha ridotto le animazioni vede solo il messaggio di invito. Con una sola riga da mostrare (nessuna domanda suggerita) l'invito compare una volta, come **Una volta per visita**; un widget riservato ai visitatori autenticati mostra solo il messaggio di invito. **Mostra l'invito al passaggio del mouse**: anche quando il puntatore è sul pulsante o il pulsante riceve il focus da tastiera (attivo per i pulsanti con immagine, se non lo disattivi): le stesse righe una dopo l'altra, ogni volta dalla riga successiva all'ultima mostrata; quando il puntatore si allontana l'invito finisce la riga e scompare, mentre Esc lo chiude subito. **Posizione dell'invito**: **Sopra il pulsante** oppure **Accanto al pulsante** (al posto del testo del pulsante finché è visibile). **Mostra il pulsante di chiusura sull'invito**: attivo per impostazione predefinita. Se lo disattivi, né l'invito né il testo accanto all'immagine mostrano la ×; Esc chiude comunque l'invito, che si ferma anche da solo dopo i suoi giri. Sugli schermi touch l'invito a rotazione mantiene la ×, perché lì nient'altro lo ferma.
- **Posizione e livello**: **Posizione** (in basso a destra o a sinistra); **Livello di sovrapposizione (z-index)** del pulsante, da impostare se il pulsante copre il banner dei cookie o un menu, o se ne viene coperto; **Livello di sovrapposizione della chat aperta (z-index)**, quasi sempre da lasciare vuoto: la chat aperta sta così sopra gli strumenti per l'accessibilità e i banner dei cookie; **Distanza dal lato** e **Distanza dal fondo** (da 0 a 400 pixel), per allontanare il pulsante da «Torna su» o dagli strumenti per l'accessibilità.
- **Testi per i visitatori**: **Lingua predefinita dell'interfaccia**, la lingua della chat quando il sito non ne indica una e la lingua dei testi che seguono (un nuovo widget parte con la lingua dell'installazione; **Automatica (lingua del browser)** usa la lingua del browser del visitatore), **Sottotitolo** (ad esempio il nome della tua organizzazione), **Testo introduttivo**, titoli delle domande suggerite e dei link, un **Avviso** in alto (un disservizio, gli orari festivi) con un eventuale link, **Informativa privacy**: l'indirizzo della tua informativa, collegata nella chat, **Avviso sull'IA**: dove la chat mostra l'avvertenza dell'assistente (**All'inizio della conversazione**, una volta sotto il messaggio di benvenuto; **Sempre, in fondo alla chat**, sotto la casella di testo, come nei widget creati prima della 1.0.56; **Non mostrato**, come in un widget nuovo: i visitatori vedono la sigla «IA» accanto al nome dell'assistente, in alto nella chat), e **Riga mentre risponde una persona**: che cosa dice la chat sotto la casella di testo mentre un operatore segue la conversazione, ad esempio quali documenti inviare (vuota: «Risponde una persona del team, non l'intelligenza artificiale.» nella lingua del visitatore).
  - **Chiedi ai visitatori di confermare di aver letto l'informativa privacy** (spenta di default; richiede l'indirizzo qui sopra): prima della prima domanda o del primo file (o prima di chiedere un operatore o di scrivergli) il visitatore vede un breve testo con il link e il pulsante **Confermo**. Viene chiesto una volta per visitatore e widget, e di nuovo quando cambiano l'indirizzo o il testo che quel visitatore legge (un testo in una lingua viene chiesto di nuovo solo a chi lo legge, 1.0.50), oppure dopo i giorni indicati in **Chiedi di nuovo dopo (giorni)**. È una presa visione, non un consenso. Senza un testo vostro, il visitatore legge «Ho letto l'informativa privacy» nella sua lingua. Con **Aggiungi una lingua** scrivi il testo per una lingua, con il solo codice della lingua (`it`, `en`, `pt`…: chi usa `pt-BR` o `pt-PT` legge `pt`): le parole tra [parentesi quadre] diventano il link all'informativa, [parole](https://…) rimandano a un'altra pagina, come le condizioni d'uso. Per aggiungere una frase, ad esempio per i minori, incolla il testo completo approvato dal responsabile della protezione dei dati. **Chiedila anche prima di** aggiunge **Una nuova conversazione** e **Una ricerca** (la ricerca della scheda Aiuto e le ricerche dal vostro sito): entrambe spente di default. Non sostituisce l'avviso sull'intelligenza artificiale.
- **Lingue delle risposte**: **La lingua del visitatore** (la scelta predefinita: l'assistente risponde nella lingua in cui il visitatore scrive) oppure **Solo alcune lingue**: sempre nella lingua principale del widget (quella della **Lingua predefinita dell'interfaccia**, o dell'installazione se è automatica) e nelle lingue selezionate. Una domanda in un'altra lingua riceve la risposta nella lingua della pagina, se è tra quelle scelte, altrimenti nella lingua principale; la prima volta, sopra la risposta, il visitatore legge nella sua lingua in quali lingue risponde l'assistente (per esempio «Rispondo solo in italiano.»). **Sotto le risposte in un'altra lingua, indica la lingua del testo ufficiale** aggiunge, sotto una risposta che cita pagine scritte in un'altra lingua, una riga come «Testo ufficiale in italiano: [1]» (con entrambe le scelte).
- **Link nella schermata iniziale**: al massimo 6 (pagine di aiuto, modulo di contatto, servizi online), ognuno con un'icona.
- **Testi in altre lingue**: come per gli assistenti (vedi [Testi in altre lingue](#testi-in-altre-lingue)), **+ Aggiungi una lingua** aggiunge una scheda con gli stessi testi in un'altra lingua: testo del pulsante e messaggio di invito, testi e link della schermata iniziale, messaggio per chi non ha effettuato l'accesso. Un indirizzo lasciato vuoto (link dell'avviso, informativa privacy, pagina di accesso) usa quello principale, e senza link propri compaiono i link principali. Con testi in altre lingue scegli una **Lingua predefinita dell'interfaccia** invece di **Automatica**: i testi principali hanno bisogno di una lingua.
- **Limite giornaliero di token**: il massimo di token che il widget può usare in un giorno, contati solo per questo widget. Se vuoto, vale il limite indicato in **Impostazioni**. Una volta esaurito, il widget risponde solo con citazioni e link dalle tue fonti finché il conteggio non riparte (ogni giorno alle 00:00 UTC; il «?» sotto il campo indica l'ora sul tuo orologio). Contano anche le risposte di conversazioni eliminate in seguito.

### Funzioni

- **Pulsanti di valutazione**, **Mostra le fonti**, **Cronologia delle conversazioni**.
- **Memorizzazione della conversazione**: **Nel browser (anche dopo la chiusura)** oppure **Solo nella scheda aperta**, che cancella la conversazione alla chiusura della scheda. Usa la seconda sui computer condivisi (biblioteche, sportelli al pubblico, postazioni self-service).
  - Con **Solo nella scheda aperta**, **I visitatori possono conservare una conversazione sul proprio dispositivo** (disattivato di norma) aggiunge **Conserva per 7 giorni** al menu della chat: solo quella conversazione si riapre dopo la chiusura del browser, per i **Giorni di conservazione sul dispositivo** (da 1 a 30 giorni di calendario, 7 di norma) da quando il visitatore l'ha scelta; il menu mostra la data di scadenza. Finisce prima se il visitatore sceglie **Non conservare più** o la elimina. Se ne conserva una alla volta: conservarne un'altra sostituisce la precedente, e la chat lo dice. Quello che resta sul dispositivo apre solo quella conversazione. Nel frattempo chiunque usi lo stesso browser può aprirla: se il sito si usa anche da computer pubblici, attiva anche **Chiedi alla chiusura della chat**; sui chioschi lascia l'opzione disattivata. Non è offerto ai visitatori autenticati. Nella console ogni conversazione risulta di un visitatore a sé.
  - **Chiedi alla chiusura della chat** (disattivato di norma, con l'opzione precedente): la prima volta che il visitatore chiude la chat o sceglie **Nuova conversazione**, dopo una domanda e la sua risposta, la chat chiede se conservare la conversazione su questo dispositivo e invita a scegliere «Sì» solo sul proprio. «No» la cancella dal dispositivo; se c'è una richiesta lasciata al team, la conversazione resta nella scheda aperta e la richiesta al team. Chi chiude la scheda o il browser non riceve domande e non lascia nulla della conversazione sul dispositivo. I widget creati dal modello **Servizi pubblici** dalla 1.0.56 hanno la conservazione e la domanda già attive; quelli creati prima restano come sono. Sul server le conversazioni restano per il periodo di conservazione indicato in **Impostazioni**, indipendentemente dalla scelta dei visitatori.
- **Dettatura vocale** (disattivata di base): un pulsante con il microfono. Il riconoscimento lo fa il browser: Chrome ed Edge inviano l'audio al servizio online del produttore. La chat ascolta finché il visitatore preme **Fatto** o **Annulla la dettatura** (Esc), si ferma da sola dopo 8 secondi di silenzio o 2 minuti e conserva ciò che il visitatore scrive nel frattempo.
- **Allegati** (disattivati di base, anche in tutti gli assistenti pronti della **Configurazione rapida**): i visitatori possono allegare file (PDF, Word, testo) e screenshot per l'assistente. Per le immagini serve un modello che le supporti. Le immagini sono salvate senza posizione e dati della fotocamera. Con l'oscuramento dei dati personali attivo, il testo dei file viene oscurato; le immagini no.
- **File agli operatori** (disattivato di base, anche per i widget creati prima della 1.0.50): mentre un operatore del tuo ufficio segue una conversazione, i visitatori possono inviargli immagini e documenti, anche quelli che l'assistente non sa leggere (un PDF scansionato). I file arrivano all'ufficio e restano con la conversazione.
- Se attivi dettatura vocale, allegati, file agli operatori o il modulo per lasciare un recapito, ricordati di scriverlo nell'informativa privacy: [che cosa scrivere](privacy-e-dati.md#che-cosa-scrivere-nellinformativa).
- **Schede del centro assistenza**: schede Inizio, Conversazioni e Aiuto; in Aiuto i visitatori consultano i contenuti come articoli.
- **Aiuti alla lettura** (in **Messaggi**; attivi di base con lo stile **Istituzionale**, spenti con gli altri): **Testo più grande (A+)** aggiunge **Dimensione del testo** al menu della chat (normale, grande, molto grande), che resta sul dispositivo del visitatore per le pagine e le visite successive; **Lettura ad alta voce delle risposte** aggiunge accanto al pulsante per copiare ogni risposta un pulsante con l'altoparlante, che la legge con una voce installata sul dispositivo del visitatore e si ferma se premuto di nuovo o alla chiusura della chat. Il testo non viene inviato altrove; se il dispositivo non ha una voce per la lingua della chat, il pulsante non compare.
- **Modulo per lasciare un recapito** (disattivato di base): quando nessuno del team può rispondere (dopo l'**Attesa massima**, o fuori dagli **Orari degli operatori** con **Mostra i contatti**), il visitatore può lasciare un indirizzo e-mail o un numero di telefono e un breve messaggio, con una riga che spiega perché e il link all'informativa privacy del widget. Arriva in **Richieste all'operatore** («Recapito lasciato», visibile a proprietari, amministratori e operatori, che rispondono ai visitatori; redattori e analisti non lo vedono) e nel webhook `handoff.requested`, e viene cancellato con la conversazione. A un indirizzo e-mail lasciato, il team può rispondere da **Richieste all'operatore** con **Invia per e-mail** (a nome del tuo ente; solo se il server invia e-mail e finché **Impostazioni → Risposta per e-mail** è attiva, come di base). Imposta un'**E-mail dell'ufficio** nel passaggio a un operatore dell'assistente o nei contatti del gruppo, così le risposte dei visitatori arrivano all'ufficio; se manca, l'e-mail dice che le risposte non vengono lette.

### Ottenere il codice e provare

- **Incorpora** mostra la riga di codice da inserire nel sito, con il pulsante **Copia**. Vedi [integrazione nel sito](integrazione-sito.md).
- **Apri la prova** apre una pagina di prova, ospitata sul server dell'assistente, con questo widget: puoi provarlo prima che il codice sia nel sito. La pagina usa la lingua predefinita del widget o, se non è impostata, quella della console.

**Che cosa dovresti vedere.** Ogni widget pubblicato ha almeno un sito autorizzato; **Apri la prova** mostra la chat con l'aspetto scelto e risposte corredate di fonti.

### Pannelli di amministrazione in React

Per un'applicazione interna fatta con React (un pannello di amministrazione, un gestionale) gli sviluppatori possono usare il pacchetto `@m-ai-a/react` al posto della riga di codice: la chat compare in un riquadro laterale della pagina, sempre aperta, oppure come pulsante, e l'assistente può aprire le schede dell'applicazione. Nella console non cambia niente: serve un widget come per un sito, con l'indirizzo del pannello tra i **Siti autorizzati** (ad esempio `https://gestione.example.com`), e valgono le sue impostazioni di aspetto e funzioni. Se il pannello riconosce chi lo usa, consegna agli sviluppatori il segreto di identità del widget (mostrato alla creazione), come per un sito con accesso.

Il pacchetto si scarica dal server dell'assistente, all'indirizzo `/widget/m-ai-a-react.tgz` (ad esempio `https://assistant.example.com/widget/m-ai-a-react.tgz`), ed è sempre quello della versione installata; ogni versione è anche tra i file della sua release su GitHub. Le istruzioni tecniche sono in [React](../../react.md).

### Sospendere la chat

Per fermare subito la chat, per esempio durante un problema, mentre una fonte della base di conoscenza dà risposte sbagliate o finché non è risolto un problema di un modello di IA, premi **Sospendi** nella riga del widget (o in cima a **Modifica**). Solo un **Proprietario** o un **Amministratore** può sospendere e riprendere. La sospensione ferma solo questo widget: gli altri widget dello stesso assistente, e gli strumenti di IA che usano una chiave **Contenuti per strumenti di IA (MCP)**, continuano a ricevere risposte, quindi sospendi ogni widget che deve fermarsi. Scegli che cosa vedono i visitatori:

- **Nascondi la chat** (la scelta predefinita): le pagine aperte da quel momento non mostrano il pulsante della chat (entro un minuto). Se il sito apre la chat da un suo pulsante o link, il visitatore legge «L'assistente è sospeso per il momento. Riprovare più tardi.» nella sua lingua.
- **Mostra un avviso**: il pulsante resta, senza il messaggio di invito, e la chat mostra la stessa frase al posto della casella di testo. Sceglilo quando i visitatori devono sapere dove trovare aiuto.

In entrambi i casi la chat sospesa mostra anche l'**Avviso** e i **Link nella schermata iniziale** del widget: scrivi lì il motivo e gli altri canali (il telefono di un ufficio, un modulo di contatto) prima di sospendere. La finestra di sospensione dice cosa leggeranno i visitatori di questo widget, in base ai suoi testi principali; quando solo alcune lingue hanno un avviso o dei link propri, nomina le lingue i cui visitatori li vedono. Quando i testi principali non hanno un avviso, **Mostra un avviso** offre **Sospendi e aggiungi un avviso**: il widget viene sospeso subito, con l'avviso (finché non ne salvi uno, i visitatori leggono che la chat è sospesa, con i link del widget se i testi principali li hanno), e si apre il suo campo **Avviso**. L'avviso resta nella schermata iniziale anche dopo la ripresa: toglilo quando hai finito. Mentre è sospeso, **Cambia cosa vedono i visitatori** offre allo stesso modo **Aggiungi un avviso**.

Mentre il widget è sospeso:

- L'assistente non risponde a nessuno: le nuove domande vengono rifiutate subito, anche in una chat già aperta (alla domanda successiva l'avviso di sospensione, l'**Avviso** e i link prendono il posto della casella di testo, sotto la conversazione, che resta leggibile; la domanda vi resta segnata «Non inviata» e il suo testo aspetta nella casella che la chat riparta) e nelle pagine che mostrano ancora il pulsante. Anche la ricerca e il centro assistenza sono chiusi (se il server gira in più istanze, le altre si adeguano entro circa 5 secondi).
- Dal momento in cui la sospensione è salvata (nel giro di millisecondi), per i visitatori di questo widget non parte più niente: niente viene inviato a un modello di IA (nemmeno a un modello di riserva quando uno non risponde), nessuno strumento viene eseguito (una ricerca nella base di conoscenza, un'azione come l'annullamento di un ordine, un passaggio nella pagina del visitatore) e un'azione che il visitatore conferma dopo non viene eseguita. Una risposta che il modello di IA sta già scrivendo quando premi **Sospendi** viene completata: di solito non le serve altro e il visitatore la riceve per intero; se poi le servisse uno strumento, si ferma lì. Una domanda che aveva già mostrato qualcosa al visitatore (del testo, o un passaggio completato) lo conserva: la risposta risulta interrotta e sotto compaiono l'avviso di sospensione, l'**Avviso** e i link del widget. Una che non aveva ancora mostrato niente (in attesa del suo turno quando il server è molto occupato, o ancora in preparazione) si chiude senza risposta: il visitatore vede l'avviso di sospensione sotto la domanda, il cui testo aspetta anche nella casella che la chat riparta. Nessuna di queste conta come risposta non riuscita (né in **Panoramica** né altrove); **Conversazioni** le segna come «interrotta dalla sospensione», sulla risposta iniziata o, se non c'era, sulla domanda del visitatore.
- Le conversazioni già seguite da una persona del team, o in attesa di una persona, continuano in **Richieste all'operatore**, e da lì il team può ancora prendere in carico una conversazione: il visitatore la vede al posto dell'avviso di sospensione. Una richiesta di parlare con una persona in una conversazione già iniziata arriva comunque al team, senza il riassunto dell'IA. Se nel frattempo una persona restituisce una conversazione all'assistente, il visitatore legge che l'operatore ha lasciato la conversazione, con l'avviso di sospensione consueto. Finché nessuno segue la conversazione (dopo una restituzione, o prima che qualcuno prenda la richiesta), l'avviso di sospensione, l'**Avviso** e i link prendono il posto della casella di testo, perché quello che il visitatore scrive non arriverebbe a nessuno. Mentre la richiesta aspetta, l'avviso di sospensione dice che resta in coda e che un operatore può ancora rispondere. Quando una persona prende la conversazione, la chat torna; se poi chiude la richiesta, torna l'avviso di sospensione e il visitatore legge solo che la richiesta è chiusa.
- Gli strumenti di IA del tuo team continuano a funzionare: **Bozza con l'IA** in **Richieste all'operatore** e i riepiloghi per argomento in **Analisi** non sono la chat dei visitatori.
- La riga mostra **Sospeso**, da quando e chi l'ha sospeso. **Panoramica → Da controllare** e la verifica prima della pubblicazione (un **Consiglio** che nessuno può confermare) te lo ricordano finché non riprendi.
- Salvare il modulo del widget non lo riprende e non cambia il modo della sospensione. Per passare da «chat nascosta» ad «avviso» o viceversa, apri **Modifica** e premi **Cambia cosa vedono i visitatori**: la chat resta sospesa. Se nel frattempo qualcun altro ha ripreso il widget, il modulo dice chi e quando e non lo sospende di nuovo.

**Riprendi** chiede una conferma (se il widget ha degli avvisi, mostra quello dei testi principali e nomina le lingue che ne hanno uno proprio, perché restano tutti nella schermata iniziale anche dopo la ripresa, e dice dove toglierli se non servono più: con **Modifica** nell'elenco, dai campi **Avviso** nel modulo del widget). Domande, ricerca e centro assistenza funzionano di nuovo da subito, su ogni istanza del server; le pagine aperte da quel momento mostrano di nuovo la chat entro un minuto, e un visitatore che ha ancora sullo schermo l'avviso di sospensione vede la chat quando la riapre, almeno un minuto dopo che l'avviso è comparso. Sospensione e ripresa sono registrate nel **Registro delle attività** con chi le ha fatte e che cosa vedevano i visitatori.

### Verifica prima della pubblicazione

Non esiste un pulsante «pubblica»: la chat funziona appena il codice è nel sito. Per questo **Incorpora** mostra anche la **Verifica prima della pubblicazione**: che cosa è pronto e che cosa manca, ciascun punto con l'indicazione di che cosa fare e un pulsante che apre la pagina in cui farlo. La verifica compare anche dopo il salvataggio di un widget o di un assistente, se resta aperto qualcosa di bloccante (una volta sola: di nuovo solo se manca qualcos'altro o se lo stesso punto è aperto per un altro motivo), al termine della **Configurazione rapida** (solo i punti bloccanti ancora aperti) e nella **Panoramica**.

- **Da fare** (in rosso): non pubblicare la chat senza averlo completato. Per esempio: nessun sito autorizzato, nessun indirizzo dell'informativa privacy, conversazioni conservate senza limiti di tempo, passaggio a un operatore attivo senza nessuno che riceva le richieste, base di conoscenza non aggiornata.
- **Consiglio** (in arancione): è opportuno farlo. Per esempio: nessun test di qualità, l'ultima esecuzione sotto la soglia oppure un altro modello di IA che risponde per primo da allora; un modello di IA vicino alla data di fine; non indicato come il modello contrassegna le risposte generate dall'IA; testi in altre lingue che i visitatori non leggerebbero come ti aspetti (vedi [Testi in altre lingue](#testi-in-altre-lingue)); una domanda suggerita a cui la base di conoscenza non risponde, una lingua che resta senza domande suggerite quando le risposte sono solo citazioni, oppure un feed di domande suggerite la cui lettura non riesce da un giorno o i cui elementi stanno per sparire (vedi [Domande suggerite e fonti](#domande-suggerite-e-fonti)); una fonte letta solo in parte, o con un elenco molto più corto da accettare; il widget è sospeso (vedi [Sospendere la chat](#sospendere-la-chat)); nessun contatto per la sicurezza nei dati del fornitore (vedi [Dati del fornitore](#dati-del-fornitore)).
- **Decide una persona**: il server non può saperlo, quindi non li segna mai come completati. Per i siti che possono usare anche i minorenni (servizi pubblici, scuole): la conferma che le protezioni sono attive e che le condizioni d'uso del modello di IA consentono questi utenti. Chi ha la risposta preme **Conferma…** e indica chi ha deciso e in base a quale documento; la console registra il nome e la data, e **Annulla la conferma** riapre il punto. La nota resta anche nel registro delle attività e parte con l'evento webhook `audit.recorded`, se inviate gli eventi del registro a un altro sistema.
- **Quando firmi il contratto**, in fondo all'elenco: la **Verifica del responsabile della protezione dei dati (DPO)**, dove annoti chi ha verificato l'informativa privacy e il modo in cui la chat tratta i dati dei visitatori. Serve per i documenti del contratto: la chat funziona anche senza e il punto non viene contato tra quelli da completare. Lo confermi una volta sola. Se poi cambia un'impostazione che riguarda i dati dei visitatori, la conferma resta e il punto lo segnala: con **Aggiorna la conferma…** la rinnovi, partendo dalla nota già scritta. Le impostazioni che contano sono: l'assistente del widget e i siti autorizzati (per un canale, il servizio di messaggistica e il suo indirizzo); i modelli e i servizi di IA che ricevono i dati, quando se ne aggiunge uno; l'oscuramento dei dati personali, la durata di conservazione e la memoria; il passaggio a un operatore e i webhook; l'indirizzo dell'informativa e la presa visione; la cronologia, i commenti alle valutazioni e il riepilogo settimanale; azioni, server MCP e siti ufficiali; allegati, voce e accesso riservato. Testi, tono, fonti e aspetto non contano. Se per la tua installazione deve essere un punto da fare, l'assistenza tecnica può impostarlo sul server (`READINESS_PRIVACY_REVIEW=block`): allora viene contato e si riapre a ogni modifica di quelle impostazioni.
- **Conferma che è voluto…** compare su alcuni punti calcolati che possono essere una scelta: le risposte con sole citazioni (nessun modello di IA), un avviso scritto da te, in una qualsiasi delle lingue offerte dal widget, che dice con altre parole che le risposte vengono dall'IA (la verifica riconosce «intelligenza artificiale», «IA», «chatbot», «assistente virtuale» e gli stessi termini nelle altre lingue del widget; «automatico» da solo non indica l'IA), oppure una protezione del modello di partenza disattivata di proposito.
- Una conferma vale per ciò che copriva: il testo dell'avviso (e quelli delle altre lingue), le protezioni e, per i siti che possono usare anche i minorenni, i modelli di IA che possono scrivere le risposte. Se uno di questi cambia, il punto si riapre e mostra chi lo aveva confermato: controllalo e conferma di nuovo. Una conferma vale per ciò che hai letto: se qualcuno salva una modifica del punto mentre lo stai confermando, non viene confermato nulla e la finestra mostra il punto com'è ora, da leggere prima di confermare.

**Errori frequenti.**

- Un indirizzo con il protocollo sbagliato (`http` invece di `https`): la chat non compare nel sito. Il percorso (`/servizi` in `https://www.example.com/servizi`) invece viene tolto da solo al salvataggio, e `https://` viene aggiunto se manca.
- Dimenticare il sito di prova o la versione dell'indirizzo senza `www`.
- Scegliere **Solo chi ha effettuato l'accesso** prima che il gruppo web abbia collegato l'accesso: tutti i visitatori vedono il messaggio di accesso.
- Un limite giornaliero così basso che nel pomeriggio le risposte diventano citazioni.

**Che cosa non fare.**

- **Eliminare** un widget in uso. **Non si può annullare**: la chat sparisce da ogni sito che usa il suo codice e tutte le sue conversazioni vengono eliminate. Può farlo solo il **Proprietario**.
- **Rigenera il segreto** senza gli sviluppatori. Il vecchio segreto smette subito di funzionare e gli utenti autenticati vengono trattati come non autenticati finché il sito non usa quello nuovo. Fallo solo con un motivo preciso (ad esempio se il segreto è stato divulgato), insieme a loro.
- Lasciare `*` nei **Siti autorizzati**, o svuotare l'elenco di un widget pubblicato (la chat risulta bloccata ovunque).

## Messaggistica

In **Messaggistica** l'assistente risponde anche su un servizio di messaggistica: le persone scrivono al bot Telegram o al numero WhatsApp dell'ente, l'assistente risponde lì con la stessa base di conoscenza, e chi chiede di parlare con una persona arriva in **Richieste all'operatore**, come dal sito. Ogni canale è **spento** finché non lo accendi. La documentazione tecnica, in inglese, è in [channels](../../channels.md).

### Creare un canale

1. **Messaggistica → Nuovo canale**: nome, **Assistente**, lingua e **Canale** (Telegram, WhatsApp o il **Simulatore**, che non richiede nessun account esterno). **Crea** apre il modulo del canale.
2. In **Connessione** compila i campi del servizio; sotto ciascuno, **Dove trovarlo** apre la pagina del fornitore che lo spiega. I token e le chiavi segrete si possono solo scrivere: dopo il salvataggio il campo mostra «Salvato: lascia vuoto per mantenerlo».
3. In **Risposte** indica l'**Informativa privacy** (l'indirizzo compare sotto l'avviso sull'IA all'inizio di ogni conversazione) e, se vuoi, attiva **Chiedi di confermare l'informativa privacy prima della prima domanda**. **Permetti di lasciare la richiesta al team** lascia lasciare la richiesta quando nessun operatore risponde in tempo o fuori dagli orari degli operatori: il team risponde nella stessa chat.
4. Premi **Accendi** in **Stato**: il modulo viene salvato e il canale si accende solo se è pronto. Poi **Prova la connessione**.

**Telegram.** In Telegram apri **@BotFather**, invia `/newbot` e scegli nome e nome utente (finisce con `bot`): BotFather risponde con il **Token del bot**. Incollalo nel modulo, mai in una chat o in una mail. **Accendi** registra da solo l'indirizzo del server presso Telegram. **Rispondi nei gruppi** è spento: il bot risponde solo nelle chat private.

**WhatsApp, con il numero di prova di Meta.** In [developers.facebook.com](https://developers.facebook.com/apps) crea un'app di tipo **Business** con il prodotto **WhatsApp**: Meta dà un numero di prova e un token temporaneo (24 ore). Da **WhatsApp → API Setup** copia l'**ID del numero di telefono** e aggiungi il tuo telefono tra i destinatari; da **App settings → Basic** copia la **Chiave segreta dell'app**. Incolla i tre valori e salva: il modulo mostra l'**Indirizzo da incollare presso il fornitore** e il **Token di verifica**. Incollali in **WhatsApp → Configuration** di Meta (**Callback URL** e **Verify token**), premi **Verify and save**, iscriviti al campo **messages**, poi **Accendi**. Per l'uso reale serve un token permanente di un utente di sistema e un numero dell'ente; Meta fa pagare i messaggi oltre quelli gratuiti.

**Che cosa dovresti vedere.** Nella riga del canale **Attivo**; in **Stato** «In attesa del primo messaggio: scrivi al canale da un telefono.» finché non arriva il primo messaggio, poi l'ora dell'ultimo messaggio ricevuto e inviato.

### Provare con il simulatore

Un canale **Simulatore** mostra **Prova** nella sua riga: scrivi come da un telefono e leggi le risposte come le leggerebbe la persona, con le fonti, i pulsanti e la richiesta di parlare con una persona. Serve per dimostrazioni e per la formazione del team, senza alcun account esterno.

### Che cosa legge la persona

- All'inizio di ogni conversazione l'avviso che le risposte vengono dall'IA e l'indirizzo dell'informativa privacy (e, se attiva, la richiesta di confermarla prima della prima domanda).
- La risposta intera quando è pronta (su Telegram con «sta scrivendo…» mentre viene scritta) e sotto **Fonti**, una riga per pagina citata.
- Le opzioni come pulsanti su Telegram, come elenco numerato su WhatsApp («Per scegliere, rispondere con il numero»).
- Se chiede di parlare con una persona: prima la domanda «Parlare con un operatore?» con Sì e No; dopo il Sì, il messaggio del passaggio a un operatore e un'opzione per annullare. Se nessuno risponde entro il tempo di attesa dell'assistente, o fuori orario, i contatti dell'ufficio e, se attivo, l'opzione di lasciare la richiesta.
- Le risposte dell'operatore precedute dal suo nome; una riga quando la richiesta è chiusa o la conversazione torna all'assistente.

### Spegnere un canale

**Spegni** chiede conferma: chi scrive legge che l'assistente è sospeso, e quello che scrive nel frattempo non riceve risposta dopo. Le conversazioni già seguite da una persona continuano. **Accendi** lo riaccende.

### Nelle richieste all'operatore

Le richieste da un canale mostrano il canale (per esempio **Telegram**) e, per chi può rispondere, il numero o l'ID chat della persona. **Richiesta lasciata** indica una richiesta lasciata in un canale: rispondi nella conversazione, la persona riceve la risposta nella sua app. Su WhatsApp una risposta inviata più di 24 ore dopo l'ultimo messaggio della persona non viene consegnata: sopra il campo di risposta la conversazione dice fino a quando una risposta arriva alla persona, oppure che la finestra è chiusa. Sotto una risposta scritta dopo compare **Non consegnato**, con il motivo; parte se la persona scrive di nuovo entro 7 giorni (`CHANNEL_KEPT_DAYS` del server), e **Ritira la risposta** la annulla.

**Trova una persona** (in fondo a **Messaggistica**) cerca per numero o ID chat; **Cancella i dati di questa persona** elimina le sue conversazioni e il suo numero. **Non si può annullare.**

**Errori frequenti.**

- **Accendi** rifiutato: manca un campo obbligatorio (il modulo dice quale), oppure i segreti sono stati salvati con un'altra chiave del server e vanno inseriti di nuovo.
- Telegram: «Il fornitore chiama solo indirizzi https://»: l'indirizzo pubblico del server non è `https`. Va corretto con l'assistenza tecnica.
- WhatsApp: Meta non verifica l'indirizzo perché il token di verifica incollato non è quello del modulo.

**Che cosa non fare.**

- Incollare un token o una chiave segreta in una chat, una mail o un documento: si scrivono solo nel modulo.
- Dimenticare di nominare il servizio (Telegram o Meta) nell'informativa privacy: riceve tutti i messaggi del canale. Vedi [che cosa scrivere](privacy-e-dati.md#che-cosa-scrivere-nellinformativa).
- **Eliminare** un canale in uso: **non si può annullare** e le sue conversazioni vengono eliminate. Può farlo solo il **Proprietario**.

## Base di conoscenza

**A che cosa serve.** Raccoglie le fonti da cui nascono le risposte. Ogni fonte ha un tipo:

| Tipo | Che cosa legge | Quando si aggiorna |
| --- | --- | --- |
| **Sito web (segue i link)** | Una pagina di partenza e le pagine collegate, sullo stesso sito e nella stessa cartella; rispetta il file `robots.txt` del sito | Secondo la programmazione, oppure quando premi **Aggiorna ora** |
| **Sitemap o llms.txt** | Tutte le pagine elencate in un file `sitemap.xml` o `llms.txt` | Come sopra |
| **Pagina singola** | Una sola pagina | Come sopra |
| **API (JSON)** | Un elenco pubblicato da un vostro sistema (notizie, eventi, servizi, prodotti): ogni elemento diventa un documento | Come sopra |
| **Domande suggerite (feed)** | Un elenco di domande suggerite pubblicato da un vostro sistema, come i contenuti più ricercati di un portale. Non viene mai cercato: gli assistenti ne mostrano gli elementi come domande suggerite | Come sopra (ogni giorno, per impostazione predefinita) |
| **Documenti caricati** | I file che carichi (PDF, Word `.docx`, Markdown, HTML, testo, CSV o JSON; fino a 25 file e 100 MB alla volta, 20 MB ciascuno, una pagina HTML o un file Word fino a 8.388.608 caratteri di HTML (script, stili, commenti e noscript esclusi), 100.000 elementi o 200.000 testi tra i tag) e i documenti inviati dai vostri sistemi | Quando carichi |
| **Risposte verificate** | Domande con la risposta scritta dalla redazione | Quando salvi |

L'elenco mostra **Fonte**, **Accesso** (chi può leggerla), **Stato** (**pronta**, **in coda**, **aggiornamento in corso**, **aggiornata**, **aggiornata in parte**, **elenco da accettare** o **da confermare** in arancione quando l'ultimo aggiornamento ha tenuto ciò che non ha potuto leggere, o quando un elenco molto più corto o un indirizzo cambiato attende te (la riga sotto dice perché, vedi [Sitemap, llms.txt e siti grandi](#sitemap-llmstxt-e-siti-grandi)), **aggiornamento non riuscito**, con il motivo e che cosa fare; le parole del server sono in **Dettagli tecnici**), **Documenti** e **Ultimo aggiornamento**, con i pulsanti **Documenti** (o **Risposte**), **Carica file**, **Modifica**, **Aggiorna ora** ed **Elimina**. In fondo alla pagina c'è **Prova la ricerca**.

### Aggiungere un sito web

1. Premi **Aggiungi una fonte**.
2. **Nome** (ad esempio «Pagine dei servizi») e **Tipo**: **Sito web (segue i link)**.
3. **URL**: la pagina di partenza della sezione da coprire, ad esempio `https://www.example.com/servizi/`. Vengono lette solo le pagine contenute in quella cartella. Non inserire mai una chiave o un token: gli indirizzi delle sue pagine vengono mostrati ai visitatori come fonti.
   **Controlla il sito**, sotto l'indirizzo, dice prima di aggiungerlo che cosa si può leggere (richiede al massimo un minuto): quante pagine ha, quante non vengono lette perché il sito le chiude ai programmi automatici (file `robots.txt`) o perché mostrano i contenuti solo con JavaScript, e se sono più del **Numero massimo di pagine**. Mostra anche le cartelle più grandi del sito: spunta quelle che non servono alle risposte, e dice quante pagine restano da leggere. Una cartella che non è in elenco, ad esempio un solo anno delle notizie (`/notizie/2019/`), si scrive dopo, in **Documenti**. Il controllo non salva nulla, e si può saltare. Per una **Sitemap** o una **Pagina singola** funziona allo stesso modo; se l'indirizzo è quello di una sitemap e il tipo è un altro, il controllo lo dice e propone il tipo giusto.
4. **Chi può leggerla**: lascia **Tutti** per i contenuti che chiunque può leggere.
5. **Numero massimo di pagine** (200 per impostazione predefinita) e **Aggiornamento automatico**: **Solo manualmente**, **Ogni 6 ore**, **Ogni giorno** oppure **Ogni settimana**. **Ogni giorno**, già selezionato, va bene per la maggior parte dei siti.
6. **Quale assistente deve usarla?** Una fonte cambia le risposte solo quando un assistente la usa: scegli quali. Se c'è un solo assistente, è già scelto. Possono farlo solo il **Proprietario** e l'**Amministratore**: il **Redattore** lo chiede a uno di loro.
7. Premi **Aggiungi**. Un messaggio dice che la prima lettura è iniziata. La lettura avviene in background; la pagina si aggiorna da sola finché lo stato non diventa **aggiornata**.

Finché nessun assistente la usa, la riga della fonte dice in arancione **Nessun assistente la usa**. **Scegli l'assistente**, lì accanto, rimedia subito; lo stesso elenco è in **Assistenti → Modifica → Fonti**.

Se poi correggi l'indirizzo o il numero di pagine con **Modifica**, la rilettura parte da sola: «Salvato. Rilettura in corso.» Se la fonte si sta già aggiornando, parte alla fine. Fino ad allora le risposte usano le pagine lette prima, e se il nuovo indirizzo non si può leggere restano quelle. Se alcuni documenti sono fuori dal nuovo indirizzo di un sito, ad esempio perché comprende solo una cartella, il messaggio dice quanti: restano come sono, e dopo la lettura lo stato è **da confermare**. Se l'indirizzo è giusto, premi **Elimina 5 documenti** (il pulsante dice quanti): la domanda mostra il vecchio e il nuovo indirizzo e i primi titoli, e alla fine un messaggio dice quanti ne sono stati eliminati. Se è sbagliato, correggilo con **Modifica**: non si perde nulla. Cambiare solo il nome, la descrizione o chi può leggerla non fa rileggere nulla.

### Caricare file

1. **Aggiungi una fonte**, tipo **Documenti caricati**, scegli l'assistente che deve usarla e premi **Aggiungi**. Si apre subito il caricamento.
2. Scegli i file e premi **Carica**. Per ogni file compare «salvato», «invariato» oppure un errore. Per aggiungerne altri in seguito, premi **Carica file** sulla riga della fonte.
3. Un file con lo stesso nome sostituisce la versione precedente. Se per quel documento avevi scelto **Non usare**, le risposte non usano nemmeno il nuovo file: l'elenco lo segna **salvato, non usato**, con **Usa di nuovo** lì accanto. I PDF scansionati vanno prima elaborati con il riconoscimento del testo (OCR). I file caricati esistono solo nel database dell'assistente: conserva gli originali.

### Controllare che cosa è stato letto

- **Documenti** elenca i documenti della fonte, con indirizzo e data; si cercano con le parole del titolo o dell'indirizzo, in qualsiasi ordine. Per una fonte manuale puoi anche incollare un testo in **Aggiungi o sostituisci un documento**.
- **Leggi**, accanto a un documento, mostra il testo da cui l'assistente risponde, senza immagini, menu e grafica, e il giorno in cui è stato letto. Quello che lì manca, l'assistente non lo sa: se una pagina si vede bene sul sito ma qui è vuota o incompleta, probabilmente il contenuto compare solo con JavaScript. **Apri la pagina originale** la apre sul sito, per confrontare. Anche il titolo di un documento ne apre il testo.
- **Da una risposta sbagliata al suo testo**: in **Conversazioni** e in **Richieste all'operatore**, **Dettagli** accanto a una risposta elenca prima i documenti che la risposta cita (**Citate nella risposta**), poi quelli che la ricerca ha solo trovato. **Leggi il testo** apre ciascuno come lo ha l'assistente, per chi può leggere quella fonte; lì si può scegliere **Non usare questo documento**. Se il testo è cambiato dopo la risposta, lo dice.
- Mentre una fonte viene letta, i suoi **Documenti** dicono **Lettura in corso…**; alla fine **Aggiorna l'elenco** mostra le novità.
- **Prova la ricerca** (in fondo alla pagina): scegli un assistente, scrivi una domanda come la scriverebbe un visitatore, aggiungi se serve dei gruppi di accesso e premi **Cerca**. Vedi gli estratti che l'assistente leggerebbe. Se tra questi non c'è la pagina giusta, l'assistente non potrà rispondere bene: correggi prima la fonte.

### Vedere quali documenti sono citati

In **Documenti**, la colonna **Citato** dice in quante risposte ai visitatori l'assistente ha citato ogni documento, e quando è successo l'ultima volta. Con **Risposte** scegli il periodo (ultimi 30 giorni, 90 giorni o 12 mesi); la riga sopra l'elenco dice in quante risposte, e su quante, la fonte è citata; il suo «?» dice da quale giorno a quale si è contato. Sul telefono **Mostra** e **Risposte** sono dietro **Filtri**, accanto alla ricerca.

- **Mostra: Citati, dal più citato** elenca le pagine su cui si reggono le risposte: sono le prime da tenere corrette e aggiornate.
- **Mostra: Mai citati** elenca quelle che nessuna risposta del periodo ha citato. Possono essere pagine superate, per cui scegliere **Non usare**, pagine lette male (controlla con **Leggi**), o pagine buone di cui nessuno ha ancora chiesto. Un documento aggiunto da poco ha avuto meno tempo: accanto a «mai» c'è il giorno in cui è stato aggiunto.

Contano solo le risposte complete dell'assistente ai visitatori: non le anteprime, le prove, né i messaggi degli operatori. Una risposta che cita due volte lo stesso documento conta una volta. Le conversazioni cancellate non si contano più: se la tua organizzazione le conserva per 30 giorni, il periodo è di 30 giorni. Chi lavora solo su alcuni siti vede i numeri di quei siti.

### Non usare una pagina o una cartella

Una fonte legge anche pagine che non servono o che confondono: notizie di anni fa, un regolamento superato, pagine di prova. In **Documenti** scegli che le risposte non le usino.

- **Non usare**, accanto a un documento: le risposte smettono subito di usarlo, anche nelle conversazioni già aperte, nella ricerca del widget e nel centro assistenza. Vale per sempre: anche dopo ogni aggiornamento, quando il testo della pagina cambia, e quando la pagina passa a un altro indirizzo dello stesso sito con lo stesso titolo e lo stesso testo. Se la stessa pagina è in altre fonti che puoi modificare, non viene più usata nemmeno lì, e il messaggio dice quali. Se lavori su tutti i siti, vale anche per le fonti aggiunte in seguito: il loro elenco dice **La pagina a questo indirizzo era già «non usata».** Un altro documento della stessa fonte con lo stesso indirizzo cambia insieme a lei. Anche **Usa di nuovo** vale per sempre.
- Un indirizzo che cambia dopo il «?» è un'altra pagina: se scegli **Non usare** per `…/tari`, la versione inglese `…/tari?lang=en` resta in uso. Se non serve alle risposte, scegli **Non usare** anche per quella.
- Con **Usa di nuovo** le risposte la usano ancora, subito e con il testo più recente: una pagina non usata **resta aggiornata, ma non è usata nelle risposte**.
- **Non usare una cartella** (fonti sito web e sitemap) vale per tutte le pagine che stanno sotto un percorso, ad esempio `/notizie/2019/`: scegli tra le cartelle del sito o scrivi l'indirizzo. Se nella cartella che hai scritto non c'è nessun documento, il messaggio lo dice: controlla che sia scritta bene. Le risposte smettono subito di usare le sue pagine, che non vengono più lette, e il prossimo aggiornamento le elimina dall'elenco; non contano nel **Numero massimo di pagine**. Non si trovano più nemmeno le pagine raggiungibili **solo** da lì: se ne serve una, aggiungila come fonte **Pagina singola**. Con **Usa di nuovo** un aggiornamento la rilegge subito.
- Una pagina per cui hai scelto **Non usare** resta non usata anche quando la sua cartella torna in uso. Finché una cartella non è usata, le sue pagine non si possono usare una per una: va usata di nuovo la cartella.

**Non usare non è cancellare.** Il testo di una pagina non usata resta nel sistema e si vede in **Documenti**. Se una pagina va tolta davvero, per esempio perché contiene dati personali, falla togliere dal sito e poi **eliminala** in **Documenti**. Le risposte già date restano nelle conversazioni dei visitatori, ma l'assistente non le riprende più se citavano quella pagina. Una risposta verificata che rimanda alla pagina resta in uso: **Leggi** dice quante sono. Il **Registro delle attività** dice chi ha scelto **Non usare** o **Usa di nuovo**, e per che cosa.

Chi lavora solo su alcuni siti può scegliere **Non usare** soltanto nelle fonti usate esclusivamente dagli assistenti di quei siti. Chi ha il ruolo **Operatore**, **Analista** o **Visualizzatore** legge i documenti delle fonti che possono leggere **Tutti**, non quelli delle altre.

### Chi può leggerla

**Tutti**; **Chi ha effettuato l'accesso**: qualsiasi visitatore autenticato dal tuo sito; **Solo questi gruppi**: i visitatori autenticati il cui account appartiene a uno dei gruppi che indichi (i gruppi li stabilisce il gruppo web). L'API e le esportazioni li conservano come tag di accesso: `public`, `users` e i nomi dei gruppi. La modifica si applica subito a tutti i documenti della fonte.

### Descrizioni

Quando un assistente ha più fonti, scrivi in **Descrizione** (in **Aggiungi una fonte** o **Modifica**) che cosa contiene ciascuna, in poche parole e nella lingua dei visitatori, ad esempio «Uffici comunali: orari di apertura, indirizzi, telefoni ed e-mail di ogni ufficio». La ricerca usa le descrizioni per capire a quale fonte si riferisce una domanda: così una domanda sugli orari trova gli uffici prima dei tanti servizi che nominano un ufficio. Contano quando almeno due fonti ne hanno una: descrivile tutte. Verifica l'effetto con **Prova la ricerca**.

### Fonti API

Servono per gli elenchi che i vostri sistemi già pubblicano (notizie, eventi, servizi, orari). Solo **Proprietario** e **Amministratore** possono aggiungerle, modificarle o provarle, perché contengono le credenziali di un altro sistema; i redattori possono aggiornarle ed eliminarle. Di solito si configurano con l'assistenza tecnica e con la documentazione dell'API.

1. **Aggiungi una fonte**, tipo **API (JSON)**, **URL** dell'API.
2. In **Impostazioni dell'API**: **Intestazioni (facoltative)** per la chiave, se l'API la richiede (vengono salvate cifrate e dopo il salvataggio non vengono più mostrate); **Percorso degli elementi (facoltativo)** (dove si trova l'elenco nella risposta; vuoto se la risposta è già l'elenco); **Campo del titolo** e **Campi del contenuto**; **Campo ID (facoltativo)**, **Campo URL (facoltativo)**, **Campo della data di pubblicazione (facoltativo)**, **Campo dell'ultimo aggiornamento (facoltativo)**, **Campo della data dell'evento (facoltativo)** e **Campo della fine dell'evento (facoltativo)** (per gli eventi: il campo con la data dell'evento o con il primo e l'ultimo giorno, e l'ultimo giorno quando l'API lo dà in un campo a sé; l'assistente può così elencare e contare gli eventi di un periodo, come «eventi nei prossimi 30 giorni»; dopo il salvataggio premi **Aggiorna ora**), **Pagina degli eventi (facoltativa)** (la pagina del sito con tutti gli eventi, indicata quando un periodo ha più eventi di quanti la risposta ne elenca); **Ordine delle date** (**Prima il giorno (31/12/2026)** o **Prima il mese (12/31/2026)**, secondo come l'API scrive le date con l'anno in fondo); **Formato del contenuto**; **Modello di URL (facoltativo)** e **Modello del documento (facoltativo)**; **Paginazione**.
3. Premi **Prova**: vedi quanti elementi contiene la prima pagina e i primi documenti così come verranno salvati, senza salvare nulla. Una prova attende al massimo 10 secondi e non riprova quando l'API chiede di attendere: l'aggiornamento della fonte attende più a lungo, quindi anche un'API lenta si può aggiungere.
4. Premi **Aggiungi**.

Se l'API cambia (un campo rinominato, un elenco molto più corto), la fonte protegge ciò che ha già: non elimina nulla e l'errore sotto lo **Stato** (apri **Dettagli tecnici**) indica quale campo o quale conteggio controllare. Mostra il messaggio a chi gestisce quel sistema.

Quando l'elenco è davvero più corto (per esempio dati da eliminare per legge alla fine del periodo di pubblicazione), premi **Accetta l'elenco più corto** sotto lo **Stato** della fonte (la riga sopra il pulsante dice quanti elementi elenca ora l'API, e quanti ne elencava prima o quanti documenti contiene la fonte). Se modifichi le impostazioni di una fonte per restringerla (per esempio un filtro), l'aggiornamento successivo può rifiutare allo stesso modo l'elenco più corto: accettalo una volta. Vedi di nuovo questi numeri, quanti documenti verranno eliminati e i primi titoli; **Accetta e aggiorna ora** elimina esattamente quei documenti con quell'aggiornamento. Se a quel punto l'aggiornamento ne eliminerebbe altri (l'API elenca altri elementi), o non riesce a leggere l'API per intero, non viene eliminato nulla e la fonte propone il nuovo elenco. Se mentre la finestra era aperta un altro aggiornamento ha cambiato l'elenco, la tua accettazione non viene inviata: la finestra lo dice e, se c'è, mostra il nuovo elenco da controllare. Se è in corso un aggiornamento, la tua accettazione non viene inviata nemmeno allora; se qualcun altro ha accettato l'elenco, quell'aggiornamento può eliminare quei documenti: controlla la fonte quando è terminato. Possono accettare proprietari, amministratori e redattori; il **Registro delle attività** riporta chi l'ha fatto e quanti documenti sono stati eliminati.

### Sitemap, llms.txt e siti grandi

Una fonte **Sitemap o llms.txt** protegge le sue pagine allo stesso modo: se il file elenca all'improvviso meno della metà delle pagine dell'ultimo aggiornamento completo (un sito che invia un elenco troncato appare uguale), non viene eliminato nulla, lo stato è **elenco da accettare**, la riga sotto dice quante pagine elenca ora e quante prima, e la **Panoramica** lo mostra in **Stato e previsioni**. Se il sito ha davvero meno pagine, **Accetta l'elenco più corto** funziona come per le fonti API (sopra).

Anche un **sito web** tiene le sue pagine finché qualcuno conferma, quando all'improvviso ne ha meno della metà o la pagina di partenza non porta più a nessun'altra: succede quando il sito è in manutenzione, o quando per un po' mostra un avviso come «stiamo controllando il tuo browser». Apri il sito: se è tornato normale, premi **Aggiorna ora**; se ha davvero meno pagine, premi **Accetta l'elenco più corto**. Le pagine che il sito dichiara tolte, e quelle o le cartelle che hai scelto di non usare, non contano.

Lo stesso vale quando in **Modifica** cambi l'indirizzo di un sito e alcuni documenti ne sono fuori: lo stato è **da confermare**, e la riga sotto dice quanti sono. Premi **Elimina … documenti** solo se il nuovo indirizzo è giusto. Fino ad allora le risposte usano sia le pagine vecchie sia quelle nuove. Vengono eliminati esattamente i documenti contati nella domanda, oppure nessuno: nessuno se a quel punto l'aggiornamento ne eliminerebbe altri, o non riesce a leggere il sito per intero. In quel caso la fonte lo chiede di nuovo, con il nuovo numero.

Anche un aggiornamento che non è riuscito a leggere tutta la fonte non elimina nulla, tranne le pagine che ha trovato tolte dal sito (hanno risposto che non esistono più, o ora chiedono l'accesso): quelle vengono eliminate come in ogni aggiornamento, così una pagina ritirata per legge non aspetta una lettura completa. In quel caso la riga sotto lo **Stato** dice prima quante pagine sono state eliminate, e i motivi sotto dicono che non è stato eliminato nient'altro. Lo stato è **aggiornata in parte**, la riga sotto dice perché la lettura è stata parziale e cosa fare, e la **Panoramica** lo mostra in **Stato e previsioni**:

- **L'ultimo aggiornamento si è fermato al numero massimo di pagine (200) e ne ha trovate altre**: il sito ha più pagine del **Numero massimo di pagine**. Ogni aggiornamento legge le stesse pagine (prima le più vicine alla pagina di partenza); le altre mancano nelle risposte, e le pagine tolte dal sito restano finché un aggiornamento non legge tutto il sito. Aumenta il **Numero massimo di pagine** (**Modifica**, fino a 5000) o usa la pagina di partenza di una sezione più piccola.
- **L'ultimo aggiornamento si è fermato al numero massimo di pagine (200) e l'elenco ne contiene altre**: lo stesso per una sitemap o un llms.txt che elenca più pagine del **Numero massimo di pagine**. Aumenta il **Numero massimo di pagine**.
- **L'indice della sitemap elenca più file sitemap di quanti ne legga un aggiornamento (50)**: aggiungi come fonti separate i file sitemap che ti servono (ogni file elencato nell'indice ha un suo indirizzo).
- **Non è stato possibile leggere una sitemap indicata dal sito** (una fonte sito web; il suo indirizzo è sotto la riga): le pagine elencate solo in quella sitemap non vengono eliminate. Aggiorna di nuovo più tardi; se continua a non riuscire, chiedi a chi gestisce il sito di correggere la sitemap.
- **Non è stato possibile leggere una pagina, quindi le pagine collegate solo da lì non sono state raggiunte** (una fonte sito web): una pagina ha risposto con un errore o non ha risposto, oppure una pagina letta in passato ora chiede l'accesso (spesso un firewall), quindi le pagine sotto di lei restano (la pagina che chiede l'accesso viene eliminata). Aggiorna di nuovo più tardi; se continua a succedere, chiedi a chi gestisce il sito perché alcune pagine non si aprono.
- **Non è stato possibile leggere la pagina di partenza** (una fonte sito web; il suo indirizzo è sotto la riga): non viene eliminato nulla. Controlla l'indirizzo con **Modifica**; se il sito ha spostato la pagina, inserisci il nuovo indirizzo.
- **Una pagina è troppo grande per essere letta per intero: nella base di conoscenza c'è solo la parte iniziale. Le pagine collegate solo dal resto della pagina non sono state raggiunte, quindi non è stato eliminato nulla.** (una fonte sito web; l'indirizzo della pagina, o di una di esse, è sotto la riga): una pagina contiene più di quanto legga un aggiornamento (8.388.608 caratteri di HTML, script, stili, commenti e noscript esclusi, 100.000 elementi o 200.000 testi tra i tag, molto più delle pagine reali: Google ne legge 2 MB), quindi nella base di conoscenza c'è solo la parte iniziale e le pagine sotto il resto restano. Se serve anche il resto, chiedi a chi gestisce il sito di dividere la pagina. Per una fonte sitemap o llms.txt, o per una pagina di un sito web che chiede di non seguire i suoi link, la riga ha solo la prima frase, **Una pagina è troppo grande per essere letta per intero: nella base di conoscenza c'è solo la parte iniziale.**, e le pagine tolte dall'elenco o non più collegate vengono eliminate come sempre.

Una fonte sito web legge prima il file `robots.txt` del sito, dove il sito dice cosa si può leggere. Finché quel file risponde con un errore, le regole del sito non sono note: l'aggiornamento non legge nessuna pagina, non riesce e non cambia nulla; riprova da solo. Quando il sito non risponde affatto, l'aggiornamento non riesce allo stesso modo e la riga sotto lo **Stato** dice perché: controlla l'indirizzo. Quando quel file chiede ai programmi automatici di non leggere le pagine, l'assistente rispetta la richiesta: legge al massimo la pagina di partenza e lo dice; solo chi gestisce il sito può consentire la lettura.

Una fonte API che elenca più elementi del **Numero massimo di elementi** lo dice allo stesso modo: **L'ultimo aggiornamento si è fermato al numero massimo di elementi (200) e l'API ne elenca altri**. Aumenta il **Numero massimo di elementi**.

### Feed di domande suggerite

Un elenco pubblicato dai vostri sistemi con ciò che cercano i visitatori, come i contenuti più ricercati di un portale, può diventare domande suggerite. Solo **Proprietario** e **Amministratore** possono aggiungere, modificare o provare un feed, come per le fonti API: i suoi elementi arrivano a ogni visitatore.

1. **Aggiungi una fonte**, tipo **Domande suggerite (feed)**, **URL** dell'elenco.
2. In **Impostazioni del feed** i valori predefiniti leggono un feed `content_feed`; per un altro elenco modifica **Percorso degli elementi (facoltativo)**, **Campo del testo** (la frase che vedono i visitatori), **Campo della lingua (facoltativo)**, **Campo dell'ordine (facoltativo)**, **Campo della pagina (facoltativo)** e **Campo ID (facoltativo)**. **Lingua degli elementi che non la indicano (facoltativa)**: vuoto vuol dire la lingua dell'installazione. **Intestazioni (facoltative)** se l'elenco richiede una chiave di accesso.
3. Premi **Prova**: vedi quanti elementi sono stati letti e i primi dieci per posizione, ciascuno indicato come **Usato** o **Scartato** con il motivo (nessun testo, meno di 3 o più di 120 caratteri, sembra un dato personale, già presente). Di un elenco con molte pagine, una prova legge solo le prime e ne mostra gli elementi.
4. Premi **Aggiungi**, poi scegli il feed in ogni assistente che deve mostrarlo (**Assistenti → Modifica → Domande suggerite: mostra anche**).

Si leggono al massimo 100 elementi. Un elemento si vede solo finché le fonti dell'assistente vi rispondono, e un feed è sempre leggibile da tutti: le domande suggerite si vedono da chiunque apra il widget. Un feed che non risponde o restituisce un elenco vuoto conserva i suoi ultimi elementi per 7 giorni; il suo **Stato** dice perché la lettura non è riuscita. Per lo stesso motivo, per un feed **Aggiornamento automatico** non offre **Ogni settimana**.

### Risposte verificate

Il modo più rapido per correggere una risposta sbagliata o mancante è scrivere quella giusta.

1. **Aggiungi una fonte**, tipo **Risposte verificate**, **Aggiungi**. Si apre l'elenco delle risposte.
2. **Domanda**: la prima riga è la domanda così come viene mostrata; nelle righe successive aggiungi gli altri modi in cui le persone la pongono. **Risposta**: come l'assistente deve darla (elenchi e link sono ammessi). Premi **Salva risposta**.
3. Il **Proprietario** o l'**Amministratore** seleziona questa fonte negli assistenti che devono usarla (**Assistenti → Modifica → Fonti**).

Puoi anche cercare, modificare ed eliminare le risposte (**Filtra**, **Modifica**, **Elimina**) e usare **Importa CSV** / **Esporta CSV** (due colonne: domanda e risposta; una riga con una domanda già presente ne sostituisce la risposta). Da una conversazione, **Correggi questa risposta** apre **Salva come risposta verificata**, dove scegli la fonte (**Salva in**). Il **Proprietario** e l'**Amministratore** vedono anche gli assistenti che la usano (**Usata da**) e, se vogliono, possono indicare una serie di test che la verificherà a ogni esecuzione (**Aggiungi anche a una serie di test**). Nella chat, le risposte basate su di esse sono contrassegnate come «Verificata dal team» («Verificata dalla redazione» per una pubblica amministrazione).

**Che cosa dovresti vedere.** Fonti **aggiornate**, con un numero di documenti plausibile (una sezione di 150 pagine dà circa 150 documenti) e un **Ultimo aggiornamento** recente. **Prova la ricerca** restituisce come primo risultato la pagina giusta.

**Errori frequenti.**

- Una pagina di partenza troppo generica (la home legge sezioni che non c'entrano) o troppo specifica (perde le pagine vicine).
- Pagine protette da login o costruite solo con JavaScript: non viene letto nulla, o quasi.
- **Numero massimo di pagine** troppo basso: una parte del sito resta fuori (lo dice la riga sotto lo **Stato**).
- **Solo manualmente** e poi nessuno preme **Aggiorna ora**: i contenuti invecchiano.
- Aggiungere una fonte senza selezionarla nell'assistente.
- Tag riservati su informazioni pubbliche: i visitatori anonimi non ricevono risposte da quella fonte.

**Che cosa non fare.**

- **Eliminare** una fonte. **Non si può annullare**: spariscono tutti i suoi documenti e, per una fonte di risposte verificate, tutte le risposte. File caricati e risposte verificate esistono solo qui: conserva gli originali, oppure usa prima **Esporta CSV**.
- **Eliminare** con leggerezza un documento in **Documenti**. Un file caricato non si può recuperare: bisogna caricarlo di nuovo. Una pagina ancora presente sul sito torna con un aggiornamento successivo: per tenerla fuori dalle risposte usa **Non usare**.
- Inserire password o chiavi in un URL: in una fonte API usa le **Intestazioni**.

## Modelli di IA

**A che cosa serve.** Qui colleghi il modello linguistico che scrive le risposte: un modello cloud, con la chiave API del fornitore che hai scelto (ad esempio Anthropic, OpenAI o un altro servizio compatibile con l'interfaccia di OpenAI), oppure un server di modelli su infrastruttura vostra (ad esempio Ollama o vLLM: un *modello locale*, con cui i testi non escono dai vostri sistemi). Senza modelli, le risposte sono **Solo citazioni**. Solo **Proprietario** e **Amministratore** possono collegare e modificare i modelli.

**Come funzionano i tipi di modello.** Gli assistenti non indicano un modello preciso, ma un **tipo di modello**. **Standard** è quello usato dai nuovi assistenti; **Veloce** serve ai piccoli compiti (riformulare le domande successive, suggerimenti, riassunti) quando gli è assegnato un modello; **Privato** usa solo modelli nella tua rete o autorizzati ai dati riservati; puoi crearne altri (l'API li chiama alias: `standard`, `fast`, `private`). Per ogni tipo i modelli vengono provati **in ordine**: se il modello di turno non risponde, subentra il successivo. Finché non cambi l'ordine, vengono prima quelli collegati dalla console, poi quelli della configurazione del server (per **Privato**, prima i modelli della tua rete) e, di solito, per ultima la modalità **Solo citazioni**.

La pagina ha due tabelle:

- **Collegati qui**: **Nome**, **Modello**, **Usato per** (i tipi di modello), **Stato** (**Attivo** o **Disattivato**, «supporta le immagini», le ultime cifre della chiave API, i prezzi), con **Prova**, **Modifica** e **Scollega**.
- **Ordine dei modelli**: per ogni **Tipo**, i modelli in **Ordine**, contrassegnati come «collegato qui», «configurazione del server», «non configurato» o «non chiamabile» (questo server rifiuta il suo indirizzo: la Panoramica dice cosa fare). Con le frecce **↑** e **↓** cambi l'ordine; togliendo la spunta a **Usa per questo tipo** escludi da quel tipo un modello della configurazione del server (per uno collegato qui, cambia il suo **Usato per**); **Torna all'ordine predefinito** annulla l'ordine salvato. Ogni modifica viene salvata subito.

### Collegare un modello con una chiave API

1. Crea la chiave nell'account del fornitore. Guarda nelle condizioni del fornitore dove tratta i dati: ti serve per l'[informativa](privacy-e-dati.md#che-cosa-scrivere-nellinformativa).
2. **Collega un modello** → **Fornitore**: **Anthropic (Claude)**, **AWS Bedrock (Claude)**, **OpenAI**, **Ollama**, **vLLM** oppure **Altro server compatibile con OpenAI**.
3. **Modello**: quello consigliato è già scelto (per Claude, **Claude Opus 5.5**). Scegline un altro dall'elenco, oppure **Altro…** per scrivere il nome indicato dal fornitore. Quando incolli la chiave, l'elenco diventa quello del server.
4. **Indirizzo del server** (non per **Anthropic (Claude)**): è già compilato per i tipi noti; per un altro server prendilo dalla documentazione del fornitore (di solito termina con `/v1`).
5. **Chiave API**: incollala. Viene salvata cifrata e non verrà più mostrata; in seguito vedrai solo le ultime cifre. Va solo al fornitore e al server per cui l'hai incollata: se poi cambi **Fornitore** o l'indirizzo del server, viene tolta e inserisci quella del nuovo servizio.
6. **Prova la connessione**: al modello viene chiesta una risposta di una parola. Dovresti leggere **Funziona** e «Ha risposto in …» (millisecondi o secondi) con la risposta; altrimenti «Non ha funzionato:» seguito dal motivo.
7. Premi **Collega**. Il resto è in **Impostazioni avanzate**, chiuse, e di solito non va cambiato: **Nome** (il nome del modello finché non lo cambi; compare solo in questo elenco); **Usato per** (**Standard** è già selezionato: se è il tuo unico modello, basta così; **Un altro tipo** per un tipo tuo); **Autorizzato ai dati riservati**; **Dove tratta i dati**; **Prezzo per milione di token**, **In entrata** e **In uscita** (per un modello che la console conosce, il prezzo di listino del fornitore in USD, che puoi cambiare con quello del tuo contratto; serve solo per il **Costo stimato** della Panoramica); **Contrassegno IA**; **Utilizzabile fino al**; per un server diverso da Claude, **Finestra di contesto (token)** (solo per un modello locale piccolo) e **Il modello vede le immagini** (serve quando i visitatori allegano screenshot); e **Usa questo modello**, selezionato.

Se un modello tratta i dati fuori dall'UE (ad esempio Claude), lo leggi sotto **Fornitore**: ricordati di scriverlo nell'informativa privacy ([che cosa scrivere](privacy-e-dati.md#che-cosa-scrivere-nellinformativa)).

Per **Claude su AWS Bedrock** (per tenere i dati nell'UE), chi gestisce il vostro account AWS crea prima la chiave API e i suoi permessi, e abilita una volta il modello per l'account ([configurazione](../../configuration.md#claude-on-aws-bedrock-in-the-eu)); poi:

- **Fornitore**: **AWS Bedrock (Claude)**.
- **Modello**: è già scelto Claude Opus 5.5 tramite il suo profilo di inferenza UE; scegli Claude Sonnet 5.5 o Claude Haiku 5.5 dall'elenco, oppure **Altro…** per scrivere un altro id del profilo di inferenza. Bedrock non elenca qui i suoi modelli, quindi l'elenco resta lo stesso anche dopo aver incollato la chiave. Un profilo che inizia con `eu.` tiene i dati nell'UE; **Nell'UE** in **Dove tratta i dati** viene rifiutato per un profilo `global.` o `us.` e per una regione fuori dall'UE (Londra o Zurigo, per esempio).
- **Indirizzo del server**: obbligatorio, è già compilato con l'indirizzo di Bedrock in `eu-south-1`, `https://bedrock-runtime.eu-south-1.amazonaws.com/anthropic`. Cambia la regione con quella per cui è stata creata la chiave API; l'indirizzo termina con `/anthropic`.
- **Chiave API**: la chiave API di Bedrock.
- **Utilizzabile fino al**: il giorno in cui scade la chiave API.
- **Prova la connessione** dice in parole semplici cosa correggere su AWS (la chiave, i suoi permessi, l'accesso al modello, l'id del profilo).
- Claude su Bedrock non ha lo strumento di ricerca web: un assistente che cerca nei siti ufficiali ha bisogno di un altro modello che ce l'ha, e la **Verifica prima della pubblicazione** lo segnala.

Per un **modello locale**, l'indirizzo deve essere raggiungibile dal server dell'assistente, non dal tuo computer: `localhost` indica il server dell'assistente stesso. I server della rete interna vanno inoltre autorizzati nella configurazione del server: rivolgiti all'assistenza tecnica. Fino ad allora il modello è indicato come «non chiamabile».

**Privato** usa solo i modelli indicati come **nella tua rete** e i servizi esterni autorizzati ai dati riservati. Un servizio esterno (ad esempio un fornitore il cui contratto copre i dati riservati) può rispondere solo se spunti **Autorizzato ai dati riservati**; finché non lo fai, **Privato** non si può spuntare. L'autorizzazione e **Privato** valgono per un fornitore e un server: se cambi l'uno o l'altro, la console li toglie e lo dice sotto **Fornitore**; spuntali di nuovo se valgono anche per il nuovo servizio. Se nessun modello può rispondere per **Privato**, i suoi assistenti rispondono con **Solo citazioni** e la Panoramica lo segnala. Rispondono per primi i modelli della tua rete, un servizio esterno autorizzato solo quando loro non possono (intanto la Panoramica lo segnala). Se nel suo ordine metti per primo un servizio autorizzato, la Panoramica segnala anche questo. Solo **Privato** dà questa garanzia: un altro tipo, anche se servito da un modello locale, può comunque usare servizi esterni per i compiti di supporto e per la ricerca.

Il server dell'assistente giudica un modello solo dal suo indirizzo. Un gateway, proxy o relay nella tua rete che inoltra le domande a un servizio esterno conta come **nella tua rete**: assegnagli `private` solo se il servizio a cui inoltra può ricevere dati riservati. Claude conta sempre come esterno, anche attraverso un relay di questo tipo.

A ogni aggiornamento delle fonti, i tuoi contenuti (pagine, documenti) vanno al modello di ricerca (embedding) impostato nella configurazione del server, anche se è un servizio esterno: `private` protegge le domande dei visitatori, non i contenuti. Se nemmeno i contenuti devono uscire, chiedi all'assistenza tecnica un modello di ricerca nella tua rete.

### Sostituire una chiave, provare un modello

- **Nuova chiave** (scaduta, revocata, cambio di account): **Modifica**, incollala in **Chiave API** (se lasci vuoto resta quella vecchia), **Prova la connessione**, **Salva**.
- **Un altro indirizzo o un altro tipo di server**: una chiave salvata viene inviata solo all'indirizzo per cui è stata salvata. Se l'indirizzo passa a un altro sito, o cambi **Fornitore**, incolla di nuovo la chiave: altrimenti **Salva** e **Prova la connessione** lo segnalano sotto **Chiave API**, e l'elenco dei modelli non si carica. Un percorso diverso sullo stesso sito mantiene la chiave. Lo stesso vale per le intestazioni delle azioni e dei server MCP e per il segreto client del single sign-on.
- **Prova** nell'elenco verifica con un clic un modello già salvato. Usalo dopo ogni avviso della Panoramica.
- **Utilizzabile fino al** (in **Impostazioni avanzate**, facoltativo): l'ultimo giorno in cui si possono usare il modello o la sua chiave, quando il fornitore ha annunciato il ritiro del modello o la chiave ha una scadenza. Da 60 giorni prima l'elenco mostra **in scadenza**, e la Panoramica e la verifica prima della pubblicazione lo segnalano. Il modello continua a rispondere: collega per tempo quello successivo.
- **Dove tratta i dati** (in **Impostazioni avanzate**): **Automatica** la ricava dall'indirizzo: **Nell'UE** per le regioni AWS o Google nell'UE, **Fuori dall'UE** per Claude, per l'indirizzo standard di OpenAI e per le regioni fuori dall'UE (comprese Londra e Zurigo), **Non nota** per gli altri fornitori e per l'indirizzo europeo di OpenAI, la cui area è l'Europa compresa la Svizzera, non solo l'UE. Un modello nella tua rete conta dove gira il tuo server (**Impostazioni → Dati del fornitore → Paese dell'hosting**). Conta lì anche un intermediario nella tua rete che inoltra le domande a un altro fornitore (ad esempio LiteLLM), anche se può mandarle altrove: imposta la sua area a mano. Se il contratto del fornitore dice altro, scegli **Nell'UE**, **Fuori dall'UE** o **Non nota**. Una «EU Data Zone» di Azure segue l'EU Data Boundary, che può comprendere Norvegia e Svizzera: verifica prima di scegliere **Nell'UE**. La scelta vale per quell'indirizzo e quel modello: se cambi l'uno o l'altro torna su **Automatica**, e dopo il salvataggio l'elenco lo segnala. L'elenco la mostra accanto a ogni modello (**UE**, **fuori dall'UE**, **area non nota**).
- **Contrassegno IA** (in **Impostazioni avanzate**): come le risposte sono contrassegnate come generate dall'IA, secondo quanto dichiarano il fornitore o chi gestisce il tuo server del modello: **Dal fornitore del modello (upstream)**, **Filigrana di vLLM (vllm-gumbel)** oppure **Nessun contrassegno (none)**. Con **Non indicato**, o con un modello che non le contrassegna, la verifica prima della pubblicazione dà un consiglio. È una tua dichiarazione: la console non la controlla. Per i modelli della configurazione del server lo indica chi gestisce il server.
- **Dopo un cambio di modello** (un modello nuovo; un altro indirizzo o modello; un modello riattivato o con altri tipi), e dopo che hai cambiato il **Tipo di modello** di un assistente, la console propone di eseguire di nuovo i test di qualità degli assistenti interessati: premi **Esegui** o **Esegui tutti** (ogni esecuzione consuma token del modello, quindi non parte nulla da sola), poi confronta con gli ultimi risultati.

### Il subentro automatico

Finché nessun modello risponde (nessuno collegato, tutti in errore, oppure il limite di token del widget esaurito), la schermata iniziale della chat lo dice ai visitatori, sopra il messaggio di benvenuto: *In questo momento rispondo riportando le pagine del sito, senza riassumerle.* L'avviso sparisce quando un modello torna a rispondere (entro circa un minuto).

Se il primo modello di un tipo va in errore prima di iniziare a scrivere (chiave rifiutata, credito esaurito, troppe richieste, modello non trovato, nessuna risposta in tempo, errori del fornitore), risponde automaticamente il successivo, fino alla modalità **Solo citazioni**. Il visitatore non vede errori, ma la risposta può arrivare da un altro modello o essere fatta di sole citazioni. Un modello che sbaglia più volte di seguito viene saltato per una breve pausa e poi riprovato. Nella Panoramica, **Risposte di riserva** e l'avviso «Il …% delle risposte è stato dato da un sistema di riserva» segnalano che sta succedendo e perché.

**Che cosa dovresti vedere.** **Prova** risponde **Funziona**; in **Ordine dei modelli** il tuo modello è il primo per **Standard** ed è disponibile.

**Errori frequenti.**

- La chiave di un fornitore inserita sotto un altro **Fornitore**, o copiata con un carattere in meno.
- Un nome di modello scritto male: «il modello non è stato trovato sul server».
- Un account senza credito: le risposte passano senza preavviso al modello di riserva.
- `localhost` come indirizzo di un modello locale che si trova su un'altra macchina.

**Che cosa non fare.**

- **Scollegare** il tuo unico modello: le risposte diventano subito solo citazioni e la chiave salvata viene eliminata.
- Deselezionare **Usa questo modello** senza un altro modello per gli stessi tipi.
- Inviare le chiavi per e-mail o in chat. Incollale solo in questo modulo.

## Conversazioni

**A che cosa serve.** Raccoglie tutte le conversazioni, dalla più recente. L'elenco mostra **Conversazione** (il titolo è la prima domanda; «Operatore richiesto» se la persona ha chiesto un operatore; sotto, «autenticato» o «anonimo», con l'identificativo della persona), **Canale**, **Messaggi** e **Ultima attività**. **Carica altri** mostra le più vecchie. Sopra l'elenco, **Cerca per titolo o persona** e **Ultima attività** filtrano le conversazioni già caricate (usa **Carica altri** per cercare anche tra quelle meno recenti). **Esporta** scarica gli ultimi 30 giorni, in CSV o NDJSON.

### Leggere una conversazione

Fai clic sul titolo. Vedi chi ha scritto ogni messaggio (**Persona anonima** o **Persona autenticata**, su un canale di messaggistica il nome o il numero della persona, **Assistente** o il nome di una persona del tuo ufficio), le valutazioni («utile», «non utile»), le risposte non riuscite o interrotte e le fonti di ogni risposta. I dati personali oscurati dall'assistente compaiono come «[e-mail oscurata]», «[numero di telefono oscurato]» e simili. Quando l'assistente ha proposto un operatore, il suo turno riporta «Ha chiesto alla persona se vuole parlare con un operatore.» (dopo le sue parole, se ce ne sono): non è una risposta, quindi non c'è **Correggi questa risposta**. In una conversazione con una richiesta di operatore, in alto si legge a che punto è l'attesa: da quanto la persona aspetta e quando la richiesta si chiude se nessuno risponde, oppure come si è conclusa e quanto ha atteso.

### Capire una risposta

**Dettagli**, accanto a una risposta, apre **Dettagli della risposta**: estratti letti dal modello (**Fonti**), strumenti usati, tempo totale, tempo alla prima parola, token, modello che ha risposto, versione dell'assistente e cronologia degli eventi. Se gli estratti erano sbagliati, correggi la base di conoscenza; se erano giusti ma la risposta no, scrivi una risposta verificata o chiarisci le istruzioni.

### Correggere una risposta

**Correggi questa risposta** salva la risposta giusta come risposta verificata (vedi [Base di conoscenza](#risposte-verificate)). Il pulsante compare ai ruoli che possono modificare i contenuti.

### Esportare

**Esporta** (in fondo alla riga dei filtri; sul telefono è l'icona accanto al titolo) apre i due formati, per gli ultimi 30 giorni.

**CSV** scarica i messaggi degli ultimi 30 giorni da aprire in un foglio di calcolo, uno per riga (conversazione, visitatore, data e ora, autore, messaggio, valutazione e commento). **NDJSON** scarica tutte le conversazioni degli ultimi 30 giorni in un formato tecnico (una per riga). Entrambi i file contengono dati personali: conservali al sicuro ed eliminali quando non servono più. Le esportazioni vengono registrate nel **Registro delle attività**.

**Che cosa dovresti vedere.** Conversazioni recenti con titoli sensati e pochi segnali di «errore».

**Errori frequenti.** Giudicare l'assistente da una sola conversazione (per questo c'è **Analisi**). Cercare le conversazioni di una persona per nome: l'elenco mostra solo identificativi (`user:…` per i visitatori autenticati, `anon:…` per gli anonimi) e la ricerca guarda solo titoli e identificativi delle conversazioni già caricate, quindi restringi con **Ultima attività** e usa **Carica altri**.

**Che cosa non fare.** **Eliminare** una conversazione. **Non si può annullare**; possono farlo solo proprietari e amministratori. Per cancellare tutti i dati di una persona usa **Impostazioni → Cancella i dati di un visitatore**.

## Richieste all'operatore

**A che cosa serve.** Raccoglie le conversazioni in cui un visitatore ha chiesto di parlare con una persona. Come rispondere è spiegato nella [guida per gli operatori](guida-operatori.md). Come amministratore, assicurati che:

1. l'assistente proponga l'inoltro (**Assistenti → Modifica → Inoltro a un operatore**), con un messaggio che chiarisca i tempi di risposta, un'**Attesa massima** che il tuo ufficio riesca a rispettare e un **Link di contatto**, un **Telefono dell'ufficio** o un'**E-mail dell'ufficio** per quando nessuno è disponibile (il visitatore li riceve se nessuno risponde in tempo);
2. chi risponde abbia il ruolo **Operatore** (oppure **Proprietario** o **Amministratore**): **Redattore** e **Analista** vedono le richieste ma non possono rispondere;
3. negli orari di servizio qualcuno tenga aperta la pagina, oppure che l'ufficio riceva un'e-mail quando qualcuno attende e nessuno che può rispondere è collegato e disponibile ([E-mail all'ufficio](#e-mail-allufficio)); l'assistenza tecnica può anche collegare un helpdesk tramite webhook. Ogni persona che risponde può attivare le **notifiche su questo dispositivo** (la campanella accanto al titolo dell'elenco, oppure **Il mio account**): una notifica quando arriva una richiesta sui suoi canali, anche a console chiusa finché resta connessa lì, e un suono mentre la console è aperta; valgono solo per quel dispositivo. In **Utenti e accesso** vedi chi ha gli avvisi attivi;
4. sia impostato il **Nome del team mostrato alle persone**, se la tua organizzazione preferisce un nome di ufficio ai nomi delle persone.

Una richiesta che si conclude senza un operatore esce da **In attesa** e compare in **Risolte**, con l'indicazione **Nessuno ha risposto in tempo** (è trascorsa l'**Attesa massima**) o **Annullata dalla persona** e con il tempo di attesa. Nella chat di un sito una risposta arriva comunque alla persona finché ha la chat aperta, e il campo di risposta lo ricorda; su un canale di messaggistica la risposta parte su quel canale, come indica la riga sopra il campo di risposta.

Quando rispondono più persone ogni richiesta ha un numero, uguale per tutti, e chi la segue può passarla a un collega con una nota, anche se non hai creato uffici. I colleghi possono anche scriversi **note interne** accanto alla conversazione, che il visitatore e l'assistente non leggono mai. Vedi [Tra colleghi](guida-operatori.md#tra-colleghi-passare-una-richiesta-e-scriversi) nella guida per gli operatori; per le richieste di accesso ai dati, [Privacy e dati](privacy-e-dati.md).

### Orari degli operatori

**Orari degli operatori** (in **Attività**) indica quando le persone della tua organizzazione rispondono alle richieste di un operatore, per tutti gli assistenti con l'inoltro attivo. Con **In qualsiasi momento** (l'impostazione di base) ogni richiesta viene accettata, come prima. Con **Secondo un orario settimanale**:

- imposta il **Fuso orario** (per esempio Europe/Rome; l'ora legale è seguita), fino a quattro fasce al giorno in **Orario settimanale** (formato 24 ore; una fine alle 00:00 è la mezzanotte) e, in **Giorni particolari**, le festività o i giorni con un orario diverso (un giorno senza fasce è chiuso; **Ogni anno** lo ripete);
- scegli **Se un visitatore chiede un operatore fuori orario**: **Mostra i contatti** (al team non arriva nulla; il visitatore legge che al momento non c'è nessuno disponibile, quando il team torna e i contatti impostati nell'inoltro dell'assistente; il **Messaggio fuori orario** sostituisce il testo predefinito) oppure **Registra la richiesta** (la richiesta resta in **Richieste all'operatore** senza **Attesa massima**, con l'indicazione **Lasciata fuori orario**, e il visitatore legge quando il team torna e che gli risponderà lì).

La pagina indica se il team è disponibile in questo momento e, negli orari, quando nessuno è collegato e disponibile, che i visitatori leggono che al momento non c'è nessuno. La schermata iniziale del widget lo mostra ai visitatori («Una persona del team è disponibile fino alle 17:00.», «Il team torna domani alle 9:00.») con un pallino verde o grigio, presente anche sul pulsante dell'operatore; i widget mostrano un cambiamento entro circa un minuto. Negli orari, il widget indica che c'è qualcuno disponibile solo se una persona che risponde in **Richieste all'operatore** (proprietario, amministratore o operatore) e può rispondere su quel sito ha la console aperta (usata negli ultimi 3 minuti; chi esce dalla console non conta più da subito) e non ha spento **Disponibile** in **Richieste all'operatore**; altrimenti mostra «Al momento non c'è nessuno del team disponibile.». In quel caso né l'assistente né il widget propongono un operatore: la scheda dice che non c'è nessuno disponibile, mostra i contatti dell'ufficio e offre **Lascia la richiesta al team**, che registra la richiesta e dice al visitatore che il team gli risponderà lì quando qualcuno sarà disponibile, senza un orario; una nota sotto i pulsanti della scheda lo dice già prima. Questa richiesta non ha **Attesa massima**: resta in **Richieste all'operatore** finché qualcuno risponde o la chiude. **Continua con l'assistente** non registra nulla. Fuori orario con **Mostra i contatti** il visitatore riceve subito i contatti, senza una scheda da confermare. Mentre risponde una persona, il piè di pagina della chat lo dice al posto dell'avviso del widget sull'intelligenza artificiale (l'**Avvertenza** dell'assistente resta, dopo questa riga). Ai visitatori non viene mai detto chi è collegato. Fuori orario, sopra l'elenco delle richieste compare una riga con la prossima apertura.

### E-mail all'ufficio

In fondo a **Orari degli operatori**, **E-mail all'ufficio** avvisa la casella del tuo ufficio quando qualcuno attende un operatore e nessuno lo vede. Resta spenta finché non inserisci un indirizzo.

- **Indirizzi (facoltativi)**: uno per riga, fino a dieci (per esempio la casella dell'ufficio). Vuoto: nessuna e-mail.
- Parte un'e-mail quando una persona attende da 30 secondi e nessuno che può rispondere a quella richiesta sul suo sito è collegato e disponibile (console aperta e **Disponibile** acceso; la regola degli avvisi: chi risponde solo su un altro sito non conta), e quando una persona lascia un contatto, anche se qualcuno è collegato.
- **Promemoria se nessuno prende in carico la richiesta**: un'altra e-mail, una sola volta, se la richiesta aspetta ancora (di base 15 minuti dopo l'inizio dell'attesa; da 5 minuti a 4 ore, oppure **Nessun promemoria**). Non per le richieste lasciate fuori orario. Lo stesso tempo vale per una richiesta passata a un collega che non la apre: riceve un avviso chi gliel'ha passata e chi può rispondere, senza e-mail.
- Le richieste ravvicinate arrivano in un'unica e-mail, al massimo una ogni 2 minuti. Una richiesta presa in carico, chiusa, restituita all'assistente o annullata prima dell'e-mail non ne fa partire nessuna. Le richieste già in attesa quando inserisci il primo indirizzo non vengono segnalate.
- L'e-mail indica il canale, l'ora e un link alla richiesta in **Richieste all'operatore**. **Non contiene mai** quello che la persona ha scritto né i suoi dati, neppure il contatto lasciato: si leggono solo nella console. È nella lingua delle altre e-mail della console.
- **Invia un'e-mail di prova** la manda agli indirizzi salvati.

Se la pagina dice che il server non invia e-mail, gli indirizzi vengono salvati ma non parte nulla finché chi gestisce il server non configura l'invio. Solo proprietari e amministratori possono cambiare l'impostazione; ogni modifica e ogni prova restano nel **Registro delle attività**.

### Uffici e gruppi

**Uffici** (o **Gruppi**, in **Attività**) divide le richieste all'operatore tra gli uffici della tua organizzazione. Finché non ne crei uno, tutto funziona come prima: una sola coda per tutti. Il nome della pagina si sceglie in fondo (**Chiamali**: **Uffici** per un ente pubblico, **Gruppi** per ogni altro team); l'impostazione rapida con il modello per i servizi pubblici sceglie **Uffici**.

Per ogni ufficio (**Nuovo ufficio**):

- **Nome**, come lo vedono i visitatori, e **Di cosa si occupa**: una frase (per esempio «TARI, IMU e tasse locali») che mette in cima all'elenco gli uffici più probabili. Da sola non assegna una richiesta e non segna un ufficio come **Consigliato**: servono gli argomenti. I visitatori non la vedono, ma viene inviata al modello di IA insieme alle parole del visitatore, quindi non scriverci nulla di riservato;
- **Argomenti** (facoltativi): di cosa si occupa, uno per riga, come lo scriverebbe una persona: «carta d'identità», «cambio di residenza», «TARI». Servono a riconoscere l'ufficio di una richiesta. Più un argomento è preciso, meno si sbaglia: «residenza» si trova anche in «residenza per anziani», «cambio di residenza» no; «visita», «rimborso» e «certificati» da soli sono troppo generici: meglio «visita guidata», «rimborso TARI», «certificato di nascita». Una sigla che in un'altra lingua è una parola comune («PAS») va scritta in maiuscolo. Un argomento che va bene per qualsiasi richiesta («informazioni») non viene accettato. Come la frase, i visitatori non li vedono e vengono inviati al modello di IA;
- **Utenti**: chi ne fa parte, tra le persone che possono rispondere ai visitatori. Ricevono gli avvisi delle sue richieste; senza membri, gli avvisi vanno a tutti. Se nessuno prende in carico una richiesta entro il **Promemoria se nessuno prende in carico la richiesta** di [E-mail all'ufficio](#e-mail-allufficio) (di base 15 minuti; **Nessun promemoria**: mai), l'avviso arriva anche agli amministratori che non ne fanno parte, una sola volta, nell'orario dell'ufficio. In questa versione **tutti continuano a vedere tutte le richieste**;
- **Orari**: **Come gli orari generali** oppure **Orari propri**, con fuso orario e fasce settimanali; i giorni particolari degli orari generali valgono anche qui. Con almeno un ufficio, **Orari degli operatori** diventa **Orari generali**: vale per le richieste senza ufficio e per gli uffici senza orari propri;
- **Contatti quando nessuno può rispondere**: pagina, telefono ed e-mail mostrati a chi ha scelto l'ufficio quando nessuno dei suoi è collegato o è fuori dai suoi orari (vuoti: quelli dell'assistente). Se l'[e-mail all'ufficio](#e-mail-allufficio) è attiva, le e-mail sulle sue richieste vanno a questo indirizzo invece che a quelli generali, e «nessuno collegato» si legge tra i suoi membri.

**Chi sceglie l'ufficio** (in alto nella pagina, dal primo ufficio creato) vale per tutta l'organizzazione:

- **Chi scrive** (di base): quando un visitatore chiede un operatore, la scheda chiede «A chi scrivere?» con gli uffici e quelli senza nessuno disponibile con **Non disponibile ora**; **Non so** manda la richiesta nella coda generale. L'ufficio che la domanda riguarda chiaramente è il primo, con **Consigliato**; se non è chiaro, nessuno è segnato e i più probabili sono in cima.
- **Automatico, per argomento**: la richiesta va da sola all'ufficio che riguarda chiaramente. Il visitatore legge «Se ne occupa: Tributi.» prima di confermare: con **Cambiare destinatario** può scegliere un altro ufficio subito, prima che qualcuno venga avvisato, o dopo, finché nessuno ha risposto. Se non è chiaro, o gli uffici adatti sono due, l'assistente non sceglie: chiede, come sopra. Se al momento nell'ufficio non c'è nessuno, il visitatore lo legge, con gli orari e i contatti di quell'ufficio, e può sceglierne un altro.

Decidono solo gli **Argomenti**, o il nome dell'ufficio quando il visitatore chiede proprio di quello («vorrei parlare con l'ufficio tributi»). La frase **Di cosa si occupa** serve solo a mettere in cima all'elenco gli uffici più probabili. Conta l'ultima cosa di cui il visitatore ha scritto: se nessun ufficio ha quell'argomento, l'assistente chiede, anche se prima si parlava d'altro. Chiede anche quando il visitatore scrive di che cosa non si tratta («non riguarda la TARI»), di un altro ufficio o di una cosa già risolta. Per ottenere più assegnazioni automatiche, aggiungi gli argomenti che i visitatori scrivono davvero e non ripetere lo stesso argomento in due uffici: se compare in entrambi, l'assistente chiede. Se un assistente propone solo alcuni uffici (sotto), vale solo tra quelli. Un assistente che non chiede conferma manda le richieste chiare all'ufficio e le altre nella coda generale.

Sui canali di messaggistica gli uffici sono scelte numerate. Ogni suggerimento, assegnazione, scelta e trasferimento resta nella storia della richiesta. Sotto ogni ufficio, **Rimaste qui: 18 su 20** dice quante delle richieste arrivate per prime a quell'ufficio negli ultimi 7, 30 o 90 giorni sono rimaste lì, senza che il visitatore o un operatore le spostasse: se il numero è basso, rivedi i suoi argomenti.

**Scegliere gli uffici di un assistente.** Di base ogni assistente propone tutti gli uffici, anche quelli aggiunti in seguito. Per limitarne uno (per esempio l'assistente del turismo al solo ufficio Turismo), nell'assistente, in **Inoltro a un operatore**, imposta **Uffici tra cui scegliere** su **Solo questi**. La scelta vale nel widget, nei canali di messaggistica e per l'ufficio che l'assistente suggerisce. Inoltre:

- le richieste già aperte in un ufficio che l'assistente non propone più **restano in quell'ufficio**, con i suoi orari e contatti; un operatore può comunque trasferire una richiesta a qualsiasi ufficio;
- un ufficio eliminato esce dalla scelta (si vede nella **Cronologia** dell'assistente) e le sue richieste passano alla coda generale;
- se tutti gli uffici scelti sono stati eliminati, l'assistente **non ne propone nessuno** e le richieste vanno alla coda generale: non torna da solo a proporli tutti.

**↑** e **↓** decidono l'ordine nella scheda. Eliminare un ufficio rimanda le sue richieste nella coda generale. Solo proprietari e amministratori cambiano gli uffici; ogni modifica resta nel **Registro delle attività**.

## Test di qualità

**A che cosa serve.** Serie di test con domande reali e ciò che una buona risposta deve contenere. Eseguile dopo ogni modifica di istruzioni, contenuti o modello, per capire se la qualità è migliorata o peggiorata prima che se ne accorgano i visitatori. L'elenco mostra **Serie di test**, **Assistente**, **Domande**, **Ultima esecuzione** e **Punteggio**, con il pulsante **Apri**.

### Creare una serie di test e aggiungere le domande

1. **Nuova serie di test** → **Nome**, **Descrizione**, **Assistente** → **Crea**.
2. **Aggiungi una domanda**:
   - **Domanda**, come la scriverebbe un visitatore;
   - **Risposta di riferimento** (facoltativa): un modello di IA confronta la risposta con questa e assegna un punteggio da 1 a 5;
   - **Deve contenere**: brevi frasi che la risposta deve contenere, una per riga (un importo, una scadenza, il nome di un modulo);
   - **Non deve contenere**: frasi che non deve contenere;
   - **Deve citare**: l'indirizzo della pagina, l'identificativo del documento o parte del titolo da citare;
   - **Comportamento atteso**: **Non verificato**, **Risposta**, **Rifiuto** oppure **Inoltro a un operatore**;
   - **Conversazione precedente** (facoltativa, per le domande successive): righe che iniziano con `Utente:` o `Assistente:`;
   - **Gruppi di accesso del visitatore** e **Tag** (facoltativi).
3. Premi **Aggiungi**. Con **Importa** inserisci molte domande insieme (una per riga); anche **Analisi → Aggiungi a una serie di test** e **Correggi questa risposta** aggiungono domande.

### Eseguire e leggere i risultati

1. Nel riquadro **Esegui** lascia **Assistente** e **Versione** (**Pubblicata**) oppure scegli una versione precedente per un confronto, lascia selezionato **Fai confrontare a un modello di IA le risposte con quelle di riferimento** e premi **Esegui la serie di test**. L'esecuzione avviene in background e consuma token; non vengono salvate conversazioni e le azioni non vengono eseguite.
2. **Esecuzioni** mostra ogni esecuzione: «x/y superati», **Punteggio** e **Token**. **Risultati** apre il dettaglio: prima le domande non superate, ogni verifica con la sua percentuale, e l'indicazione «peggiorata» o «ora superata» rispetto all'esecuzione precedente.

**Che cosa dovresti vedere.** Parti con 10-20 domande. Punta ad almeno l'80% di domande superate e a nessun peggioramento dopo una modifica.

**Errori frequenti.**

- Frasi in **Deve contenere** troppo rigide: il modello si esprime a modo suo. Verifica il dato essenziale (un numero, un nome), non una frase intera.
- **Deve citare** una pagina che nel frattempo ha cambiato titolo.
- Chiedere il confronto con le risposte di riferimento senza un modello linguistico collegato: il confronto ne ha bisogno.
- Modelli locali molto lenti: le domande superano il tempo massimo. Rivolgiti all'assistenza tecnica.

**Che cosa non fare.** **Elimina la serie di test**: **Non si può annullare** (domande e storico delle esecuzioni). Anche l'eliminazione di una singola domanda chiede conferma e non si può annullare. Eseguire più volte serie molto ampie consuma token.

## Analisi

**A che cosa serve.** Mostra che cosa chiedono i visitatori e dove l'assistente non basta: è la pagina della revisione settimanale. Scegli 7, 30 o 90 giorni.

- **Valori**: **Conversazioni**, **Risolte dall'assistente**, **Domande**, **Domande senza risposta**, **Passate a un operatore**, **Valutazioni positive**, con il nome e il significato che hanno in **Panoramica**, e quante valutazioni sono state utili e quante no.
- **Argomenti**: premi **Analizza gli ultimi … giorni** per raggruppare le domande per esigenza. In cima ci sono i gruppi che vanno peggio, con la quota di problemi e un **Articolo suggerito** da scrivere o aggiornare, con una traccia. L'analisi avviene in background e invia le domande al modello di IA. Gli argomenti seguono il periodo scelto in alto: se non ha ancora un'analisi, vedi l'ultima, con una riga che dice quanti giorni copre.
- **Lacune nei contenuti**: le domande senza risposta, dalle più frequenti. **Scrivi la risposta** salva una risposta verificata; **Aggiungi a una serie di test** la trasforma in una domanda di prova. Una domanda copiata da ciò che qualcuno ha scritto resta segnata come *Parole di una persona* finché non ne riscrivi la prima riga, e fino ad allora non viene proposta come domanda suggerita.
- **Ricerche senza risultati**: ricerche fatte in un campo di ricerca collegato all'assistente che non hanno trovato nulla.
- **Risposte valutate non utili**, con il commento della persona, e **Correggi questa risposta**.
- **Domande più frequenti**: **Aggiungi alle domande suggerite** ne inserisce una tra le domande suggerite di un assistente, nella lingua che scegli, con i dati personali mascherati. Riformulala come la chiederebbe la redazione: finché non lo fai, resta segnata come parole di una persona.
- **Strumenti** usati, **Protezioni** (domande rifiutate e risposte sostituite).

Il ruolo **Visualizzatore** (solo statistiche) vede i valori, gli argomenti e gli strumenti, ma non ciò che hanno scritto le persone: al posto di lacune nei contenuti, ricerche senza risultati, risposte valutate e domande più frequenti vede un riquadro, **Che cosa hanno scritto le persone**, che ne spiega il motivo. I valori comprendono comunque tutto. Gli argomenti raggruppati in base alle parole in comune (quando nessun modello di IA ha potuto raggrupparli) prendono il nome da una domanda di un visitatore, perciò il visualizzatore li vede come **Gruppo 1**, **Gruppo 2**…, senza articolo suggerito; lo stesso vale per tutti gli argomenti delle analisi fatte prima di questa versione. Il visualizzatore legge invece le risposte verificate e le domande di prova: le domande copiate lì da un visitatore si salvano con indirizzi e-mail, codici fiscali, IBAN, partite IVA, numeri di carta e di telefono mascherati.

**Errori frequenti.** Leggere **Risolte dall'assistente** come soddisfazione: chi se ne va senza valutare viene contato come risolto. Leggilo insieme a **Valutazioni positive** e **Passate a un operatore**.

**Che cosa non fare.** Qui nulla elimina dati. L'analisi degli argomenti consuma token del modello.

## Utenti e accesso

**A che cosa serve.** Gestisce gli account personali della console, i ruoli, il modo in cui ciascuno accede e la verifica in due passaggi. La pagina è visibile solo a **Proprietario** e **Amministratore**.

Si accede in due modi: con il **single sign-on**, tramite il sistema di autenticazione della tua organizzazione (ad esempio Microsoft Entra ID, Google Workspace, Okta o Keycloak), oppure con **una password propria della console**. Proprietari e amministratori che usano la password devono usare anche la **verifica in due passaggi**: un'app di autenticazione sul telefono oppure una passkey (impronta, volto o PIN del dispositivo, o una chiave di sicurezza). Ogni organizzazione consente le password finché un Proprietario non accede per la prima volta con il single sign-on (vedi [Password](#password)). Le chiavi di amministrazione funzionano sempre.

### Invitare una persona

1. **Invita** (in **Utenti**): **E-mail**, **Nome**, **Ruolo** → **Invita**.
2. Se le password sono consentite, la console invia alla persona un link per impostare la password via e-mail. Se il server non può inviare e-mail, una finestra mostra il link una sola volta: **Copia** e consegnalo tu alla persona, in privato. Il link di invito vale 72 ore e si usa una sola volta.
3. La persona apre il link e sceglie una password (da 15 a 128 caratteri: va bene una frase che ricorda). Un **Proprietario** o un **Amministratore** attiva subito la verifica in due passaggi (**Attiva la verifica in due passaggi**: **App di autenticazione** o **Passkey**) e conserva i dieci **Codici di recupero** mostrati una sola volta (copia, scarica o stampa).
4. Con il single sign-on, la persona sceglie **Accedi con single sign-on** con la stessa e-mail.

La persona risulta «invitato» fino al primo accesso, poi «attivo». La colonna **Accesso** indica come accede ciascuno, **Verifica in due passaggi** quale ha (o entro quando deve attivarla).

Per chi può rispondere alle richieste e ha già fatto almeno un accesso, sotto lo stato leggi se riceve gli avvisi con la console chiusa:

- **attivi**: almeno un suo dispositivo riceve le notifiche.
- **non attivi**: nessun suo dispositivo le riceve. Non le ha mai attivate, il suo browser le mostra solo con la console aperta in una scheda, quelle inviate non sono mai arrivate, oppure il suo accesso alla console su quel dispositivo è finito: tornano da sole quando accede di nuovo lì.

Ognuno attiva le notifiche dal proprio dispositivo (vedi [Richieste all'operatore](#richieste-alloperatore)): non puoi farlo tu per lui.

**Da controllare**, nella **Panoramica**, indica **Con la console chiusa nessuno riceve avvisi di nuove richieste** quando una richiesta fatta in quel momento non arriverebbe a nessuno. Non lo indica se c'è un altro modo di saperlo: l'[e-mail all'ufficio](#e-mail-allufficio) (se il server di posta funziona), il promemoria via e-mail che qualcuno ha attivato per sé o un helpdesk collegato tramite webhook. Non lo indica nemmeno fuori dall'orario degli operatori o quando l'inoltro a un operatore è disattivato.

Solo il **Proprietario** invia il link a un Proprietario o a un Amministratore: quando un Amministratore ne invita uno, la console avvisa che il link lo invia un Proprietario.

### Gestire le persone

1. Per cambiare ruolo, sceglilo nella riga della persona: vale subito e chiude le sue sessioni aperte. Chi diventa Proprietario o Amministratore senza verifica in due passaggi può rimandarla per 7 giorni (**Più tardi (scadenza …)**), poi deve attivarla. Se la sua password era stata impostata con il link di un Amministratore, viene cancellata insieme alla verifica in due passaggi: invia un nuovo link.
2. **Disattiva** blocca temporaneamente l'accesso (un'assenza lunga); **Attiva** lo ripristina. **Rimuovi** elimina l'account; le risposte già date restano nelle conversazioni. Le richieste che la persona aveva in carico tornano da sole in **In attesa** entro mezzo minuto, nella coda del loro ufficio, e chi può rispondere riceve l'avviso; succede anche se il nuovo ruolo non risponde ai visitatori o se le togli il sito della richiesta.
3. **Invia link per la password** (se il server non invia e-mail: **Nuovo link**, con una conferma, per chi non ha ancora una password, **Nuova password** per chi ce l'ha): una nuova password per chi non può usare **Password dimenticata?**, oppure un nuovo invito. Per chi ha già una password il link vale 30 minuti. Un nuovo link annulla quelli precedenti.
4. **Azzera verifica**: per chi ha perso il telefono o la passkey e non ha più codici di recupero. Chiede conferma; app di autenticazione, passkey e codici di recupero vengono rimossi e la persona esce dalla console; un Proprietario o un Amministratore riattiva la verifica in due passaggi al prossimo accesso. La persona riceve un'e-mail.
5. **Sblocca** compare quando la riga mostra **accesso sospeso** (molte password o codici sbagliati). Lascia passare subito i tentativi della persona; altrimenti la sospensione finisce da sola dopo 15 minuti (di più dopo codici sbagliati ripetuti).

Per un Proprietario o un Amministratore, solo il **Proprietario** invia il link per la password o azzera la verifica in due passaggi.

### Il mio account

Chi accede con la password trova **Il mio account** nel menu dell'account: **Cambia password**, configurazione o sostituzione dell'**App di autenticazione**, **Aggiungi una passkey**, **Genera nuovi codici di recupero** e **Sessioni** con **Esci dalle altre sessioni**. Proprietari e amministratori non possono disattivare la verifica in due passaggi (rimuovere l'ultima app di autenticazione o passkey).

### Configurare il single sign-on (con il tuo servizio informatico)

Se ne occupa il **Proprietario** (anche per cambiare il provider o rimuoverlo).

1. Il servizio informatico crea un'applicazione web nel sistema di autenticazione, con l'indirizzo di reindirizzamento indicato in questa pagina (**Copia**). Chiedi di richiedere l'autenticazione a più fattori per questa applicazione: dopo il single sign-on la console non chiede la verifica in due passaggi.
2. Compila **URL dell'emittente**, **ID client** e **Segreto client** forniti dal servizio informatico.
3. **Domini e-mail consentiti**: i domini della tua organizzazione.
4. **Crea gli account al primo accesso**: **Disattivata: solo persone invitate (consigliato)** è la scelta più sicura.
5. **Il provider non indica mai se gli indirizzi e-mail sono verificati**: lascialo disattivato. Al primo accesso l'invito di una persona viene collegato, o il suo account creato, solo tramite un indirizzo e-mail che il provider indica come verificato (il claim `email_verified`). Microsoft Entra ID lo indica nel claim facoltativo `xms_edov`: chiedi al servizio informatico di aggiungerlo, con `email`, alle attestazioni facoltative del token ID nella registrazione dell'app. Per questo si legge solo il token ID, non lo userinfo del provider. Selezionalo solo per un provider che non lo indica mai: i suoi indirizzi contano allora come verificati, e uno che il provider indica come non verificato continua a non contare. Chi ha già effettuato l'accesso non ne risente in nessun caso.
6. Lascia selezionato **Single sign-on attivo** e premi **Salva**. Poi prova **Accedi con single sign-on** in una finestra privata del browser prima di uscire; la chiave di amministrazione continua a funzionare.
7. Quando un Proprietario accede per la prima volta con il single sign-on, le password della tua organizzazione vengono disattivate: da quel momento tutti accedono con il single sign-on, e i Proprietari ricevono un'e-mail.

### Password

Il riquadro **Password** mostra se **Consenti le password in questa organizzazione** è selezionato. Lo cambia solo il **Proprietario**.

- **Per consentire di nuovo le password**, selezionalo. Il riquadro elenca le persone che hanno ancora una password di prima: seleziona **Mantieni le loro password** per lasciargliela usare, altrimenti serve un nuovo link. La verifica in due passaggi resta.
- **Per disattivare le password**, il single sign-on deve essere attivo e un Proprietario deve avervi effettuato l'accesso dopo l'ultima modifica; se manca qualcosa, il riquadro lo dice. Chi ha effettuato l'accesso con la password esce dalla console e i link per la password smettono di funzionare.
- **Con le password disattivate**, il single sign-on non si può disattivare, rimuovere o spostare su un altro provider, i suoi domini e-mail devono includere un Proprietario che vi accede, e l'ultimo di questi Proprietari non può essere declassato, disattivato o rimosso. Attiva prima le password. Dopo aver cambiato il segreto client, provalo in una finestra privata prima di uscire.

### Se qualcuno non riesce ad accedere

- **Ha dimenticato la password**: **Password dimenticata?** nella pagina di accesso (presente quando il server può inviare e-mail), oppure inviagli un link per la password.
- **Ha perso il telefono o la passkey**: **Usa un codice di recupero** all'accesso; se non ne ha più, **Azzera verifica**.
- **«E-mail o password errate, oppure troppi tentativi»**: controlla l'e-mail, attendi qualche minuto, oppure **Sblocca**.
- **«Il tuo accesso è stato disattivato: chiedi a un proprietario o amministratore.»** (dalla versione 1.0.46): la persona è stata disattivata. Lo legge solo chi inserisce la password giusta; chiunque altro riceve il messaggio precedente. Premi **Attiva** se deve tornare ad accedere.
- **Nessuno riesce ad accedere** (l'unico Proprietario ha perso il telefono e i codici di recupero, o il single sign-on ha smesso di funzionare con le password disattivate): accedi con una chiave di amministrazione (**Altri modi per accedere**), oppure chiedi a chi gestisce il server di usare il comando `console-access` ([documentazione tecnica](../../operations.md#console-access), in inglese).

L'indirizzo di un webhook, di un'azione, di un server MCP, di un server di modelli di IA o di una fonte API o feed può contenere una chiave (l'indirizzo di un webhook di Slack o Teams lo è). Chi non può modificarlo (Redattori, Analisti, Operatori e Visualizzatori) ne vede solo il sito, per esempio `https://hooks.example.com`. Le fonti sito web, pagina e sitemap mostrano a tutti l'indirizzo intero, perché le loro pagine vengono citate ai visitatori.

**Errori frequenti.** Invitare un indirizzo diverso da quello registrato nel sistema di autenticazione. Rendere tutti amministratori. Dare agli operatori il ruolo **Redattore**: i redattori non possono rispondere ai visitatori. Dare il ruolo **Analista** a un responsabile a cui servono solo i numeri: l'analista legge ed esporta le conversazioni; **Visualizzatore** mostra solo le statistiche. Mandare un link per la password a una casella o a un canale condiviso: chi lo apre per primo imposta la password.

**Che cosa non fare.** **Rimuovi il single sign-on**: chi accede con il single sign-on esce subito dalla console (password e chiavi di amministrazione continuano a funzionare); con le password disattivate non è consentito. Nessuno può modificare o rimuovere sé stesso, così non ci si chiude fuori per errore: mantieni almeno due proprietari. L'ultimo proprietario non disattivato non può essere declassato, disattivato o rimosso, neppure con una chiave di amministrazione: prima rendi proprietario un'altra persona. Solo il **Proprietario** cambia il periodo di conservazione, elimina un assistente o un widget, attiva o disattiva le password e configura, cambia, attiva o disattiva e rimuove il single sign-on: chi controlla il sistema di autenticazione può accedere come qualsiasi persona invitata, un client, un segreto o un dominio e-mail sbagliato impedisce a tutti di accedere con il single sign-on, e disattivarlo lascia fuori chi accede solo tramite il single sign-on. L'**Amministratore** vede il single sign-on e il riquadro Password in sola lettura, con una riga che spiega perché.

## Impostazioni

La pagina è visibile solo a **Proprietario** e **Amministratore**.

### Dati e utilizzo

- **Elimina le conversazioni dopo (giorni)**: per quanto tempo si conservano conversazioni, allegati e ciò che l'assistente ricorda, contando dall'ultimo messaggio. Sono consigliati 90-180 giorni; scrivi la stessa durata nell'informativa privacy. Se il campo è vuoto le conversazioni si conservano per sempre e compare un avviso; se però l'assistenza tecnica ha impostato un valore predefinito sul server, il campo vuoto lo mostra in grigio e vale quel valore. Può cambiarlo solo il **Proprietario**: per l'**Amministratore** il campo è di sola lettura, con «Solo un Proprietario può cambiare per quanto tempo si conservano le conversazioni.», e **Salva** salva gli altri valori.
- **Limite giornaliero di token per widget**: il limite di ogni widget che non ne ha uno proprio. Ogni widget conta il proprio consumo: non è una quota condivisa. Se il campo è vuoto, vale il valore predefinito del server, mostrato in grigio. Quando la console ha abbastanza risposte degli ultimi 30 giorni per calcolare una media, sotto il campo si legge **Circa … risposte al giorno**, qui, in un widget e in un canale di messaggistica: è una stima secondo la media di tutti i widget, perché ogni risposta usa un numero di token diverso.
- **Riepilogo settimanale delle analisi**: ogni 7 giorni raggruppa per argomento le domande della settimana e invia il riepilogo a un webhook (lo collega l'assistenza tecnica, ad esempio alla chat interna). Se nessun webhook lo riceve, la pagina lo dice sotto la casella, con il link **Aggiungi un webhook** (oppure **Webhook**, se ne esiste già uno da attivare o a cui assegnare questo evento): le domande della settimana restano comunque in **Analisi**. Un articolo suggerito scritto a partire da fonti che non tutti i visitatori possono leggere non viene inviato: resta anch'esso in **Analisi**.

Premi **Salva**. I dati scaduti vengono eliminati definitivamente da un'attività che gira ogni ora.

### Aspetto della console

Serve a dare alla console l'aspetto di uno strumento della tua organizzazione. Lo vede chiunque acceda, con qualsiasi ruolo; possono modificarlo solo **Proprietario** e **Amministratore**.

- **Nome**: compare nel menu, nella pagina di accesso e nella scheda del browser («Impostazioni · *il tuo nome*»). Al massimo 60 caratteri. Se resta vuoto, compare il nome del logo della pagina di accesso (**Nome accanto al logo** in **Pagina di accesso**), altrimenti «M-AI-A».
- **Sottotitolo**: la riga sotto il nome. Se resta vuoto, compare «Console di amministrazione» nella lingua di ciascuno.
- **Logo o icona**: **Scegli un'immagine…** (PNG, JPEG o WebP, fino a 200 KB; i file SVG non sono accettati). Compare accanto al nome e come icona della scheda del browser. È preferibile un'immagine quadrata; le altre forme vengono adattate su un riquadro bianco. **Rimuovi il logo** ripristina il logo della pagina di accesso (**Logo sopra i testi**) o, se manca, l'icona predefinita. Un'immagine che non si carica lascia il posto all'icona predefinita. Anche i widget possono mostrare questo logo sul pulsante e nell'intestazione (**Widget → Modifica → Icona del pulsante e dell'intestazione → Logo dell'organizzazione**).
- **Colore principale**: pulsanti, link ed evidenziazioni. Il colore del testo sui pulsanti e una tonalità più chiara per il tema scuro vengono calcolati automaticamente. Se il colore è troppo chiaro per essere letto su fondo bianco, compare un avviso: scegli una tonalità più scura. **Predefinito** ripristina il colore del tema scelto in **Tema**.
- **Contatto per l'assistenza**: a chi rivolgersi in caso di dubbi, ad esempio «Assistenza informatica, int. 1234». Compare nel menu dell'account e nella pagina di accesso come «Serve aiuto? …». Un indirizzo e-mail o un indirizzo `https://` diventa un link.

L'**Anteprima** mostra la parte alta del menu mentre scrivi. Premi **Salva**: la console cambia subito, senza ricaricare la pagina. **Ripristina l'aspetto predefinito** elimina tutto ciò che è stato impostato qui. Ogni modifica viene registrata nel **Registro delle attività**.

La pagina di accesso mostra il vostro aspetto quando questo server serve solo la vostra organizzazione; su un server condiviso da più organizzazioni mantiene l'aspetto standard. Se in **Pagina di accesso** è impostato un logo, quel logo resta sopra i testi e il vostro nome e logo compaiono in cima al modulo di accesso.

### Tema e Pagina di accesso

Due schede, ognuna con il suo **Salva**: l'aspetto della console e della sua pagina di accesso per tutti gli utenti di questo server. Su un server condiviso da più organizzazioni li imposta il gestore del server e tu li vedi in sola lettura, con «Li imposta il gestore di questo server.».

- **Tema**: colori, caratteri, angoli e pulsanti della console e della pagina di accesso. **M-AI-A** (verde acqua, pulsanti sfumati, angoli arrotondati) è quello predefinito; **Istituzionale** (blu, caratteri del dispositivo, pulsanti in tinta unita, angoli poco arrotondati) si adatta all'aspetto sobrio di una pubblica amministrazione. Il colore principale di **Aspetto della console** resta valido con entrambi i temi. Il nuovo tema compare alla successiva apertura di una pagina.
- **Pagina di accesso**: ciò che la pagina mostra accanto al modulo. In **Testi accanto al modulo**, **Titolo** e **Frase sotto il titolo** sostituiscono i testi del prodotto («Gestisci il tuo assistente digitale», «Accedi per configurare l'assistente e seguire le sue attività.») e **Riga del servizio** (ad esempio di chi è il servizio) compare sotto di essi. **Lingua di questi testi** indica la lingua in cui li hai scritti (all'inizio la lingua del server, che è anche quella dei testi salvati prima della versione 1.0.52); **+ Aggiungi una lingua** aggiunge una scheda con gli stessi tre testi in un'altra lingua della console. Ognuno vede i testi della lingua della propria console e, per una lingua senza testi o per un testo lasciato vuoto, il testo della console nella propria lingua: mai due lingue nella stessa pagina. **Logo sopra i testi** con **Nome accanto al logo** (letto dai lettori di schermo al posto del logo; i nomi non si traducono): se un'organizzazione non ha impostato un nome o un logo propri in **Aspetto della console**, li mostrano anche il menu della console e la scheda del browser; **Immagine accanto al modulo** (una mascotte, ferma e senza fumetto; piccola nell'intestazione sui telefoni); **Sfondo accanto al modulo** (solo sul computer: riempie il pannello accanto al modulo quando non c'è un'immagine; con un'immagine il pannello è in tinta unita); **Logo della riga del servizio**; **Nome in «Powered by»** e **Logo in «Powered by»**, sotto il modulo.

Le immagini sono indirizzi di questo server che iniziano con `/`, ad esempio `/images/logo.png`: l'assistenza tecnica pubblica i file sullo stesso indirizzo della console. Ogni campo può restare vuoto: la pagina è completa anche senza immagini e, senza immagine accanto al modulo, testi e modulo stanno affiancati. Premi **Salva** nella scheda che hai modificato; ogni modifica viene registrata nel **Registro delle attività**.

### Cornice della console

Una cornice facoltativa attorno a entrambe le console, per tutti gli utenti di questo server, impostata dalle stesse persone del tema: una fascia in alto con uno o due loghi, la console in un riquadro su un'immagine di sfondo e un piè di pagina con un breve testo e un logo. Non compare mai nella pagina di accesso ed è spenta finché non spunti **Mostra la cornice**; togli la spunta per tornare alla console senza cornice.

- **Immagine di sfondo**: ripetuta attorno al riquadro (PNG, JPEG o WebP, fino a 512 KB). **Logo nella fascia** e **Logo nel piè di pagina** (fino a 100 KB, sul colore della fascia), ciascuno con il nome letto al suo posto dai lettori di schermo; **Testo del piè di pagina** precede il logo del piè di pagina, ad esempio «Progetto di».
- In **Impostazioni avanzate**: **Colore della fascia** (vuoto: il colore del tema; il modulo avvisa quando il testo bianco non sarebbe leggibile e un colore così non si può salvare), **Secondo logo nella fascia**, **Immagine di sfondo per il tema scuro** (vuoto: nessuna immagine nel tema scuro) e **Larghezza dell'immagine**.

Sui telefoni il colore della fascia e il suo primo logo compaiono nella barra in alto, senza immagine e senza riquadro, e il piè di pagina viene dopo la pagina. Premi **Salva**; ogni modifica viene registrata nel **Registro delle attività**.

### Dati del fornitore

Chi fornisce e gestisce questa installazione, per i documenti che chiedono il DPO di un ente o una gara: **Ragione sociale**, **Sede legale**, **Responsabile della protezione dei dati (DPO) o contatto privacy**, **Contatto per la sicurezza** (un indirizzo e-mail o una pagina `https://` a cui segnalare una vulnerabilità; il server lo pubblica nel file `/.well-known/security.txt` e nella sua pagina `/security`, e finché non è impostato, la verifica prima della pubblicazione te lo ricorda), **Periodo di supporto (mesi)** (per quanto tempo ogni versione riceve aggiornamenti di sicurezza), **Fornitore dell'hosting** e **Paese dell'hosting** (i paesi dell'UE sono contrassegnati «UE»). I modelli nella tua rete risultano trattare i dati nell'UE solo se il paese dell'hosting è nell'UE. I dati valgono per tutto il server. Lascia vuoto un campo finché non lo conosci, poi premi **Salva**. Su un server condiviso da più organizzazioni li imposta il gestore del server e tu li vedi in sola lettura, con «Li imposta il gestore di questo server.».

### Chiavi API

Chiavi per le integrazioni tecniche. **Nuova chiave** apre il modulo. In **Ambito** scegli **Contenuti per strumenti di IA (MCP)**, proposto per primo (permette ad altri strumenti di IA di leggere i tuoi contenuti; **Contenuti che la chiave può leggere** limita che cosa possono leggere), oppure **Accesso completo di amministrazione** (tutta l'interfaccia di amministrazione). Una chiave creata qui legge sempre i contenuti per tutti e, se lo scegli, anche quelli per chi ha effettuato l'accesso o di gruppi indicati; una chiave limitata a un solo gruppo si crea tramite API (`POST /v1/admin/keys`). **Crea la chiave** la mostra una sola volta, nella stessa finestra, finché non la chiudi; se la chiudi prima di **Copia**, ti viene chiesta conferma. **Rinomina** cambia solo il nome (che compare in fondo al menu quando qualcuno accede con quella chiave); la chiave continua a funzionare. **Revoca** la disattiva subito; la chiave con cui hai effettuato l'accesso non si può revocare (accedi prima in un altro modo). Solo un **Proprietario** può creare, rinominare o revocare una chiave con **Accesso completo di amministrazione**; un **Amministratore** vede accanto la scritta «Solo un Proprietario può modificare questa chiave.». Crea chiavi solo su richiesta dell'assistenza tecnica e revoca quelle inutilizzate (controlla **Ultimo utilizzo**).

Le chiavi create prima della versione 1.0.45 iniziano con `ea_admin_` o `ea_mcp_` invece che con `ga_admin_` o `ga_mcp_`: funzionano ancora, ma dalla versione 1.0.48 possono smettere di funzionare. Crea una chiave nuova, passala all'integrazione, poi **Revoca** quella vecchia.

### Esempi

Compare solo al **Proprietario**, finché ci sono esempi creati dall'installazione per provare il prodotto. **Prova l'esempio** apre la sua pagina di prova. **Elimina gli esempi** mostra prima che cosa si elimina e che cosa resta perché in uso; se nel frattempo qualcosa è cambiato non elimina nulla e mostra il nuovo elenco.

### Cancellare i dati di un visitatore

1. Trova l'identificativo della persona in **Conversazioni**, sotto il titolo della conversazione (`user:…` per una persona autenticata, `anon:…` per una anonima; colonna **ID della persona** nell'esportazione CSV).
2. Incollalo in **ID del visitatore**, premi **Cancella** e conferma «Cancellare tutte le conversazioni di …?».
3. Compare «N conversazioni eliminate.». Viene cancellato anche ciò che l'assistente ricordava di quella persona, e l'operazione resta nel **Registro delle attività**.

Le copie inviate altrove (un helpdesk, un'esportazione) non vengono toccate: vanno cancellate anche lì. Vedi la [guida su privacy e dati](privacy-e-dati.md#richieste-degli-interessati).

**Errori frequenti.** Ridurre la conservazione da un anno a 30 giorni: entro un'ora sparisce tutto ciò che ha più di 30 giorni. Se ti serve, esporta prima. Incollare un identificativo incompleto.

**Che cosa non fare.** **Cancella**: **Non si può annullare**. **Revoca** di una chiave ancora usata da un'integrazione: si ferma subito. Conservare le chiavi in documenti o e-mail.

## Registro delle attività

**A che cosa serve.** Registra ogni modifica fatta dalla console o dall'interfaccia di amministrazione, ogni esportazione e cancellazione di conversazioni, ogni accesso alla console e ogni accesso negato. Le voci non si possono modificare né eliminare e si conservano per 400 giorni, salvo diversa impostazione del server. La pagina è visibile solo a **Proprietario** e **Amministratore**.

La tabella mostra **Quando**, **Azione**, **Oggetto** (il nome o l'identificativo di ciò che è cambiato) e **Autore**; **non eseguita** indica un tentativo respinto. **Dettagli** apre la voce con l'indirizzo IP e, in **Dettagli tecnici**, tutti i dati registrati (chiavi e password restano nascoste). Per restringere l'elenco usa **Cosa è stato modificato** (un tipo di modifica, oppure **Tutto**), **Dal** e **Al**, oppure scrivi nella casella di ricerca l'identificativo di ciò che è stato modificato (ad esempio `wgt_…`).

Usalo per sapere chi ha modificato un assistente e quando, per controllare esportazioni e cancellazioni, o per capire che cosa è cambiato poco prima di un problema. La semplice lettura di una conversazione non viene registrata: solo modifiche, esportazioni e cancellazioni.

Quando il servizio è gestito per voi da un fornitore, anche ciò che il suo personale fa sulla vostra organizzazione (sospenderla o riattivarla, una chiave di recupero, i dati del fornitore, la pagina di accesso, il tema) resta qui: **Autore** mostra l'indirizzo della persona del fornitore che l'ha fatto, oppure *platform operator* per le procedure automatiche del fornitore.

**Che cosa non fare.** Qui non si può eliminare nulla. Le voci contengono gli indirizzi IP del personale: non condividerle oltre le persone che ne hanno bisogno.

## Altre pagine

**Azioni**, **Procedure**, **Server MCP** e **Webhook** sono facoltativi: senza, l'assistente risponde dalla base di conoscenza e le richieste arrivano in **Richieste all'operatore**. Collegano l'assistente ad altri sistemi: consultare lo stato di una pratica o di un ordine, aprire una segnalazione, seguire una procedura passo per passo, inviare eventi a un helpdesk. Si configurano con l'assistenza tecnica; la documentazione tecnica, in inglese, è in [tools](../../tools.md) e [MCP](../../mcp.md).

**Server MCP: approvare gli strumenti.** Un server MCP collegato offre degli strumenti, per esempio «apri una segnalazione». L'assistente usa uno strumento solo dopo che una persona che ha effettuato l'accesso come **Proprietario** o **Amministratore** lo ha approvato in **Server MCP → Strumenti**, e il modello di IA legge la descrizione approvata. Ogni strumento mostra per primo il suo titolo: le parole che i visitatori vedono nella chat a ogni chiamata e quando si chiede loro conferma (uno strumento senza titolo, o con soli spazi, mostra il nome che ne fa la chat, cioè l'etichetta del server e il nome dello strumento, per esempio «Sportello: apri segnalazione»), con il nome dello strumento sotto. Uno strumento che il server aggiunge resta lì in attesa come **Nuovo**. Uno strumento che il server modifica è indicato come **Modificato**, con il testo approvato e quello nuovo affiancati, e l'assistente non lo usa finché non approvi la modifica. **Chiedi conferma al visitatore prima di ogni chiamata** è attivo per ogni strumento che approvi: togli la spunta solo per uno strumento che hai verificato che legge soltanto i dati, anche quando il server lo dichiara. Uno strumento è segnalato quando il testo del server conteneva caratteri invisibili (tolti prima che tu lo legga), quando il server elenca due strumenti con lo stesso nome (si tiene solo il primo) o quando i suoi campi non si possono controllare prima di una chiamata. Gli altri ruoli, e una chiave di amministrazione, possono vedere gli strumenti, ma non approvarli. Ogni approvazione resta nel registro delle attività. L'elenco dei server MCP indica per ogni server quanti strumenti sono in uso, quanti sono in attesa di approvazione e se uno strumento chiede prima conferma al visitatore. Di un server con molti strumenti ne nomina cinque, prima quelli da approvare, poi quelli eseguiti senza chiedere conferma: **Altri** con il loro numero apre **Strumenti**, dove ci sono tutti, e se tra gli altri ce ne sono di eseguiti senza chiedere conferma l'elenco dice quanti sono. Nel modulo di un assistente (**Impostazioni avanzate → Server MCP**) ogni server dice quanti dei suoi strumenti l'assistente può usare e quanti sono in attesa di approvazione. Gli strumenti che i server offrivano prima dell'aggiornamento alla versione 1.0.45 sono stati approvati automaticamente, così com'erano: controllali una volta in **Strumenti**, soprattutto quelli che vengono eseguiti senza chiedere conferma.

## Aiuto e novità

**Aiuto.** Il pulsante **Aiuto**, in fondo al menu (sul telefono, il punto interrogativo in alto), apre accanto alla pagina un riquadro in cui chiedere come fare qualcosa nella console, per esempio «come aggiungo un sito web alla base di conoscenza?». La risposta viene da questa guida, nella versione installata, ed elenca le parti della guida da cui è presa: aprile per leggerle per intero. La pagina resta utilizzabile mentre il riquadro è aperto e la pagina in cui ti trovi aiuta a trovare la parte giusta. La risposta scritta la prepara un modello di IA collegato dalla tua organizzazione in **Modelli di IA** (mai un modello del server) e i suoi token contano nei consumi come le altre chiamate fuori dalle conversazioni; senza un modello collegato, o se il modello non risponde, vedi le parti della guida che corrispondono alla domanda. Una risposta che non viene dalla guida non è mostrata: vedi «Non trovato nella guida» e le parti più vicine alla domanda. Ogni organizzazione ha fino a 200 risposte scritte al giorno (l'amministratore del server può cambiare il numero); oltre, fino al giorno dopo, vedi solo le parti della guida. La domanda non viene salvata: il registro delle attività annota solo chi ha chiesto e quando. Tutti i ruoli possono usarlo.

**Novità della versione.** Dopo un aggiornamento, in cima alle pagine compare un avviso con la versione installata: **Novità** apre le note per i clienti di quella versione (che cosa è nuovo, che cosa cambia, che cosa è stato corretto). L'avviso compare una sola volta per persona e per versione, su qualsiasi dispositivo: sparisce quando lo chiudi, o quando chiudi le note dopo averle aperte. Se nel frattempo sono uscite più versioni, vedi le note di tutte quelle che non hai ancora visto. Le note restano disponibili nel menu del tuo account, sotto il tuo nome (**Novità della versione …**). Sono scritte in italiano.

**Nuova versione disponibile.** Quando è uscita una versione più nuova di quella installata, la **Panoramica** di proprietari e amministratori lo dice in cima: «È disponibile la versione …». **Che cosa cambia** apre le note per i clienti delle versioni uscite nel frattempo, compresa la parte **Prima di aggiornare** da leggere prima. Sotto c'è il comando con cui chi gestisce il server lo aggiorna, con **Copia**; se l'installazione non ne indica uno, si aggiorna come dice la guida di quell'installazione. Se le note non si possono leggere, la scheda dice di leggerle prima di aggiornare, con il link alla pagina della versione. Il controllo è spento per impostazione predefinita: chi gestisce il server lo attiva (**Impostazioni**, **Aggiornamenti** lo ricorda, con l'impostazione da indicargli sotto **Dettagli tecnici**: `UPDATE_CHECK=true` nel file `.env`). Il server controlla allora al massimo una volta al giorno sulla pagina pubblica delle versioni del prodotto e invia solo il numero della sua versione; come ogni connessione, quella pagina vede l'indirizzo IP del server (vedi [Privacy e dati](privacy-e-dati.md#chi-riceve-i-dati)). Sui server installati con `install.sh` prima della 1.0.55, il comando compare dopo aver eseguito di nuovo `install.sh` una volta. Su un'installazione con più organizzazioni l'avviso non compare: il server lo aggiorna chi lo gestisce.

**Aggiornare di notte, da solo.** In **Impostazioni**, **Aggiornamenti**, proprietari e amministratori possono attivare **Aggiorna automaticamente di notte** (è spento finché qualcuno non lo attiva) e scegliere la fascia oraria e il fuso orario (all'inizio quello del browser). Quando esce una versione nuova, il server fa una copia di sicurezza del database e si aggiorna in quella fascia con lo stesso comando; se la versione nuova non parte, rimette la precedente e non la riprova più da solo. Una versione si installa di notte solo dopo qualche giorno dall'uscita (2, se chi gestisce il server non ne sceglie altri; se intanto ne esce una più nuova l'attesa ricomincia, e la pagina dice quale versione aspetta e fino a quando), e mai se le sue note hanno **Prima di aggiornare** o non si sono potute leggere: allora aggiorna una persona. Proprietari e amministratori ricevono l'esito per e-mail, e la stessa pagina mostra l'ultimo aggiornamento notturno. Si può attivare solo se chi gestisce il server lo permette (`NIGHT_UPDATE=true`); finché non lo permette, la pagina lo dice. Serve lo script di aggiornamento del server: sui server installati con `install.sh` prima della 1.0.55, chi gestisce il server esegue di nuovo `install.sh` una volta; finché lo script non chiede, la pagina lo dice. Funziona solo con il controllo delle versioni nuove attivo (`UPDATE_CHECK=true`).

## Una routine settimanale

Mezz'ora alla settimana basta per migliorare l'assistente con continuità:

1. **Panoramica**, ultimi 7 giorni: ci sono avvisi in **Stato e previsioni**? Qualcosa in **Da controllare**?
2. **Analisi → Argomenti → Analizza gli ultimi 7 giorni**: individua uno o due argomenti che vanno peggio.
3. Per ciascuno, scrivi o correggi la pagina del sito, oppure aggiungi una risposta verificata.
4. **Lacune nei contenuti**: usa **Scrivi la risposta** per le domande più frequenti.
5. **Risposte valutate non utili**: leggi i commenti e, dove serve, usa **Correggi questa risposta**.
6. Aggiungi alla serie di test le domande che hai corretto, poi premi **Esegui la serie di test**.
7. Una volta al mese: controlla **Utenti e accesso** (persone non più in servizio), le **Chiavi API** inutilizzate e, nel **Registro delle attività**, esportazioni e cancellazioni.
