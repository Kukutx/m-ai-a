### Changed

- **An answer looks the same while it is written as when it is done.** A bold, an italic or a code begun is drawn as such from
  its first word («**+39 035 123 456**» too), and a table from its first row; a link half written and the sign of a list, a heading or a quote are held
  back until it is known what they are. The `**` showed until the pair was closed. The text kept and copied is unchanged.
- **More of an answer's Markdown is read as it is meant, also in the answers kept.** `***words***` is bold and italic, a bold may
  stand in an italic and an italic at a bold's end, a table may begin right under a line of text and have a single dash
  beside a colon (`:-:`). A star that marks a note stays a star: «22 €\*», «(\*)», «10 €\*\*», `*.pdf`.
- **While a person answers, the title of the chat is that person.** Their name in the title's own size, whole, on two even
  lines if needed, also with larger text; a person's icon in place of the widget's picture (which may be a mascot or the
  assistant's face); «Person from the team» under it where there is room. The person button, of no use then, leaves its
  room to the name. The header keeps one height before, during and after; a screen reader hears the whole sentence
  («You're talking to …»), and the chat window keeps the assistant's name. In an Arabic chat a name in Latin letters stands
  beside the icon too.

### Fixes

- **A page opened while the server restarts gets its chat button.** The widget asked for its settings once, so a page opened in
  those seconds stayed without the button until it was loaded again. It now asks again after 5, 10, 20 … seconds, for about
  5 minutes, and the button comes by itself. A site the widget does not allow is asked once, as before. The page's `error`
  event comes once, then `ready`.
- **«Yes, talk to a person» and «No» no longer make the conversation jump.** The card went first and the notice came after,
  so the conversation dropped by the card's height, the round button «latest messages» flashed and the text scrolled back.
  Both now change in one frame, with the end held.
- **The conversation no longer drops and comes back when a person joins or the office closes the request**, and the round
  button «latest messages» no longer flashes over their greeting or over what the visitor just sent. The line that goes, the
  notice, the greeting and the header change in one frame. Whoever reads further up is not moved.
- **What a page asked for while the chat could not load is not done later.** `MAiA.open()` or a press that failed stayed in
  the queue: once the server was back, resting on the button opened the chat, and pressing it opened and closed it. The page
  is told by `error`, as before, and the next press opens the chat; two impatient presses open it too.
- **A screen reader hears who joined and then their greeting**; when both came together it read the greeting alone.
- **An answer's stream cut again and again by a proxy is opened again after a pause**, longer each time, not in a loop.
- **The open menu no longer covers the last line of a long title**, and «Descrivere la richiesta…» fits its box on a phone
  with larger text.
- **An answer stopped half-way no longer keeps an open `**`** or half a link, on the page, in Home's «Continue the conversation»
  and in the downloaded conversation.
- **«New conversation» is in view when the office closes the request**, for whoever is at the end of the conversation; it was
  just below it. Whoever reads further up is not moved.
- **The words of the menu start on one line.**
- **Behind a proxy that cuts every stream, a chat with a person asks for theirs every 2.5 seconds at most**; it asked ten
  times a second. One that lasted is opened again at once, as before.
- The chat's file is 6 KB larger (its limit is 316 KB), the loader 58 B (its limit is 9 KB gzip).

## Per i clienti

### Correzioni

- **Il pulsante della chat compare da solo anche se la pagina è stata aperta mentre il servizio si riavviava.** Prima
  bisognava ricaricarla.
- **La risposta si legge già ordinata mentre viene scritta.** Grassetti, elenchi e collegamenti non mostrano più i loro segni
  (per esempio i doppi asterischi), nemmeno se si interrompe la risposta. Gli asterischi che rimandano a una nota
  («22 €*») restano.
- **Scegliendo se parlare con un operatore la conversazione resta ferma.** Prima scendeva di colpo e poi risaliva.
- **Quando risponde un operatore, il titolo della chat è il suo nome**, intero anche con i caratteri ingranditi, con l'icona di
  una persona e, se c'è spazio, «Persona del team». L'intestazione non cambia più altezza quando l'operatore arriva o esce;
  poi torna il nome dell'assistente.
- **La conversazione resta ferma anche quando l'operatore arriva, quando la richiesta viene chiusa e quando si invia il messaggio
  successivo**: niente più scatti, né il pulsante rotondo che appariva per un attimo sopra le parole.
- **Il menu aperto non copre più l'ultima riga di un titolo lungo.**
- **Quando l'ufficio chiude la richiesta il pulsante «Nuova conversazione» è subito visibile.**
