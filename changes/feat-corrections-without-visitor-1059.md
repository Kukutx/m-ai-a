### New

- **An answer corrected from a conversation is saved without the visitor's personal data.** The e-mail addresses, phone
  numbers, IBANs and VAT numbers that the visitor gave are masked in the verified answer, in its question and in the
  test case made with it, however they are written; tax codes and card numbers always are. The organization's own public
  contacts stay. Both consoles show what is hidden before saving, say what is never hidden (names, addresses, ID
  numbers), and what could not be checked: part of a very long conversation, pictures, the results of actions.
- **API**: `conversationId` on `PUT /v1/admin/sources/{id}/answers` and on each case of
  `POST /v1/admin/evals/{id}/cases`, and `POST /v1/admin/conversations/{id}/without-visitor-data`, which shows what saving
  masks. A correction that names only the reply (`origin.messageId`) is masked too.

### Changed

- **The audit log and its webhook record a masked change as it was saved**: verified answers, test cases, suggested
  questions. A person's reply to a visitor is recorded by its length, as a reply by e-mail is.
- **Insights offers «Correct this answer» on a rated reply under the rules of a conversation**: only where the assistant
  answered, and starting from the reply only when it cites the knowledge. The API says so with `answered` and `cited`.
- **`search_official_sources` can no longer be the name of an action**: it is one of the assistant's own tools.

### Fixes

- **A verified answer saved while a later step failed says what is left** (an assistant that does not read it yet, a test
  set it is not in); saving again finishes it, and the same test case is not added twice.

## Per i clienti

### Novità

- **Le risposte corrette da una conversazione vengono salvate senza i dati personali della persona.** E-mail, numeri di telefono, codici fiscali, IBAN, partite IVA e numeri di carta vengono oscurati, e la console lo mostra prima di salvare. I contatti pubblici dell'organizzazione restano. Nomi, indirizzi e numeri di documento vanno controllati a mano: la finestra lo ricorda.

### Modifiche

- **Registro delle attività: le risposte verificate e le domande di prova compaiono come sono state salvate**, con i dati oscurati. Di una risposta scritta da un operatore resta solo la lunghezza.
- **Analisi: «Correggi questa risposta» compare solo dove l'assistente ha dato una risposta.**

### Correzioni

- **Salvataggio di una risposta interrotto a metà: ora la console indica che cosa manca**, e basta salvare di nuovo per completare.
