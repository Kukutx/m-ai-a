### Before you upgrade

- **The audit log records that a reply was sent and its length, no longer its text.** The same for the note of a transfer, a verified answer written from a conversation or with a visitor's question, a test case copied from a visitor and a message played on a simulator connection; the `audit.recorded` webhook carries what the log records. Whoever reads those texts in the log, or receives them by that webhook, reads them in the conversation instead. Entries written before keep up to the first 500 characters of the text until they expire (`AUDIT_RETENTION_DAYS`, 400 days by default).

### Fixes

- **What was written in a conversation no longer outlives it in the audit log.** The log kept the first 500 characters of every operator's reply for 400 days, also after the conversation was deleted or the person's data erased. It keeps the length now.
- **A request moved to another group is no longer closed from a page read before the move.** Closing or handing back checks that the request is still as the page shows it, but a move of a request still waiting did not count as a change: a colleague's page opened before the move could close it, or close it with others ticked in the list, while the other group was told of it. It is refused now with `409 request_changed`, and the page reads the request again; so it is when the visitor themselves changes the group of a request that went there by itself. A request somebody had taken was already protected.
- **A request never stays with somebody who may no longer answer it.** When a person who was handling requests was disabled or removed, their role or their sites changed, or an API key that had taken a conversation over was revoked, the request stayed "in charge" with nobody behind it: it left the waiting list, the visitor read that a person was there, and the alerts of their next messages went to no one. Every server now looks for such requests at its start and every 30 seconds, whatever took the right away, and puts them back in their queue: the visitor reads that the request was passed on, and those who may answer it are alerted. Requests left like that by earlier versions come back the same way at the first start; those where nobody has written for 72 hours come back quietly, with no line to the visitor and no alert, in the waiting list since the time they were asked for. In the audit log: `conversations.release` by the system actor `inbox`. Requests of people who are away, out of their hours or not connected stay theirs.

## Per i clienti

### Prima di aggiornare

- **Il registro delle attività annota che una risposta è stata inviata e quanto era lunga, non più il testo.** Lo stesso vale per la nota di un trasferimento e per le correzioni scritte da una conversazione. Il testo si legge nella conversazione. Le voci già registrate ne conservano l'inizio finché non scadono (400 giorni, salvo diversa impostazione).

### Correzioni

- **Una richiesta trasferita non viene più chiusa da una pagina rimasta indietro.** Se un collega passava una richiesta in attesa a un altro ufficio, chi aveva la pagina già aperta poteva ancora segnarla come risolta. Ora la console risponde che la richiesta è cambiata, la lascia com'è e la mostra aggiornata; lo stesso se è il visitatore a cambiare ufficio.
- **Una richiesta non resta mai a chi non può più rispondere.** Se un amministratore disattivava o rimuoveva una persona, le cambiava il ruolo o le toglieva un sito, le richieste che aveva in carico restavano ferme: il visitatore leggeva che un operatore lo stava seguendo, ma i suoi messaggi non avvisavano nessuno. Ora tornano da sole in **In attesa** entro mezzo minuto, nella coda del loro ufficio: il visitatore legge che la richiesta è stata passata ad altri e chi può rispondere riceve l'avviso. Dopo l'aggiornamento tornano in **In attesa** anche le richieste rimaste così in passato; quelle in cui nessuno scrive da più di tre giorni tornano senza avvisi.
