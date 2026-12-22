### Fixes

- **A request left for the team says when that team is back, not the first office to open.** With offices that have their own hours, a request sent without choosing one («Not sure») read two different times: the message the team's own, the line above the message box the earliest of all. The line now goes by where the request went, the team or an office, also while the visitor waits (`handoff.returns` in the widget's settings).
- **That line is in the visitor's language.** An English visitor of a site with Italian texts only read it in Italian, marked as English for screen readers. It is now in the request's language, like the message above it, in every language the chat has. The state of the team on the start screen is marked with the language it is in, and the name of the button that asks for a person leaves it out when it is in another one.
- **After a request for a person that failed in another tab, «No» at the close deletes the conversation again.** The other tab said that a person was being asked for, and nothing said it had failed: «No» left the conversation there without a word. A tab now says that it asks only while its request is on its way: 8 seconds after its last word, also when it was closed meanwhile, the others ask the server. Until it is known, the card says that the request stays, and «No» deletes nothing.
- **A request moved to another office while the page was closed is told when it opens again.** Until now only a visitor who had the page open read it. Once per move.

## Per i clienti

### Correzioni

- **Un solo orario per ogni richiesta.** Se gli uffici hanno orari diversi, la riga sopra il campo di scrittura indica quando riprende proprio l'ufficio a cui è andata la richiesta, o il team se non ne è stato scelto uno: prima poteva riportare l'orario di un altro ufficio.
- **La riga sulla richiesta è nella lingua del cittadino**, anche su un sito con i soli testi in italiano.
- **Chi riapre la chat dopo che la sua richiesta è stata passata a un altro ufficio lo legge subito.** Prima lo leggeva solo chi aveva la pagina aperta in quel momento.
- **«No» alla chiusura elimina di nuovo la conversazione se la richiesta fatta da un'altra scheda non è andata a buon fine.**
