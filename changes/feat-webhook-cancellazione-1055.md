### New

- **The `subject.erased` webhook.** Every erasure of a person's data, by an admin (`DELETE /v1/admin/subjects/{subjectId}`, the console's erase buttons) or by the person (the chat command on a messaging channel), sends `{ subjectId, by, deletedConversations, conversationIds, deletedMemories, deletedChannelThreads? }` in the erasure's own transaction. A helpdesk or an archive that received the person's data by webhook can then delete its copies (GDPR art. 19). `conversationIds` lists at most 1,000; there is no content and no address. The console lists the event as **A person's data is erased** ([webhooks](docs/tools.md#webhooks)).

## Per i clienti

### Novità

- Quando vengono cancellati i dati di una persona (dalla console o, sui canali di messaggistica, dalla persona stessa in chat), un webhook può avvisare i sistemi collegati, per esempio l'help desk, così che cancellino anche le loro copie: si sceglie l'evento «Vengono cancellati i dati di una persona».
