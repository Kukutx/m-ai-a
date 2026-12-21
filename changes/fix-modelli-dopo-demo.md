### Added

- **A change to a model connection can say which destination it was made for.** `PATCH /v1/admin/model-connections/{id}` takes `expectedProvider` and `expectedBaseUrl`, as read. The change is saved only while the connection still calls them. The check runs under the lock the save takes. Otherwise the answer is a 409 with `reason: "destination_changed"` and the current provider and address, and nothing is saved. Sent with a new `apiKey`, they keep the key off a server that another save moved the connection to meanwhile. A change without them saves as before. The console sends them with every save. If someone else moved the model while its dialog was open, the console says so and saves nothing.
- **A key saved for a server that may go without one can be removed on purpose.** Under the key field of the model editor, **Remove the saved key** (for providers that do not require a key) empties the field and turns it off; saving removes the key, and until then **Test the connection** and the model list go without it. Unticked, the saved key is kept.

### Changed

- **A model connection's approval for confidential data also holds for the key it was given with.** Another key can be another account, with other terms. A `PATCH` that sends `apiKey` (a new key, or `null` to remove it) now drops `trustedPrivate` unless the same change sets it again. While the connection serves `private` outside your network, such a change without it is refused with `private_external`, as a change of provider or origin is. In the model editor, another key or **Remove the saved key** unticks **Approved for confidential data**, and **Private** where it needs the approval, with a line under the key that says so. Left by pressing **Save**, the key's field gets that line before anything is saved, and a second **Save** saves. A new connection's approval is given with its key and is not affected.

### Fixes

- **The model editor decides where the calls go itself, not from what the page shows.** It keeps the destination as its own state: Anthropic's own API, or the address in its field. The address field is shown exactly when that state says so. An address field shown or filled by other means (a script, an extension) changes nothing. If the address the calls would go to cannot be seen (hidden by a style, for example), **Test the connection** and saving say so and send nothing, and the model list is not asked for.
- **A model list that answers late no longer fills a field you emptied.** In the model editor, the name or a price you emptied stayed empty only until the server's model list answered, which then filled it back with the model's, and the connection could be saved with it. Now it stays empty until you change the model yourself.

## Per i clienti

### Modifiche

- **L'autorizzazione ai dati riservati di un modello vale anche per la chiave con cui è stata data.** Se inserisci un'altra chiave o rimuovi quella salvata, «Autorizzato ai dati riservati» (e **Privato**, dove ne ha bisogno) non è più spuntato: una riga sotto la chiave lo dice, e lo spunti di nuovo se vale anche con la nuova chiave.

### Correzioni

- **Se qualcuno cambia il fornitore o l'indirizzo del server di un modello mentre la sua finestra è aperta, il salvataggio non va a buon fine.** La finestra lo segnala, così una chiave inserita per il server precedente non finisce su quello nuovo. Chiudi la finestra e apri di nuovo il modello.
- **La finestra del modello decide da sé dove vanno le chiamate, non in base a ciò che mostra la pagina.** Se l'indirizzo del server non è visibile, **Prova la connessione** e il salvataggio lo segnalano e non inviano nulla.
- **Una chiave salvata per un server che può farne a meno si può rimuovere apposta.** Sotto il campo della chiave, **Rimuovi la chiave salvata** (per i fornitori che non richiedono una chiave) la toglie al salvataggio; fino ad allora **Prova la connessione** e l'elenco dei modelli ne fanno a meno.
- **L'elenco dei modelli che arriva in ritardo non riempie più un campo che hai svuotato.** Nella finestra del modello, il nome o un prezzo svuotati restano vuoti finché non cambi tu il modello.
