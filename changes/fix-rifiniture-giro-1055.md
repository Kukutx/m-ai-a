### Changed

- **The chat header's button to ask for a person is a headset.** A lone figure, the icon it had, reads as a personal area or a sign-in on many sites. In the expanded panel on a computer the button also shows its name in words ("Talk to a person", or the label set for it); on a phone and in the narrow panel it stays an icon, so the assistant's name keeps its room. Its name for screen readers, its dot for the team's hours and what it does are unchanged.

### Fixes

- **The line under an answer sits right under it.** The line with the author and the time ("Assistant · AI · 21:05") now sits in the answer's row with its copy button: after the copy and rating icons, or, with rating as text, at the start of the copy button's part. Before, it came under the whole message, below the sources and the quick replies, far from the answer it belongs to. On hover (the default) it takes no room of its own, so nothing moves when it shows. The assistant's name shows whole or not at all: where it does not fit, the line reads "AI · 21:05". While an answer is written it has no line; it comes with the copy button. The quick replies under an answer and the suggested questions on the start screen are at most as wide as the visitor's own messages (the whole width on a narrow panel with large text).
- **The chat panel no longer shifts out of reach.** A screen reader or find-in-page moving to an earlier answer, or to a link on the start screen, could push the whole panel up inside its frame: the header out of sight and no way to scroll it back. The labels only read out now stay inside the conversation.
- **The end of the conversation stays in view when an answer's quick replies come.** When the visitor was at the end of the conversation, the copy and rating row and the quick replies of a finished answer could stop under the message box, on a phone most of all. The conversation now stays at its end, as long as the answer's first words stay in view; a long answer does not move when it ends, and a visitor who scrolled up stays where they are.
- **Phone numbers in answers can be tapped to call.** A number the answer names as a phone number ("Telefono: 035 000000", "chiama il numero verde 800 000 000", a "Telefono" column of a table, a number after ☎ or 📞, or one written with its country code, "+39 …") opens the phone app, in place; a link the model writes to a `tel:` address works too. A number alone stays text, as do dates, years, prices, fax numbers, tax ids and case numbers: a number with nothing that names it as a phone number may be anything. A link to call named by another number shows the number it calls.

## Per i clienti

### Modifiche

- **Il pulsante per parlare con un operatore ha l'icona delle cuffie.** L'icona con la sagoma di una persona, usata finora, su molti siti indica l'area personale o l'accesso. Nella chat allargata su computer il pulsante mostra anche la scritta «Parla con un operatore» (o il testo impostato); sul telefono e nella chat stretta resta solo l'icona, per lasciare spazio al nome dell'assistente.

### Correzioni

- **La riga sotto una risposta è subito sotto la risposta.** La riga con l'autore e l'ora («Assistente · IA · 21:05») ora sta nella riga del pulsante Copia, dopo le icone di valutazione, invece che sotto le domande suggerite. Quando compare al passaggio del mouse non sposta nulla. Il nome dell'assistente si vede intero oppure non si vede: se non c'è spazio la riga mostra «IA · 21:05». Le domande suggerite sono larghe al massimo quanto i messaggi del visitatore.
- **Il riquadro della chat non si sposta più fuori vista.** Con un lettore di schermo o con la ricerca nella pagina il riquadro poteva salire e nascondere l'intestazione, senza modo di riportarlo giù. Ora resta fermo.
- **La fine della conversazione resta in vista quando arrivano le domande suggerite.** Su un telefono le icone di valutazione e le domande suggerite di una risposta appena completata potevano restare nascoste sotto la casella di scrittura. Ora la conversazione resta in fondo, finché l'inizio della risposta resta visibile.
- **I numeri di telefono nelle risposte si possono toccare per chiamare.** Un numero che la risposta presenta come telefono («Telefono: 035 000000», «numero verde 800 000 000», una colonna «Telefono» di una tabella, un numero con il prefisso internazionale «+39») apre l'app del telefono. Un numero da solo resta testo, come le date, gli anni, i prezzi, i numeri di fax, i codici fiscali e i numeri di pratica.
