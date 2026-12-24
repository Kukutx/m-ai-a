### Fixes

- Answers: when the connection to a Claude model closes in the middle of an answer, the answer is no longer taken for a whole one: before any text another model answers, after it the chat says that the service was not available, as with the other providers. A piece of a streamed answer that cannot be read stops the answer the same way, instead of leaving its words out.
- MCP servers: a server that was down for a moment is asked for its tools again after 10 minutes, no longer after six hours; so is one that listed no tools. An answer that holds no tool list no longer empties the tools it listed before, and lists of up to 100 pages are read whole (before, the first 20 pages without a word about the rest). A check that ends after the headers were changed no longer writes over the new result.
- Answers: of the tool calls a model writes in one step, at most 16 are run; it is told that the others were not. When a second Claude model takes over in the middle of an answer that uses tools, it gets the words and the calls, not the first one's signed reasoning, which another account may refuse.
- Conversations: why an answer failed is stored without the keys another server may repeat in its error.
- Channels: STOP, and the words that ask for a copy of one's data or its deletion, are recognised in quotes, between stars, after a slash, beside an emoji and in full-width letters.
- Pictures: a JPEG made of more than ten thousand tiny pieces is refused as damaged.
- Releases: the release workflow does not publish a tag whose commit is not on `main`.

## Per i clienti

### Correzioni

- Se il collegamento con il modello si interrompe a metà di una risposta, la risposta non passa più per completa: risponde un altro modello, o la chat dice di riprovare.
- Nei canali (WhatsApp, Telegram…) la parola STOP vale anche tra virgolette, tra asterischi o seguita da un simbolo.
- Se un programma collegato (MCP) non ha risposto per un momento, la console ricontrolla dopo dieci minuti, non più dopo ore, e l'avviso sparisce da solo.
