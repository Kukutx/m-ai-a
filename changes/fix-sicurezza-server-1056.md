### Changed

- **A new key for a model connection is held to the connection it was sent to.** `PATCH /v1/admin/model-connections/{id}` with an `apiKey` and without `expectedProvider` and `expectedBaseUrl` is saved only while the connection has the provider and address it had when the request arrived. If another save moves it while the request is being served, the answer is a 409 with `reason: "destination_changed"` and the current provider and address, and nothing is saved. A client that sends only the key keeps working as it does. A move saved before the request arrives is seen only by a client that sends the two fields as it read them, as the console does.
- **On a messaging channel, the message that asks a person to write again waits while the organization is suspended.** It goes once after the reactivation, or not at all when the person has been silent for longer than a reply is kept (`CHANNEL_KEPT_DAYS`).
- **The provider's operators reach their own account through a list of routes.** `/v1/admin/me/…` routes answer a person of the platform organization when they are on that list; the ones both consoles call today are. A route added later is refused (403 `platform_route`) until it is listed.

### Fixes

- **A channel's text that was sent stays sent.** A try that fails changes a text only while it still waits. When another server process has taken the chat over and sent the text meanwhile, the text keeps its state, the console offers no **Try again** for it, and the log does not say that it could not be sent.

## Per i clienti
