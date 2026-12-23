### Fixes

- **The chat is never stuck when the server does not answer.** Every request of the widget now ends by itself: after 70
  seconds without an answer the visitor reads a plain sentence, with «Try again» under a question. What is safe to send
  twice (a read, a session, a question, which carries its key) goes once more by itself after 30 seconds. After 15 seconds
  without words the visitor reads that it takes longer than usual. A stream that opens and stays silent ends too.
- **Stop works at once, also while the question is still on its way.** The next question can be asked right away. If the
  server takes the stopped question after all, its answer is stopped there too and never shows.
- **«Try again» after no answer asks the same question, not a second one.** If the server had it all along, its one answer
  is shown.
- **A message to a person that got no answer from the server is looked for before it is given back.** If the server has it,
  it stays sent; otherwise its text is back in the box. It is never sent again by itself.

## Per i clienti

### Correzioni

- **La chat non resta più bloccata quando il server non risponde.** Dopo 15 secondi senza parole chi scrive legge che
  l'attesa è più lunga del solito; se entro 70 secondi non arriva nulla, legge una frase chiara con «Riprova». La domanda
  resta visibile e non viene mai registrata due volte.
- **«Interrompi la risposta» funziona subito, anche mentre la domanda sta partendo.** Si può scrivere subito la domanda successiva, e
  la risposta a quella interrotta non compare più tardi.
