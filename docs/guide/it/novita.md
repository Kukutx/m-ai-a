# Novità per i clienti

Che cosa cambia, versione per versione, per chi usa l'assistente: amministratori, redattori dei contenuti e operatori. Per ogni versione trovi, quando serve, che cosa fare prima di aggiornare, poi le novità, le modifiche e le correzioni. L'elenco completo e tecnico, in inglese, è nel [registro delle modifiche](../../../CHANGELOG.md).

## 1.0.58

### Novità

- **Nuova console (anteprima): una riga avvisa degli aggiornamenti.** Se la console viene aggiornata mentre è aperta,
  una riga in alto lo dice e propone «Ricarica». La pagina non si ricarica mai da sola.
- **Chi sta rileggendo non viene più spostato quando scrive un operatore.** La posizione resta ferma e un pulsante, per esempio
  «1 nuovo messaggio», porta a quello che è arrivato.
- **Una conversazione lunga si può rileggere dall'inizio.** Scorrendo verso l'alto arrivano anche i messaggi più vecchi, senza spostare
  quello che si sta leggendo.
- **Le domande fatte in un'altra scheda compaiono quando si torna su questa o si riapre la chat.** Fa eccezione ciò che è stato
  chiesto prima che intervenisse un operatore: compare ricaricando la pagina.
- **Una risposta persa mentre la pagina era nascosta compare quando si torna sulla pagina**, al posto dell'errore.

### Modifiche

- **Filtri sul telefono:** Conversazioni, Analisi e Registro delle attività hanno lo stesso pulsante **Filtri** delle
  Richieste: dice quanti filtri sono attivi e li apre sopra l'elenco, che non si sposta.
- **Esporta sul telefono:** in Panoramica e in Conversazioni è un'icona accanto al titolo.
- **Impostazioni del widget e dell'assistente sul telefono:** il nome della categoria compare una volta sola, e le modifiche
  da salvare in un'altra categoria sono segnalate con il suo nome.

### Correzioni

- **L'avviso di aggiornamento anche nelle schede riaperte.** La riga che propone «Ricarica» dopo un aggiornamento della
  console compare subito anche nelle schede che il browser riapre da sé.
- **Indirizzo sbagliato: una pagina leggibile.** Chi apre un indirizzo che non esiste legge una breve pagina in
  italiano o in inglese, con il collegamento all'accesso, invece di un messaggio tecnico.
- **La demo e la pagina sicurezza si aprono anche con la barra finale** nell'indirizzo.
- **Caricamento dei file: se il server è occupato, ora viene detto.** Prima la console poteva indicare come danneggiato un file corretto.
- **File inviati a un operatore: arrivano anche quando il server è occupato** e non riesce a leggerne subito il testo.
- **Canali di messaggistica:** chi manda un secondo messaggio vocale, una foto o un file riceve di nuovo la riga che
  spiega che l'assistente non può leggerli, invece di restare senza risposta. Per più foto inviate di seguito la riga è
  una sola; se accanto alla foto c'è già una domanda scritta, la riga dice che l'assistente risponde a quanto scritto.
- **Canali di messaggistica:** dopo una foto o un messaggio vocale si può ancora rispondere con il numero o con le parole
  dell'opzione a ciò che era stato chiesto prima, per esempio se parlare con una persona. Un «Sì» alla cancellazione dei
  dati scritto dopo quella riga non cancella nulla: la domanda viene fatta di nuovo.
- **Richieste sul telefono:** con lo schermo diviso in due la risposta si scrive su tutta la larghezza; una
  vista vuota dice «Nessuna richiesta.».
- **Conversazioni sul telefono:** le righe non hanno più uno spazio vuoto sotto il titolo e si aprono toccando un punto
  qualsiasi.
- **Panoramica sul telefono:** ogni riga di «Da controllare» si apre toccando un punto qualsiasi.
- **Server MCP:** il titolo della pagina e l'errore di un server non sono più ripetuti.
- **Dopo «Torna all'accesso» la pagina resta sull'accesso**, anche quando una risposta arriva in ritardo. Chi la lascia mentre si controlla il primo codice di una nuova app di autenticazione, o mentre si salva la prima passkey, può trovarla già configurata: accede con quella e può creare nuovi codici di recupero in **Il mio account**.
- **Nella console classica l'accesso aspetta un server occupato**: invece di un errore, la pagina dice che il server non risponde ancora e continua da sola appena risponde.
- **Il modulo di contatto non si svuota più.** Chi chiude la chat e poi riprende la conversazione ritrova l'e-mail, il telefono e
  il messaggio che stava scrivendo. Il browser non conserva questi dati, che spariscono con una nuova conversazione.
- **Toccare due volte «Invia» non interrompe più la risposta.** Il secondo tocco, se arriva entro mezzo secondo, non fa nulla; da lì in
  poi un tocco sullo stesso pulsante interrompe la risposta.
- **La pagina non si blocca più dopo un messaggio con molti indirizzi e-mail o numeri di telefono** quando i dati
  personali vengono mascherati.
- **La chat non resta più bloccata quando il server non risponde.** Dopo 15 secondi senza parole chi scrive legge che la risposta
  è ancora attesa; se il server non risponde, dopo poco più di un minuto (in rari casi alcuni minuti) legge una frase chiara con
  «Riprova». Con un file l'attesa può essere di qualche minuto. La domanda resta visibile e, riprovando, non viene registrata due volte.
- **«Interrompi la risposta» funziona subito, anche mentre la domanda sta partendo.** Si può scrivere subito la domanda successiva; la
  risposta a quella interrotta viene fermata anche sul server, appena è raggiungibile.
- **La domanda scritta mentre la conversazione si sta caricando si vede subito.** Prima spariva finché il caricamento non finiva.
- **La risposta dell'ufficio arriva anche se la connessione si è interrotta senza segnali.** La chat se ne accorge di solito entro 45
  secondi, o appena si torna sulla pagina, e mostra anche quello che è stato scritto nel frattempo.
- **La seconda richiesta di conferma non sparisce più.** Se arrivava subito dopo aver risposto alla prima, a volte scompariva e non si
  poteva più confermare né rifiutare.
- **Una conversazione lunga si riapre subito alla fine**, senza scorrere tutti i messaggi.
- **Una domanda di più righe resta dentro il suo riquadro**: gli angoli non tagliano più la prima e l'ultima riga.
- **Sui telefoni con lo schermo basso la prima domanda suggerita si legge per intero.** Con l'aspetto istituzionale l'inizio restava
  tagliato a sinistra.
- **La chat resta tutta visibile nei siti che ingrandiscono la pagina con lo zoom CSS.**
- **Chi apre una nuova conversazione mentre aspetta un operatore ritrova quella di prima.** La schermata iniziale mostra «Continua la
  conversazione precedente», anche quando la cronologia è disattivata.
- **Il testo selezionato in una risposta che si sta ancora scrivendo resta selezionato.**
- **Quello che si è scritto non va più perso quando un messaggio torna indietro.** Se il server non accetta un messaggio, il suo
  testo torna nella casella prima di quello scritto nel frattempo, senza sostituirlo; se tornano due messaggi, ci sono
  entrambi, nell'ordine in cui erano stati inviati.

## 1.0.57

### Prima di aggiornare

- **Le nuove azioni che modificano dati chiedono prima conferma al visitatore.** Quando ne crei una, «Chiedi conferma al visitatore prima di ogni chiamata» è già attivo e puoi disattivarlo; le azioni già salvate mantengono la loro impostazione. Sui canali come WhatsApp e Telegram la conferma non si può chiedere: lì un'azione che la richiede non viene mai eseguita.

### Novità

- **Il menu laterale si restringe, si allarga e si riduce alle icone.** Trascina il suo bordo per dargli la larghezza che preferisci, oppure premi il pulsante accanto ad «Aiuto» per lasciare solo le icone e dare più spazio alla pagina. Il nome di ogni voce compare passando sull'icona e il numero delle richieste in attesa resta sempre visibile. Un doppio clic sul bordo ripristina la larghezza iniziale; se hai ingrandito il testo del browser, può essere già la minima: allora puoi allargare il menu o ridurlo alle icone. La scelta resta nel browser. Funziona anche da tastiera; sul telefono il menu resta com'è.
- **Il controllo prima della pubblicazione segnala le azioni da rivedere.** Elenca quelle che possono modificare dati senza chiedere conferma e, per un canale, quelle che lì non possono essere eseguite.

### Modifiche

- **Pagina di accesso: la mascotte su un fondo in tinta unita.** Se è impostata una mascotte, lo sfondo scelto non compare più nella pagina di accesso; compare, nel riquadro accanto al modulo, solo quando non c'è una mascotte.
- **Nuova console: si accede come nella console attuale.** Dove è attiva l'anteprima della nuova console, la sua pagina di accesso ha lo stesso aspetto e gli stessi passaggi: si può usare anche la passkey, **Mostra** è dentro il campo della password, la chiave di amministrazione è in **Altri modi per accedere** e un campo lasciato vuoto è segnalato sotto il campo stesso, nella lingua della pagina.
- **Le funzioni si attivano senza passaggi in più.** I testi della console non dicono più di sentire prima il responsabile della protezione dei dati: spiegano che cosa fa ogni funzione e dove vanno i dati, e al massimo ricordano di scriverlo nell'informativa privacy.
- **Verifica prima della pubblicazione: la verifica del responsabile della protezione dei dati è un punto per dopo.** Sta in fondo all'elenco, in **Quando firmi il contratto**, e non viene più contata tra i punti da completare. La confermi una volta sola: se poi cambia un'impostazione che riguarda i dati dei visitatori, la conferma resta e puoi aggiornarla con **Aggiorna la conferma…**.
- **Guida: che cosa scrivere nell'informativa privacy.** La guida su privacy e dati ha una frase pronta per ogni funzione, da aggiungere all'informativa quando la attivi, e un testo di esempio.
- **L'app di autenticazione mostra il nome della console**, con l'organizzazione e l'e-mail. Le voci già presenti
  continuano a funzionare con il nome che hanno: per avere quello nuovo si riconfigura l'app da *Il mio account* e si
  elimina la voce vecchia, oppure si rinomina la voce nell'app.
- **Con la console aperta su un'altra pagina, una nuova richiesta si annuncia con un breve messaggio in basso**, con un pulsante che la apre, a chi ha attivato le notifiche su quel dispositivo. Se ne arrivano più insieme, il messaggio dice quante.
- **I testi sulle notifiche dicono «questo dispositivo»** invece di «questo computer», perché si possono attivare anche su un telefono; il pulsante si chiama ora **Attiva le notifiche**.
- **I dettagli di una risposta dicono quando l'esito di un'azione non è noto,** invece di indicarla come non riuscita: conviene verificare nell'altro sistema prima di ripeterla.
- **Cancellazione dei dati dalla chat.** Se dopo il «Sì» la persona scrive o invia altro prima che la cancellazione sia avvenuta, non viene cancellato nulla: la chat lo dice subito, risponde a ciò che la persona ha scritto e ripete la domanda con le due opzioni come ultimo messaggio. Un semplice «no» dopo il «Sì» vale come risposta: i dati restano e la domanda non viene ripetuta.
- **Nuova console (anteprima): le azioni di una riga sono icone.** In Conversazioni, Analisi, Base di
  conoscenza, risposte verificate e documenti le righe hanno meno testo e più spazio: le azioni più usate sono icone, con il nome che compare passando con
  il mouse o arrivando con la tastiera; le altre sono nel menu «⋯», ognuna con la sua icona e il suo nome. Su telefono e
  tablet resta fuori al massimo un'icona, di quelle che si capiscono da sole, e il menu elenca tutte le azioni per nome.
- **Nuova console (anteprima): righe più ordinate.** La seconda riga sta subito sotto il nome e data e ora
  restano insieme. In Analisi i tre elenchi di domande si leggono allo stesso modo: la domanda, poi la data e
  quante volte è stata fatta.
- **Widget: «Prova» ora si chiama «Apri la prova»,** perché apre la pagina di esempio in una nuova scheda.
- **Nuova console (anteprima): suggerimenti e menu più leggeri.** Lo sfondo lascia intravedere la pagina,
  leggermente sfocata, e segue il tema scelto. Chi nel proprio dispositivo ha chiesto meno trasparenza o più contrasto li vede con
  lo sfondo pieno.
- **Nuova console (anteprima): più comoda da usare con le dita.** Su telefono e tablet pulsanti, campi, caselle e
  interruttori si toccano più facilmente. Con il mouse non cambia nulla.
- **La ricerca per parole mette per prima la pagina che contiene di più di ciò che si chiede.** Con domande brevi come
  «orari biblioteca» poteva comparire prima una pagina che ripete la parola «orari», o un testo lungo che cita la
  biblioteca. Ora le parole nel titolo della pagina contano il doppio, e una parola vale anche al singolare o al plurale
  («orario» e «orari»). Non c'è nulla da impostare.
- **Sul telefono l'elenco e la conversazione usano tutta la larghezza dello schermo**, senza riquadri dentro altri riquadri.
- **Quando in una vista non ci sono richieste, la pagina lo dice subito in alto**, senza ricerca e filtri che non avrebbero
  nulla da cercare: tornano con la prima richiesta.
- **L'invito ad attivare gli avvisi è una riga sola**, con **Attiva** e ×; la spiegazione è nella campanella. Anche l'avviso
  **Fuori orario** è più breve.
- **Sugli schermi tattili le caselle per spuntare più richieste compaiono con Seleziona**, accanto alla campanella: poi basta
  toccare una riga, e × termina la selezione.
- **Le richieste con lo stesso titolo indicano anche chi ha chiesto**, quando la persona ha effettuato l'accesso al sito.
- **Un messaggio nuovo non sposta più la conversazione che si sta leggendo più in alto.** Il punto di lettura resta fermo e
  un pulsante sopra la casella di risposta, ad esempio **1 nuovo messaggio ↓**, porta al primo messaggio arrivato.
- **I pulsanti della richiesta restano al loro posto** dopo **Prendi in carico**, con qualsiasi larghezza della finestra.
  Dove lo spazio è poco il pulsante si chiama **Restituisci**.
- **Nell'elenco il nome di chi segue la richiesta è accanto all'ultimo messaggio**: prenderla in carico non cambia più
  l'altezza della riga.
- **I Filtri si aprono sopra l'elenco**, senza spingerlo in basso.
- **Una vista vuota dice di chi sono le richieste**: con **I miei uffici** spiega che lì non c'è nulla per i propri uffici e
  propone tutti gli uffici.
- **La lettura di testi molto lunghi è più rapida.** Vale per i file caricati, le pagine dei siti e le altre fonti.
- **Pannello sul telefono:** in tutte le pagine e le finestre i testi usano quasi tutta la larghezza dello schermo:
  margini più stretti, un solo riquadro attorno a ogni testo e il titolo della pagina subito in alto.
- **Impostazioni del widget e dell'assistente sul telefono:** le categorie si aprono da un solo pulsante, che dice quale
  si sta guardando e segnala se in una categoria ci sono modifiche da salvare o un valore da correggere.
- **Avviso di una nuova versione sul telefono:** occupa meno spazio in cima alle pagine.
- **Panoramica sul telefono:** ogni passo di «Primi passi» si apre toccando un punto qualsiasi della sua riga.

### Correzioni

- **Codici di recupero.** In **Il mio account**, chiudere la finestra con i codici prima di aver selezionato **Li ho salvati** ora
  chiede conferma: i codici si vedono una volta sola.
- **Testo di esempio per l'informativa.** La frase sull'oscuramento automatico di e-mail e numeri di telefono è ora tra parentesi quadre, da tenere solo se l'oscuramento è attivo: all'inizio è disattivato. Lo è anche quella sull'eliminazione di una conversazione, da tenere se la cronologia delle conversazioni è attiva. Chi ha già copiato l'esempio verifichi le due frasi nella propria informativa.
- **Il nome provvisorio «Default» non compare più** nell'app di autenticazione, nelle e-mail, accanto all'account e come
  mittente delle risposte inviate per e-mail ai visitatori: al suo posto c'è il nome della console,
  tranne nell'avviso di eliminazione di un'organizzazione.
- **Il promemoria di una richiesta che attende ancora, una richiesta ripetuta e un contatto lasciato si annunciano anche a chi ha la console davanti.**
- **Un'interruzione di rete del server non spegne più le notifiche sui dispositivi degli operatori.**
- **Un'azione che potrebbe essere già stata eseguita non viene ripetuta da sola.** Se il sistema collegato non risponde in tempo o dà un errore, l'assistente dice al visitatore che l'esito non è noto e come verificarlo, invece di riprovare e rischiare una doppia prenotazione o un doppio invio.
- **Una risposta interrotta dice che cosa è già stato fatto.** Il visitatore legge quali operazioni sono state eseguite e di quali non si conosce l'esito; alla domanda successiva l'assistente ne tiene conto.
- **«Riprova» non ripete da solo un'operazione già eseguita.** Se la risposta si interrompe dopo una prenotazione o un invio, premere «Riprova» non lo esegue una seconda volta: per ripeterlo basta chiederlo con altre parole. Se la risposta era completa ma il visitatore non l'ha ricevuta, la chat chiede prima conferma e avverte che una richiesta simile è già stata inviata.
- **Prima di ripetere un'operazione dall'esito incerto, la chat chiede conferma.** La richiesta di conferma compare anche per le azioni che di solito non la prevedono e avverte che l'operazione potrebbe essere già stata eseguita.
- **Nuova console (anteprima): il nome che compare su un pulsante è sempre il suo.** Passando in fretta da un pulsante a
  quello accanto poteva restare il nome del primo, e il nome di un pulsante poteva coprire quello della riga sopra.
