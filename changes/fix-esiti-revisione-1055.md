### Changed

- **A model connection's approval for confidential data holds for its provider and server.** A change of the provider, or of the server address to another origin (scheme, host, port), now drops `trustedPrivate` unless the same change sets it again; while the connection serves `private`, such a change without it is refused with `private_external`, as on create. Another path on the same server, or another model, keeps it. The check that a `private` connection stays on an approved server now reads the row the change writes, under its lock, so two changes at once cannot pass it one by one.

### Fixes

- **The model editor forgets a typed API key when the provider or the server changes.** The key goes only to the provider and server it was typed for, and a hidden key field sends nothing; the model list asked for meanwhile is dropped. The approval for confidential data and **Private** are unticked too, and a line under the provider says so. The model list, which loads by itself, shows its problems under the key and no longer replaces the result of **Test the connection**.
- **A language added to the privacy acknowledgement with its text left empty no longer stops the widget from saving.** That language is left out of `texts`, so its visitors read the built-in text, as the hint says; a text without a language is still refused.
- **The Conversations CSV export writes its times with ordinary spaces again.** The no-break spaces that keep a time on one line are for the screen only, so programs that read the file split the date and the time as before 1.0.55.

## Per i clienti

### Correzioni

- **Collega un modello dimentica la chiave inserita quando cambi fornitore o indirizzo del server.** La chiave va solo al fornitore e al server per cui l'hai inserita. Anche «Autorizzato ai dati riservati» e **Privato** vengono tolti, e una riga sotto il fornitore lo dice: spuntali di nuovo se valgono anche per il nuovo servizio. L'elenco dei modelli, che si carica da solo, non copre più il risultato di **Prova la connessione**.
- **Una lingua aggiunta alla conferma dell'informativa sulla privacy, con il testo lasciato vuoto, non blocca più il salvataggio del widget.** Per quella lingua i visitatori leggono il testo predefinito.
- **Nell'esportazione CSV delle conversazioni gli orari hanno di nuovo gli spazi normali**, come prima della 1.0.55, così i programmi che leggono il file separano data e ora come prima.
