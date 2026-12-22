### Before you upgrade

- **Quality tests score some cases differently.** Suites whose cases have checks, and answers that are answers, keep their grades: run a suite once after the update to see where these cases stand.
  - A case with no checks (a plain question, imported one per line) passes only when the assistant answered it, as Insights count a question with an answer. It no longer passes with any text. A refusal or a handoff does not count. Nor, for an assistant with knowledge sources, does an answer whose search found nothing and that cites nothing, or one that, answering only from its sources, looked in them again and still cites none. A greeting or a thank-you asks nothing, so any answer to it counts. The console's results say why such a case failed.
  - An expected answer too short to have key terms («No.») is compared by all its words when no judge model scores it; before, it matched any answer. One without a letter or a digit («?») matches no answer, and the judge model is not asked.
  - When the judge's reply gives two different scores and one of them is a fail, the case no longer passes by its key terms alone.
- **Migration 107 adds checks to the database and changes no row.** Going back to 1.0.55 loses nothing: the checks stay, and 1.0.55 runs with them. A finished job can no longer be put back in the queue by hand in SQL: create a new job instead.

### Fixes

- **Quality tests: a judge's reply that names two different scores has none.** The score is read in the forms read before (`SCORE: 4`, `**Score:** 4`, `Score: 4/5`). When the reply names another one that disagrees, wherever it stands and in whatever form (`"score": 1`, `[SCORE] 1`), it has no score, since one of them may be quoted from the texts it grades: key terms are compared instead, the check says `no_score`, and the console shows the start of the reply. Only what the reason quotes does not count, in a reply of the form asked for (the score first, then the reason on one line). The reason shown is the one after the score.
- **Quality tests: the texts the judge reads stay in their places.** The question, the expected answer and the answer under test are given to the judge between tags of their own. The same tags written inside a text, also with invisible characters or in full width, are given as plain text, so a text cannot end its part of the prompt or start another. A text without them is given exactly as before.
- **A finished state never turns back.** A quality test run cancelled just as it started ran all the same, model calls included: it stays cancelled now, and asks nothing. Migration 107 has the database check the same for runs, messages, quality test runs, topic reports, background jobs and the channels' texts, whatever query writes the row: a text sent by one server is no longer marked «not delivered» by the late failure of another, after which «Try again» sent it a second time. A text the provider took is always marked sent, also one marked «not delivered» meanwhile. When the database keeps a channel's text as sent, only its own log says so (a warning that names `channel_outbound`). The migration reads and rewrites no table, leaves the rows already there as they are, and a 1.0.55 server runs with it (during the update, or after going back).
- **A migration ended by a deadlock says what to do,** as one that waited too long for a table does: nothing was changed, start the server again.

## Per i clienti

### Modifiche

- **Test di qualità: una domanda senza controlli passa solo se l'assistente risponde davvero.** Non basta più un testo qualsiasi: non passa un rifiuto, né il passaggio a una persona, né, per un assistente con fonti, una risposta che non trova nulla e non cita nulla. La console dice perché la domanda non è passata. Dopo l'aggiornamento conviene eseguire di nuovo i test una volta.

### Correzioni

- **Test di qualità: il voto del giudice è letto in modo più sicuro.** Se la risposta del giudice contiene due voti diversi, non ne vale nessuno: si confrontano le parole chiave, e la domanda non passa se uno dei due voti è insufficiente. Il testo valutato non può più alterare le istruzioni date al giudice.
- **Test di qualità: un'esecuzione annullata proprio mentre parte resta annullata,** e non fa più domande al modello.
- **Canali: un messaggio già inviato non risulta più «non consegnato».** Poteva succedere quando due invii si accavallavano, e «Riprova» lo mandava una seconda volta.
