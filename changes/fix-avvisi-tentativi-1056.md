### Changed

- **A reminder about a request that came more than an hour ago says «Request still waiting»** instead of «New request», such as one that came on a Friday evening and is due on Monday morning.
- **The inbox's stream names the message**: a `changed` event of kind `message` has its `messageId`.

### Fixes

- **A notification to the operators, or a reminder to the administrators, is tried again after a failure** instead of being lost: 30 seconds after it failed and a minute after that, for the computers not told yet. It works through a restart of the database too: the server keeps trying to save that the attempt failed until the database answers, where before the job stayed as if it were running for 15 minutes. A notification older than five minutes is given up.
- **A notification's job can run again without telling anyone twice.** It notes the computers it is about to tell (their ids only), so another attempt after a failure tells only the others.
- **A computer sounds once for the same request or message, however late its push comes.** The browser remembers for an hour which ones it has said, in a console tab or by a push; before, a push more than 20 seconds after the tab's own notification sounded again.
- **A computer whose push service refused the notification for now (429, 503) is sent to once more**, half a minute later or when the service says. One that gave no answer is not: it may have been told.
- **A server that cannot read the key pair in use leaves the notification to another one**, without using up its attempts.
- **A reminder no longer goes out more than an hour of the group's opening time late**, such as after a server was stopped for a day.
- **A notification given up is one line in the log, with the reason**, and a failed job's line says which attempt it was, of how many (`attempt`, `of`).

## Per i clienti

### Modifiche

- **Il promemoria agli amministratori per una richiesta arrivata da più di un'ora dice «Richiesta ancora in attesa»** invece di «Nuova richiesta», per esempio il lunedì mattina per una richiesta del venerdì sera.

### Correzioni

- **Un avviso agli operatori non riuscito per un errore momentaneo del server viene ritentato**, invece di andare perso.
- **Un computer suona una volta sola per la stessa richiesta o lo stesso messaggio**, anche quando l'avviso arriva in ritardo.
