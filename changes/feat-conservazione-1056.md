### Changed

- **Widgets created from the *Public services* template ask at the close whether to keep the conversation.** They keep it only in the open tab, as before, and now also set *Visitors can keep a conversation on their device* (7 days) and *Ask when the chat is closed*. Widgets that exist stay as they are, and the other templates ask nothing.
- **Keeping a conversation on the device works the same with and without the question at the close.** With `features.keep` on, each conversation has an anonymous id of its own. The server closes the id to the conversation before the browser writes it, and ends it after its days, or when the visitor stops keeping the conversation or deletes it. One conversation is kept at a time, and the notice says when it replaces another. A conversation already kept on a device stays until its day if its id has no other; otherwise it is no longer kept.
- **«Stop keeping» ends the kept copy on the server too.** The conversation goes on in the open tab under a new id (`nextAnonymousId` of `POST /v1/sessions/end`). A data access or erasure request that names the earlier id still finds the conversation.
- **A choice in one tab never takes the team's reply from another.** While a request for a person waits, or a person answers, the server does not end the conversation's id at once, whichever tab asked (`409` `request_waiting`), and a tab with the request open keeps the conversation. After *No*, *Delete conversation* or *Stop keeping* the id ends with the days set for keeping, or on the day the visitor was told if the conversation was kept.
- **History in the tab lists the last 6 conversations used in it**, where visitors can keep one: with the question at the close on, those before the last one left were missing.

### Fixes

- **Downloading the kept conversation from History works also while another conversation is on screen.**
- **Keeping a conversation in one tab no longer closes the one kept before in another tab.** It stays open there, kept no more.

## Per i clienti

### Modifiche

- **I nuovi widget creati dal modello «Servizi pubblici» chiedono alla chiusura se conservare la conversazione.** Se il cittadino sceglie «Sì», la ritrova sul proprio dispositivo per 7 giorni, anche dopo aver chiuso il browser; chiudendo la scheda, senza una scelta o dopo un «No», sul dispositivo non resta nulla della conversazione. «No» la cancella subito anche dalla scheda aperta, tranne quando il cittadino ha lasciato una richiesta al team: allora non cancella nulla, e la conversazione resta nella scheda, dove arriva la risposta e dove può leggerla anche chi usa il computer dopo di lui, finché la scheda non viene chiusa. I widget già creati restano come sono: per averlo, attivate le due opzioni in *Privacy e funzioni*.
- **La conservazione sul dispositivo funziona allo stesso modo con e senza la domanda alla chiusura.** Se ne conserva una alla volta, e ciò che resta sul dispositivo apre solo quella. «Non conservare più» vale anche sul server: nella scheda aperta la conversazione continua, dal dispositivo non si riapre.
