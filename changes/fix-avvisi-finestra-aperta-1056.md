### Changed

- **With the console in front, a new request is said on every page, not only as a number in the menu.** For a person whose notifications are on for this device, a short message at the bottom says «New request» and the channel's name, or «New message in a request» for one they handle, with a button that opens it; several within a few seconds make one, with their number («3 new requests»). In the Inbox the lists show it, as before. With notifications off nothing changes: the number in the menu, and the sound when on.
- **The texts about notifications say «this device», no longer «this computer»**, as they can be on for a phone too; the button says **Turn on notifications**.

### Fixes

- **A notification about a request already in the list reaches a person who has the console in front.** A request asked again after ten minutes, a contact left on an open one and the reminder to the administrators were left to the console's tab, which said only requests new to its list, so nobody said them. Now the tab says them, once, in the same words and with the sound when on, in the Inbox too, where the message stands clear of the reply box and its **Send**.
- **A device is no longer forgotten for faults that are not its own**: no answer at all (a server without a way out to the internet for ten minutes) or a push service's own error (5xx). They count up to three, enough for **My account** to say that notifications do not reach the device. Refusals of that very device (4xx) still end its notifications until its person opens the console there again, at the tenth failure in a row: an outage just before counts for three of them.
- **A message to one person sounds also within 20 seconds of one shown to another on the same device**, for the same request.

## Per i clienti

### Modifiche

- **Con la console aperta su un'altra pagina, una nuova richiesta si annuncia con un breve messaggio in basso**, con un pulsante che la apre, a chi ha attivato le notifiche su quel dispositivo. Se ne arrivano più insieme, il messaggio dice quante.
- **I testi sulle notifiche dicono «questo dispositivo»** invece di «questo computer», perché si possono attivare anche su un telefono; il pulsante si chiama ora **Attiva le notifiche**.

### Correzioni

- **Il promemoria di una richiesta che attende ancora, una richiesta ripetuta e un contatto lasciato si annunciano anche a chi ha la console davanti.**
- **Un'interruzione di rete del server non spegne più le notifiche sui dispositivi degli operatori.**
