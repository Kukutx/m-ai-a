### Changed

- **A request for a person goes once more after 30 seconds without an answer**, beside the first one, unless it was
  cancelled or ended meanwhile. `POST /v1/conversations/{id}/handoff` keeps an open request as it is, with its place in the
  queue, so the team has one request; each sending counts towards the visitor's limit of requests.
- **A file whose bytes stop on the way is given up after 70 seconds**, instead of 5 minutes. The 5 minutes hold once all of
  it was sent, when it may wait for other visitors' files on the server.

### Fixes

- **What a person of the office writes is no longer missed while the chat opens its connection.** A reply written after the
  conversation was read and before its stream was open, or while the first stream failed, showed only after a reload. The
  chat now reads the messages once the stream is open, whenever it has no position in it to go on from, and tries again if
  that reading fails. This costs two short reads each time a stored conversation is opened on a page; a conversation begun on
  the page needs none, as its stream starts from its beginning.
- **Back on the page, or back online, the chat opens its connection at once**, also while it waits for an answer that will
  not come or for its next try. A person's reply could take up to a minute more.
- **A request for a person, or a contact left with the form, that the server answers after the 70 seconds is shown as taken**,
  and the sentence that it failed goes. A contact changed in the form meanwhile stays as typed.
- **After a reload, signing out stops the answer being written too.** The page asked for it as another visitor, and the server
  refused.
- **A question another tab asks while this one reads the conversation shows, above its answer.** The answer could show under
  the message before.
- **A conversation whose creation got no answer can be kept on the device.** «Try again» made a second one under the same
  visitor id, and keeping either was refused (`other_conversations`): the first one is looked for before.
- **A conversation opened from History while a new one is still being made stays.** On a slow server the new one took its
  place out of sight, and the next question went there, not into the conversation on screen. A request for a person made
  just before asks nobody, and the chat says so.
- **A request for a person cancelled while the server was slow to answer it stays cancelled.** The late answer said again that
  the team was asked, and the chat waited.
- **Two tabs open side by side show each other's questions.** The tab that asks tells the others of the same browser, which
  read the conversation once; hidden, they read it when shown, as before, and while an answer still sends its follow-up
  questions, right after. Each tab then sends the page's `message`, `tool` and `handoff` events.
- **«Still waiting for the answer…» also comes after a step that was under way at 15 seconds**, and a question asked while the
  conversation loads is told once to a screen reader, not twice.
- **«A person joined» shows once after a reload** when one tab heard it and another one read it.
- **What another tab asked before a person wrote shows without a reload**, once the person is done or the tab is shown again.
  The person's words came first, with their stream, and what stood before them was not looked for. Whoever reads further up
  is not moved, also when they scroll up while it is read: it shows the next time the end is in view.
- **A 404 of a proxy, while the server behind it restarts, is no longer taken as «this conversation is gone».** Only the API's
  own `not_found` is; any other 404 is waited out as a 502 is. The answer being written failed at once, a page opened in
  those seconds forgot its conversation, a question started a new one, a person's reply showed only after a reload, and the
  widget's button was hidden until the next page.
- **The chat's file is 10 KB smaller** (316 KB instead of 326): `?.` is sent as written, which every supported browser reads.

## Per i clienti

### Correzioni

- **Una conversazione riaperta dalla cronologia resta quella in uso.** Con un server lento la domanda successiva poteva finire in una
  conversazione nuova.
- **La risposta dell'ufficio non si perde più se arriva mentre la chat si sta collegando.** In rari casi compariva solo
  ricaricando la pagina.
- **Tornando sulla pagina, o quando torna la connessione, la chat si ricollega subito.** Prima la risposta di un operatore poteva
  arrivare fino a un minuto dopo.
- **Uscendo dal proprio account dopo aver ricaricato la pagina si ferma anche la risposta in corso.**
- **Una domanda fatta in un'altra scheda compare sempre, sopra la sua risposta, anche con due schede affiancate.**
- **Mentre il servizio si riavvia la chat aspetta e riprende.** Con alcuni sistemi davanti al server la conversazione sul dispositivo
  andava persa, o la risposta in corso risultava non riuscita.
- **La richiesta di un operatore presa in carico in ritardo non risulta più come non riuscita.** Se il server è lento la chat la
  conferma appena arriva la risposta; lo stesso vale per il contatto lasciato con il modulo.
