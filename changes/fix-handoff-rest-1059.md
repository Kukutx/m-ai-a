### Fixes

- **The `message.received` webhook names the person who has the chat as the message is stored.** After a take-over in that very moment it named the person before.
- **A reply or a message whose conversation is deleted in the same moment is no server error.** What was written was already stored; only telling the followers of a conversation that no longer exists failed (500).
- **A group can be deleted while one of its visitors asks for a person.** The database could stop one of the two, which answered 500; now the deletion waits for the request.

## Per i clienti

### Correzioni

- **Eliminare un gruppo o una conversazione mentre qualcuno la sta usando non dà più un errore.** Le due azioni si completano una dopo l'altra.
