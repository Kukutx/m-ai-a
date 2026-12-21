### Changed

- **Examples in the configuration pages read as examples.**
  - Every placeholder that shows an example starts with «e.g.» («es.», «例如»). This covers Knowledge, Actions, MCP servers, Webhooks, Quality tests, Channels, the assistant and widget editors, Quick setup, Settings, Team, the console's name and sign-in page, and Vendor details.
  - The examples are ones any organization would use.
  - A placeholder that shows what an empty field means is no longer read as an example.
  - A document's text no longer has a placeholder: its format («Markdown or plain text») is the field's hint.
- **Quick setup starts with nothing chosen and has Cancel.**
  - The person picks what the assistant will help with.
  - After **Create**, the focus stays on what the dialog now says.
  - **Fine-tune the assistant** opens the assistant just made, not the list behind the dialog.
  - A suggested name that another assistant already has gets a number, as «Customer support (2)».
  - A suggested name left as it is is made free by the server as it creates the assistant: when another setup took it meanwhile, or the list of names could not be read, the assistant gets the next free number, and the dialog shows the name it got. A name typed is kept as typed.
  - Without a website, the widget gets the assistant's name as it was created, number included.
- **New assistant: a template's name left as it is gets a number when another assistant has it**, as in Quick setup. A name typed is kept as typed.
- **A new action starts without arguments.** **Parameters** is empty and shows an example. Left empty, the action takes no arguments: one the model makes up is refused before the call. A schema that accepts any argument, made through the API, shows as it is and is saved unchanged.
- **Trying an action checks its arguments as a run does.** Arguments that do not match the action's parameters are refused before anything is sent, with `code: "invalid_arguments"` in `POST /v1/admin/actions/{id}/test`. The dialog lists each argument at fault, such as a required one left out or a name the action has no parameter for; the API names them in `details`.
- **API: `nameIsSuggestion` when creating an assistant.** The name sent is a suggestion: when another assistant has it, the first free «name (2)», «name (3)»… is taken in the same transaction as the insert, so two requests at once never get the same one. A long name is shortened before the number without splitting a character such as an emoji. Without the flag, the name is kept as sent.
- **Quality tests: the example under Import questions is in the console's language.** The field names and «answer» stay as the import reads them.
- **The readiness check sends the person to the field.**
  - The privacy notice item names the widget editor's category, **Texts for visitors**.
  - **Open Widgets** opens that category, with the privacy notice's field in view and focused.
  - After an assistant is saved, the dialog says which widget uses the assistant and why it shows.
  - **Confirm as intended…** asks a short question about what is confirmed, such as «Confirm your notice about AI?». Before, the title was the check's own title, which says the opposite. The dialog has **Cancel**.
- **Widgets: the list shows each widget by its name.** The technical id and its **Copy** button are gone from the list; the id stays in **Embed**, where it is used.
- **Widgets: Allowed websites says what it does.**
  - The field is no longer marked optional, since an empty list shows the chat on no site.
  - Its hint says that the chat shows only on these sites.
  - A line under it says when this console's address is the only one: the chat then shows on the sample page, not on the website.
- **Assistants: the disclaimer and the refusal message are read whole.** They are text areas of two lines that grow with their text, in the main texts and in each language's, where a new assistant's default sentence was cut in a one-line field.
- **Plainer words for office staff in configuration and on Overview.**
  - In Italian, the daily usage limit, the backup model, the time before an answer and the question field's empty text get plain names.
  - Ratings read «positive · negative» instead of emoji.
  - A document's link is labelled **Page address**.
- **Wide screens:** from 1600 px, a list's footnote line spans its card, while its text keeps the reading width.

### Fixes

- **Add knowledge: a value left in another type's field no longer blocks the save.** This holds for an address, a page limit, and the page size of another kind of pagination. The fields of a type not chosen are switched off and not sent, and their values come back with their type.
- **Add knowledge: a feed of suggested questions is saved without a description typed for another type.** Going through a feed and back no longer changes a website's **Max pages** and **Keep in sync**.
- **Editing a feed of suggested questions no longer sends a description,** which its editor does not show: one it holds stays as it is.
- **Italian: «proprietario» and «amministratore» are written in lower case in sentences**, as in the rest of the console.

## Per i clienti

### Modifiche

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

### Correzioni

- **Aggiungi una fonte:** un valore lasciato nel campo di un altro tipo non impedisce più il salvataggio. Vale per un indirizzo, per il numero massimo di pagine e per gli elementi per pagina di un'altra paginazione.
- **Aggiungi una fonte:** un elenco di domande suggerite non salva più una descrizione scritta per un altro tipo. Passare a un elenco e tornare indietro non cambia più **Numero massimo di pagine** e **Aggiornamento automatico** di un sito.
- **Modifica di un elenco di domande suggerite:** il salvataggio non invia più una descrizione, che la finestra non mostra; quella già salvata resta com'è.
