### Fixes

- **The `message.received` webhook names the person who has the chat as the message is stored.** After a take-over in that very moment it named the person before.
- **A reply or a message whose conversation is deleted in the same moment is no server error.** What was written was already stored; only telling the followers of a conversation that no longer exists failed (500).
- **A group can be deleted while one of its visitors asks for a person.** The database could stop one of the two, which answered with an error; now the deletion waits for the request.
- **Chat: a message that meets the end of a person's answers tells how it came.** Written as the request was moved to another group, handed back or closed, it only said that the assistant is back; now it says where the request went, or that it was closed.
- **Inbox: a search keeps the cursor on a slow list.** When the list took more than five seconds to come, the cursor left the search box and what was typed next was lost.

## Per i clienti

### Correzioni

- **Eliminare un gruppo o una conversazione mentre qualcuno la sta usando non dà più un errore.** Le due azioni si completano una dopo l'altra.
- **Chat: chi scrive mentre l'operatore passa la richiesta a un altro gruppo, o la chiude, legge che cosa è successo.** Prima leggeva soltanto che rispondeva di nuovo l'assistente.
- **Richieste all'operatore: la ricerca non perde il cursore quando l'elenco tarda.** Se l'elenco impiegava più di cinque secondi, ciò che si scriveva dopo andava perso.
