### Changed

- **A slow push service no longer holds back the other operators' notifications.** The browsers' push services are sent to side by side, one that answers nothing gets no more of that notification, and a notification takes 20 seconds at most in all; the log counts the computers left out.
- **A click on a notification brings the open console tab to the front, on the request.** With several tabs open it takes the one of the person the notification is for, the one in front first; a new tab opens only when there is none.

### Fixes

- **A new `SECRET_KEY` no longer ends operators' notifications.** `rotateSecrets` re-encrypts the key pair and the registered computers together, all of them or none. A server that cannot read them (a rotation half done, the former key missing from `SECRET_KEY_PREVIOUS`) keeps them instead of deleting them, says so once in the log, and reaches the computers again once it has the former key.
- **A notification's job can run again without telling anyone twice.** It notes the computers it is about to tell (their ids only), so another attempt after a failure tells only the others.
- **An inbox event that shows late in the database is sent once on a stream.** It could come twice in a row on the same stream; the console already dropped the second one.
- **«Sign in again» stays closed after Esc** until the person does something in the page, instead of coming back with each refresh. After signing in again the live updates of the Inbox go on by themselves, without a reload, and the computer keeps its notifications.
- **A mistyped code while adding an authenticator app says so at the field.** The console took it for the end of the session and asked to sign in again.
- **Registering a computer while its sign-in ends in another tab** answers 401 instead of 500.

## Per i clienti

### Modifiche

- **Le notifiche agli operatori arrivano senza aspettarsi a vicenda.** Se il servizio di notifiche di un browser è lento o non risponde, gli altri computer ricevono comunque subito l'avviso.
- **Un clic sulla notifica porta in primo piano la console già aperta**, direttamente sulla richiesta. Una nuova scheda si apre solo se non ce n'è già una.

### Correzioni

- **La finestra «Accedi di nuovo» non ricompare da sola** dopo averla chiusa con Esc. Dopo un nuovo accesso le richieste tornano ad aggiornarsi senza ricaricare la pagina.
- **Un codice sbagliato mentre si aggiunge un'app di autenticazione** viene segnalato accanto al campo e non fa più uscire dalla console.
- **Le notifiche attivate su un computer restano attive** anche quando il server cambia la propria chiave di cifratura.
