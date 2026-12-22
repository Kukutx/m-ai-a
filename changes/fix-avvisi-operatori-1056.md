### Changed

- **A slow push service no longer holds back the other operators' notifications.** The browsers' push services are sent to side by side, and one that is slow or answers nothing makes neither the other computers nor the next notifications wait. A computer it takes nothing for now (429, or 503 with `Retry-After`) is left alone until then and sent to once more, and is never forgotten for it; an outage counts one failure a minute at most towards the ten after which a computer is forgotten. A notification not sent within 20 seconds is dropped; the log counts the computers left out.
- **A click on a notification brings the open console tab to the front, on the request.** With several tabs open it takes the one of the person the notification is for, the one in front first; a new tab opens only when there is none.

### Fixes

- **A new `SECRET_KEY` no longer ends operators' notifications.** `rotateSecrets` re-encrypts the key pair and the registered computers together, all of them or none. A server that cannot read them (a rotation half done, the former key missing from `SECRET_KEY_PREVIOUS`) keeps them instead of deleting them, says so once in the log, and reaches the computers again once it has the former key.
- **A server that cannot read the key pair in use says so.** An instance still on the former `SECRET_KEY` after a rotation ended each notification as sent to nobody, without a line in the log; now it logs what to set and the job fails.
- **A computer whose keys no notification can be encrypted with is refused** (400 `push_keys`) instead of being registered, and one registered before costs nobody else a notification.
- **An inbox event that shows late in the database is sent once on a stream.** It could come twice in a row on the same stream; the console already dropped the second one.
- **«Sign in again» stays closed after Esc** until the person sends, saves or opens something, whatever they type or click meanwhile, instead of coming back with each refresh; it does not open in the middle of what they are writing but at their first pause, on any page, and nothing of it ends up in the password field. An export, or a file a visitor sent, asks too instead of failing. After signing in again the console goes on to the page they were opening, a notification's request included, the live updates of the Inbox go on by themselves, without a reload, and the computer keeps its notifications.
- **A click on a notification of the request already open** no longer asks whether to leave without saving the reply being written: it only brings the tab forward.
- **A mistyped code while adding an authenticator app says so at the field.** The console took it for the end of the session and asked to sign in again.
- **Registering a computer while its sign-in ends in another tab** answers 401 instead of 500.

## Per i clienti

### Modifiche

- **Le notifiche agli operatori arrivano senza aspettarsi a vicenda.** Se il servizio di notifiche di un browser è lento o non risponde, gli altri computer ricevono comunque subito l'avviso.
- **Un clic sulla notifica porta in primo piano la console già aperta**, direttamente sulla richiesta. Una nuova scheda si apre solo se non ce n'è già una.

### Correzioni

- **La finestra «Accedi di nuovo» non ricompare da sola** dopo averla chiusa con Esc: torna solo quando invii, salvi, esporti o apri qualcosa. Non interrompe ciò che stai scrivendo: compare alla prima pausa. Dopo un nuovo accesso la console apre la pagina che avevi scelto e le richieste tornano ad aggiornarsi senza ricaricare la pagina.
- **Il clic sulla notifica della richiesta già aperta** non chiede più se uscire senza salvare la risposta che stai scrivendo: porta solo la scheda in primo piano.
- **Un codice sbagliato mentre si aggiunge un'app di autenticazione** viene segnalato accanto al campo e non fa più uscire dalla console.
- **Le notifiche attivate su un computer restano attive** anche quando il server cambia la propria chiave di cifratura.
