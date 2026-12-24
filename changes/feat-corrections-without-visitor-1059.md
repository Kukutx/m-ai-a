### Before you upgrade

- **An API client that saves corrections with `origin.messageId`** gets them back with the visitor's personal data masked, if
  its key can read conversations, and at most 20 a minute per key, then `429`. An import of test cases with
  `conversationId` counts one check per conversation, and one more for every 20 details in its cases.

### New

- **An answer corrected from a conversation is saved without the visitor's personal data.** The e-mail addresses, phone
  numbers, IBANs and VAT numbers that the visitor gave are masked in the verified answer, in its question and in the
  test case made with it, also with other spaces or dashes, with or without +39; tax codes and card numbers always are. The organization's own public
  contacts stay, and so do opening hours and laws. Both consoles show what is hidden before saving, say what is never hidden (names, addresses, ID
  numbers), and what could not be checked: part of a very long conversation, pictures, the results of actions.
- **API**: `conversationId` on `PUT /v1/admin/sources/{id}/answers` and on each case of
  `POST /v1/admin/evals/{id}/cases`, and `POST /v1/admin/conversations/{id}/without-visitor-data`, which shows what saving
  masks. A correction that names only the reply (`origin.messageId`) is masked too.

### Changed

- **The audit log and its webhook record a masked change as it was saved**: verified answers, test cases, suggested
  questions. An import of verified answers is recorded by its source and number of rows, and a person's reply to a visitor
  by its length, as a reply by e-mail is.
- **Insights offers «Correct this answer» on a rated reply under the rules of a conversation**: only where the assistant
  answered, and starting from the reply only when it cites the knowledge. The API says so with `answered` and `cited`.
- **`search_official_sources` can no longer be the name of an action**: it is one of the assistant's own tools. An action
  that has this name keeps working until its name is sent again.

### Fixes

- **A verified answer saved while a later step failed says what is left** (an assistant that does not read it yet, a test
  set it is not in); saving again finishes it, and the same test case is not added twice.

## Per i clienti

### Prima di aggiornare

- **Programmi collegati alle API che salvano risposte corrette**: le ricevono con i dati della persona oscurati, e possono salvarne al massimo 20 al minuto.

### Novità

- **Le risposte corrette da una conversazione vengono salvate senza i dati personali della persona.** E-mail, numeri di telefono, codici fiscali, IBAN, partite IVA e numeri di carta vengono oscurati, e la console lo mostra prima di salvare. I contatti pubblici dell'organizzazione restano. Nomi, indirizzi e numeri di documento non vengono oscurati: la finestra ricorda di leggere i testi prima di salvare.

### Modifiche

- **Registro delle attività: le risposte verificate e le domande di prova compaiono come sono state salvate**, con i dati oscurati. Di un'importazione di risposte resta solo il numero di righe, di una risposta scritta da un operatore solo la lunghezza.
- **Analisi: «Correggi questa risposta» compare solo dove l'assistente ha dato una risposta.**

### Correzioni

- **Salvataggio di una risposta interrotto a metà: ora la console indica che cosa manca**, e basta salvare di nuovo per completare.
