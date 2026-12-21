### Before you upgrade

- **Compatibility: the ids of conversation events change, on purpose.** On `GET /v1/conversations/{id}/events`, each frame's `id:` is now an opaque position (starting with `p1`) and `data.id` (`ConversationEvent.id`) an opaque string instead of the database's event number, which was counted for the whole installation ([api.md](docs/api.md#compatibility)). A custom client resumes with the frame's `id:`, preferably as `Last-Event-ID` (or `?after=`), never with `data.id`, and reads `data.id` as a string; `@m-ai-a/protocol` 1.0.55 reads both forms. Until 1.0.58 the stream still takes a number an earlier version sent, for that conversation's own events numbered up to the newest when 1.0.55 first ran, or written within 30 minutes after it (a rolling update). Going back to 1.0.54: it takes a position in `Last-Event-ID`, as the widget sends it, as none and starts the stream with new events only; a position in `?after=` it answers with `400`, so a client then opens the stream without it.
- **Migration 102** records in `instance_settings` (key `stream-numbers-until`) the newest conversation event number and the time this version first ran, once: a later start or an upgrade after going back keeps the first. Going back to an earlier version leaves the row unused.

### Changed

- **Conversation event streams send opaque ids.** The visitor's stream, a request's stream in the console (`GET /v1/admin/conversations/{id}/events`) and the Inbox's stream (`GET /v1/admin/conversations/events`) no longer send the database's event numbers. Each frame's `id:` (also on the first line, `: ready`) is a position, written anew each time and valid only for the organization it was sent to; send the last one read back as `Last-Event-ID` to go on from there. One of another organization, changed or made up, starts the stream with new events only, as without it. `data.id` (also `id` of the Inbox's `changed` events) is the event's own id, the same each time the event is sent while `SECRET_KEY` is unchanged: keep each event once by it. Positions are written with `SECRET_KEY` and also read with the keys of `SECRET_KEY_PREVIOUS`, so streams resume across a key rotation.

## Per i clienti

### Prima di aggiornare

- **Compatibilità: cambiano gli identificativi degli eventi delle conversazioni.** Per chi collega un proprio sistema ai flussi di eventi delle conversazioni: gli identificativi sono ora stringhe opache invece di numeri, e si usano allo stesso modo per riprendere il flusso da dove era rimasto. Fino alla versione 1.0.58 restano validi anche i numeri dati dalle versioni precedenti. Il widget e la console non cambiano nulla per chi li usa.