- **Le domande brevi di seguito trovano più spesso le pagine con un titolo lungo.** Per esempio «e il permesso ZTL?» dopo
  una domanda su un altro servizio trova la pagina «Richiedere permesso di accesso ad area ZTL». Se la domanda può
  riferirsi a più servizi («e il rimborso?»), l'assistente continua a dire che non ha trovato nulla, invece di rispondere
  con la pagina di un altro servizio.
- **Le richieste spuntate restano spuntate** quando un collega modifica la richiesta aperta accanto.
- **Accanto a Seleziona il nome della vista resta leggibile** anche sugli schermi stretti.
- **Sui telefoni più piccoli l'elenco delle Risposte rapide mostra la ricerca e le prime risposte**: può coprire il titolo
  della richiesta e la casella di risposta finché è aperto.
- **Sul telefono una richiesta aperta occupa tutta la larghezza e parte subito sotto la barra in alto**, con pulsanti e testi
  allineati.
- **Un secondo clic subito dopo Prendi in carico non restituisce più la richiesta all'assistente**, e sul telefono non la
  segna più come risolta.
- **Dopo aver trasferito una richiesta propria non compare più, per un attimo, l'avviso che la conversazione è cambiata.**
  L'avviso resta per le modifiche fatte da un collega, non sposta più i messaggi e si può chiudere.
- **La pagina non cambia più da sola mentre è aperta la domanda sulle modifiche non salvate**: chi sceglie **Continua a
  modificare** ritrova la stessa pagina e ciò che stava scrivendo.
- **La risposta che si sta scrivendo resta nella casella** anche quando un collega modifica la richiesta, e la casella si
  svuota solo di ciò che è stato inviato, in chat o per e-mail.
- **Mentre un'azione è in corso gli altri pulsanti della richiesta non si possono premere.**
- **Dal telefono una richiesta aperta da un collegamento compare subito al suo posto**, e **Indietro** riporta alla riga da cui
  si era partiti.
- **Con la tastiera il punto in cui ci si trova non si perde più** quando si sceglie una vista o un canale o si cerca.
- **Si legge anche un file con un % nel nome** («sconto 20%.txt»).
- **Canali:** nella finestra di un canale lo stato segue i campi compilati, come «Accendi»; un canale spento dice
  «Spento», anche nell'elenco. «Prova» del simulatore ha la stessa icona di «Prova» nelle altre liste.
- **Configurazione rapida sul telefono:** «Scegli una delle opzioni.» ha sopra lo spazio della finestra.
- **Finestre:** un campo raggiunto con Tab sotto il titolo della finestra compare con il suo nome.
- **Server MCP sul tablet:** l'elenco non scorre più di lato; i nomi lunghi di strumenti e azioni vanno a capo dopo «_».
- **Azioni:** «Chiedi conferma al visitatore prima di ogni chiamata» è subito sotto Metodo e URL, dove si vede quando
  cambia.
- **Canali:** «Accendi» nella riga di un canale a cui mancano dati apre la finestra del canale sul primo campo da
  compilare, già segnalato; nulla viene salvato né acceso. Nella finestra, «Accendi» diventa il pulsante principale solo
  quando il canale può funzionare, anche secondo il modo scelto per verificare le chiamate e il modello che riapre la
  conversazione; la riga «Da compilare prima di accendere» indica solo ciò che manca in quel momento, e un indirizzo
  del fornitore cambiato e salvato non chiede più di nuovo il token.
- **Finestre:** dopo un salvataggio rifiutato il campo da correggere compare con il suo nome sopra, non nascosto sotto
  il titolo della finestra. In Orari degli operatori sul telefono, un giorno particolare senza data resta in vista
  con il suo messaggio, invece di far salire la pagina fino a «Giorni particolari».
- **Canali su un telefono da 360 px con il testo più grande:** i campi della finestra di un canale restano dentro il
  loro riquadro.
- **Procedure:** chi ha solo accesso in lettura non può scrivere nei campi e non riceve la domanda sull'uscita senza
  salvare.
- **Piccoli ritocchi:** la versione del protocollo di un server MCP resta intera; «disattivato» su una riga propria è
  allineato al titolo; sul telefono un'azione o un server MCP disattivato con un secondo contrassegno dice «disattivato»
  una volta sola; nella configurazione rapida il messaggio «Scegli una delle opzioni.» compare sopra le schede senza
  spostarle.
- **Conversazioni sul telefono:** finché non c'è nessuna conversazione, la ricerca, i filtri e l'esportazione non occupano
  la pagina.
- **Conversazioni in una finestra stretta (900-1100 px):** l'elenco sta nel suo riquadro e la data dell'ultima attività si
  legge intera; negli elenchi che scorrono di lato nulla spunta più a destra dei pulsanti della riga.
- **Risposte rapide, glossario di ricerca, serie di test e orari generali:** la spiegazione è di una riga; il resto si
  apre con «?».

## 1.0.56

### Prima di aggiornare

- **File della console modificati a mano sul server.** Se chi gestisce il server ha modificato a mano un file della
  console, la modifica non ha più effetto dopo l'aggiornamento: va riportata nei sorgenti, oppure si imposta
  `CONSOLE_BUNDLE=false`. Chi non ha modificato nulla non deve fare niente.
- **Richieste agli uffici: nessuna azione necessaria.** Di base l'ufficio lo sceglie ancora chi scrive, come prima.
- **Single sign-on (SSO) con un provider che non dice se l'indirizzo e-mail è verificato** (per esempio Microsoft Entra ID senza l'attestazione facoltativa `xms_edov`): chi non ha ancora fatto l'accesso viene rifiutato finché il provider non dice che il suo indirizzo è verificato. Vale per le persone invitate e, se gli account si creano al primo accesso, per ogni nuovo collega. Prima dell'aggiornamento chiedete al vostro reparto IT di inviare l'attestazione; oppure, subito dopo, un proprietario spunta **Il provider non indica mai se gli indirizzi e-mail sono verificati**. Chi ha già fatto l'accesso con SSO non è toccato.

### Novità

- **In Utenti e accesso vedi chi riceve gli avvisi delle richieste.** Per ogni persona che può rispondere leggi se gli avvisi con la console chiusa sono attivi. Lo vedono solo Proprietario e Amministratore.
- **La Panoramica segnala quando una richiesta non arriverebbe a nessuno.** In **Da controllare** compare una riga se, nell'orario degli operatori, i visitatori possono chiedere un operatore ma, con la console chiusa, nessuno lo saprebbe: né dalle notifiche, né da un'e-mail, né da un helpdesk collegato.
- **L'avviso sull'IA: si sceglie dove mostrarlo.** In *Widget → Modifica → Testi per i visitatori*, **Avviso sull'IA** ha tre scelte: **All'inizio della conversazione**, una volta, sotto il messaggio di benvenuto; **Sempre, in fondo alla chat**, sotto la casella di testo; **Non mostrato**. Un widget nuovo non lo mostra: al suo posto c'è la sigla «IA» accanto al nome dell'assistente, in alto nella chat, visibile da subito e tolta solo mentre risponde un operatore. L'anteprima accanto ai campi segue la scelta. I widget che avete già continuano a mostrarlo sotto la casella di testo. La sigla «IA» sotto le risposte resta sempre.
- **Icona e logo predefiniti nuovi**: dove non è impostato un logo, la console mostra il marchio di M-AI-A.
- **Le richieste possono arrivare da sole all'ufficio giusto.** Nella pagina **Uffici**, **Chi sceglie l'ufficio** può passare da **Chi scrive** ad **Automatico, per argomento**: la richiesta di parlare con una persona va all'ufficio che riguarda chiaramente. Il cittadino legge quale ufficio se ne occupa prima di confermare e può sceglierne un altro, prima che qualcuno venga avvisato e finché nessuno ha risposto. Se non è chiaro, se gli uffici adatti sono due o se si è passati a parlare d'altro, l'assistente non tira a indovinare: chiede. Vale nella chat del sito e nei canali di messaggistica.
- **Gli argomenti di ogni ufficio.** Accanto alla frase che descrive l'ufficio si possono elencare gli argomenti di cui si occupa, uno per riga: «carta d'identità», «cambio di residenza», «TARI». Decidono solo questi, quindi conviene che siano precisi: «rimborso TARI» invece di «rimborso».
- **Quante richieste sono arrivate subito al posto giusto.** Per ogni ufficio la pagina mostra quante delle richieste arrivate per prime lì ci sono rimaste, negli ultimi 7, 30 o 90 giorni.
- **Ogni assistente può proporre solo alcuni uffici.** Di base li propone tutti, come prima. Per un assistente dedicato a un tema, per esempio il turismo, si possono scegliere i soli uffici che lo riguardano: vale nella chat del sito e nei canali di messaggistica. Le richieste già aperte restano nel loro ufficio e un operatore può sempre trasferirle a qualsiasi ufficio. Senza nessun ufficio scelto le richieste vanno alla coda generale; un ufficio eliminato nel frattempo viene indicato per nome, da togliere senza ricaricare la pagina.
- **Le azioni delle righe sono icone, su ogni schermo e in ogni elenco della console.** Modifica, Cronologia, Incorpora, Documenti, Prova, Elimina e le altre erano parole e riempivano le righe. Ora ognuna è un'icona, la stessa in tutte le pagine, e il suo nome compare sopra quando ci si passa con il mouse, ci si arriva con la tastiera o ci si tiene sopra il dito. Quello che elimina o revoca diventa rosso e chiede sempre conferma. Nel menu «⋯» le stesse icone stanno accanto alle parole.
- **Il nome sopra un'icona e i menu delle righe sono leggeri e lasciano intravedere la pagina,** con il testo sempre ben leggibile. Con le impostazioni del sistema per meno trasparenza o più contrasto sono pieni.

### Modifiche

- **L'avviso predefinito è più breve.** «L'IA può sbagliare»: un tocco mostra il testo completo. Quello del modello «Servizi pubblici», se non lo avete cambiato, diventa «L'IA può sbagliare. Non inserire dati personali.». Un avviso scritto da voi resta com'è, parola per parola.
- **L'informativa privacy è sempre nel menu della chat** (⋯), ovunque sia l'avviso sull'IA.
- **I nuovi widget creati dal modello «Servizi pubblici» chiedono alla chiusura se conservare la conversazione.** Se il cittadino sceglie «Sì», la ritrova sul proprio dispositivo per 7 giorni, anche dopo aver chiuso il browser; chiudendo la scheda, senza una scelta o dopo un «No», sul dispositivo non resta nulla della conversazione. «No» la cancella subito anche dalla scheda aperta, tranne quando il cittadino ha lasciato una richiesta al team: allora non cancella nulla, e la conversazione resta nella scheda, dove arriva la risposta e dove può leggerla anche chi usa il computer dopo di lui, finché la scheda non viene chiusa. I widget già creati restano come sono: per averlo, attivate le due opzioni in *Privacy e funzioni*.
- **La conservazione sul dispositivo funziona allo stesso modo con e senza la domanda alla chiusura.** Se ne conserva una alla volta, e ciò che resta sul dispositivo apre solo quella. «Non conservare più» vale anche sul server: nella scheda aperta la conversazione continua, dal dispositivo non si riapre.
- **La console si apre più in fretta.** Al primo accesso il browser scarica 8 file della console invece di 83 (in tutto
  circa 380 KB invece di circa 2,2 MB), e li conserva fino alla versione successiva.
- **Se il server è occupato o la connessione cade, la console riprova da sola.** Prima poteva restare una pagina bianca;
  ora la console riprova fino a tre volte e, se non basta, lo dice e mostra il pulsante «Riprova». Un salvataggio
  non viene mai inviato due volte: se il server non lo accetta, la console lo dice e quanto scritto resta nel modulo.
- **Il colore predefinito è il verde acqua di M-AI-A, non più il blu.** Un widget nuovo, la pagina di prova e l'icona
  della console nella scheda del browser hanno ora il colore di M-AI-A (`#0b7f86`), leggibile con il tema chiaro e con
  quello scuro.
  - **I widget che hai già restano del loro colore, anche se è il blu**: il colore è salvato in ogni widget da quando è
    stato creato, e l'aggiornamento non lo cambia. Per passare al verde acqua, apri il widget e imposta **Colore
    principale** su `#0b7f86`.
  - **Se preferisci il blu in un widget nuovo**, imposta **Colore principale** su `#2563eb`. Se crei o modifichi i widget
    con le API, indica sempre `accentColor`: un tema inviato senza colore prende il verde acqua.
- **«Consigliato» compare solo quando l'ufficio è chiaramente quello giusto.** Prima bastava una parola in comune e a volte il segno era sull'ufficio sbagliato. Ora, se non è chiaro, nessun ufficio è segnato e i più probabili sono in cima all'elenco. La sola frase non basta più: per rivedere «Consigliato» vanno aggiunti gli argomenti. I nomi nell'elenco sono ora al centro del pulsante in altezza.
- **Chi viene passato a un ufficio chiuso legge quando riprende.** Se una richiesta viene trasferita a un ufficio dove in quel momento non c'è nessuno disponibile, il cittadino legge anche quando quell'ufficio riprende il servizio, secondo i suoi orari, oltre ai contatti già mostrati.
- **Impostazioni sul telefono: un elenco invece di una pagina lunga.** Ogni riquadro mostra il titolo e una riga con i valori principali, o con ciò che non va; con un tocco sul titolo si apre. Un riquadro che aspetta una risposta (una richiesta di accesso, il recupero di un account, un operatore al lavoro nella console) è già aperto e dice che cosa succede e quando; resta aperto anche un riquadro con modifiche non salvate.
- **Menu laterale più comodo.** Le voci del menu, «Aiuto» e il riquadro dell'account scorrono insieme alla pagina, senza parti fisse, barre di scorrimento o spazi vuoti in fondo.
- **Riquadro dell'account.** Mostra per intero nome, ruolo e organizzazione, anche quando sono lunghi. «Assente» compare accanto al ruolo.
- **Richieste all'operatore.** L'elenco, la conversazione e la casella di risposta restano sempre visibili mentre il menu scorre.
- **Dal telefono.** Un nome lungo dell'organizzazione prende due righe nella barra in alto, e «Aiuto» sta alla fine della barra.
- **Widget e assistenti: le azioni di ogni riga sono le stesse a ogni larghezza.** Entrambi gli elenchi iniziano con
  «Modifica»; ogni azione è un'icona che mostra il suo nome. «Elimina»
  è l'ultima nella riga dell'assistente e sta nel menu «⋯» del widget. Sospendere e riprendere un widget
  chiedono sempre conferma, e il widget sospeso lo dice nella sua riga. Se un widget è stato sospeso nel frattempo
  con un avviso, «Sospendi» lo dice e conserva l'avviso.
- **«Privacy e funzioni» dice cosa fa ogni scelta**, con un solo promemoria: indicare nell'informativa privacy quello
  che si attiva. La dettatura vocale dice che Chrome ed Edge inviano l'audio al loro produttore; per i computer
  condivisi si consiglia la domanda alla chiusura della chat. Nessuna impostazione predefinita cambia.
- **Moduli di widget e assistenti più chiari.** Le spiegazioni seguono l'opzione scelta, il fuso orario si sceglie da
  un elenco, l'accesso di una fonte si legge in parole («Tutti», «Chi ha effettuato l'accesso») e la nota della modifica
  si chiama «Nota per la cronologia (facoltativa)».
- **La verifica prima della pubblicazione aperta dal widget** porta al campo da correggere nello stesso modulo, senza
  perdere quanto scritto; il confronto tra versioni mostra anche leggi e siti ufficiali.
- **Console: il glossario di ricerca si salva come ogni altro modulo**, con lo stato del salvataggio accanto a «Salva».
- **Risposte verificate di una fonte:** «Importa CSV» ed «Esporta CSV» restano affiancati; «Aggiungi una risposta» va
  da solo sulla riga successiva quando i tre pulsanti non stanno su una riga.
- **Canali su un telefono stretto, con il testo alla dimensione normale:** una parola lunga in un suggerimento non porta
  più i campi della finestra fuori dal riquadro.
- **Console: elenchi più ordinati.** Le azioni di ogni riga (Base di
  conoscenza, Analisi, Chiavi API, Canali, Azioni, Server MCP, Procedure, Orari degli operatori) sono icone con il
  loro nome, e ogni riga ha lo stesso aspetto. «Elimina» nella Base di conoscenza e «Rimuovi» nei Server MCP sono sotto «⋯», e
  su tablet la Base di conoscenza vi mette anche «Carica file» e «Aggiorna ora», così l'elenco non scorre di lato. Le impostazioni decise dal gestore del server si leggono come testo invece che
  come un modulo grigio. In «Analisi» un articolo suggerito mostra i primi due punti, gli altri con «Mostra tutto», e
  sul telefono le domande si leggono per intero. Una nuova azione che modifica dati chiede conferma al visitatore
  prima di ogni chiamata.
