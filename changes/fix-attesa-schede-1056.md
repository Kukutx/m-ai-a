### Fixes

- **«No» at the close never deletes a conversation while another tab is asking for a person in it.** A request that took longer than 15 seconds to be answered, or one of two made at the same moment and refused, made the first tab believe that nobody was asking. The tab that asks now says so again every 3 seconds until it is answered, always for the conversation it asks in; the others ask the server 5 seconds after a failure, so that one more tab still asking is heard first. What a third tab asks in another conversation changes nothing here.
- **A chat left open past the return it announces says it no more.** With the team back at 14:00, the line above the message box still said so at 15:00. It goes when that time has passed.
- **An English visitor of a site with Italian texts only reads on the start screen when the team is back in English**, also in the name of the button that asks for a person: the server already sent that line in every language with `handoff.returns`. While someone can answer («Il team risponde fino alle 18:00.») it stays in the site's language, marked as such.

## Per i clienti

### Correzioni

- **«No» alla chiusura non elimina la conversazione mentre da un'altra scheda si sta chiedendo un operatore**, anche se la connessione è lenta o se la richiesta viene ripetuta.
- **La chat rimasta aperta non annuncia più un orario di ritorno già passato.**
- **Nella schermata iniziale, il cittadino legge nella propria lingua quando torna il team**, anche su un sito con i soli testi in italiano.
