### Changed

- **A request to an office names it.** After a visitor picks a group on the card, the confirmation says «I've passed your request to: Registry Office» instead of «the team», with the time that group is back by its own hours, and the line above the message box says «Request left for: Registry Office». In every built-in language, and in the chat channels too. The line above the box follows a request moved to another group and says when that group is back by its own hours, never the general ones; both also after the tab is closed and opened again, as the conversation names the group while the visitor waits (`handoffTeam`), and in the visitor's other tabs. A confirmation text written in the console stays as written while someone can answer.
- **The suggested office is a filled button only while someone of it can answer.** While nobody can, it looks like the others, with its «Suggested» and «Not available now» marks: filled, it looked open, or already chosen.
- **Closing the chat while a request left for the team waits asks whether to keep the conversation.** With the question at the close on (`features.keepAsk`) and the conversation kept only in the open tab, a request left while nobody could answer promised its reply «here», and the close asked nothing: once the tab was closed, the reply reached nobody. The card now says that the request stays active either way and, unless the visitor left a contact with it, that without keeping the conversation its reply can be read only while the tab is open. «No» leaves the request and the conversation as they are, also when the request was left in another tab of the same conversation, even while the card is on screen: a «No» there would otherwise have taken the reply from the tab that asked. While a person is waited for or answers, nothing is asked, as before.
- **An action that may or may not have gone through is not shown as failed.** Where the server cannot tell (`outcome: "unknown"` on the run event `tool.completed`), its step in the chat says «Outcome not confirmed», without the red mark of a failure or the tick of a step done.

### Fixes

- **An e-mail address in an answer is a link.** An address written without a link opens the visitor's mail program, as a phone number calls, and breaks over lines only after a dot, «@» or a dash, never inside a word. Where it is not clearly an address, or only a part of one could be read, it stays text.
- **A landscape phone with large text and the keyboard open keeps the waiting line.** With text at 200 % and 170 px of visible height, «Request left for the team» and its cancel button were cut to a sliver; at 200 px the card that offers a person showed only its top edge. On a window under 480 px high that is short of room, the header now takes one line (the subtitle beside the name where it fits whole) and the message box less padding. The round button to the newest content no longer lies under the header there, showing through behind Close: it is left out while the conversation is lower than the button.

## Per i clienti

### Modifiche

- **La conferma nomina l'ufficio scelto.** Quando il cittadino sceglie un ufficio, la chat risponde «Ho inoltrato la richiesta a: Ufficio Anagrafe» invece di «al team», con l'orario in cui quell'ufficio riprende, e sopra il campo di scrittura si legge «Richiesta lasciata a: Ufficio Anagrafe», anche dopo aver chiuso e riaperto la scheda. Vale in tutte le lingue della chat.
- **L'ufficio consigliato non sembra più già scelto quando è chiuso.** Se nessuno può rispondere, ha lo stesso aspetto degli altri, con le scritte «Consigliato» e «Non disponibile ora».
- **Alla chiusura la chat chiede se conservare la conversazione anche quando c'è una richiesta in attesa.** Vale se la domanda alla chiusura è attiva e la richiesta è stata lasciata quando nessuno poteva rispondere: conservando la conversazione, il cittadino trova la risposta anche dopo aver chiuso il sito. Con «No» la richiesta resta al team, anche se è stata lasciata da un'altra scheda aperta sulla stessa conversazione.
- **Un'azione di cui non si conosce l'esito non risulta più fallita.** Se non si può sapere se l'operazione è andata a buon fine, la chat scrive «Esito non confermato» accanto al passaggio.

### Correzioni

- **Gli indirizzi e-mail nelle risposte sono link.** Si toccano per scrivere, come i numeri di telefono per chiamare, e non vanno più a capo a metà parola.
- **Telefono in orizzontale con testo grande.** Con la tastiera aperta e il testo al 200 % restano leggibili la riga «Richiesta lasciata al team» e il pulsante «Annulla la richiesta», e la scheda per parlare con un operatore mostra la sua domanda. Il pulsante tondo con la freccia non si sovrappone più a quello di chiusura.
