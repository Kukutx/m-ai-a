### Added

- **A change to a model connection can say which destination it was made for.** `PATCH /v1/admin/model-connections/{id}` takes `expectedProvider` and `expectedBaseUrl`, as read. The change is saved only while the connection still calls them. The check runs under the lock the save takes. Otherwise the answer is a 409 with `reason: "destination_changed"` and the current provider and address, and nothing is saved. Sent with a new `apiKey`, they keep the key off a server that another save moved the connection to meanwhile. A change without them saves as before. The console sends them with every save. If someone else moved the model while its dialog was open, the console says so and saves nothing.

### Fixes

- **The model editor decides where the calls go itself, not from what the page shows.** It keeps the destination as its own state: Anthropic's own API, or the address in its field. The address field is shown exactly when that state says so. An address field shown or filled by other means (a script, an extension) changes nothing. If the address the calls would go to cannot be seen (hidden by a style, for example), **Test the connection** and saving say so and send nothing, and the model list is not asked for.

- **A key saved for a server that may go without one can be removed on purpose.** Under the key field of the model editor, **Remove the saved key** (for providers that do not require a key) empties the field and turns it off; saving removes the key, and until then **Test the connection** and the model list go without it. Unticked, the saved key is kept.

## Per i clienti

### Correzioni

- **Se qualcuno cambia il fornitore o l'indirizzo del server di un modello mentre la sua finestra è aperta, il salvataggio non va a buon fine.** La finestra lo segnala, così una chiave inserita per il server precedente non finisce su quello nuovo. Chiudi la finestra e apri di nuovo il modello.
- **La finestra del modello decide da sé dove vanno le chiamate, non in base a ciò che mostra la pagina.** Se l'indirizzo del server non è visibile, **Prova la connessione** e il salvataggio lo segnalano e non inviano nulla.
- **Una chiave salvata per un server che può farne a meno si può rimuovere apposta.** Sotto il campo della chiave, **Rimuovi la chiave salvata** (per i fornitori che non richiedono una chiave) la toglie al salvataggio; fino ad allora **Prova la connessione** e l'elenco dei modelli ne fanno a meno.
