### Before you upgrade

- **Migration 114** adds a table (the summary of each conversation's latest request), empty at first; it takes an instant
  and the previous version goes on working beside it. After a rollback the summaries stay with their conversations and are
  deleted with them; one of a request before is not shown for a request begun meanwhile.

### New

- **A request for a person keeps its summary.** What the model writes for the team at every request, which only a webhook
  received, stays with the request: `handoffSummary` of `GET /v1/admin/conversations/{id}` (up to eight lines, the
  language and when it was written), in the installation's language (`DEFAULT_LANGUAGE`), whatever the visitor's. It is
  written by the same call as the webhook's, whose text keeps its language and form; without a model, with the day's
  tokens used up or while the widget is paused there is none. A new request replaces it. It is in the export of a person's
  data (`GET /v1/admin/conversations/export`) and is deleted with the conversation.
- **The open request shows it over the messages**, marked **Prepared by AI** with the time, folded into one line with one
  press (kept per person, in the browser). It comes by itself when it is written while the request is open. A request
  without one shows nothing.

## Per i clienti

### Novità

- **Una richiesta si capisce senza rileggere tutta la conversazione.** In cima ai messaggi c'è il **Riassunto della
  richiesta**: che cosa chiede la persona, che cosa le è già stato detto e che cosa resta da fare. È segnato come
  **Preparato dall'IA**, con l'ora, e si riduce a una riga con un clic. Quando l'IA non può scriverlo non compare nulla.
