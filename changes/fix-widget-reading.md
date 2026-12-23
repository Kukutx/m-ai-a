### Changed

- **A message from the team no longer moves who is reading further up, or a long answer from its start.** The place stays, and
  the round button to the newest content says how many came («1 new message») and goes to the first of them. At the end of the
  conversation a new message comes into view as before, and the visitor's own message always goes to the end. An answer that
  goes on by itself after a slow server moves nobody either.
- **A long conversation can be read from its beginning.** After a reload the chat had the last 50 messages only; the earlier
  ones now come as the visitor scrolls up, and what is in view stays where it is. While the server cannot give them, they are
  asked for again after a pause of at least 5 seconds.
- **What another tab asked shows when this one is shown again, or its chat is opened.** It comes at the end and moves nothing.
  What a person of the office wrote there meanwhile stands before it, as it was written, and a question whose answer has not
  begun shows its answer as soon as it does.
- **An answer whose connection was lost while the page was hidden shows when the page is shown again**, in place of the
  error, if the server has it.

### Fixes

- **The first suggested question can be reached on small touch screens with the institutional look.** On windows up to 600px
  high its start was cut off at the left, out of reach.
- **The chat stays inside the window on a site that uses CSS `zoom`.** The header or the message box went off the screen
  already at 1.1. The page may also change its zoom with the chat open. Browsers without `currentCSSZoom` stay as they were.
- **«New conversation» no longer loses the one a person will answer in.** While a person is asked for or answers, the start
  screen leads back to it («Continue the previous conversation»), also with History off, until the visitor uses another
  conversation; also once the request is closed, as the reply is there. Delete conversation, and No to keeping it, leave no
  way back, as before.
- **Words selected in an answer still being written stay selected**, while it grows and once it is complete.

## Per i clienti

### Novità

- **Chi sta rileggendo non viene più spostato quando scrive un operatore.** La posizione resta ferma e un pulsante, per esempio
  «1 nuovo messaggio», porta a quello che è arrivato.
- **Una conversazione lunga si può rileggere dall'inizio.** Scorrendo verso l'alto arrivano anche i messaggi più vecchi, senza spostare
  quello che si sta leggendo.
- **Le domande fatte in un'altra scheda compaiono quando si torna su questa o si riapre la chat.**
- **Una risposta persa mentre la pagina era nascosta compare quando si torna sulla pagina**, al posto dell'errore.

### Correzioni

- **Sui telefoni con lo schermo basso la prima domanda suggerita si legge per intero.** Con l'aspetto istituzionale l'inizio restava
  tagliato a sinistra.
- **La chat resta tutta visibile nei siti che ingrandiscono la pagina con lo zoom CSS.**
- **Chi apre una nuova conversazione mentre aspetta un operatore ritrova quella di prima.** La schermata iniziale mostra «Continua la
  conversazione precedente», anche quando la cronologia è disattivata.
- **Il testo selezionato in una risposta che si sta ancora scrivendo resta selezionato.**
