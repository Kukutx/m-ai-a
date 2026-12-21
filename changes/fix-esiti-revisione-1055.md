### Changed

- **A model connection's approval for confidential data holds for its provider and server.** A change of the provider, or of the server address to another origin (scheme, host, port), now drops `trustedPrivate` unless the same change sets it again; while the connection serves `private`, such a change without it is refused with `private_external`, as on create. Another path on the same server, or another model, keeps it.

### Fixes

- **The model editor forgets a typed API key when the provider or the server changes.** The key goes only to the provider and server it was typed for, and a hidden key field sends nothing; the model list asked for meanwhile is dropped. The approval for confidential data and **Private** are unticked too, and a line under the provider says so. The model list, which loads by itself, shows its problems under the key and no longer replaces the result of **Test the connection**.

## Per i clienti

### Correzioni

- **Collega un modello dimentica la chiave inserita quando cambi fornitore o indirizzo del server.** La chiave va solo al fornitore e al server per cui l'hai inserita. Anche «Autorizzato ai dati riservati» e **Privato** vengono tolti, e una riga sotto il fornitore lo dice: spuntali di nuovo se valgono anche per il nuovo servizio. L'elenco dei modelli, che si carica da solo, non copre più il risultato di **Prova la connessione**.
