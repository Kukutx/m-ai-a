### Changed

- **Long tables keep their header.** A table longer than a passage is cut between its rows, and every passage that goes on inside it starts with the table's header, so a price or a time still says what it is. Markdown tables always; a web page's table when its first row is clearly a header (no digits in it, and a column of numbers below it). Every document is cut again once at its next sync; passages whose text is unchanged keep their vectors.

### Fixes

- **Code comments are no headings.** A line such as `# install` inside a fenced code block of a document no longer starts a section of its own.
- **A Claude answer cut off half way is a failure.** When the connection closed before the answer's end, half a sentence was stored as a complete answer. Now the next model answers if nothing was shown yet; otherwise the answer ends as failed and keeps the text shown.
- **OpenAI-compatible servers that do not number tool calls.** Several searches in one step, sent without an index or all with index 0, were joined into one call that could not run. They are kept apart.
- **Tokens counted once.** Servers that send the running total of tokens with every piece of the answer had each total added up, so the usage and the daily budget grew many times too fast. The last total counts.
- **No blank answers.** An OpenAI-compatible model that used up its limit reasoning, or ended without a word, left an empty answer. Now the next model of the alias answers, as with Gemini.
- **Gemini after a handoff.** A model that, as told, wrote nothing after handing over to a person made the answer fail. It is now a complete answer.
- **The last line of a stream counts.** A model server that closes the connection right after its last line, without ending it, no longer makes the answer fail.

## Per i clienti

### Modifiche

- **Le tabelle lunghe si leggono meglio.** Nelle pagine con tabelle lunghe (tariffe, orari, recapiti) l'assistente sa sempre a quale colonna appartiene ogni valore. Le pagine vengono rilette da sole alla prossima sincronizzazione.

### Correzioni

- **Niente risposte a metà o vuote.** Se il modello si interrompe prima di aver scritto qualcosa, risponde il modello successivo; se si interrompe dopo, la risposta non viene più data per completa.
- **Consumi contati una volta sola.** Con alcuni fornitori di modelli i token di una risposta venivano contati più volte.
