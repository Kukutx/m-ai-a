### Fixes

- Answers: when the connection to a Claude model closes in the middle of an answer, the answer is no longer taken for a whole one: before any text another model answers, after it the chat says that the service was not available, as with the other providers. A piece of a streamed answer that cannot be read stops the answer the same way, instead of leaving its words out.
- MCP servers: a server that was down for a moment is asked for its tools again after 10 minutes, no longer after six hours; so is one that listed no tools. An answer that holds no tool list no longer empties the tools it listed before, and lists of up to 100 pages are read whole (before, the first 20 pages without a word about the rest). A check that ends after the headers were changed no longer writes over the new result.

## Per i clienti

### Correzioni

- Se il collegamento con il modello si interrompe a metà di una risposta, la risposta non passa più per completa: risponde un altro modello, o la chat dice di riprovare.
- Un programma collegato (MCP) che non ha risposto per un momento torna disponibile dopo pochi minuti, non più dopo ore.
