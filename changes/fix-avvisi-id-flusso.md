### Changed

- **Conversation event streams send opaque ids.** The visitor's stream (`GET /v1/conversations/{id}/events`), a request's stream in the console (`GET /v1/admin/conversations/{id}/events`) and the Inbox's stream (`GET /v1/admin/conversations/events`) no longer send the database's event numbers. Each frame's `id:` (also on the first line, `: ready`) is an opaque position, written anew each time and valid only for the organization it was sent to: send the last one read back as `Last-Event-ID` (or `?after=` on the visitor's stream) to go on from there; one of another organization, changed or made up, starts the stream with new events only, as without it. `data.id` (`ConversationEvent.id`, and `id` of the Inbox's `changed` events) is now a string, the event's own id, the same each time the event is sent: keep each event once by it. Positions come from `SECRET_KEY`; after it changes, a stream resumed with an older position starts with new events only.
  The visitor's stream still takes the number a widget of an earlier version kept (until its files are reloaded), as the id of one of that conversation's own events; any other number starts it with new events only. Integrations that read these ids as numbers must read them as strings.

## Per i clienti

### Modifiche

- **Per chi collega un proprio sistema alle conversazioni.** Nei flussi di eventi delle conversazioni gli identificativi sono ora stringhe opache invece di numeri: si usano allo stesso modo per riprendere il flusso da dove era rimasto. Il widget e la console non cambiano nulla per chi li usa.
