### Before you upgrade

- **Migration 067** adds six nullable columns to `run_inputs` (`tool_name`, `args_digest`, `tool_version`, `expires_at`, `answered_at`, `taken_at`; no default, so nothing is rewritten) and lets `data` be empty until the visitor answers. It waits at most 5 s for the table's lock (then nothing changes and the server stops, to be started again). Rolling back leaves the columns unused.
- **During a rolling update, an answer that reaches a server of the other version is refused.** A visitor's answer to a question of an answer under way (Allow, Don't allow, or a page tool's result) that reaches a server of the other version (1.0.54 or 1.0.55) is refused (`404` or `409`): the widget shows an error, the action is not performed, and the visitor can ask again once the update is done. Answers that reach a server of their own version work as before.

### Fixes

- **A confirmation applies to the call it was given for.** When the visitor allows an action (or a page tool returns its result), the answer now covers that call only: that tool, those exact arguments, the action as it was saved when the visitor was asked, used once. A later call asks again, also when it is the same action with the same arguments, and also when the model provider sends no call ids or repeats one: each call has an id of its own in its run (`callId` in `tool.started`, `tool.input_required` and `tool.completed`), so the widget, the console's answer details and the trace show each call apart. An action or MCP server saved again, turned off or deleted while the visitor was asked is not performed, and the model is told so. An answer is accepted once, while the run waits for it: a second one is `409` `already_answered` as before, one after the 2-minute time-out is `409` `not_waiting`, and one to a question the answer never asked is `404`. Tools that call no action (search, handoff, playbooks) are unchanged.

## Per i clienti

### Correzioni

- **Un consenso vale solo per l'azione per cui è stato dato.** Quando un visitatore consente un'azione (o una pagina restituisce il risultato di uno strumento), il consenso vale solo per quella richiesta: quell'azione, con quei dati esatti, così com'era salvata quando è stata chiesta, e una volta sola. Una richiesta successiva chiede di nuovo, anche se è identica. Un'azione modificata, disattivata o eliminata mentre il visitatore decideva non viene eseguita.
