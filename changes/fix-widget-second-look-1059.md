### Changed

- **An answer looks the same while it is written as when it is done.** A bold, an italic or a code begun is drawn as such from
  its first word, and a table from its first row; a link half written and the sign of a list, a heading or a quote are held
  back until it is known what they are. The `**` showed until the pair was closed. The text kept and copied is unchanged.
- **More of an answer's Markdown is read as it is meant, also in the answers kept.** `***words***` is bold and italic, a bold may
  stand in an italic and an italic at a bold's end, a table may begin right under a line of text and have a single dash
  beside a colon (`:-:`). A star that marks a note stays a star: «22 €\*», «(\*)», «10 €\*\*», `*.pdf`.
- **The header keeps one height when a person joins and leaves, and names them whole.** It shows a person's icon and the name,
  on two lines if needed, also with larger text; a screen reader still hears the whole sentence («You're talking to …»).

### Fixes

- **A page opened while the server restarts gets its chat button.** The widget asked for its settings once, so a page opened in
  those seconds stayed without the button until it was loaded again. It now asks again after 5, 10, 20 … seconds, for about
  5 minutes, and the button comes by itself. A site the widget does not allow is asked once, as before. The page's `error`
  event comes once, then `ready`.
- **«Yes, talk to a person» and «No» no longer make the conversation jump.** The card went first and the notice came after,
  so the conversation dropped by the card's height, the round button «latest messages» flashed and the text scrolled back.
  Both now change in one frame, with the end held.
- **An answer stopped half-way no longer keeps an open `**`** or half a link, on the page, in Home's «Continue the conversation»
  and in the downloaded conversation.
- **«New conversation» is in view when the office closes the request**, for whoever is at the end of the conversation; it was
  just below it. Whoever reads further up is not moved.
- **The words of the menu start on one line.**
- The chat's file is 4.5 KB larger (its limit is 314 KB), the loader 58 B (its limit is 9 KB gzip).

## Per i clienti

### Correzioni

- **Il pulsante della chat compare da solo anche se la pagina è stata aperta mentre il servizio si riavviava.** Prima
  bisognava ricaricarla.
- **La risposta si legge già ordinata mentre viene scritta.** Grassetti, elenchi e collegamenti non mostrano più i loro segni
  (per esempio i doppi asterischi), nemmeno se si interrompe la risposta. Gli asterischi che rimandano a una nota
  («22 €*») restano.
- **Scegliendo se parlare con un operatore la conversazione resta ferma.** Prima scendeva di colpo e poi risaliva.
- **Il nome dell'operatore che risponde si legge per intero, anche con i caratteri ingranditi**, e l'intestazione della chat non
  cambia più altezza quando l'operatore arriva o esce.
- **Quando l'ufficio chiude la richiesta il pulsante «Nuova conversazione» è subito visibile.**
