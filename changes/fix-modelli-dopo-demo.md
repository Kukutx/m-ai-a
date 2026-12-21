### Added

- **A change to a model connection can say which destination it was made for.** `PATCH /v1/admin/model-connections/{id}` takes `expectedProvider` and `expectedBaseUrl`, as read. The change is saved only while the connection still calls them. The check runs under the lock the save takes. Otherwise the answer is a 409 with `reason: "destination_changed"` and the current provider and address, and nothing is saved. Sent with a new `apiKey`, they keep the key off a server that another save moved the connection to meanwhile. A change without them saves as before. The console sends them with every save. If someone else moved the model while its dialog was open, the console says so and saves nothing.

## Per i clienti

### Correzioni

- **Se qualcuno cambia il fornitore o l'indirizzo del server di un modello mentre la sua finestra è aperta, il salvataggio non va a buon fine.** La finestra lo segnala, così una chiave inserita per il server precedente non finisce su quello nuovo. Chiudi la finestra e apri di nuovo il modello.
