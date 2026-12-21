### Fixes

- **A verified answer saved for a reply or a gap never replaces another answer unseen.** «Correct this answer» and «Write the answer» open on the verified answer the question already has, in its source and with its text, instead of the assistant's reply. A visitor's message of several lines is one question, on one line, so two questions that start with the same greeting are answered apart. An answer found only when saving (saved meanwhile by someone else, or matched by a question rewritten in the dialog) is replaced only after a question that shows its text.
- **A save that could not be marked as written for its reply or gap keeps the dialog open** with the reason; Save sends the same answer again, which marks it, and a test case is added once.
- **API:** the verified answer's `PUT` answers `200` with `origin: { linked: true }`, without `corrected`, when the answer and its link are stored but checking the reply afterwards fails, instead of `500`.

## Per i clienti

### Correzioni

- **Una risposta verificata scritta per una risposta dell'assistente o per una lacuna non sostituisce mai un'altra risposta senza mostrarla.** «Correggi questa risposta» e «Scrivi la risposta» si aprono sulla risposta verificata che la domanda ha già, con il suo testo, invece della risposta dell'assistente. Un messaggio del visitatore su più righe è una sola domanda, quindi due domande che iniziano con lo stesso saluto restano distinte.
- **Se il salvataggio non può essere segnato sulla risposta o sulla lacuna, la finestra resta aperta** con il motivo, e «Salva» lo segna.
