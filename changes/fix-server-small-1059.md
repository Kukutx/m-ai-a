### Changed

- **API: `nextCursor` of the conversations and of their messages is a place in the list**, no longer the ID of the last
  item (the console's lists, a visitor's own conversations, a conversation's messages). Send it back as it is, as
  before; an ID is still accepted as `cursor`.
- **API: a model connection the server could not load has `loadFailed: true`.**
- **The conversations export is named after the local day**, not the UTC day: in the API that of the organization's time
  zone (its operator hours', else its assistants', else the server's), in the spreadsheet the console makes the
  reader's. A conversation deleted while the export is being read is left out of it.

### Fixes

- **Load more goes on after a deleted conversation.** When the last conversation of a page was deleted, or had a new
  message, before the next page was asked for, the list ended there or began again from the top. The same for a
  visitor's own conversations and for the messages of a conversation. When every conversation shown was deleted, both
  consoles read the next ones instead of saying that there are none.
- **The conversations export is written as fast as the client reads it, and ends when the client leaves.**
- **A request for a person no longer spends model tokens once the day's budget is used up.** The team gets the request
  and the conversation at once, without the written summary, as while the widget is paused.
- **A model connection that cannot be loaded stops only itself.** The connections of every organization read after it
  stayed as they were, or out of use after a restart. It is now left out alone, logged once, and marked «Needs
  attention» under AI models. One that loads but does not answer (a wrong address, a refused key) is not marked there.

## Per i clienti

### Modifiche

- **Esportazione delle conversazioni: il nome del file riporta la data locale.** Prima, intorno alla mezzanotte, poteva riportare il giorno precedente.

### Correzioni

- **Elenco delle conversazioni: «Carica altri» funziona anche dopo un'eliminazione.** Prima, eliminando l'ultima conversazione mostrata, l'elenco poteva interrompersi.
- **Richiesta di un operatore: rispetta il limite giornaliero di utilizzo dell'IA.** A limite raggiunto la richiesta arriva comunque con la conversazione, senza il riepilogo scritto dall'IA.
- **Modelli di IA: un collegamento che il server non riesce a caricare non blocca più gli altri** e non risulta più in uso.
