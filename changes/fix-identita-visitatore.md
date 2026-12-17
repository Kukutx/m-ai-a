### Before you upgrade

- **Migration 080** writes the stored subjects of anonymous visitors (`anon:` and the id their browser keeps, in conversations and memories) as `anon:` and a one-way tag of that id. Rows already in that form are left as they are; nothing else changes, and the lock is waited for at most 5 s. Visitors find their conversations again with the id their browser keeps, also in a tab left open across the upgrade. Going back to an earlier version leaves anonymous visitors without their earlier conversations (the id cannot be read back from the tag); signed-in users and channels are not affected. From now on, find, export or erase an anonymous visitor by the new subject.

### Changed

- **An anonymous visitor is named by a tag of their id.** What the server stores and shows of an anonymous visitor (the session's `subject.id`, exports, the console's visitor column and its search, webhooks' `subject.id`, actions' `ga-user-id`) is `anon:` and 32 hexadecimal digits, a one-way tag of the id the widget keeps in the browser, different in each organization. That id, which reads the visitor's conversations again, is sent only to start a session and is no longer stored on the server. [Identity](docs/identity.md#anonymous-default).
- **A session from a user token ends with that token**: at its `exp` (and the minute of clock difference the server allows any token), at most one hour as before. A token signed for ten minutes gave a session of an hour. The widget asks your token function for a new token a minute before the session ends.

### Fixes

- **Too many requests says when to try again.** After «too many messages» the widget says, in the visitor's language, when they can try again («Puoi riprovare tra 42 secondi», «in 2 minutes»), from the server's `Retry-After` (seconds or a date), instead of «wait a moment».
- **A session refused in one tab stays in the others.** When the server refuses a tab's session (expired, say), the tab drops only that session; the one the other tabs of the browser share is kept, so they start no new one.
- **The answer stream reads every line end and closes when it stops.** Lines ending with a lone CR, as the event-stream format allows, are read; a stream the widget stops reading (an answer ended, a stop, an error) closes its connection at once instead of when the server ends it.
