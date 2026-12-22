### New

- **The request open in the Inbox shows what happens at once.** What the person writes, and a colleague taking the request over, handing it back or resolving it, reach the open request as they happen, instead of at the next read up to 2.5 s later (8 s for a take-over).
  - **The stream.** The console follows the request on `GET /v1/admin/conversations/{id}/events`: only its organization's and the person's channels, from `Last-Event-ID`, closed after a minute so that a sign-out or a change of role stops it, and at most 24 open at once for one person or key.
  - **Reads besides the stream.** The console reads the request again every 2.5 s while the stream is down, while the assistant answers, or while a channel reply's texts are on their way, and every 15 s otherwise.
  - **A change heard on the stream** is drawn at once when nobody is working on the page; otherwise it is said above the page, and nothing being written is lost.

### Changed

- **A short conversation sits on the reply box.** On a wide monitor a conversation of a few messages stayed under the title with an empty band down to the reply box; it now sits on the reply box, as in a chat. A long one scrolls as before.
- **An answer's «Details» and «Correct this answer» stay together.** On a narrow screen they go under who wrote as one group, so «Correct this answer» no longer stands alone on a line.

### Fixes

- **Inbox on a short tablet screen: the reply box stays whole in sight.** At 944 × 656 with larger text the bar above the Inbox took three rows and the page's title took its own block, so the reply box and «Send» ran off the screen.
  - The bar is now one row that scrolls sideways.
  - With a request open, the page's title steps aside, as on a phone.
  - «More channels» opens its list under its button.
- **Inbox on a tablet: who asks and where from use the column's whole width.** «Show all» had a column of its own beside both lines and cut where the request came from to a few letters; it now sits beside the wait, as on a phone.

## Per i clienti

### Novità

- **La richiesta aperta si aggiorna subito.** Quello che la persona scrive compare nella richiesta aperta appena succede, senza attendere qualche secondo. Lo stesso vale per un collega che la prende in carico, la restituisce all'assistente o la segna come risolta.

### Modifiche

- **Una conversazione breve sta sopra la casella di risposta.** Su uno schermo largo i pochi messaggi stanno vicino alla casella di risposta, come in una chat, senza uno spazio vuoto in mezzo.
- **«Dettagli» e «Correggi questa risposta» restano insieme.** Sugli schermi stretti i due pulsanti di una risposta stanno sotto chi ha scritto, sulla stessa riga.

### Correzioni

- **Su un tablet con il testo grande la casella di risposta e «Invia» restano visibili.** La barra sopra le richieste occupa una sola riga e, con una richiesta aperta, il titolo della pagina si sposta come sul telefono.
- **Su un tablet chi chiede e da dove si leggono per intero.** «Mostra tutto» sta accanto all'attesa.
