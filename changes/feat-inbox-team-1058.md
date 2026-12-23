### Fixes

- **A request never stays with somebody who may no longer answer it.** When a person who was handling requests was disabled or removed, their role or their sites changed, or an API key that had taken a conversation over was revoked, the request stayed "in charge" with nobody behind it: it left the waiting list, the visitor read that a person was there, and the alerts of their next messages went to no one. Every server now looks for such requests at its start and every 30 seconds, whatever took the right away, and puts them back in their queue: the visitor reads that the request was passed on, and those who may answer it are alerted. Requests left like that by earlier versions come back the same way at the first start; those where nobody has written for 72 hours come back quietly, with no line to the visitor and no alert, in the waiting list since the time they were asked for. In the audit log: `conversations.release` by the system actor `inbox`. Requests of people who are away, out of their hours or not connected stay theirs.

## Per i clienti

### Correzioni

- **Una richiesta non resta mai a chi non può più rispondere.** Se un amministratore disattivava o rimuoveva una persona, le cambiava il ruolo o le toglieva un sito, le richieste che aveva in carico restavano ferme: il visitatore leggeva che un operatore lo stava seguendo, ma i suoi messaggi non avvisavano nessuno. Ora tornano da sole in **In attesa** entro mezzo minuto, nella coda del loro ufficio: il visitatore legge che la richiesta è stata passata ad altri e chi può rispondere riceve l'avviso. Dopo l'aggiornamento tornano in **In attesa** anche le richieste rimaste così in passato; quelle in cui nessuno scrive da più di tre giorni tornano senza avvisi.
