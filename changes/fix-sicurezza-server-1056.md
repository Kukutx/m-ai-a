### Changed

- **A new key for a model connection is held to the connection it was sent to.** `PATCH /v1/admin/model-connections/{id}` with an `apiKey` and without `expectedProvider` and `expectedBaseUrl` is saved only while the connection has the provider and address it had when the request arrived. If another save moves it while the request is being served, the answer is a 409 with `reason: "destination_changed"` and the current provider and address, and nothing is saved. A client that sends only the key keeps working as it does. A move saved before the request arrives is seen only by a client that sends the two fields as it read them, as the console does.
- **On a messaging channel, the message that asks a person to write again waits while the organization is suspended.** It goes once after the reactivation, or not at all when the person has been silent for longer than a reply is kept (`CHANNEL_KEPT_DAYS`).
- **The provider's operators reach their own account through a list of routes.** `/v1/admin/me/…` routes answer a person of the platform organization when they are on that list; the ones both consoles call today are. A route added later is refused (403 `platform_route`) until it is listed.

### Fixes

- **A server process that stops, or another one that takes the chat over, no longer loses an erasure a person confirmed by chat command.** The process that holds the chat erases, records and confirms it once. Until then the person's Yes keeps waiting for the next one, also when the ten minutes it could be given in have passed meanwhile. The person's last word counts: a No that follows the Yes before anything is erased keeps everything.
- **On a messaging channel, a text goes out once, from the pass that holds the chat.** After the wait for its turn to send, a server process checks in one step that it still holds the chat and that the organization is active. When another process has taken the chat over, it sends nothing and leaves the chat as that process has it. The same holds for the message that asks a person to write again.
- **The message that asks a person to write again goes only while a reply is kept for them.** With every kept reply withdrawn, the request is withdrawn too. A reply kept later in the same closed window asks with a request of its own.
- **A channel's text that was sent stays sent.** A try that fails changes a text only while it still waits. When another server process has taken the chat over and sent the text meanwhile, the text keeps its state, the console offers no **Try again** for it, and the log does not say that it could not be sent.

## Per i clienti