- **Console: testi e stati più chiari.** Un server MCP collegato dice «Collegato»; un canale dice quali campi mancano
  prima di poterlo accendere; negli orari degli operatori una fascia che si sovrappone a un'altra viene indicata con
  il giorno e il numero; i controlli di prontezza hanno titoli che dicono di cosa parlano; gli esempi iniziano con
  «ad es.». Caricando dei file, l'esito di ciascuno resta nella finestra.
- **Sul telefono gli elenchi della console sono brevi.** Ogni riga mostra il nome, lo stato e il valore più utile (quando, quanti); con un tocco sulla riga si aprono gli altri valori e le azioni, con un altro tocco si richiude. Il pulsante «Dettagli» di «Utenti e accesso» e «Base di conoscenza» non serve più. Le righe aperte restano aperte quando l'elenco si aggiorna. Date e orari dicono a che cosa si riferiscono («Aggiornato: 14:49»; nel «Registro delle attività» «Oggi, 14:33» o il giorno).
- **Nuova console: su un tablet, e su un computer con il testo più grande, gli elenchi restano tabelle,** anche in «Base di conoscenza», con le colonne che ci stanno e gli altri valori in una riga sotto, invece di schede alte o di nomi spezzati. Una tabella che ci sta non cambia.
- **Conversazioni su uno schermo molto largo:** lo spazio in più è diviso fra le colonne, così titolo e valori si leggono su una riga.
- **Le notifiche agli operatori arrivano senza aspettarsi a vicenda.** Se il servizio di notifiche di un browser è lento o non risponde, gli altri computer ricevono comunque subito l'avviso.
- **Un clic sulla notifica porta in primo piano la console già aperta**, direttamente sulla richiesta. Una nuova scheda si apre solo se non ce n'è già una.
- **Il promemoria agli amministratori per una richiesta arrivata da più di un'ora dice «Richiesta ancora in attesa»** invece di «Nuova richiesta», per esempio il lunedì mattina per una richiesta del venerdì sera.
- **Le azioni di ogni riga sono uguali in tutti gli elenchi della console.** Sono icone (vedi «Le azioni delle righe sono icone»). Stanno su una sola riga e sono alte uguali.
- **Impostazioni su uno schermo largo: i riquadri riempiono due o tre colonne che finiscono insieme,** senza spazi vuoti; un riquadro che si apre non sposta gli altri in un'altra colonna.
- **La barra Salva resta in fondo allo schermo solo quando ci sono modifiche da salvare.** Senza modifiche sta alla fine del modulo e non copre i campi; dopo un salvataggio resta visibile cinque secondi con l'ora. Sul telefono è una sola riga e un errore non copre più di un terzo dello schermo.
- **Test di qualità: una domanda senza controlli passa solo se l'assistente risponde davvero.** Non basta più un testo qualsiasi: non passa un rifiuto, né il passaggio a una persona, né, per un assistente con fonti, una risposta che non trova nulla e non cita nulla. La console dice perché la domanda non è passata. Dopo l'aggiornamento conviene eseguire di nuovo i test una volta.
- **Le Richieste all'operatore si aprono sui propri uffici.** Chi fa parte di almeno un ufficio vede subito le
  richieste dei suoi e quelle della coda generale; **Tutti gli uffici** è a un clic e dice quante persone attendono in
  tutto. L'ultima scelta resta in quel browser. Restano sempre in vista anche le richieste che si sono prese in carico,
  di qualunque ufficio siano, e quelle di un ufficio in cui nessuno può rispondere. Sotto **I miei uffici** è scritto che
  ci sono anche quelle senza ufficio.
- **Le Richieste all'operatore stanno intere nella finestra.** Scorrono solo l'elenco e la conversazione, ognuno con una
  barra sottile, e la colonna di sinistra mostra sempre anche le sue ultime voci. Se i canali sono molti, restano in
  vista quelli con richieste in attesa che ci stanno; gli altri sono in **Altri canali**, con il numero di chi attende.
- **Su un portatile piccolo, su un tablet e sul telefono le viste si aprono dal titolo dell'elenco**, in un riquadro che
  le mostra tutte: prima erano una barra tagliata sul bordo dello schermo.
- **Sullo schermo di un portatile si leggono più messaggi**: l'intestazione della conversazione è più bassa, con i
  pulsanti sempre in vista, e **Mostra tutto** apre le altre informazioni.
- **Disponibile, Avvisi, Senza risposta dopo e Risposte rapide sono quattro righe uguali**, con il loro valore in fondo:
  **Avvisi** dice se sono attivi su questo computer.
- **Nelle Richieste all'operatore il titolo di una richiesta occupa fino a due righe** prima dei puntini: le richieste
  che iniziano con le stesse parole si distinguono a colpo d'occhio. L'ufficio è scritto accanto al canale, e le righe
  hanno la stessa altezza con titoli lunghi o corti, con o senza ufficio.
- **Il server resta pronto anche quando il database è lento.** Un'operazione sul database che dura troppo viene fermata e la richiesta riceve un «riprova tra poco», invece di restare in attesa; il controllo di salute risponde comunque entro 2 secondi.
- **La conferma nomina l'ufficio scelto.** Quando il cittadino sceglie un ufficio, la chat risponde «Ho inoltrato la richiesta a: Ufficio Anagrafe» invece di «al team», con l'orario in cui quell'ufficio riprende, e sopra il campo di scrittura si legge «Richiesta lasciata a: Ufficio Anagrafe», anche dopo aver chiuso e riaperto la scheda. Vale in tutte le lingue della chat.
- **L'ufficio consigliato non sembra più già scelto quando è chiuso.** Se nessuno può rispondere, ha lo stesso aspetto degli altri, con le scritte «Consigliato» e «Non disponibile ora».
- **Alla chiusura la chat chiede se conservare la conversazione anche quando c'è una richiesta in attesa.** Vale se la domanda alla chiusura è attiva e la richiesta è stata lasciata quando nessuno poteva rispondere: conservando la conversazione, il cittadino trova la risposta anche dopo aver chiuso il sito. Con «No» la richiesta resta al team, anche se è stata lasciata da un'altra scheda aperta sulla stessa conversazione.
- **Un'azione di cui non si conosce l'esito non risulta più fallita.** Se non si può sapere se l'operazione è andata a buon fine, la chat scrive «Esito non confermato» accanto al passaggio.

### Correzioni

- **Niente più «·» isolato in fondo alla chat.** Quando l'avviso e il link all'informativa non stavano su una riga, il punto tra i due restava da solo.
- **Se si cambia l'assistente di un sito, anche le conversazioni già aperte seguono subito quello nuovo.** Chi chiede una persona, lascia un contatto o invia un file trova i contatti, i tempi di attesa e le altre impostazioni del nuovo assistente.
- **Collegamenti della schermata iniziale leggibili su portatile, tablet e telefono**, ogni campo con la sua
  etichetta; il nome lungo di una fonte resta accanto alla sua casella sul telefono.
- **Sul telefono le sezioni del widget e dell'assistente** sfumano dove la riga continua e la sezione scelta resta in
  vista.
- **L'avviso «… salvato alle …» resta sopra la verifica prima della pubblicazione**, invece di finire coperto.
- **Console: moduli più chiari.** Il nome di un'azione dice sotto il campo come va scritto; «Dati del fornitore» dice
  subito che ogni campo si può lasciare vuoto; aggiungere e modificare una fonte di conoscenza aprono una finestra
  della stessa larghezza; in «Orari generali» ogni fascia oraria resta su una riga con il suo pulsante per toglierla,
  anche sul telefono con il testo grande; nella finestra di un canale «Salva» è in fondo e non compare più il
  collegamento «Apri Canali» alla pagina in cui ci si trova già.
- Con una finestra aperta la pagina si scurisce fino al bordo destro.
- Nel menu, chi accede con una chiave vede «Chiave · Proprietario» su una riga, e sui portatili il menu sta di nuovo tutto nella finestra.
- Panoramica: un aggiornamento non riuscito è spiegato in italiano, con che cosa fare.
- **Sul telefono i filtri sopra gli elenchi si leggono per intero:** il nome sta sopra il campo e tutti i campi sono larghi quanto l'elenco. Vale per «Registro delle attività», «Conversazioni», «Richieste all'operatore», «Analisi», «Consumi e prestazioni», i test di qualità, i documenti e le risposte verificate.
- **Canali Messenger e Instagram:** in «Canali» e in «Richieste all'operatore» compaiono con il loro nome.
- **Un solo orario per ogni richiesta.** Se gli uffici hanno orari diversi, la riga sopra il campo di scrittura indica quando riprende proprio l'ufficio a cui è andata la richiesta, o il team se non ne è stato scelto uno: prima poteva riportare l'orario di un altro ufficio.
- **La riga sulla richiesta è nella lingua del cittadino**, anche su un sito con i soli testi in italiano.
- **Chi riapre la chat dopo che la sua richiesta è stata passata a un altro ufficio lo legge subito.** Prima lo leggeva solo chi aveva la pagina aperta in quel momento.
- **«No» alla chiusura elimina di nuovo la conversazione se la richiesta fatta da un'altra scheda non è andata a buon fine.**
- **«No» alla chiusura non elimina la conversazione mentre un'altra scheda segnala che si sta chiedendo un operatore**, anche se la connessione è lenta o se la richiesta viene ripetuta.
- **La chat rimasta aperta non annuncia più un orario di ritorno già passato.**
- **Nella schermata iniziale, il cittadino legge nella propria lingua quando torna il team**, anche su un sito con i soli testi in italiano.
- **La finestra «Accedi di nuovo» non ricompare da sola** dopo averla chiusa con Esc: torna solo quando invii, salvi, esporti o apri qualcosa. Non interrompe ciò che stai scrivendo: compare alla prima pausa. Dopo un nuovo accesso la console apre la pagina che avevi scelto e le richieste tornano ad aggiornarsi senza ricaricare la pagina.
- **Il clic sulla notifica della richiesta già aperta** non chiede più se uscire senza salvare la risposta che stai scrivendo: porta solo la scheda in primo piano.
- **Un codice sbagliato mentre si aggiunge un'app di autenticazione** viene segnalato accanto al campo e non fa più uscire dalla console.
- **Le notifiche attivate su un computer restano attive** anche quando il server cambia la propria chiave di cifratura.
- **Un avviso agli operatori non riuscito per un errore momentaneo del server viene ritentato**, invece di andare perso.
- **Un avviso ancora sullo schermo non suona una seconda volta** quando la sua notifica arriva in ritardo.
- **L'avviso arriva anche se sullo stesso computer è aperta la console di un'altra persona**, o la pagina di accesso.
- **Panoramica: con il testo più grande le parole dei riquadri restano intere** e non finiscono sotto le icone.
- **«1 conversazione», «1 domanda»:** Panoramica e Analisi usano il singolare quando si tratta di uno solo.
- **Glossario di ricerca: «Rimuovi» sta nella riga del suo gruppo,** accanto alla lingua, e non più da solo sopra «Aggiungi gruppo».
- **Chiavi API: Rinomina e Revoca stanno sulla stessa riga,** allineate con quelle delle altre chiavi.
- **Panoramica: i numeri dei riquadri stanno tutti sulla stessa linea,** anche in «Stato e previsioni»; «Chi ha risposto» mostra per prima la quota più alta, con le altre sotto.
- **Accesso unico (SSO): l'esempio dell'URL dell'emittente sta sotto il campo** e sul telefono si legge per intero.
- **L'avviso «Salvato.» non copre più il pulsante Salva** né lo stato accanto: sta sopra la barra e sparisce alla modifica successiva.
- **Utenti e accesso: la scelta dei siti di una persona non si perde più** chiudendo la finestra senza salvare: la console lo chiede prima.
- **Nelle finestre di modifica la risposta di Salva si vede sempre,** sopra il pulsante: un errore non resta più nascosto in fondo al modulo.
- **Nuova console (anteprima): con i temi a contrasto di Windows si vede dove si trova la tastiera.** Il campo, la voce
  di menu o il pulsante su cui si trova la tastiera ha ora un contorno ben visibile, e solo quello. Senza un tema a
  contrasto non cambia nulla.
- **Nuova console (anteprima): con i temi a contrasto di Windows si distinguono stati, pulsanti e grafici.** Si vede se un
  interruttore è acceso o spento, quale scheda o pagina è aperta e dove sono i pulsanti; nei grafici la seconda linea è
  tratteggiata, come il suo segno nella legenda. Tornano visibili anche le barre accanto ai numeri e il bordo dei
  riquadri di aiuto. Senza un tema a contrasto non cambia nulla.
- **Tabelle della console più ordinate.** I valori e le azioni di ogni riga sono sulla stessa linea e le etichette non si
  toccano più.
- **I gruppi sono in una tabella** come gli altri elenchi: stato, persone e orari a colpo d'occhio, le azioni in un menu.
- **Analisi** più ordinata: due colonne sugli schermi grandi, la data sotto ogni domanda, le azioni su una sola riga.
- **Il grafico della Panoramica** ha i numeri accanto alle linee e ogni data sotto la sua barra, e resta di un'altezza
  comoda da leggere anche accanto a un elenco lungo.
- **Conversazioni**: l'elenco non si sposta più quando si sceglie un filtro.
- **Il contorno intorno all'ultimo pulsante premuto** compare solo a chi usa la tastiera.
- **Browser**: la console richiede Chrome o Edge 117, Firefox 128 o Safari 17, o versioni successive; con uno più vecchio
  la pagina di accesso lo dice.
- **Test di qualità: il voto del giudice è letto in modo più sicuro.** Se la risposta del giudice contiene più voti, vale il più basso. Il testo valutato non può più alterare le istruzioni date al giudice.
- **Test di qualità: un'esecuzione annullata proprio mentre parte resta annullata,** e non fa più domande al modello.
- **Canali: un messaggio già inviato non risulta più «non consegnato».** Poteva succedere quando due invii si accavallavano, e «Riprova» lo mandava una seconda volta.
- **La conversazione aperta nelle Richieste all'operatore non trema più.** Con certe larghezze della finestra un motivo
  della richiesta appena più lungo della riga faceva cambiare altezza di continuo all'intestazione, e con lei ai messaggi.
- **Selezionare più richieste non sposta più l'elenco**: le azioni prendono il posto del titolo e della ricerca, e sul
  telefono stanno in fondo allo schermo. Così il secondo clic cade sulla richiesta giusta.
- **Una richiesta aperta da un collegamento o da un avviso è subito al suo posto**: prima, con la rete lenta, il riquadro
  compariva più in basso e poi saliva.
- **Prendere in carico una richiesta non sposta più la conversazione che si sta leggendo**: con la rete lenta il saluto
  automatico la portava in fondo. I nuovi messaggi della persona e la risposta inviata restano sempre in vista.
- **Le risposte rapide si aprono in un solo passo e «Mostra tutto» resta sotto il puntatore.**
- **L'interruttore Disponibile è disegnato al centro e premerlo non sposta più nulla.** Mostra sempre lo stato salvato:
  conta l'ultima pressione anche se la prima si sta ancora salvando, e se il salvataggio non riesce torna com'era.
- **Dal telefono il «?» di un testo di aiuto si tocca più facilmente**, senza premere per errore il campo o il pulsante
  accanto.
- **Single sign-on (SSO) più sicuro.** Il primo accesso collega un invito o crea un account solo con un indirizzo e-mail che il provider dice verificato, e la risposta viene accettata solo dal provider a cui è stata chiesta. Se un proprietario cambia le impostazioni SSO mentre qualcuno sta accedendo, quella persona riceve l'invito a riprovare.
- **Su WhatsApp e sugli altri canali di messaggistica, chi riscrive dopo più di un giorno riceve subito ciò che lo aspettava**: la risposta di un operatore, o l'avviso che qualcuno ha preso in carico la richiesta. Vale anche quando il messaggio arriva mentre il server sta già lavorando su quella chat.
- **I numeri delle citazioni non cambiano a fine risposta.** In rari casi, con più citazioni separate da trattini o tra parentesi, un numero mostrato mentre la risposta veniva scritta cambiava quando la risposta era completa. In questi casi ora resta lo stesso.
- **Gli indirizzi e-mail nelle risposte sono link.** Si toccano per scrivere, come i numeri di telefono per chiamare, e non vanno più a capo a metà parola.
- **Telefono in orizzontale con testo grande.** Con la tastiera aperta e il testo al 200 % restano leggibili la riga «Richiesta lasciata al team» e il pulsante «Annulla la richiesta», e la scheda per parlare con un operatore mostra la sua domanda. Il pulsante tondo con la freccia non si sovrappone più a quello di chiusura.
- **La copia di sicurezza notturna funziona anche con un database più recente.** Sui server installati in proprio che
  tengono i dati in un PostgreSQL 17 o successivo separato, la copia di ogni notte non riusciva: ora usa da sola gli
  strumenti della versione giusta. Sui server già installati l'aggiornamento non basta: chi li gestisce deve eseguire di
  nuovo `install.sh`, che conserva impostazioni e dati. Se un'impostazione dell'indirizzo del database impedisce la copia,
  il registro dice quale.

