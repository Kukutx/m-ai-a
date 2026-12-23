### Fixes

- **The chat is never stuck when the server does not answer.** Every request of the chat now ends by itself: each waits 70
  seconds for its answer to begin, then the visitor reads a plain sentence, with «Try again» under a question. A question may
  need three requests in a row (session, conversation, the question itself), so the sentence can come later than that. Once the
  server has the question, a stream that stays silent is opened again, and given up after 6 minutes, the longest an answer
  takes. After 15 seconds without words the visitor reads that the answer is still waited for.
- **What is safe to send twice goes once more after 30 seconds, beside the first request, which is not cut off.** This holds for
  a read, a session, a question (which carries its key) and a stop: the first answer counts, so a slow server is not asked from
  zero again. An answer that comes after the 70 seconds is still taken, for about 5 minutes in all: the question then goes on by
  itself, unless the visitor did something else meanwhile.
- **Stop works at once, also while the question is still on its way.** The next question can be asked right away. If the
  server takes the stopped question after all, its answer is stopped there too, as who asked it: when its request ends, when
  the network is back, when the conversation is opened again or when the next question is asked. Until the server can be told,
  the answer may still be written there, and shows if the page is loaded again. The chat names the question by the key it was
  sent with, `POST /v1/conversations/{id}/runs/cancel` with `{ idempotencyKey }` (new): a question the server never got is not
  asked by its stop.
- **A file has 5 minutes after its last byte**, as the server reads visitors' files one at a time and others may come first;
  it can be removed meanwhile.
- **A question asked while the conversation is loading shows at once and can be stopped.** Stopped, or when an answer turns out
  to be under way there already, its words go back into the box.
- **«Try again» after no answer asks the same question, not a second one.** If the server had it all along, its one answer
  is shown.
- **A message to a person that got no answer from the server is looked for before it is given back.** If the server has it,
  it stays sent; otherwise its text is back in the box, and the visitor reads that it may not have arrived. Two messages alike,
  or two files sent without words, are told apart. It is never sent again by itself.
- **What a person of the office writes arrives also after the connection went silent.** The widget opens the conversation's
  stream again after 45 seconds without a sign from the server (it gives one every 15), when the page is shown
  again after a silence, and when the browser is back online; what was written meanwhile comes too. On a network that
  hands over a stream only once it ends, the messages are read each time instead.
- **A second step that asks for approval keeps its card.** When it came before the server had answered the first approval, that
  answer took the new card away too, and nobody could approve or decline the step.
- **Signing out stops the answer the visitor was waiting for**, unless the page was loaded again since the question.

## Per i clienti

### Correzioni

- **La chat non resta più bloccata quando il server non risponde.** Dopo 15 secondi senza parole chi scrive legge che la risposta
  è ancora attesa; se il server non risponde, dopo poco più di un minuto (in rari casi alcuni minuti) legge una frase chiara con
  «Riprova». Con un file l'attesa può essere di qualche minuto. La domanda resta visibile e, riprovando, non viene registrata due volte.
- **«Interrompi la risposta» funziona subito, anche mentre la domanda sta partendo.** Si può scrivere subito la domanda successiva; la
  risposta a quella interrotta viene fermata anche sul server, appena è raggiungibile.
- **La domanda scritta mentre la conversazione si sta caricando si vede subito.** Prima spariva finché il caricamento non finiva.
- **La risposta dell'ufficio arriva anche se la connessione si è interrotta senza segnali.** La chat se ne accorge di solito entro 45
  secondi, o appena si torna sulla pagina, e mostra anche quello che è stato scritto nel frattempo.
- **La seconda richiesta di conferma non sparisce più.** Se arrivava subito dopo aver risposto alla prima, a volte scompariva e non si
  poteva più confermare né rifiutare.
