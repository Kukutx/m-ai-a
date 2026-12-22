### Before you upgrade

- **A new action that writes asks the visitor first, unless told otherwise.** `POST /v1/admin/actions` without `confirm` now follows the method: POST, PUT, PATCH and DELETE ask, GET does not. A script that creates a POST action meant to run without asking (one that only reads, say) sends `confirm: false`. Actions already saved keep their setting.
  - On a channel (WhatsApp, Telegram and the like) nobody can be asked, so an action that asks is never performed there: one meant to run on a channel needs `confirm: false`.
  - Changing the method of a saved action from GET to one that writes, without `confirm` in the same save, makes it ask.
- **Going back to 1.0.55 loses nothing.** Actions keep the setting they were saved with. 1.0.55 does not read the outcome kept with an answer's steps: it shows an unknown one as failed, and may call an action again after a time-out, as before.

### New

- **Readiness check: actions that may change data ask first.** An item of advice names the assistant's actions that write and run without asking, and on a channel, those that ask and are therefore never performed there. Each list can be confirmed as it is; it opens again when an action joins it.

### Changed

- **A step nobody can vouch for says «outcome not known».** In an answer's details, both consoles showed «failed» for a call that may have been done. They now say that its outcome is not known and to check in the other system before repeating it. Clients read it in `tool.completed` as `outcome: "unknown"`; `isError` stays true beside it, so a client that does not know the field works as before.

### Fixes

- **An action that may have been done is not repeated by itself.** When a call that writes gets no clear answer (no answer in time, a dropped connection, a server error, an answer too large to read), the model is told that the outcome is unknown, not to call it again, and to tell the visitor how to check. The same call with the same details is not sent again in that answer. This holds for actions, tools of MCP servers and page tools, also when the page was closed or reloaded meanwhile. What only reads may still be tried again: a GET, or a tool its server marks read-only that a person approved to run without asking.
- **An answer cut short keeps what it did.** Each call is written to the answer as it starts and as it ends, so the next question's model knows what was done and what may have been, instead of doing it again.

## Per i clienti

### Prima di aggiornare

- **Le nuove azioni che modificano dati chiedono prima conferma al visitatore.** Quando ne crei una, «Chiedi conferma al visitatore prima di ogni chiamata» è già attivo e puoi disattivarlo; le azioni già salvate mantengono la loro impostazione. Sui canali come WhatsApp e Telegram la conferma non si può chiedere: lì un'azione che la richiede non viene mai eseguita.

### Novità

- **Il controllo prima della pubblicazione segnala le azioni da rivedere.** Elenca quelle che possono modificare dati senza chiedere conferma e, per un canale, quelle che lì non possono essere eseguite.

### Modifiche

- **I dettagli di una risposta dicono quando l'esito di un'azione non è noto,** invece di indicarla come non riuscita: conviene verificare nell'altro sistema prima di ripeterla.

### Correzioni

- **Un'azione che potrebbe essere già stata eseguita non viene ripetuta da sola.** Se il sistema collegato non risponde in tempo o dà un errore, l'assistente dice al visitatore che l'esito non è noto e come verificarlo, invece di riprovare e rischiare una doppia prenotazione o un doppio invio.
- **Una risposta interrotta ricorda ciò che ha già fatto,** così alla domanda successiva l'assistente non lo ripete.
