### New

- **The `subject.erased` webhook.** Every erasure of a person's data, by an admin (`DELETE /v1/admin/subjects/{subjectId}`, the console's erase buttons) or by the person (the chat command on a messaging channel), queues `{ subjectId, by, deletedConversations, conversationIds, deletedMemories, deletedChannelThreads? }` in the erasure's own transaction, delivered with retries only once the erasure is committed. A helpdesk or an archive that received the person's data by webhook can then delete its copies (GDPR art. 19). `conversationIds` lists at most 1,000; there is no content and no address. Deliveries whose data names the subject or an erased conversation, waiting (a retry after a failure) or being sent at that moment, are dropped in the same transaction, so they cannot arrive after the event and bring the data back; one being sent arrives once and is never retried. A visitor deleting a conversation, a memory erasure and `DELETE /v1/admin/conversations/{id}` send no event. The console lists the event as **A person's data is erased** ([webhooks](docs/tools.md#webhooks)).

## Per i clienti

### Novità

- Quando vengono cancellati i dati di una persona (dalla console, con «Cancella i dati di un visitatore» o da «Trova una persona» nei canali, oppure, sui canali di messaggistica, dalla persona stessa in chat), un webhook può avvisare i sistemi collegati, per esempio l'help desk, così che cancellino anche le loro copie: si sceglie l'evento «Vengono cancellati i dati di una persona». L'avviso parte a cancellazione avvenuta; gli invii ancora in attesa con i dati di quella persona non partono più, e quello eventualmente in corso non viene ritentato. L'eliminazione di una singola conversazione e la cancellazione della memoria non inviano l'avviso.
