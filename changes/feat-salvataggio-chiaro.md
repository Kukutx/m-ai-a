### Before you upgrade

- **Migration 090 adds one table, `answer_links`**, for the marks below. It is additive: an older version ignores it, and going back loses only the marks. It waits at most 5 seconds for its locks.

### New

- **Every save in the console says what it did, where the person looks.** A short «Saved.» at the bottom of the screen and «Saved at 15:32» beside the Save button; before a change the button says «No changes» (a click saves nothing), after one «Unsaved changes»; a save the server refuses keeps everything typed and says why; what is typed in a page while its save runs stays «Unsaved changes», and a dialog, which closes once saved, takes no changes until its save has answered. Saves that only screen readers heard (your name in the inbox, operator hours, the greeting, a person's sites and role, keys, sign-in methods, quick replies) now show it too.
- **A knowledge gap answered says so.** «Write the answer» in Insights saves a verified answer linked to the gap: once every assistant it was asked in reads that answer, the gap moves to «Answered», with the date and «See the answer», also after the page is read again and on other computers; an answer saved where one of them does not look says so, and the gap stays open. Asked again without an answer, it is open again.
- **A corrected reply says so in Conversations.** Under a reply corrected with «Correct this answer»: «Corrected on … · See the answer». Replies corrected before this version are marked when exactly one verified answer has the same question and the conversation's assistant reads it; when more than one could match, none is marked. Saving a verified answer says that it is used from the next question; a save that could not be marked as written for its reply or gap keeps the dialog open with the reason, and Save marks it.
- **API:** a verified answer's `PUT` takes `origin` (the reply or gap it is written for) and answers whether it was linked and the reply now counts as corrected (left out when that check fails after the save); `/insights` gaps carry `gapKey`, `assistantIds` and `answer`, rated-down answers `assistantId` and `corrected`, and `knowledgeGapsOpen` counts the open gaps also beyond those listed; a transcript carries `corrections` ([api.md](docs/api.md)).

### Changed

- **Save stays in reach.** A long settings form keeps its Save bar at the bottom of the window; every dialog keeps its buttons at the bottom of the dialog, on a 1366×768 laptop and on a phone with large text alike, and a field reached with Tab is never left under them. Quick setup gains «Cancel».
- **Leaving a page with unsaved changes asks «Save your changes before leaving?»** in the page, with «Leave without saving», «Keep editing» and «Save» (Save first). «Save» is offered only where the form's button saves: leaving a reply or an invitation being written asks «Leave without saving your changes?» with «Keep editing», as «Save» would send it. Leaving while a save, a «Create» or an «Add» runs waits for it (a reply being sent is not waited for): after a moment «Still saving…» says so, the next page opens by itself once it is saved, and «Leave without saving» leaves at once. Closing the browser tab still gets the browser's own question.
- **Phones:** Team and Knowledge rows show the name, the state and the actions, the rest after «Details», with buttons of 44 px; quality tests, the activity log, the overview tables, actions, MCP servers, models, webhooks and documents are a list of cards; Conversations shows each one as a compact item (title, who wrote it, then the channel, the messages and the time on one line), opened with a tap anywhere on it.
- **Team on a computer:** one action per person, the others behind «⋯».
- **Settings:** «Theme» and «Sign-in page» are two cards; the preview of the console's look shows a sample «Send» button instead of a second «Save».
- **The assistant editor in a short window** (a laptop at 200 % zoom, a phone sideways): the categories scroll away with the form and the footer keeps to one row.

### Fixes

- **Phone tables no longer cover their values with the action buttons**, and long addresses and labels wrap inside their card.
- **A verified answer saved for a reply or a gap never replaces another answer unseen.** «Correct this answer» and «Write the answer» open on the verified answer the question already has, in its source and with its text, instead of the assistant's reply. A visitor's message of several lines is one question, on one line, so two questions that start with the same greeting are answered apart. An answer found only when saving (saved meanwhile by someone else, or matched by a question rewritten in the dialog) is replaced only after a question that shows its text.

## Per i clienti

### Novità

- **Ogni salvataggio nella console dice cosa ha fatto, dove la persona guarda.** Un breve «Salvato.» in basso e «Salvato alle 15:32» accanto al pulsante Salva; prima di una modifica il pulsante dice «Nessuna modifica», dopo «Modifiche non salvate»; se il salvataggio non riesce, quanto scritto resta e il motivo è indicato; quanto si scrive in una pagina mentre salva resta tra le modifiche da salvare, e una finestra di dialogo, che si chiude a salvataggio avvenuto, non accetta modifiche finché il salvataggio non ha risposto. Anche i salvataggi che prima erano annunciati solo ai lettori di schermo (nome nella casella delle richieste, orari, saluto, siti e ruolo di una persona, chiavi, metodi di accesso, risposte rapide) ora si vedono.
- **Una lacuna con la risposta scritta lo dice.** «Scrivi la risposta» in Analisi salva una risposta verificata collegata alla lacuna, che passa in «Risolte» con la data e «Vedi la risposta» quando ogni assistente in cui è stata chiesta usa quella risposta, anche ricaricando la pagina o da un altro computer; se uno di loro non la usa, la console lo dice e la lacuna resta aperta. Se la domanda torna senza risposta, la lacuna si riapre.
- **Una risposta corretta lo dice in Conversazioni:** «Corretta il … · Vedi la risposta». Le correzioni fatte prima di questa versione sono segnate solo quando una sola risposta verificata ha la stessa domanda; nel dubbio non viene segnato nulla. Il salvataggio di una risposta verificata dice che vale dalla domanda successiva; se non può essere segnato sulla risposta o sulla lacuna, la finestra resta aperta con il motivo e «Salva» lo segna.

### Modifiche

- **Il pulsante Salva resta a portata di mano:** nelle impostazioni lunghe la barra di salvataggio resta in fondo allo schermo, nelle finestre di dialogo i pulsanti restano in fondo alla finestra, anche su un portatile 1366×768 e su un telefono con caratteri grandi; un campo raggiunto con Tab non resta mai coperto.
- **Uscendo da una pagina con modifiche non salvate** la console chiede «Salvare le modifiche prima di uscire?» con «Esci senza salvare», «Continua a modificare» e «Salva»; per una risposta o un invito in scrittura, che «Salva» invierebbe, solo le prime due. Uscendo mentre un salvataggio, una creazione o un'aggiunta è in corso, la console lo attende: dopo un momento «Salvataggio in corso…» lo dice, la pagina successiva si apre da sola a salvataggio avvenuto ed «Esci senza salvare» esce subito.
- **Sul telefono** le righe di Utenti e Base di conoscenza mostrano nome, stato e azioni, il resto dopo «Dettagli»; le altre tabelle diventano schede; Conversazioni mostra ogni conversazione in forma compatta e si apre toccandola.
- **Impostazioni:** «Tema» e «Pagina di accesso» sono due schede distinte; l'anteprima dell'aspetto non mostra più un secondo «Salva».

### Correzioni

- **Sul telefono i pulsanti delle tabelle non coprono più i valori**, e indirizzi ed etichette lunghi vanno a capo dentro la scheda.
- **Una risposta verificata scritta per una risposta dell'assistente o per una lacuna non sostituisce mai un'altra risposta senza mostrarla.** «Correggi questa risposta» e «Scrivi la risposta» si aprono sulla risposta verificata che la domanda ha già, con il suo testo, invece della risposta dell'assistente. Un messaggio del visitatore su più righe è una sola domanda, quindi due domande che iniziano con lo stesso saluto restano distinte.