## 1.0.55

### Prima di aggiornare

- **Nuovi dati per gli uffici.** L'aggiornamento aggiunge le tabelle degli uffici; nulla di esistente cambia. Tornando alla versione precedente, gli uffici restano salvati ma le richieste non vengono più assegnate a un ufficio.
- **Compatibilità: cambiano gli identificativi degli eventi delle conversazioni.** Per chi collega un proprio sistema ai flussi di eventi delle conversazioni: gli identificativi sono ora stringhe opache invece di numeri, e si usano allo stesso modo per riprendere il flusso da dove era rimasto. Fino alla versione 1.0.58 restano validi anche i numeri dati dalle versioni precedenti, se l'aggiornamento si completa entro 30 minuti dal primo avvio della 1.0.55: se la versione precedente resta in servizio più a lungo (un aggiornamento fermo o non riuscito, o un ritorno alla versione precedente e un nuovo aggiornamento), un widget che si ricollega da lì riparte dai messaggi nuovi, e un messaggio scritto mentre si ricollegava compare dopo aver ricaricato la pagina. Tornando alla 1.0.54, un sistema che passa la posizione in `?after=` riceve un errore `400` e deve aprire il flusso senza. Il widget e la console non cambiano nulla per chi li usa.
- **Le pagine dei siti sono rilette alla prossima sincronizzazione.** Dopo l'aggiornamento ogni fonte di tipo sito rilegge tutte le pagine alla sua prossima sincronizzazione; le pagine cambiate restano consultabili con il testo precedente finché le nuove non sono pronte. **Subito dopo l'aggiornamento, premere «Sincronizza ora» su ogni fonte di tipo sito**: la rilettura avviene allora (meno di un minuto per un portale di circa 400 pagine) e non alla sincronizzazione programmata successiva.

### Novità

