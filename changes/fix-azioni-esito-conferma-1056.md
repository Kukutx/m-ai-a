### Before you upgrade

- **A new action that writes asks the visitor first, unless told otherwise.** `POST /v1/admin/actions` without `confirm` now follows the method: POST, PUT, PATCH and DELETE ask, GET does not. A script that creates a POST action meant to run without asking (one that only reads, say) sends `confirm: false`. Actions already saved keep their setting.
  - On a channel (WhatsApp, Telegram and the like) nobody can be asked, so an action that asks is never performed there: one meant to run on a channel needs `confirm: false`.
  - Changing the method of a saved action from GET to one that writes, without `confirm` in the same save, makes it ask.
- **An action that only reads with POST counts as one that writes.** There is no setting yet that says otherwise. When it gets no answer in time, its outcome is now «not known»: the model does not call it again in the same answer, where before it could. Once it was done, «Try again» after an answer cut short does not call it again either and has no result to show: the visitor asks in other words; after a finished answer, the same words sent again ask the visitor first. Use GET where the other system offers it.
- **Going back to 1.0.56 loses nothing.** Actions keep the setting they were saved with. 1.0.56 does not read the outcome kept with an answer's steps: it shows an unknown one as failed, and may call an action again after a time-out, as before.
- **While servers of 1.0.56 and 1.0.57 run side by side,** what the fixes below say of repeated actions and of answers cut short holds only for what 1.0.57 servers answer and end: update every server in one go, or in quiet hours, when an assistant has actions that write.

### New

- **Readiness check: actions that may change data ask first.** An item of advice names the assistant's actions that write and run without asking, and on a channel, those that ask and are therefore never performed there. Each list can be confirmed as it is; it opens again when an action joins it.

### Changed

- **A step nobody can vouch for says «outcome not known».** In an answer's details, both consoles showed «failed» for a call that may have been done. They now say that its outcome is not known and to check in the other system before repeating it. Clients read it in `tool.completed` as `outcome: "unknown"`; `isError` stays true beside it, so a client that does not know the field works as before.

### Fixes

- **An action that may have been done is not repeated by itself.** When a call that writes went out and gets no clear answer (no answer in time, a dropped connection, a server error, a redirect that does not say, an answer too large to read), the model is told that the outcome is unknown, not to call it again, and to tell the visitor how to check. The same call with the same details is not sent again in that answer. This holds for actions, tools of MCP servers and page tools, also when the page was closed or reloaded meanwhile. What only reads may still be tried again: a GET, or a tool its server marks read-only that a person approved to run without asking.
- **An answer cut short keeps what it did.** Each call is written to the answer as it starts and as it ends, so the next question's model knows what was done and what may have been, instead of doing it again. A call is not made any more once the visitor has stopped the answer, whichever server took the stop.
- **The visitor is told what was done when the answer could not say it.** After a failure, a stop, or with quotes or a refusal in place of the answer, a line in the chat's language names the steps done and those whose outcome is not known, and how to have one done again.
- **«Try again» does not book twice by itself.** The same question sent again, its files included, does not repeat a call done, or perhaps done, by an answer that was cut short; the same action with other details asks the visitor first, whatever its setting, and on a channel it is not performed. After an answer that was finished, the confirmation card appears, also for an action set not to ask, and says that a request to the same service was already sent in this conversation: that answer may never have reached the visitor. On a channel, which has no card, the same action is not repeated until the answer that tells of it has been sent; after that it is made. Asked for in other words, it is made as it is set. A new conversation does not know what an earlier one did. A page tool that was done runs again, since its result is only on the page.
- **A request nobody can vouch for asks before it is sent again.** When the outcome of a call to an action or an MCP tool is not known and the visitor wants it once more, in any words, the confirmation card appears also for an action set not to ask, and says that the first request may already have been done. On a channel, which has no card, the request is sent once the visitor has been told: their words are the answer. Clients get the sentence as `note` in `tool.input_required`. A page tool never gets this card and runs each time the visitor asks for it, because one that loads another page always ends without a known outcome: one that must not run twice asks in its own handler.
- **A call that never left is a plain error.** When no connection could be made (also when the wait for it ran out), nothing was sent, so the step counts as not done and may be tried again.
- **An answer that was stored is not shown as failed.** When the connection to the database is lost just as an answer is stored, the server reads what was stored. Whatever fails once an answer is stored (sending it, its follow-up questions, the end of its run, the server itself), the visitor gets the answer without «Try again», and the consoles and webhooks count it as completed. An answer another server has already ended as failed stays failed: it no longer changes afterwards.
- **An answer whose failure cannot be stored either no longer stays «being written».** The run and its answer now end together; when the database refuses that, another pass ends both within seconds, with the line on the steps done. On a channel, an answer left so by an earlier version no longer holds back the ones after it: a chat that was stuck gets its waiting answers in a row soon after the update.
- **Deleting a conversation while its answer is being written no longer fails now and then.** The deletion, by the visitor or in the console, is tried again when the database stops it in favour of the answer.
- **Quality tests: a score named only for what it would need does not count** («a score of 1 would need a contradiction»), so it no longer lowers a good one; in any other sentence it does. A reply of exactly the form asked for keeps its own score also in a code fence.

## Per i clienti

### Prima di aggiornare

- **Le nuove azioni che modificano dati chiedono prima conferma al visitatore.** Quando ne crei una, «Chiedi conferma al visitatore prima di ogni chiamata» è già attivo e puoi disattivarlo; le azioni già salvate mantengono la loro impostazione. Sui canali come WhatsApp e Telegram la conferma non si può chiedere: lì un'azione che la richiede non viene mai eseguita.

### Novità

- **Il controllo prima della pubblicazione segnala le azioni da rivedere.** Elenca quelle che possono modificare dati senza chiedere conferma e, per un canale, quelle che lì non possono essere eseguite.

### Modifiche

- **I dettagli di una risposta dicono quando l'esito di un'azione non è noto,** invece di indicarla come non riuscita: conviene verificare nell'altro sistema prima di ripeterla.

### Correzioni

- **Un'azione che potrebbe essere già stata eseguita non viene ripetuta da sola.** Se il sistema collegato non risponde in tempo o dà un errore, l'assistente dice al visitatore che l'esito non è noto e come verificarlo, invece di riprovare e rischiare una doppia prenotazione o un doppio invio.
- **Una risposta interrotta dice che cosa è già stato fatto.** Il visitatore legge quali operazioni sono state eseguite e di quali non si conosce l'esito; alla domanda successiva l'assistente ne tiene conto.
- **«Riprova» non ripete da solo un'operazione già eseguita.** Se la risposta si interrompe dopo una prenotazione o un invio, premere «Riprova» non lo esegue una seconda volta: per ripeterlo basta chiederlo con altre parole. Se la risposta era completa ma il visitatore non l'ha ricevuta, la chat chiede prima conferma e avverte che una richiesta simile è già stata inviata.
- **Prima di ripetere un'operazione dall'esito incerto, la chat chiede conferma.** La richiesta di conferma compare anche per le azioni che di solito non la prevedono e avverte che l'operazione potrebbe essere già stata eseguita.
