### New

- **Setting `KEEP_ALIVE_TIMEOUT_MS`: how long the server keeps an idle connection open**, 130 seconds unless set. Keep it
  above the idle time of the reverse proxy in front; Google Cloud's load balancers ask for 620 seconds
  ([operations](docs/operations.md#idle-connections)).
- **MCP: the `ask` tool says when its answer only quotes the sources.** `structuredContent.mode` is `quotes_budget` or
  `quotes_fallback`, as on a chat message, and the text opens with the notice the chat shows.

### Changed

- **API: `nextCursor` of `GET /v1/help/articles` is a place in the list**, no longer a count. Send it back as it is, as
  before; a number is still accepted as `cursor`.

### Fixes

- **No more occasional 502 after a quiet moment.** The server closed a connection idle for 5 seconds, while Caddy and
  ingress-nginx keep theirs for one or two minutes: a request sent just as it closed was answered 502 by the proxy. When
  the server stops, idle connections still close at once, an answer not begun yet says that its connection closes, and a
  stream's connection closes just after it.
- **MCP: `ask` keeps to the organization's daily token ceiling.** Past it, it answers with quotes of the sources and
  calls no language model until midnight UTC, as the chat does. The limit of 500 calls a day per key stays.
  The tokens `ask` itself uses do not count towards the ceiling: only the answers of the organization's sites do.
- **Help tab: Show more no longer skips or repeats an article** when one was added or removed since the page before.
- **Previews, quality tests and MCP `ask`: an answer that only quotes keeps every sentence.** With law texts on and the
  model failing, the check of the laws an answer names could take a sentence out of the page quoted. When the model fails after a tool call, what it had written before is no
  longer part of the answer, as in the chat.
- **A source's documents that have the same title come once each** in the console's list, page after page.

## Per i clienti

### Novità

- **Strumenti IA collegati (MCP): lo strumento `ask` indica quando risponde solo con citazioni delle fonti**, con la stessa frase della chat.

### Correzioni

- **Meno errori momentanei dopo una pausa.** Una richiesta inviata dopo qualche secondo di inattività poteva, di rado, non arrivare al server.
- **Strumenti IA collegati (MCP): anche `ask` rispetta il tetto giornaliero dell'organizzazione.** Superato il tetto, risponde citando le fonti fino alla mezzanotte UTC, come la chat. I token usati da `ask` non contano nel tetto: contano solo le risposte dei siti dell'organizzazione.
- **Scheda Aiuto: «Mostra altri articoli» non salta né ripete più un articolo** se nel frattempo ne è stato aggiunto o eliminato uno.
- **Base di conoscenza: i documenti con lo stesso titolo compaiono una volta sola** nell'elenco di una fonte.
