### Before you upgrade

- **Migration 114** adds a column to the conversations (the summary of a request): no row is written again, and the
  previous version ignores it. After a rollback nothing is lost: the summaries stay with their requests, and those written
  for a request begun meanwhile are not shown for another.

### New

- **A request for a person keeps its summary.** What the model writes for the team at every request, which only a webhook
  received, stays with the request: `handoffSummary` of `GET /v1/admin/conversations/{id}` (up to eight lines, the
  language and when it was written), in the installation's language (`DEFAULT_LANGUAGE`), whatever the visitor's. It is
  written by the same call as the webhook's, whose text keeps its language and form; without a model, with the day's
  tokens used up or while the widget is paused there is none. A new request replaces it. It is in the export of a person's
  data (`GET /v1/admin/conversations/export`) and is deleted with the conversation.

## Per i clienti