- **Nuova versione disponibile.** Quando esce una versione più nuova, la **Panoramica** di proprietari e amministratori lo dice in cima, con le note delle versioni uscite nel frattempo (**Che cosa cambia**) e il comando con cui chi gestisce il server lo aggiorna. Il controllo è spento finché chi gestisce il server non lo attiva (`UPDATE_CHECK=true`); allora il server controlla al massimo una volta al giorno e invia solo il numero della sua versione. Sui server installati con lo script di installazione, il comando compare dopo averlo eseguito di nuovo una volta.
- **Aggiornare di notte, da solo.** In **Impostazioni**, **Aggiornamenti**, si può attivare **Aggiorna automaticamente di notte** e scegliere la fascia oraria: quando esce una versione nuova, il server fa una copia di sicurezza del database e si aggiorna in quella fascia; se qualcosa non va, rimette la versione precedente. Una versione si installa di notte solo qualche giorno dopo l'uscita, e mai se le sue note chiedono passi da fare prima di aggiornare. Proprietari e amministratori ricevono l'esito per e-mail. È spento finché qualcuno non lo attiva, e si può attivare solo se chi gestisce il server lo permette.
- **Un secondo aspetto per la chat: Mascotte.** Nell'editor del widget c'è un nuovo stile (**Stile → Mascotte**), accanto a Predefinito, Istituzionale, Essenziale e Arrotondato; resta spento finché non lo si sceglie, e l'aspetto predefinito non cambia. Mette un personaggio sul pulsante della chat (la sua immagine con il testo del pulsante accanto, 64 px, che si muove una volta all'apertura della pagina se c'è la versione animata), il suo marchio nell'intestazione (nel colore del sito) e accanto alle risposte, e il personaggio sopra il saluto nella pagina di benvenuto. Le immagini sono quelle indicate nel widget; dove non ce ne sono, quelle fornite dall'installazione. Scegliendo lo stile, l'avvio passa alla pagina di benvenuto; lo stile e la dimensione del pulsante e l'avvio si possono comunque cambiare. L'anteprima dell'editor mostra l'aspetto con le immagini dell'installazione.
- **La pagina demo confronta gli aspetti.** In `/demo` una barra «Aspetto del widget: Come impostato · Mascotte» mostra lo stesso widget con l'aspetto salvato o con l'aspetto Mascotte, senza cambiarne le impostazioni.
- **Notifiche a chi risponde alle richieste, anche a console chiusa.** In **Richieste all'operatore** e in **Il mio account**, **Attiva le notifiche su questo computer** fa arrivare un avviso sul computer quando arriva una richiesta o ne torna una tra quelle in attesa, o quando la persona scrive di nuovo in una richiesta che si segue. Restano spente finché ognuno non le attiva sul proprio computer; il browser chiede il permesso solo dopo quel clic. L'avviso dice solo «Nuova richiesta» o «Nuovo messaggio in una richiesta» e il nome del canale, mai cosa è stato scritto; un clic apre la richiesta. **Invia una prova** dice se l'avviso arriva davvero al computer.
- **Chi ha chiuso una richiesta.** Una richiesta risolta dice chi l'ha chiusa e quando («Risolta da Anna: …»), in **Conversazioni** e tra le richieste risolte.
- **Il numero delle richieste in attesa si aggiorna subito.** Nel menu e nel titolo della scheda il numero cambia appena arriva o si chiude una richiesta, invece che ogni 25 secondi.
- **Promemoria via e-mail per le richieste non aperte.** Chi risponde alle richieste può attivare, in **Avvisi** di **Richieste all'operatore** e in **Il mio account**, **Inviami un'e-mail per le richieste che non ho aperto**: quando una richiesta attende da qualche minuto (5, salvo diversa impostazione), nessuno l'ha presa in carico e la persona non l'ha aperta, arriva un'e-mail al suo indirizzo, quindi anche sul telefono. Resta spento finché ognuno non lo attiva; più richieste arrivano in un'unica e-mail, mai fuori dall'orario degli operatori. L'e-mail dice solo che ci sono richieste in attesa, su quale canale e da quando, con un link alle richieste: mai cosa è stato scritto né i dati della persona. È disponibile solo se il server è configurato per inviare e-mail.
- **Un'e-mail all'ufficio quando qualcuno attende e non c'è nessuno.** In **Orari degli operatori → E-mail all'ufficio** si possono indicare fino a dieci indirizzi (vuoto, come da impostazione iniziale: nessuna e-mail). Ricevono un breve avviso quando una persona chiede un operatore e nessuno del team è collegato, quando lascia un contatto e, se nessuno prende la richiesta, un promemoria. L'e-mail non contiene mai ciò che la persona ha scritto.
- **Claude su AWS Bedrock, con i dati nell'UE.** In *Modelli di IA → Collega un modello* c'è il tipo **AWS Bedrock (Claude)**: l'indirizzo è già compilato per la regione `eu-south-1` (si cambia se la chiave è di un'altra regione), il modello si sceglie tra Claude Opus 5.5 (consigliato), Sonnet 5.5 e Haiku 5.5 con il profilo UE, e serve la chiave API di Bedrock, che viene inviata solo all'indirizzo di AWS Bedrock. **Prova la connessione** dice in parole semplici cosa correggere su AWS. Chi gestisce l'account AWS prepara prima la chiave e abilita il modello.
- **Verifica prima della pubblicazione: siti ufficiali che non si possono cercare.** Se un assistente deve cercare nei siti ufficiali ma nessuno dei suoi modelli ha la ricerca web (AWS Bedrock non ce l'ha), la verifica lo segnala.
- **Canali Messenger e Instagram.** L'assistente risponde anche nei messaggi della Pagina Facebook e dell'account Instagram professionale; si collegano dalla console incollando i valori dell'app Meta.
- **Pulsanti e liste su WhatsApp.** Le scelte arrivano come pulsanti (fino a 3) o come lista da aprire (fino a 10); mentre l'assistente scrive compare «sta scrivendo…».
- **Un modello WhatsApp per riaprire la chat.** Se una risposta arriva dopo le 24 ore, il servizio può inviare una volta un modello approvato che invita la persona a scrivere; le risposte in attesa partono appena risponde. È spento finché non si indica il nome del modello; Meta addebita ogni invio.
- **Foto e documenti all'operatore.** Con **Foto e documenti alla persona che gestisce la chat** attivo (spento di serie), foto e documenti inviati dalla persona arrivano all'operatore che segue la conversazione, con gli stessi controlli dei file inviati dal sito. Il testo scritto con una foto riceve sempre risposta.
- **Attesa di un operatore senza limite di tempo.** Per ogni canale si può scegliere che la richiesta resti in coda finché un operatore risponde (prima scadeva dopo il tempo d'attesa dell'assistente, che resta il valore predefinito).
- **Copia e cancellazione dei dati dalla chat.** Se attivata nelle impostazioni del canale (spenta di serie), scrivendo «esporta» la persona riceve in chat la copia delle sue conversazioni in quella chat degli ultimi 30 giorni, una volta al giorno; con «cancella i miei dati», dopo una conferma, le sue conversazioni in quella chat e il suo contatto vengono cancellati. La cancellazione resta definitiva anche quando la fa un operatore dalla console: un messaggio che il servizio di messaggistica consegna di nuovo non fa ricomparire la persona.
- **Cambio di fornitore o di numero.** Se il canale passa a un altro fornitore, o una persona cambia numero su WhatsApp, chi scrive dopo riparte da zero e non vede le conversazioni di prima, che restano nella posta in arrivo.
- **Testo più grande nella chat.** Dal menu della chat (⋯) il visitatore sceglie **Dimensione del testo**: **Normale**, **Grande** o **Molto grande**; la scelta resta per le visite successive sullo stesso sito.
- **Risposte lette ad alta voce.** Accanto a **Copia** ogni risposta ha un pulsante che la legge con una voce del dispositivo del visitatore, senza inviare il testo a servizi esterni; lo stesso pulsante interrompe la lettura.
- **Si attivano nelle impostazioni del widget.** **Widget → Messaggi → Aiuti alla lettura**: attivi in partenza con lo stile Istituzionale, disattivati con gli altri stili finché non si scelgono.
- **Alla chiusura, la chat può chiedere se conservare la conversazione su questo dispositivo.** È un'opzione del widget, spenta se non la si attiva (*Privacy e funzioni → Chiedi alla chiusura della chat*, insieme a «Solo nella scheda aperta» e alla conservazione sul dispositivo). La prima volta che il visitatore chiude la chat o sceglie «Nuova conversazione», dopo una domanda e la sua risposta, una scheda nella chat chiede «Conservare questa conversazione su questo dispositivo per 7 giorni?». La scheda invita a scegliere «Sì» solo sul proprio dispositivo, non su un computer pubblico. «Sì, conserva» la conserva sul dispositivo; «No» la cancella da questo dispositivo, come «Cancella conversazione», insieme a quanto scritto e non inviato: sul server resta secondo le regole del sito. Ogni conversazione conservata è conservata da sola, una per dispositivo: il server lega l'identificativo anonimo conservato a quella sola conversazione, quindi chi lo usa non può aprirne né iniziarne altre; scaduti i giorni, cancellata la conversazione dal dispositivo o scelto «No», l'identificativo non vale più sul server, nemmeno in un'altra scheda già aperta (se il server non è raggiungibile, la chat avvisa che la conversazione è stata cancellata solo da questo dispositivo); conservarne un'altra sostituisce la precedente, e la scheda lo dice. Nella console ogni conversazione risulta di un visitatore a sé, ma le risposte più usate contano lo stesso visitatore una volta sola; i limiti per indirizzo valgono per tutte le sue conversazioni. Si chiede una volta sola per conversazione, mai mentre si attende o risponde un operatore e mai a chi ha effettuato l'accesso. Chiudendo la scheda o il browser non si chiede nulla. I testi della scheda (domanda, riga sotto, pulsanti, riga sulla sostituzione) si possono personalizzare per ogni lingua.
- **Il modello «Servizi pubblici» è pensato per i computer pubblici** sui widget creati da esso: le conversazioni restano solo nella scheda aperta, come la console consiglia in questi casi, senza conservazione sul dispositivo, e riaprendo la chat ne inizia una nuova, con la precedente a un tocco. I widget esistenti non cambiano.
- **Aiuto nella console.** Il pulsante **Aiuto**, in fondo al menu, apre accanto alla pagina un riquadro in cui chiedere come fare qualcosa nella console. La risposta viene dalla guida della versione installata e indica le parti della guida da cui è presa. La scrive il modello di IA collegato dalla tua organizzazione in **Modelli di IA**; senza un modello collegato vedi le parti della guida che corrispondono alla domanda. Una risposta che non viene dalla guida non è mostrata: compare «Non trovato nella guida» con le parti più vicine. Ogni organizzazione ha fino a 200 risposte scritte al giorno; oltre, fino al giorno dopo, vedi solo le parti della guida. La domanda non viene salvata: il registro delle attività annota solo chi ha chiesto e quando. Quando esci o cambi organizzazione, il riquadro si chiude e si svuota.
- **Novità della versione.** Dopo un aggiornamento, un avviso in cima alle pagine indica la versione installata e apre queste note. Compare una sola volta per persona e per versione; le note restano nel menu del tuo account.
- **Potete affidarci la gestione della vostra console.** Se lo concordate con noi, la vostra organizzazione passa a «Gestito da noi»: i nostri operatori possono entrare nella vostra console per configurare assistenti, conoscenza, playbook e test di qualità, senza chiedervi ogni volta il permesso. Non vedono le conversazioni, i widget, le persone, le chiavi e le impostazioni. Altrimenti resta «Solo stato», come oggi: vediamo solo lo stato e l'andamento del servizio. I termini di questo servizio si concordano nel contratto quando lo scegliete.
- **Ogni nostro accesso resta sotto i vostri occhi.** Ogni ingresso, ogni pagina aperta e ogni modifica compaiono nel vostro registro attività, con il nome della persona del fornitore. I vostri proprietari ricevono un'e-mail quando entriamo. In **Impostazioni**, la sezione **Cosa vede il fornitore e quando** elenca ogni accesso. Potete chiuderlo in qualunque momento, anche per sempre.
- **Sapete sempre chi gestisce e che cosa ha approvato ogni accesso.** Quando gestiamo la vostra organizzazione, la sezione **Cosa vede il fornitore e quando** in **Impostazioni** lo dice, con chi l'ha impostato e quando, e ogni accesso indica che cosa l'ha approvato. I vostri proprietari ricevono un'e-mail quando la gestione inizia e quando finisce. Se revocate un nostro ingresso, gli ingressi senza richiesta si fermano finché un vostro proprietario non li consente di nuovo. Le sessioni di assistenza inutilizzate per 30 minuti si chiudono da sole.
- **L'accesso di assistenza su richiesta.** Per un'organizzazione non gestita da noi, entriamo nella vostra console solo se un vostro proprietario approva la nostra richiesta: per un ambito e per un numero di ore.
- **Una cornice facoltativa attorno alle console.** In **Impostazioni → Cornice della console** si possono aggiungere una fascia in alto con uno o due loghi, un'immagine di sfondo attorno alla console e un piè di pagina con un breve testo e un logo. Resta spenta finché non si spunta **Mostra la cornice** e non compare nella pagina di accesso. Sul telefono la fascia è la barra in alto, senza immagine. Le immagini vengono salvate senza i dati nascosti (per esempio la posizione GPS di una foto).
- **La schermata iniziale dice se c'è un operatore disponibile.** Con gli orari degli operatori impostati, all'apertura della chat i visitatori vedono subito se una persona del team è disponibile ora o quando il team torna («Il team torna domani alle 8:30.»), e con un tocco possono chiedere di parlarle. Quando nessuno può rispondere, la scheda dice che cosa fa un tocco: lasciare una richiesta al team, oppure, fuori orario, vedere i contatti dell'ufficio. Lo stato si aggiorna da solo mentre la schermata è aperta. La chat non propone mai una persona quando non c'è nessuno.
- **Disponibile o assente.** In **Richieste all'operatore** chi risponde alle richieste ha l'interruttore **Disponibile**: spento, per i visitatori non risulta disponibile, ma continua a vedere le richieste, a rispondere e a ricevere gli avvisi. Lo stato resta finché non lo si cambia, anche sugli altri dispositivi, e chi è assente vede «Assente» accanto al proprio nome in ogni pagina della console.
- **Orari degli operatori** indica quando, negli orari, nessuno è collegato e disponibile, e quindi i visitatori leggono che al momento non c'è nessuno. Anche l'e-mail all'ufficio parte quando nessuno è collegato e disponibile, e lo dice così.
- **Widget: la riga mostrata mentre risponde una persona si può scrivere.** Mentre un operatore segue la conversazione, sotto la casella di testo la chat dice «Risponde una persona del team, non l'intelligenza artificiale.» nella lingua del visitatore. In *Widget → Modifica → Testi per i visitatori*, **Riga mentre risponde una persona** la sostituisce con le vostre parole, ad esempio quali documenti inviare o quale ufficio risponde, con una versione per ogni lingua come gli altri testi. Vuota: resta la riga predefinita. Il link all'informativa privacy la segue sempre, e quando torna a rispondere l'assistente torna anche l'avviso sull'IA.
- **Richieste all'operatore: risposta per e-mail a chi ha lasciato un recapito.** Quando una persona ha lasciato un indirizzo e-mail con il modulo per lasciare un recapito, **Invia per e-mail** nel campo di risposta (accanto a **Bozza con l'IA**) le manda la risposta a quell'indirizzo, a nome del vostro ente e nella lingua della conversazione, con in fondo una riga che dice che risponde alla richiesta lasciata sul sito. Nessun altro dato della persona finisce nell'e-mail. Le risposte della persona arrivano all'e-mail pubblica dell'ufficio (del gruppo o dell'assistente); se non l'avete indicata, l'e-mail dice che le risposte non vengono lette e la finestra vi dice dove impostarla. La finestra ricorda anche che l'indirizzo l'ha scritto la persona e non è verificato. La risposta resta nella conversazione, segnata «Inviata per e-mail a …», e la richiesta non cambia stato. Riprovando parte una sola e-mail, e lo stesso testo non riparte da un'altra scheda per qualche minuto; se il server di posta non conferma l'invio, la risposta resta segnata «non confermata dal server di posta» e non viene reinviata. Si può disattivare per tutto l'ente in **Impostazioni → Risposta per e-mail** (attiva di base). Se il server non invia e-mail, il pulsante spiega perché.
- **La richiesta aperta si aggiorna subito.** Quello che la persona scrive compare nella richiesta aperta appena succede, senza attendere qualche secondo. Lo stesso vale per un collega che la prende in carico, la restituisce all'assistente o la segna come risolta.
- **I testi del widget seguono la forma di cortesia dell'assistente.** In italiano i testi del widget per i visitatori sono impersonali (né «tu» né «Lei») e vanno bene con entrambe le scelte; in cinese, con la forma di cortesia, il widget usa il 您; in tedesco i testi usano sempre il «Sie».
- **Le lingue di risposta valgono anche per la chat.** Se il widget risponde solo in alcune lingue, la chat si apre in una di quelle lingue e il menu offre solo quelle.
- **Orari delle e-mail di sicurezza nel fuso dell'organizzazione.** Le e-mail su accessi bloccati, codici errati, cambi di password e di secondo fattore indicano l'ora nel fuso orario dell'organizzazione, con il nome del fuso (per esempio «Europe/Rome (UTC+01:00)»), non più in UTC.
- **Prima configurazione guidata.** In una nuova installazione la console chiede, una sola volta, la lingua dell'installazione e il nome dell'organizzazione, e poi si apre in quella lingua; si cambiano in seguito in Impostazioni, **Lingua e organizzazione**. I testi di prova creati all'installazione e mai modificati passano alla lingua scelta.
- **Conferme più chiare nel widget.** Prima di un'azione che chiede il consenso del visitatore, la scheda elenca i dati con i titoli definiti nell'azione (per esempio «Numero di protocollo» invece di `protocolNumber`), mostra Sì e No nella lingua del visitatore e indica con un trattino i campi vuoti, così si vede anche un dato che verrebbe cancellato.
- **Il controllo prima della pubblicazione segnala le lingue delle risposte da completare.** Se il widget risponde solo in alcune lingue, il controllo indica le lingue senza testi propri (i visitatori vedrebbero saluto e domande suggerite nella lingua principale), quelle senza interfaccia della chat e, quando le risposte arrivano in altre lingue, se manca l'indicazione della lingua del testo ufficiale.
- **Le lingue delle risposte funzionano.** Un widget impostato su **Solo alcune lingue** risponde solo nella sua lingua principale e in quelle selezionate. A una domanda in un'altra lingua risponde nella lingua della pagina, se è tra quelle scelte, altrimenti nella lingua principale. La prima volta scrive nella lingua del visitatore in quali lingue risponde, per esempio «Rispondo solo in italiano.». Con **La lingua del visitatore** (la scelta predefinita) non cambia nulla.
- **«Testo ufficiale in …» sotto le risposte.** Su richiesta, sotto una risposta che cita pagine scritte in un'altra lingua compare una riga come «Testo ufficiale in italiano: [1]».
- **Forma di cortesia.** Nelle impostazioni dell'assistente si sceglie **Formale (Lei)**, **Informale (tu)** o la forma usuale di ogni lingua. Vale per le risposte dell'IA e per il saluto dell'operatore; i testi predefiniti per i visitatori sono impersonali e vanno bene con entrambe le scelte. Un testo scritto dal vostro team, con il «Lei» o con il «tu», resta com'è.
- **Pagine dei PDF nella lingua del visitatore.** Le citazioni di un PDF indicano «Pagina 4» invece di «Page 4».
- **Testi di legge: la domanda successiva tiene la norma della risposta precedente.** Se l'ultima risposta si basava su un articolo letto da Normattiva, alla domanda che segue («e se pago dopo?», «e quanto tempo ho?») l'assistente ha di nuovo quell'articolo nel testo in vigore oggi, con le stesse parti lette prima, e risponde da lì senza consumare le letture della conversazione; una domanda su un altro argomento legge l'articolo giusto.
- **Console: leggi nazionali e siti ufficiali nella scheda dell'assistente.** In **Assistenti** → **Modifica** → **Base di conoscenza** si accendono e si spengono **Leggi nazionali** (Normattiva) e **Siti ufficiali**: l'elenco di partenza con un clic (16 articoli per un Comune, 17 siti di enti nazionali), gli articoli scelti (che cosa chiedono le persone e il link all'articolo su Normattiva, incollato così come lo si copia) o i siti uno per riga, e quante letture o ricerche può fare una conversazione e un giorno, con i valori predefiniti già inseriti. Spegnendo, le scelte restano salvate.
- **Se nessun proprietario riesce più ad accedere, possiamo aiutarvi a rientrare.** Su vostra richiesta inviamo un link per impostare una nuova password, solo per e-mail e solo dopo un'attesa di almeno 24 ore. I vostri proprietari ricevono subito un'e-mail. Finché il link non parte, un proprietario o un amministratore può annullare il recupero in **Impostazioni**, «Recupero dell'accesso». Un nuovo indirizzo, mai registrato prima, lo usiamo solo con una vostra richiesta scritta e con l'approvazione di una seconda persona del nostro team.
- **Una sospensione ha sempre un motivo, e lo vedete.** Se il servizio viene sospeso, nel vostro registro attività trovate il motivo e la nota che lo accompagna. I vostri dati restano conservati e tutto riprende come prima alla riattivazione.
- **Nessuna eliminazione improvvisa.** L'eliminazione di un'organizzazione si programma con almeno 7 giorni di anticipo, solo per un'organizzazione già sospesa, e solo da una persona del nostro team con il codice della sua app di autenticazione. I vostri proprietari ricevono un'e-mail con la data e il motivo. Fino a quel giorno si può annullare. Dopo l'eliminazione, nel nostro registro restano solo le azioni svolte e la loro data: nessun indirizzo, nome, indirizzo IP o testo delle vostre persone.
- **Un tetto giornaliero per l'intera organizzazione**, se lo concordiamo con voi. Superato il tetto, fino alla mezzanotte UTC l'assistente risponde citando le vostre fonti, come già fa un sito che ha esaurito il suo limite giornaliero. Le risposte già iniziate possono superarlo di poco.
- **Il registro attività dice chi del fornitore ha agito.** Le azioni del fornitore sulla vostra organizzazione (sospensione, riattivazione, chiave di recupero, dati del fornitore, pagina di accesso, tema) compaiono nel registro attività con l'indirizzo della persona del fornitore che le ha fatte, come «operatore», distinte da quelle delle vostre persone.
- **Testi predefiniti neutri, con la formulazione per la pubblica amministrazione come scelta.** In Impostazioni → Organizzazione si sceglie il «Tipo di organizzazione»: «Azienda o altra organizzazione» oppure «Pubblica amministrazione». Le organizzazioni già attive sono impostate su «Pubblica amministrazione» e non vedono alcuna differenza: i testi per i visitatori e per il team restano identici. Le nuove organizzazioni partono con testi neutri (per esempio «Link utili» invece di «Servizi online», «Verificata dal team» invece di «Verificata dalla redazione»). Il primo assistente creato dal modello per i servizi pubblici imposta «Pubblica amministrazione», se nessuno ha già scelto il tipo in Impostazioni. I testi scritti dall'organizzazione non cambiano mai.
- **La verifica privacy non blocca più la messa online, se non lo si sceglie.** La conferma della revisione del responsabile della protezione dei dati resta tra i controlli consigliati; chi gestisce l'installazione può renderla di nuovo bloccante.
- **Ogni salvataggio nella console dice cosa ha fatto, dove la persona guarda.** Un breve «Salvato.» in basso e «Salvato alle 15:32» accanto al pulsante Salva; prima di una modifica il pulsante dice «Nessuna modifica», dopo «Modifiche non salvate»; se il salvataggio non riesce, quanto scritto resta e il motivo è indicato; quanto si scrive in una pagina mentre salva resta tra le modifiche da salvare, e una finestra di dialogo, che si chiude a salvataggio avvenuto, non accetta modifiche finché il salvataggio non ha risposto. Anche i salvataggi che prima erano annunciati solo ai lettori di schermo (nome nella casella delle richieste, orari, saluto, siti e ruolo di una persona, chiavi, metodi di accesso, risposte rapide) ora si vedono.
- **Una lacuna con la risposta scritta lo dice.** «Scrivi la risposta» in Analisi salva una risposta verificata collegata alla lacuna, che passa in «Risolte» con la data e «Vedi la risposta» quando ogni assistente in cui è stata chiesta usa quella risposta, anche ricaricando la pagina o da un altro computer; se uno di loro non la usa, la console lo dice e la lacuna resta aperta. Se la domanda torna senza risposta, la lacuna si riapre.
- **Una risposta corretta lo dice in Conversazioni:** «Corretta il … · Vedi la risposta». Le correzioni fatte prima di questa versione sono segnate solo quando una sola risposta verificata ha la stessa domanda; nel dubbio non viene segnato nulla. Il salvataggio di una risposta verificata dice che vale dalla domanda successiva; se non può essere segnato sulla risposta o sulla lacuna, la finestra resta aperta con il motivo e «Salva» lo segna.
- **Una pagina per segnalare una vulnerabilità.** Il **Contatto per la sicurezza** di Impostazioni, Dati del fornitore viene pubblicato nel file `/.well-known/security.txt` e nella pagina pubblica `/security`, in italiano e in inglese: a chi scrivere, che cosa indicare e che cosa aspettarsi. Finché il contatto non è impostato, il controllo della configurazione lo segnala.
- **Richieste all'operatore per ufficio.** Nella nuova pagina **Uffici** (o **Gruppi**) si creano gli uffici con nome, di cosa si occupano, chi ne fa parte, orari e contatti. Chi scrive sceglie l'ufficio con un tocco, aiutato dal suggerimento dell'assistente; nelle **Richieste all'operatore** ogni richiesta mostra il suo ufficio, il filtro **I miei uffici** mostra solo le proprie e **Trasferisci a…** la passa a un altro ufficio con una nota per i colleghi. Gli avvisi arrivano ai membri dell'ufficio, e una richiesta resta del suo ufficio anche quando si lascia un contatto dopo l'attesa, con i recapiti di quell'ufficio. Senza uffici tutto funziona come prima.
- Quando vengono cancellati i dati di una persona (dalla console, con «Cancella i dati di un visitatore» o da «Trova una persona» nei canali, oppure, sui canali di messaggistica, dalla persona stessa in chat), un webhook può avvisare i sistemi collegati, per esempio l'help desk, così che cancellino anche le loro copie: si sceglie l'evento «Vengono cancellati i dati di una persona». L'avviso parte a cancellazione avvenuta; gli invii ancora in attesa con i dati di quella persona non partono più, e quello eventualmente in corso non viene ritentato. L'eliminazione di una singola conversazione e la cancellazione della memoria non inviano l'avviso.
- **«Nuova conversazione» alla fine di una conversazione conclusa.** Il pulsante compare sotto la conversazione, oltre che nel menu, quando l'operatore ha chiuso la richiesta, quando il visitatore ha valutato utile l'ultima risposta o cinque minuti dopo una risposta completa. Sparisce appena il visitatore fa un'altra domanda e non compare mentre un operatore segue la conversazione.
- **I visitatori possono scaricare la conversazione.** Nel menu della chat c'è **Scarica conversazione**: un file di testo con l'assistente, il sito, l'ora e l'avviso sull'IA, poi ogni messaggio con chi l'ha scritto e quando, i file allegati, le fonti sotto le risposte con gli stessi numeri (solo se il widget mostra le fonti) e gli avvisi. Anche ogni conversazione della **Cronologia** ha il suo pulsante. Il file viene creato nel browser del visitatore: nulla viene inviato o salvato sul server.
- **Una risposta non ancora vista compare nel titolo della scheda.** Con la chat chiusa o la scheda in secondo piano, la scheda mostra «(1) Nuova risposta · titolo della pagina»; il titolo della pagina torna appena la risposta è vista.
- **Glossario di ricerca: parole diverse per la stessa cosa.** In **Base di conoscenza → Glossario di ricerca** puoi elencare gruppi di parole o espressioni che vogliono dire la stessa cosa (per esempio *anagrafe* e *servizi demografici*), un termine per riga. Quando un visitatore usa una parola del gruppo, l'assistente cerca anche le altre, così trova la pagina anche se il sito la chiama in un altro modo. Le pagine che usano proprio le parole della domanda restano tutte; quelle trovate con il glossario si aggiungono e vanno davanti solo se il titolo contiene l'altro termine e la pagina ha tutte le altre parole della domanda. Nelle risposte che citano solo i passaggi il glossario conta solo quando senza di esso non ci sarebbe nulla da citare. Vale per tutti gli assistenti dell'organizzazione dalla domanda successiva; se qualcun altro ha salvato nel frattempo, la console te lo chiede prima di sostituire le sue modifiche. Una sigla fatta di una parola comune (come *IT*) vale solo scritta così, in maiuscolo. Finché il glossario è vuoto non cambia nulla.
- **La console avvisa quando il server è stato aggiornato.** Una scheda aperta prima dell'aggiornamento mostra in alto una riga con **Ricarica**: non si ricarica mai da sola e, se ci sono modifiche non salvate, chiede prima.
- **Registro delle attività: ricerca per nome.** Il filtro accettava solo l'identificativo di ciò che è stato modificato; ora basta una parte del nome, come si chiama oggi o come si chiamava al momento della modifica, quindi si trovano anche gli oggetti rinominati o eliminati. Se tra le voci più recenti non trova nulla, lo dice e propone «Carica altri» per cercare più indietro.
- **I numeri di telefono nelle risposte si possono toccare per chiamare.** Quando la risposta è completa, un numero presentato come telefono apre l'app del telefono. Vale per «Telefono: 035 000000», «Centralino: …», «numero verde 800 000 000», un numero dopo ☎ o 📞, una colonna «Telefono» di una tabella e un numero con il prefisso internazionale «+39». Diventa link solo un numero con la forma di un numero vero: senza prefisso internazionale, una lunghezza del piano di numerazione italiano (fissi da 0, cellulari da 3, numeri verdi da 800 a 803). Nel dubbio il numero resta testo. Restano testo:
  - un numero da solo;
  - le date, gli anni, i prezzi, gli importi e i conteggi a gruppi di tre cifre («+12 345 678») e gli orari o i conteggi dopo un numero («24/7», «9-18», «365 giorni»);
  - i numeri di fax e di pratica, gli interni, i codici fiscali, i PIN e i numeri di serie.
  Mentre la risposta viene scritta e negli articoli della Guida i numeri non diventano link.
- **Avviso agli amministratori per le richieste che nessuno prende in carico.** Se la richiesta di un ufficio resta in attesa senza che nessuno la prenda in carico per il tempo di **Promemoria se nessuno prende in carico la richiesta** (15 minuti se non lo si cambia; **Nessun promemoria** lo disattiva), gli amministratori che non fanno parte dell'ufficio ricevono l'avviso «Nuova richiesta» sul computer, con il nome del sito e mai il testo scritto da chi chiede. Il tempo conta nell'orario dell'ufficio: si ferma alla chiusura e riprende all'apertura (con 15 minuti, una richiesta arrivata 10 minuti prima della chiusura dà l'avviso 5 minuti dopo la riapertura; una arrivata a ufficio chiuso, 15 minuti dopo l'apertura; se il tempo scade proprio all'ora di chiusura, l'avviso parte comunque). Se la persona chiede di nuovo dopo che la richiesta è stata restituita alla coda, il tempo riparte dalla nuova richiesta. Arriva una sola volta, e non arriva se nel frattempo la richiesta è stata presa in carico, chiusa o trasferita, o se si sceglie **Nessun promemoria**.

### Modifiche

- **La chiave API si incolla da sola.** Una chiave con spazi, virgolette, «Bearer» o il nome di una variabile davanti non si salva più: il messaggio chiede di incollare solo la chiave.
- **«Nell'UE» solo dove è vero.** Per un modello su AWS Bedrock che può trattare i dati fuori dall'UE (una regione fuori dall'UE o un profilo `global.`/`us.`), **Nell'UE** in **Dove tratta i dati** non si può più impostare.
- **Il canale usa la forma di cortesia dell'assistente.** Se l'assistente dà del Lei, anche i messaggi del canale lo fanno.
- **Il menu della chat non viene più tagliato.** Se le voci non entrano nello spazio della chat (molte lingue o testo grande), il menu scorre al suo interno.
- **Pagina di accesso più sobria.** Fondo uniforme e, accanto al modulo, la mascotte più piccola e ferma su un riquadro tenue con lo sfondo scelto, senza fumetto né sfumature (l'impostazione si chiama ora **Sfondo accanto al modulo**); la scritta sopra il titolo è testo semplice e sugli schermi molto larghi la pagina resta raccolta al centro. Loghi, testi e immagini scelti restano gli stessi.
- **Una conversazione breve sta sopra la casella di risposta.** Su uno schermo largo i pochi messaggi stanno vicino alla casella di risposta, come in una chat, senza uno spazio vuoto in mezzo.
- **«Dettagli» e «Correggi questa risposta» restano insieme.** Sugli schermi stretti i due pulsanti di una risposta stanno sotto chi ha scritto, sulla stessa riga.
- **Gli editor dei widget e degli assistenti seguono lo stesso schema dei moduli.** In ogni categoria vengono prima le impostazioni più usate e il resto è raccolto sotto **Impostazioni avanzate**; un campo facoltativo lo dice nel nome e i suggerimenti si leggono per intero. Finché l'elenco **Siti autorizzati** di un widget è vuoto, un avviso sotto il campo ricorda che la chat non compare su nessun sito.
- **«Collega un modello» chiede solo l'essenziale.** La finestra chiede tre cose; il resto è già compilato e raccolto sotto **Impostazioni avanzate**.
- **Tutte le finestre e i moduli della console classica seguono lo stesso schema.** Prima i dati principali, il resto sotto **Impostazioni avanzate**; un campo facoltativo lo dice nel nome («(facoltativo)») e le istruzioni stanno sotto il campo. Vale per azioni, server MCP, canali, procedure, webhook, test di qualità, risposte rapide, configurazione rapida, domande suggerite, impostazioni e **Aggiungi una fonte**.
- **Testi di legge: l'elenco di partenza per i Comuni ha 16 articoli.** Si aggiunge il diritto all'informazione ambientale (D.Lgs. 195/2005, art. 3), letto prima dell'accesso civico per le domande su aria, acqua, rifiuti e inquinamento.
- **Testi di legge: un articolo preso da una copia locale è detto in vigore alla data della copia,** non alla data della versione dell'intero atto.
- **L'indirizzo di una persona del fornitore non si invita nella vostra organizzazione.** Il personale del fornitore ha un proprio accesso separato: un invito con il suo indirizzo e-mail viene rifiutato.
- **Console su schermi larghi: niente spazi vuoti a destra.** Le schede arrivano fino al margine della pagina e le righe di numeri non finiscono con una cella vuota, in entrambe le console. Sul portatile e sul telefono non cambia nulla.
- **Le azioni rischiose nel menu «⋯» della riga.** In Conversazioni, Widget e Conoscenza, **Elimina** e **Rigenera il segreto** sono ora nel menu **⋯** di ogni riga, lontano dalle azioni di tutti i giorni; ognuna chiede conferma come prima.
- **Conversazioni sul telefono: prima l'elenco.** Sotto la ricerca ci sono solo **Filtri** ed **Esporta**; i filtri e i formati sono all'interno.
- **Da una conversazione alla sua richiesta in un passo.** Una conversazione con una richiesta aperta offre **Apri nelle richieste**.
- **Il pulsante Salva resta a portata di mano:** nelle impostazioni lunghe la barra di salvataggio resta in fondo allo schermo, nelle finestre di dialogo i pulsanti restano in fondo alla finestra, anche su un portatile 1366×768 e su un telefono con caratteri grandi; un campo raggiunto con Tab non resta mai coperto.
- **Uscendo da una pagina con modifiche non salvate** la console chiede «Salvare le modifiche prima di uscire?» con «Esci senza salvare», «Continua a modificare» e «Salva»; per una risposta o un invito in scrittura, che «Salva» invierebbe, solo le prime due. Uscendo mentre un salvataggio, una creazione o un'aggiunta è in corso, la console lo attende: dopo un momento «Salvataggio in corso…» lo dice, la pagina successiva si apre da sola a salvataggio avvenuto ed «Esci senza salvare» esce subito.
- **Sul telefono** le righe di Utenti e Base di conoscenza mostrano nome, stato e azioni, il resto dopo «Dettagli»; le altre tabelle diventano schede; Conversazioni mostra ogni conversazione in forma compatta e si apre toccandola.
- **Impostazioni:** «Tema» e «Pagina di accesso» sono due schede distinte; l'anteprima dell'aspetto non mostra più un secondo «Salva».
- **Dopo la prima risposta l'avviso sull'IA predefinito del widget occupa una sola riga breve.** Se nella console non è impostato un avviso, o vi è salvato senza modifiche il testo predefinito del widget, e l'avviso è più lungo di una riga, diventa «Risposte dell'IA: da verificare · Informativa privacy». Toccandola si legge di nuovo l'avviso completo. Qualsiasi altro avviso scritto dal sito nella console resta sempre intero.
- **Sui telefoni in orizzontale le domande suggerite stanno su una riga che scorre di lato.** Quando lo spazio basta, o con il mouse, vanno a capo come prima e restano tutte visibili.
- **La cancellazione di una conversazione viene chiesta prima.** **Cancella conversazione** nel menu chiede conferma nell'avviso sopra la casella di scrittura, con **Cancella conversazione** e **Annulla**. Prima la conversazione spariva subito, senza possibilità di tornare indietro.
- **Anche l'eliminazione dalla Cronologia viene chiesta prima.** Il pulsante elimina la conversazione dal server in modo definitivo: ora chiede conferma nello stesso avviso, con **Elimina la conversazione** e **Annulla**.
- **L'avviso dopo «Conserva» è più breve.** Mostra la data in cifre e un pulsante **Annulla** che smette subito di conservarla.
- **La valutazione con le icone ringrazia anche a schermo.** «Grazie per la valutazione.» compare accanto alle icone per tre secondi.
- **I lettori di schermo leggono la prima frase della risposta.** Prima leggevano tutta la risposta appena finita; ora leggono «Risposta pronta» e la prima frase. La risposta intera resta nella conversazione.
- **Il ringraziamento dopo il modulo dei recapiti indica il recapito lasciato.**
- **Il modulo dei recapiti indica l'errore sotto il campo.** Un indirizzo e-mail o un numero di telefono non validi vengono segnalati sotto il proprio campo, che riceve il focus.
- **Copia mantiene le tabelle.** Una risposta con una tabella si incolla come tabella in documenti e fogli di calcolo.
- **I lettori di schermo annunciano l'attesa.** Se dopo un secondo e mezzo la risposta non è ancora iniziata, leggono una volta «Preparo la risposta…».
- **La ricerca nella Guida dice quanti articoli ha trovato** e lascia il focus nella casella di ricerca (sui touch screen la tastiera si chiude per mostrare i risultati).
- **Il tasto Invio della tastiera dice Invia.** Sui touch screen la tastiera si chiude dopo l'invio, così la risposta resta visibile.
- **Chiave di AWS Bedrock solo verso AWS Bedrock, anche nella configurazione del server.** Se nella configurazione del server una chiave di AWS Bedrock è indicata per un altro servizio o per un indirizzo diverso da quello di AWS Bedrock, il server non si avvia e dice quale modello correggere, senza mostrare la chiave.
- **Le pagine del sito ricevono subito la nuova versione dell'assistente.** Dopo un aggiornamento del server, il riquadro della chat sui siti si aggiorna al primo caricamento della pagina, invece che fino a 5 minuti dopo.
- **Sospendi widget:** prima della scelta c'è una sola frase: mentre il widget è sospeso l'assistente non risponde a nessuno, e si può riprendere in qualsiasi momento. Il resto è dietro **?**.
- **Parole più chiare nella configurazione.**
  - Per un nuovo assistente, il modello di partenza predefinito si chiama «Assistente generico».
  - Nell'elenco dei webhook la colonna dell'indirizzo si chiama «Indirizzo».
- **La verifica nella nuova console** indica la categoria **Testi per i visitatori** per l'informativa privacy, come la console classica.
- **Le etichette di stato iniziano con la maiuscola** («Pronta», «Completato»), come «Da fare». Nomi, codici e testi scritti a mano (il nome di un modello, un gruppo di utenti, un tag) restano come sono.
- **Webhook:** gli **Eventi** sono un gruppo con il nome sopra le scelte, come negli altri moduli, senza riquadro.
- **Gli esempi nei campi della configurazione si riconoscono come esempi.** Iniziano con «es.» e sono esempi validi per qualsiasi ente. Il testo che indica cosa succede se il campo resta vuoto non si confonde più con un esempio.
- **Configurazione rapida.**
  - All'apertura non c'è nessun modello di partenza scelto, e c'è **Annulla**.
  - **Personalizza l'assistente** apre l'assistente appena creato.
  - Un nome già usato da un altro assistente riceve un numero, per esempio «Assistenza clienti (2)».
  - Se il nome proposto non viene cambiato e nel frattempo un altro assistente lo usa, il nuovo assistente riceve il numero libero successivo, anche con due configurazioni avviate nello stesso momento. Un nome scritto a mano resta com'è.
  - Senza sito web, il widget prende il nome dell'assistente così come è stato creato, numero compreso.
- **Nuovo assistente:** il nome di un modello di partenza lasciato com'è riceve un numero se un altro assistente lo usa già, come nella configurazione rapida.
- **Una nuova azione parte senza argomenti.** Il campo **Parametri** è vuoto e mostra un esempio. Se resta vuoto, l'azione non riceve argomenti: quelli inventati dal modello vengono rifiutati prima della chiamata.
- **Prova di un'azione:** gli argomenti che non corrispondono ai parametri dell'azione vengono rifiutati prima dell'invio, come durante una conversazione. La finestra elenca gli argomenti da correggere, per esempio uno obbligatorio mancante o un nome che l'azione non prevede.
- **Test di qualità:** l'esempio in **Importa le domande** è nella lingua della console.
- **La verifica prima della pubblicazione porta al campo da completare.**
  - Il punto sull'informativa privacy indica la categoria **Testi per i visitatori**.
  - **Apri Widget** apre quella categoria con il campo già in vista.
  - Dopo il salvataggio di un assistente, la finestra dice quale widget lo usa e perché compare.
  - Le conferme chiedono in breve cosa si conferma, con **Annulla**.
- **Widget.**
  - L'elenco mostra ogni widget con il suo nome, senza il codice tecnico, che resta in **Codice di incorporamento**.
  - **Siti autorizzati** spiega che la chat compare solo su quei siti.
  - Una riga avvisa quando è autorizzato solo l'indirizzo della console.
- **Assistenti: l'avvertenza e il messaggio di rifiuto si leggono per intero**, in un campo su più righe.
- **Parole più semplici** nella configurazione e nella Panoramica.
- **Widget: lingue delle risposte nell'editor.** In **Testi per i visitatori**, dopo **Lingua predefinita dell'interfaccia**, si sceglie **La lingua del visitatore** (la scelta predefinita) oppure **Solo alcune lingue**: sempre la lingua principale del widget, che segue quella dell'interfaccia, e le lingue selezionate, fino a 8 in tutto; se cambia la lingua principale, le lingue selezionate restano selezionate e la lingua principale precedente si può selezionare di nuovo. Lì si attiva anche la riga che indica la lingua del testo ufficiale sotto le risposte.
- **L'autorizzazione ai dati riservati di un modello vale anche per la chiave con cui è stata data.** Se inserisci un'altra chiave o rimuovi quella salvata, «Autorizzato ai dati riservati» (e **Privato**, dove ne ha bisogno) non è più spuntato: una riga sotto la chiave lo dice, e lo spunti di nuovo se vale anche con la nuova chiave. Se torni alla chiave salvata (svuoti il campo o togli la spunta da **Rimuovi la chiave salvata**), le spunte tornano come prima.
- **Un operatore solo quando qualcuno può rispondere.** Con gli orari degli operatori impostati, fuori orario o quando nessuno del team è collegato l'assistente non promette una risposta: la scheda lo dice e offre i contatti dell'ufficio, oppure di lasciare la richiesta.
- **Il link di contatto ha un testo suo.** Nelle impostazioni dell'assistente, **Testo del link di contatto (facoltativo)**, per esempio il nome del modulo dell'ufficio, con una versione per lingua.
- **Il pulsante per parlare con un operatore ha l'icona delle cuffie.** L'icona con la sagoma di una persona, usata finora, su molti siti indica l'area personale o l'accesso. Il nome letto dai lettori di schermo, il pallino degli orari dell'ufficio e la funzione del pulsante non cambiano.
- **Richiesta passata a un ufficio dove ora non c'è nessuno.** Oltre alla riga che dice a chi è stata passata la richiesta, chi scrive vede i recapiti di quell'ufficio e, se attivo, il modulo per lasciare un recapito.
- **Lo stile Istituzionale torna come fino alla versione 1.0.53.** Con lo stile Istituzionale la chat ha di nuovo l'aspetto della pubblica amministrazione: angoli poco arrotondati, domande suggerite in elenco, titoli delle sezioni in maiuscolo, risposte in riquadri a tutta larghezza, l'immagine di benvenuto sopra il saluto. Le altre novità della 1.0.54 valgono anche per questo stile. Le impostazioni salvate non cambiano.
- **La separazione tra organizzazioni è verificata su ogni chiamata.** A ogni versione un controllo automatico prova che un'organizzazione non può leggere né modificare i dati di un'altra, con nessuno dei suoi accessi (sessione della console, chiave API, visitatore del widget, accesso di assistenza).

### Correzioni

- **La forma di cortesia vale anche per le risposte.** Un assistente impostato sul «Lei» (o sul «tu») ora risponde in quella forma anche nelle risposte scritte dall'IA, non solo nei testi predefiniti, nel saluto dell'operatore e nelle bozze.
- **Dati personali oscurati riconosciuti in più lingue.** Se l'IA traduce in tedesco, francese, spagnolo o cinese un dato oscurato (per esempio «[Telefonnummer]»), l'azione non parte con quel testo al posto del dato vero, come già succedeva in italiano e in inglese.
- **Nuova console: messaggi più chiari.** Quando il server non è raggiungibile o non risponde in tempo, e quando un valore di un modulo non è accettato (lingue ripetute, codice lingua, percorso di un'immagine, tema, carattere personalizzato, canale non collegato), la console dice cosa fare invece di mostrare un errore generico.
- **L'anteprima del widget mostra le immagini di altri siti.** Un'immagine indicata con un indirizzo `https://` di un altro sito (l'immagine del pulsante, dell'intestazione, accanto alle risposte, nel messaggio di benvenuto, le immagini dello stile Mascotte) compare nell'anteprima della console come il widget la mostra sul sito, caricata dal browser direttamente da quel sito. La console continua a caricare immagini solo dal proprio server.
- **Una richiesta risolta lo dice.** In **Conversazioni** e tra le richieste risolte appare «Risolta» con la data, invece di «Operatore richiesto» come se fosse ancora aperta.
- **Una richiesta presa in carico da un collega, o cambiata, nel frattempo resta com'è.** **Segna come risolta** e **Restituisci all'assistente**, per una richiesta o per più richieste insieme, non la chiudono né la restituiscono più, e dicono chi l'ha presa in carico o che è cambiata.
- **I pulsanti di Telegram non si possono più premere due volte.** Dopo la scelta, i pulsanti del messaggio spariscono.
- **Le conversazioni dei visitatori non restano nella cache del browser**, compresi i file allegati (prima restavano un'ora).
- **Il registro delle attività non riporta più l'identificativo del visitatore o dell'utente i cui dati sono stati cancellati**, ma un codice che lo sostituisce; cercando l'identificativo la voce si trova ancora, anche dopo la sostituzione della chiave segreta finché la precedente resta configurata.
- **Le richieste di parlare con una persona fatte dall'assistente senza chiedere conferma rientrano negli stessi limiti del pulsante** (per visitatore e per indirizzo), una volta per risposta; chi è già in attesa riceve solo il promemoria, che non conta. Oltre il limite l'assistente propone una persona invece di passare la conversazione.
- **Oltre il limite delle richieste di parlare con una persona, la chat lo dice chiaramente** («Troppe richieste di parlare con una persona da questa connessione. Si può riprovare più tardi.»), con il link alla pagina dei contatti se il sito l'ha impostata, invece di invitare ad attendere qualche secondo. Vale anche per il modulo per lasciare un contatto.
- **«Continua la conversazione precedente» resta dopo un ricaricamento e nelle altre pagine del sito, nella stessa scheda.** Dalla 1.0.54 la riga sotto il saluto spariva ricaricando la pagina o passando a un'altra pagina del sito, anche se il visitatore non aveva chiesto nulla. Ora resta finché il visitatore non fa una domanda, apre una conversazione o ne inizia una nuova.
- **«Continua la conversazione precedente» porta solo dove può.** La riga viene ricontrollata quando la si preme e sparisce subito se la conversazione viene cancellata dal dispositivo in un'altra scheda o dalla cronologia, o se un'altra persona usa il widget nel browser. Se una conversazione non è più disponibile sul server, la chat lo dice invece di aprirsi vuota.
- **«Cancella conversazione» funziona anche quando il browser non riesce a salvare** (memoria piena o bloccata): la conversazione non compare più e la conversazione successiva parte con un nuovo identificativo anonimo. Lo stesso vale per «No» alla domanda alla chiusura.
- **«Cancella conversazione» svuota anche la casella del messaggio.** Il testo scritto e non inviato, la dettatura e i file in attesa ora vanno via insieme alla conversazione.
- **Il logo dell'organizzazione viene salvato senza i dati nascosti.** Una foto scattata col telefono non porta più con sé la posizione GPS e gli altri dati della fotocamera.
- **La voce del menu della pagina aperta è sempre leggibile.** Con il tema istituzionale e con alcuni colori dell'organizzazione il testo era poco contrastato; ora rispetta il contrasto minimo richiesto per l'accessibilità.
- **Su un tablet con il testo grande la casella di risposta e «Invia» restano visibili.** La barra sopra le richieste occupa una sola riga e, con una richiesta aperta, il titolo della pagina si sposta come sul telefono.
- **Su un tablet chi chiede e da dove si leggono per intero.** «Mostra tutto» sta accanto all'attesa.
- **Gli orari degli operatori sono sempre nel formato 24 ore.** Gli orari si scelgono da un elenco a quarti d'ora (la mezzanotte di fine giornata è **24:00**) e il fuso orario da un elenco, invece di scriverlo.
- **Testi di legge: i decreti del Presidente del Consiglio dei ministri si leggono dalla loro pagina su Normattiva.**
- **Negli elenchi della console i pulsanti di una riga sono allineati al suo testo.** **Documenti**, **Modifica** e **⋯** stanno sulla prima riga del nome invece che qualche pixel più in basso; sugli schermi touch non toccano più la riga sopra.
- **Numeri e date restano interi.** Un numero lungo in una casella (per esempio i token di un portale grande) non va più a capo a metà, e negli elenchi la data e l'ora di una riga restano sulla stessa linea.
- **Gli esempi nei campi si riconoscono.** Il testo di esempio di un campo è più leggero e del colore previsto dal tema, ben leggibile e distinto da un valore inserito; il «?» di un campo segue l'ultima parola del suo nome.
- **Nella nuova console (anteprima) le tabelle tengono vicini nomi e valori sugli schermi larghi.**
- **L'esportazione CSV delle conversazioni ha di nuovo le colonne e i valori della 1.0.53.** La seconda colonna torna «Visitatore» e i messaggi dei visitatori hanno di nuovo «Visitatore» in **Scritto da**.
- **«Alla riapertura della chat» resta come è stato salvato.** Salvare un widget non riporta più questa scelta al valore predefinito.
- **Sul telefono le finestre e i campi si leggono per intero.** «Salva in» quando si verifica una risposta, il campo della chat di prova di un assistente sopra la barra di salvataggio e la **Nota (facoltativa)** di una modifica.
- **La nuova console (anteprima) su tablet e con testo grande.** Il pulsante del menu si apre a ogni larghezza e dimensione del testo, e gli elenchi non escono più dal bordo destro.
- **Sul telefono i pulsanti delle tabelle non coprono più i valori**, e indirizzi ed etichette lunghi vanno a capo dentro la scheda.
- **Una risposta verificata scritta per una risposta dell'assistente o per una lacuna non sostituisce mai un'altra risposta senza mostrarla.** «Correggi questa risposta» e «Scrivi la risposta» si aprono sulla risposta verificata che la domanda ha già, con il suo testo, invece della risposta dell'assistente. Un messaggio del visitatore su più righe è una sola domanda, quindi due domande che iniziano con lo stesso saluto restano distinte.
- **L'icona di un link esterno non va più a capo da sola.**
- **Un avviso lungo si legge dall'inizio.** Fuori orario, il modulo per lasciare un recapito portava la conversazione in fondo e la spiegazione sopra i campi restava fuori vista.
- **I risultati della ricerca nella Guida non ripetono il titolo.**
- **Il tasto Indietro del browser non mostra più una conversazione vecchia.** Ora la pagina mostra la conversazione aggiornata, come dopo un ricaricamento.
- **I numeri dentro il codice o in un indirizzo non vengono presi per fonti.**
- **Se l'aggiornamento di una pagina della console non riesce, la pagina resta.** Quando la console non riesce ad aggiornare la pagina aperta (per esempio perché il server è occupato per un momento), la pagina resta com'era, con quello che hai scritto, e in alto un avviso dice che non è stata aggiornata. Prima restava solo il messaggio di errore e quello che avevi scritto andava perso.
- Dopo un cambio della chiave segreta del server, chi ha chiesto da un canale di messaggistica la cancellazione dei propri dati resta cancellato: la procedura indica fino a quando tenere la chiave precedente.
- **Un consenso vale solo per l'azione per cui è stato dato.** Quando un visitatore consente un'azione (o una pagina restituisce il risultato di uno strumento), il consenso vale solo per quella richiesta: quell'azione, con quei dati esatti, così com'era salvata quando è stata chiesta, e una volta sola. Una richiesta successiva chiede di nuovo, anche se è identica. Un'azione modificata, disattivata o eliminata mentre il visitatore decideva non viene eseguita.
- **Aggiungi una fonte:** un valore lasciato nel campo di un altro tipo non impedisce più il salvataggio. Vale per un indirizzo, per il numero massimo di pagine e per gli elementi per pagina di un'altra paginazione.
- **Aggiungi una fonte:** un elenco di domande suggerite non salva più una descrizione scritta per un altro tipo. Passare a un elenco e tornare indietro non cambia più **Numero massimo di pagine** e **Aggiornamento automatico** di un sito.
- **Modifica di un elenco di domande suggerite:** il salvataggio non invia più una descrizione, che la finestra non mostra; quella già salvata resta com'è.
- **Nuova procedura e risposte verificate: esempi riconoscibili.** I testi di esempio nei campi parlavano di rimborsi di ordini e di password; ora iniziano con «es.» e usano un esempio neutro (la prenotazione di un appuntamento).
- **Registro delle attività: ogni azione a parole.** Risposte rapide, nome visibile alle persone, verifiche dei canali, messaggi in uscita, verifica prima della pubblicazione, aspetto della console, pagina di accesso e dati del fornitore mostravano un codice tecnico; ora hanno un nome, e un'azione nuova si legge «Altra modifica». La colonna «Oggetto» mostra il nome attuale di ciò che è stato modificato, o il suo tipo; l'identificativo resta nei dettagli.
- **Nuova procedura: nome tecnico creato dal titolo.** Il modulo parte dal titolo; il nome tecnico si crea da solo ed è in «Impostazioni avanzate». L'elenco mostra «3 passaggi».
- **Titoli delle finestre su due righe al massimo.** Un nome lungo o la domanda di un visitatore occupavano metà dello schermo del telefono; ora il titolo si ferma a due righe (il testo intero passando sopra con il mouse). Le domande di conferma restano intere.
- **Risposte verificate: parole semplici e il modulo a portata di mano.** Il titolo non si ripete più («Risposte verificate», sotto il nome della fonte); l'introduzione è una riga, il resto dietro «?», senza «embedding» né «Markdown» («puoi usare grassetto, elenchi e link»); «Aggiungi una risposta» in alto porta al modulo anche sotto un elenco lungo (con una risposta aperta e modificata chiede prima di lasciare le modifiche, così non si salva sopra quella risposta; lo stesso fa «Modifica» su un'altra risposta); sul telefono con il testo grande il campo «Filtra» non esce più dalla finestra.
- **Menu dell'utente: il nome della persona.** In alto compariva l'indirizzo e-mail al posto del nome; ora c'è il nome (l'indirizzo passando sopra con il mouse, o se il nome manca), e il ruolo con l'organizzazione, se tagliato, si legge intero passando sopra con il mouse. «Riferimento API (OpenAPI)» compare solo a chi può creare chiavi API.
- **Le caselle di spunta mantengono la loro misura** accanto a un'etichetta lunga.
- **Analisi su uno schermo largo, a parole semplici.** Lacune nei contenuti e risposte valutate non utili, e strumenti e protezioni, stanno affiancati su uno schermo largo; gli altri elenchi usano tutta la larghezza, le loro spiegazioni una larghezza di lettura. Le valutazioni si leggono «Valutazioni positive / negative: 12 / 3» invece delle emoji, e protezioni e strumenti hanno nomi senza gergo («Tentativo di aggirare le istruzioni dell'assistente»).
- **Un campo non accettato è segnalato dalla console, a parole.** Salvando un modulo con un campo obbligatorio vuoto o un valore nella forma sbagliata compariva il fumetto del browser, nella lingua del browser, e per un campo in «Impostazioni avanzate» sembrava non succedere nulla; ora ogni campo è segnalato con il motivo accanto e il primo riceve il focus, con la sezione aperta. La segnalazione sparisce appena il campo è corretto, anche quando è il modulo a compilarlo o a non chiederlo più (per esempio un modello scelto dall'elenco), e dopo un salvataggio riuscito. Chi usa un lettore di schermo sente il motivo insieme al campo e quanti altri campi restano da correggere.
- **Registro delle attività sul telefono.** Ogni voce si legge come una scheda con le sue parti indicate (azione, oggetto, autore) e niente esce dallo schermo, anche con il testo grande.
- **Menu dell'utente senza «Default».** Sotto il nome compariva «Proprietario · Default», il nome provvisorio che l'installazione dà alla prima organizzazione; ora l'organizzazione compare solo quando ha un nome suo, o quando ce ne sono altre. Fino ad allora anche le e-mail della console (inviti, link per la password, avvisi di accesso) e il nome nelle app di autenticazione riportano il nome della console invece di «Default».
- **Le risposte non dicono più ai visitatori che vengono da una «risposta verificata».** L'assistente continua a seguire le risposte verificate prima delle altre fonti e a citarle come prima, nella lingua del visitatore, ma non dice più che la risposta è verificata.
- **Analisi: gli argomenti seguono il periodo scelto.** Con 7, 30 o 90 giorni, «Argomenti» mostra l'ultima analisi di quel periodo. Se non ce n'è ancora una, mostra l'ultima analisi con una riga, sotto il testo di aiuto e sopra la tabella, che dice quanti giorni copre; la riga resta visibile anche sul telefono.
- **Collega un modello invia la chiave API solo al fornitore e al server per cui l'hai inserita.** Una chiave scritta prima dell'indirizzo del server parte solo quando lasci il campo dell'indirizzo; se cambi fornitore o indirizzo, la chiave scritta viene tolta. Una chiave salvata resta al suo server: dopo il cambio la finestra chiede la chiave del nuovo server e, se questo non ne vuole, salvando la vecchia viene rimossa. Anche «Autorizzato ai dati riservati» e **Privato** vengono tolti, e una riga sotto il fornitore lo dice: spuntali di nuovo se valgono anche per il nuovo servizio. Un collegamento Claude con un indirizzo proprio (un relay) lo mantiene quando lo modifichi, anche se cambi fornitore e poi torni a Claude. Se un server che non richiede chiavi farebbe togliere quella salvata, una riga lo dice al posto del campo della chiave. Una chiave nel campo che non è legata al server indicato (inserita senza digitarla, per esempio da un gestore di password) viene chiesta di nuovo da **Prova la connessione** e al salvataggio, invece di andare persa o di essere sostituita da quella salvata. Se l'indirizzo è cambiato senza lasciare il campo, il primo **Salva** mostra che cosa cambia e il secondo salva. Tornando a un fornitore tornano anche il suo indirizzo e il suo modello. L'elenco dei modelli, che si carica da solo, non copre più il risultato di **Prova la connessione**.
- **Una lingua aggiunta alla conferma dell'informativa sulla privacy, con il testo lasciato vuoto, non blocca più il salvataggio del widget.** Per quella lingua i visitatori leggono il testo predefinito.
- **Negli orari degli operatori puoi di nuovo indicare qualsiasi minuto.** Gli elenchi propongono i quarti d'ora e, in fondo, «Altro orario…» apre un campo per un orario qualsiasi (08:55). **Aggiungi una fascia** propone le ore libere successive invece di orari vuoti, (anche prima delle fasce di una giornata che finisce alle 24:00) e dice quando la giornata non ha più tempo libero. Un orario scritto male viene segnalato sotto la sua fascia al salvataggio. Con **In qualsiasi momento** scelto, un orario settimanale lasciato a metà non blocca più il salvataggio.
- **Una conversazione in cui è stata chiesta una persona prima di qualsiasi messaggio mostra la richiesta**, con il suo stato e **Apri nelle richieste**, prima della riga che dice che non ha messaggi.
- **I ruoli che possono solo leggere le impostazioni aprono di nuovo i dettagli del «?»**, e possono usare **Copia**.
- **Il prezzo di un modello indica la valuta solo quando è il prezzo di listino inserito dalla console.** Un prezzo tuo (quello del contratto, salvato o scritto) non mostra una valuta, perché la console non la conosce.
- **L'anteprima dell'editor del widget mostra un'immagine che si trova a un indirizzo del server della console.** Un'immagine altrove, o una che non si carica, resta una cornice, con la riga che lo spiega.
- **Il marchio nel colore del sito resta visibile con il tema scuro.** Il marchio nell'intestazione, quello accanto alle risposte e l'immagine di benvenuto che prendono il colore del sito sono disegnati in una tonalità leggibile sullo sfondo della chat, anche con il tema scuro.
- **Un'immagine di benvenuto bloccata subito non lascia uno spazio vuoto.** Se il sito la blocca o il file manca, l'immagine viene tralasciata e il saluto resta in alto.
- **Se qualcuno cambia il fornitore, l'indirizzo del server, la chiave API o l'autorizzazione ai dati riservati di un modello mentre la sua finestra è aperta, il salvataggio non va a buon fine.** La finestra lo segnala, così una chiave inserita per il server precedente non finisce su quello nuovo e un'autorizzazione tolta nel frattempo non torna per una chiave che nessuno ha autorizzato. Chiudi la finestra e apri di nuovo il modello.
- **Cambiando fornitore non resta l'avviso del fornitore precedente.** Nella finestra del modello, la riga «Tratta i dati fuori dall'UE» del fornitore precedente non resta più visibile mentre si verifica dove tratta i dati quello nuovo.
- **La finestra del modello decide da sé dove vanno le chiamate, non in base a ciò che mostra la pagina.** Se l'indirizzo del server non è visibile, **Prova la connessione** e il salvataggio lo segnalano e non inviano nulla.
- **Una chiave salvata per un server che può farne a meno si può rimuovere apposta.** Sotto il campo della chiave, **Rimuovi la chiave salvata** (per i fornitori che non richiedono una chiave) la toglie al salvataggio; fino ad allora **Prova la connessione** e l'elenco dei modelli ne fanno a meno.
- **L'elenco dei modelli che arriva in ritardo non riempie più un campo che hai svuotato.** Nella finestra del modello, il nome o un prezzo svuotati restano vuoti finché non cambi tu il modello.
- **Nomi lunghi negli elenchi a discesa.** Negli elenchi con i nomi dati dalle persone (l'assistente di un sito, la fonte delle domande più cercate di un assistente) un nome lungo veniva tagliato; ora il nome scelto compare intero passando sopra l'elenco, e l'elenco aperto mostra ogni nome per intero.
- **La riga sotto una risposta è subito sotto la risposta.** La riga con l'autore e l'ora («Assistente · IA · 21:05») ora sta nella riga del pulsante Copia, dopo le icone di valutazione, invece che sotto le domande suggerite. Quando compare al passaggio del mouse non sposta nulla. Il nome dell'assistente si vede intero oppure non si vede: se non c'è spazio la riga mostra «IA · 21:05». La sigla IA e l'ora restano sempre insieme: se non c'è spazio accanto alle icone, la riga va sotto, e solo se nemmeno l'intera riga basta (testo al 200 % in una colonna stretta) l'ora va a capo, senza mai uscire dalla risposta. Sotto la risposta di un operatore restano il pallino e il nome, abbreviato con «…» se lungo e intero al passaggio del mouse; se accanto a poche lettere del nome l'ora non ci sta (testo molto grande, una data nell'ora), l'ora va a capo. Le domande suggerite sono larghe al massimo quanto i messaggi del visitatore.
- **Sul telefono un tocco sul bordo di un pulsante dell'intestazione non apre più quello accanto.** Ogni pulsante dell'intestazione della chat (operatore, altre azioni, allarga, chiudi) risponde ai tocchi in uno spazio tutto suo, anche sui portatili con schermo tattile, alto 44 px e largo 44 px (36 px su un telefono stretto con il testo grande, per lasciare spazio al nome dell'assistente).
- **Il riquadro della chat non si sposta più fuori vista.** Con un lettore di schermo o con la ricerca nella pagina il riquadro poteva salire e nascondere l'intestazione, senza modo di riportarlo giù. Ora resta fermo.
- **La fine della conversazione resta in vista quando arrivano le domande suggerite.** Su un telefono le icone di valutazione e le domande suggerite di una risposta appena completata potevano restare nascoste sotto la casella di scrittura. Ora la conversazione resta in fondo, finché l'inizio della risposta resta visibile.
- **Nell'intestazione istituzionale il nome dell'assistente ha spazio per due righe.** I pulsanti dell'intestazione sono più vicini e, sul telefono, il cerchio dell'immagine e il nome sono un po' più piccoli: un nome come «Assistente del Comune di …» si legge intero su due righe nel riquadro da 400 px e sul telefono con il testo al 125 %, mentre prima era tagliato dopo «di…». In Conversazioni e nella Guida non compaiono il pulsante per l'operatore e quello per allargare il riquadro, così «Conversazioni» resta su una riga invece di spezzarsi a metà parola.
- **Il menu «Altre azioni» tiene ogni voce su una riga e il pulsante rotondo per l'ultimo messaggio non lo copre più.** Il menu è largo quanto la voce più lunga (almeno 260 px, entro la larghezza del telefono), quindi «Nuova conversazione» non va più a capo. Il pulsante rotondo per l'ultimo messaggio sta nell'angolo in fondo alla conversazione invece che sopra il testo, sotto il menu, e si nasconde mentre il menu è aperto.
- **Una schermata più alta del riquadro mostra che c'è altro sotto.** Un'ombra leggera in fondo al riquadro finché sotto c'è altro, in ogni schermata (domande e link della schermata iniziale, conversazione, Conversazioni, Guida); in fondo scompare.
- **Sugli schermi tattili (anche dei portatili) i pulsanti sotto una risposta e gli altri comandi piccoli si toccano con facilità.** Copia, Utile e Non utile rispondono al tocco in spazi da 44 px affiancati, con le icone dov'erano; i pulsanti di testo (Riprova, annulla la richiesta, Sì e No e le altre risposte di una scheda) sono alti 44 px; la × dell'avviso sopra la conversazione 44 px; un numero di fonte nel testo risponde al tocco anche poco sopra e sotto le cifre.
- **Le pagine dei siti ufficiali sono citate con il loro nome.** Le risposte che usano un sito ufficiale (per esempio quello di un ministero) lo collegano con il titolo della pagina, non con il suo indirizzo, e lo citano con il numero della fonte come ogni altra.
- **Nessuna ricerca sui siti ufficiali per una tariffa del Comune.** Una domanda solo sui diritti o sulle tariffe che stabilisce l'ente non cerca più sui siti nazionali, che non li riportano.
- **Una pagina breve è letta per intero.** Le pagine dei servizi, divise in tante sezioni brevi, arrivavano all'assistente a pezzi: spesso senza il link di prenotazione o l'ufficio. Ora una pagina breve è letta tutta insieme, entro lo stesso spazio che l'assistente riceveva già, e non riceve mai meno di prima, anche quando una risposta verificata lunga occupa gran parte dello spazio.
- **Allegati, luogo e «maggiori informazioni» restano nella loro sezione.** Nelle pagine che mostrano allegati, luogo, uffici o link come schede, il contenuto della scheda restava staccato dal titolo della sezione, e una domanda come «c'è un allegato?» non lo trovava. Ora la scheda è letta dentro la sua sezione, con i suoi sottotitoli («Sedi › Ufficio Tributi › Orari»).
- **Le risposte senza modello si leggono come testo.** Le tabelle citate, anche quelle delle pagine del sito, non mostrano più i simboli «|»: ogni riga diventa una frase. Una risposta verificata citata non ripete le altre formulazioni della domanda.
- **Mai «vedi la pagina» per ciò che non è stato letto.** L'assistente non rimanda a una pagina per un'informazione che non ha letto: la apre e risponde, oppure dice che non l'ha trovata e indica i contatti dell'ufficio.
- **Ogni passaggio nella lingua del widget.** I passaggi mostrati mentre l'assistente cerca («Ricerca nelle informazioni del sito», «Lettura della pagina») sono nella lingua del widget.
- **«Quanti sono?» ha una risposta.** Alla domanda «quanti servizi / notizie / eventi ci sono?» l'assistente rispondeva che il sito non riporta un totale, o contava i pochi elementi trovati. Ora conosce il numero di elementi di ogni elenco del sito e, per gli eventi, quanti sono in corso o in programma da oggi. Quando un elenco è letto solo in parte risponde «almeno», e se il numero non è certo non lo dice.
- **Le citazioni indicano la pagina giusta.** Il numero di citazione dopo una frase rimanda alla pagina che riporta quei dati, non a un'altra pagina usata nella stessa risposta. Un numero di citazione non viene mai spostato dalla pagina che riporta l'importo, la data o il dato della frase.
- **Nessun articolo suggerito per domande fuori tema.** In Analisi, un argomento estraneo all'ente, una prova o uno scherzo non porta più a un «Articolo suggerito».
- **Un saluto non è una domanda senza risposta.** «Ciao», «grazie» o «ok» non compaiono più tra le domande senza risposta.
- **Una domanda breve dopo un'altra non riceve più la risposta di un altro servizio.** Prima, senza un modello, l'assistente poteva ripetere la risposta verificata precedente: una domanda sul pagamento della TARI, fatta dopo il costo della carta d'identità, riceveva di nuovo il costo della carta. Ora vale una regola semplice: mai la risposta di un altro servizio come se fosse quella giusta; nel dubbio, «non ho trovato nulla» o la pagina del servizio. Si passa a un altro servizio solo se la domanda lo nomina e il sito ha una pagina che ne porta il nome nel titolo («e per il passaporto?» con la pagina del passaporto), mai per una parola comune («e il rimborso?», «e il certificato?») né per un titolo di una sola parola, a meno che la domanda non nomini solo quella parola, in maiuscolo («E la TARI?»), né per ciò che è detto in una condizione («E se non ho lo SPID?», «¿Y sin cita previa?», «E chi non ha la carta d'identità?»), e non se le pagine del servizio di prima ne parlano già (nel titolo; una citazione nel testo o un «Vedi anche: IMU» non bastano); altrimenti si resta sul servizio di prima. Una cosa nominata che le pagine del servizio non contengono, anche senza articolo («costo passaporto?», «il mio passaporto»), riceve «non ho trovato nulla». Le domande con parole nuove su dove andare, quando o quanto («Dove devo andare?», «Entro quando?») restano sul servizio e ricevono le sue pagine. Una cosa nominata senza una pagina sua («e per il passaporto?» se il sito non ne parla) riceve «non ho trovato nulla», anche con un modello: mai la risposta di un altro servizio, né il prezzo della carta d'identità per il passaporto. Una domanda per una categoria di persone («e per i pensionati?») resta sul servizio di prima: le sue pagine che ne parlano, oppure «non ho trovato nulla»; con un modello, il modello legge la pagina del servizio e dice cosa riporta. Una domanda che chiede altro sullo stesso servizio («e quanto costa?», «dove si trova?», «e gli orari?») continua l'argomento come prima, in tutte le lingue. Una risposta verificata arriva solo se riguarda lo stesso servizio e la stessa cosa: il prezzo della mensa, non quello della piscina o della carta d'identità.
- **Più robustezza nella lettura dei siti e nei backup.** Le copie giornaliere dei dati vengono verificate dopo ogni salvataggio e accompagnate da un codice di controllo.
- **Un numero indicato come fax non diventa un link per chiamare.** Un numero seguito da una nota tra parentesi come «(fax)», «(matricola)» o «(pratica)» resta testo, anche dopo «Tel.» o in una colonna «Telefono».
- **Un link il cui testo è solo una data mostra la data**, anche scritta con i punti («12.03.2024»).
- **Numeri di telefono nelle risposte.** Tornano a essere link per chiamare:
  - «al numero» dopo un titolo o un'iniziale («Dott. Rossi», «Uff. Tributi», «S. Pellegrino»);
  - un numero «+39 0…» in una colonna «Telefono».

  Un importo con il segno dopo «Telefoni:» resta testo.

  Un link a una pagina con un numero di protocollo o di determina nel testo mostra il testo, non l'indirizzo.
- **Le tabelle nelle risposte stanno nella chat.** Nella chat stretta (il pannello sul computer, il telefono) ogni riga di una tabella diventa una scheda di righe «intestazione: valore», con il primo valore in grassetto, così nessuna colonna resta nascosta oltre il bordo; i lettori di schermo la leggono ancora come tabella. Una tabella con un link nelle intestazioni resta a griglia. Nella chat più larga (ingrandita, o inserita nella pagina) la tabella resta a griglia; se è più larga della risposta scorre di lato nel suo riquadro, con un'ombra sul lato dove c'è altro. Le celle brevi (un orario, un giorno, un numero di telefono) restano su una riga.
- **Sul telefono il campo di scrittura resta sopra la tastiera, con spazio per la conversazione.** La chat a schermo intero è alta quanto la parte di pagina visibile, anche con la tastiera aperta: il campo non viene coperto, l'intestazione resta in vista e la conversazione letta fino in fondo resta in fondo. Sul telefono in orizzontale il campo cresce solo fin dove il pulsante di invio resta visibile, e ciò che sta sopra il campo (file in attesa di invio, la richiesta di conferma dell'informativa privacy) scorre mentre il campo resta in fondo, mai più basso della sua riga; un comando raggiunto con il tasto Tab viene portato in vista sopra il campo, e il pulsante delle avvertenze ne porta in vista il testo. Quando la chat ha poco spazio (sotto i 320 px sul telefono, e anche più in alto dove un testo grande, un testo d'attesa lungo o un errore lascerebbero alla conversazione meno di due righe, compresa la finestra della chat sul computer), la riga dell'attesa di un operatore e un errore occupano una riga ciascuno, con il pulsante per annullare accanto alla prima, e il campo di scrittura mantiene il pulsante di invio e almeno una riga intera del testo che si scrive, a qualsiasi dimensione del testo. Mentre il visitatore scrive, e su finestre alte meno di 600 px, l'avviso sull'intelligenza artificiale si raccoglie dietro il pulsante (i), come già succedeva sotto i 480 px.
- **I siti che registrano gli errori degli script non ne ricevono più dalla chat mentre il visitatore scrive.** La chat misurava il campo di scrittura in un modo che faceva segnalare alla pagina un errore «ResizeObserver loop»; ora misura un istante dopo.
- **I testi in italiano per i visitatori non mescolano più «tu» e «Lei».** I testi del widget e quelli del server per i visitatori (errori, scheda e messaggi del passaggio a un operatore, risposte sui canali di messaggistica) usano una forma neutra, adatta sia a un assistente che dà del tu sia a uno che dà del Lei: ad esempio «Risponde Maria Rossi», «Richiesta annullata.», «Parlare con un operatore?». Lo stesso vale per i testi che il prodotto scrive per un assistente: i messaggi predefiniti di passaggio a un operatore, di rifiuto e di supporto, il saluto e l'avviso sull'intelligenza artificiale di un nuovo assistente («Come posso essere d'aiuto?») e, nel modello Servizi pubblici, saluto, invito accanto al pulsante, avviso, messaggio di passaggio a un operatore e di rifiuto. Un assistente che aveva salvato il testo precedente, come testo principale o come versione in una lingua, riceve quello nuovo; i testi scritti dal vostro team restano come sono. I pulsanti della scheda per parlare con un operatore dicono «Sì, parlare con un operatore» e «No, continuare con l'assistente»; sui canali di messaggistica chi scrive le parole precedenti sceglie ancora l'opzione. L'etichetta «Tu» accanto ai messaggi del visitatore resta, come «You» in inglese. Le altre lingue non cambiano.
- **La chat funziona di nuovo nei browser più vecchi supportati.** Su Chrome 90–91 e Safari 15.0–15.3 l'invio di una domanda non riusciva, e su Chrome 90–92, Firefox 90–91 e Safari 15.0–15.3 non riusciva la conferma dell'informativa privacy: il widget usava due funzioni che quelle versioni non hanno. Su Firefox 90–104 (compreso Firefox ESR 102) non compariva nessuna risposta: il widget leggeva la risposta in arrivo con una funzione che quelle versioni non hanno, e la richiedeva di nuovo circa ogni secondo. Una risposta, o le risposte di un operatore, che non si riescono a leggere ora terminano con un errore dopo tre tentativi; le interruzioni di rete si riprovano come prima. Ora il widget non usa più nessuna di queste funzioni.
- **La domanda inviata prima della conferma dell'informativa privacy parte appena il visitatore conferma.** Prima restava nel campo finché non veniva inviata di nuovo; ora, alla conferma, parte ciò che il campo contiene (nulla, se il visitatore l'ha svuotato), con i suoi file. Il pulsante in italiano dice «Confermo» e non ripete più «Ho letto l'informativa privacy» scritto sopra.
- **Una risposta non riuscita mostra solo l'errore.** Non porta più il nome dell'assistente e l'indicazione IA, che la facevano sembrare una risposta quando seguivano altri messaggi. In ogni lingua il messaggio di errore generico dice in una frase che cosa è successo («Si è verificato un errore.»), senza ripetere «riprova» accanto al pulsante Riprova. Dove accanto non c'è Riprova (un avviso in alto: cronologia, guida, conservazione della conversazione, messaggio a un operatore) dice anche che cosa fare («Si è verificato un errore. Riprovare tra poco.»).
- **Lo stato attivo da tastiera resta nella risposta mentre è ancora in scrittura.** Mentre lo stato attivo è su un link, sul numero di una fonte o sul riquadro scorrevole di una tabella di una risposta ancora in scrittura, quella risposta non viene ridisegnata: il comando resta attivo e i lettori di schermo non lo annunciano di nuovo a ogni nuovo pezzo. Il resto compare appena lo stato attivo lascia la risposta, o quando la risposta è completa; allora lo stato attivo torna sullo stesso comando (la stessa fonte, la stessa tabella) e una tabella fatta scorrere di lato resta dov'era. Prima ogni nuovo pezzo della risposta li faceva perdere.
- **L'avviso sull'intelligenza artificiale e i numeri delle fonti si leggono meglio.** Nell'aspetto predefinito l'avviso è di almeno 12 px (prima 10,2 px sul computer), anche con una dimensione del testo più piccola, e cresce con quella scelta dal visitatore; un indirizzo o una parola lunga al suo interno va a capo invece di spostare di lato la parte inferiore della chat; i numeri delle fonti nelle risposte sono un po' più grandi.
- **Nella galleria dimostrativa il sito dei servizi pubblici usa l'aspetto istituzionale.** Un widget della galleria prende lo stile suggerito dal suo modello, e il sito del comune usa il blu della pubblica amministrazione. Una galleria già installata mantiene i suoi widget come sono, e la pagina di ogni sito prende il colore salvato del suo widget, così pagina e chat hanno sempre lo stesso colore.
- **Il modello Servizi pubblici si rivolge ai visitatori dando del Lei.** Un nuovo assistente creato da questo modello dà del Lei: lo dicono le sue istruzioni in italiano, e la sua forma di rivolgersi al visitatore (`style.address`) è quella formale, così anche i testi del prodotto in ogni lingua (ad esempio il saluto di un operatore che prende in carico la conversazione) usano la forma di cortesia. Gli altri modelli e gli assistenti creati senza modello mantengono la forma abituale di ogni lingua. Gli assistenti già creati da questo modello mantengono istruzioni e impostazioni.
- **La pagina di prova di un widget parla la sua lingua.** La pagina che si apre con il collegamento Prova della console (`/demo?widget=…`) mostra pagina, chat e domande suggerite in una sola lingua: quella indicata nell'indirizzo (`?locale=`), altrimenti la prima lingua del visitatore offerta dal widget, come la sceglie la chat su un sito, con le domande suggerite di quella lingua o nessuna (testi della pagina in italiano o inglese, le altre in inglese). Se il visitatore sceglie un'altra lingua nel menu della chat, la pagina e le domande la seguono, e la pagina prende il colore della chat. Non mostra più domande fisse in inglese su come inserire l'assistente.
- **Nella console i titoli delle finestre dei widget restano brevi.** Modifica, Incorpora, Sospendi e la verifica prima della pubblicazione (anche quella mostrata dopo un salvataggio) dicono nel titolo che cosa fanno e riportano il nome del widget su una riga sotto. Un nome lungo non porta più il titolo su tre righe sul telefono.
- **Nessuna riga «Hai scelto di continuare con l'assistente» sopra la schermata iniziale.** Se il visitatore rispondeva No alla proposta di parlare con una persona prima di aver scritto qualcosa, la riga restava sopra la schermata iniziale. Ora la proposta si chiude e la schermata iniziale resta com'era; dopo una conversazione la riga compare come prima.
- **Impostazioni e Team stanno nello schermo del telefono.** L'elenco delle **chiavi API** ora appare come una lista di schede. L'indirizzo di reindirizzamento dell'accesso unico va a capo dentro la sua scheda.
