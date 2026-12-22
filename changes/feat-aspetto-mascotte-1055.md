### Before you upgrade

- Nothing to migrate. To offer the Mascot look with the installation's own character, publish its pictures on the server (as the sign-in page's images, e.g. under `/immagini/`) and set `WIDGET_MASCOT_BUTTON`, `WIDGET_MASCOT_BUTTON_MOVING`, `WIDGET_MASCOT_HEADER`, `WIDGET_MASCOT_MESSAGE` and `WIDGET_MASCOT_WELCOME`. Unset, the style uses each widget's own pictures. Sites with a Content-Security-Policy that show the Mascot style need the pictures' host in `img-src` (the assistant server for addresses starting with `/`; see the website integration guide). A rollback to 1.0.54 refuses to save a widget with the Mascot style (the widget's other settings are kept); widgets saved with it show the default look there.

### New

- **A second look for the chat: Mascot.** A new style in the widget editor (**Style → Mascot**), next to Default, Institutional, Minimal and Rounded, off unless chosen: the default look stays as it is. It puts a character on the chat button (its picture with the button text beside it, 64 px, moving once when a page opens where a moving version is given), its mark in the header (in the site's colour) and beside the answers, and the character above the greeting on the welcome page. The pictures are the widget's own (button, header, beside the answers, start screen); where it sets none, the ones the installation provides (`WIDGET_MASCOT_*`, see `docs/configuration.md`). Choosing the style switches the start to the welcome page; the button style, size and start can still be changed. The editor's preview shows the look with the installation's pictures.
- **The demo page compares the looks.** `/demo` has a bar «Widget look: As set · Mascot» (in Italian on Italian pages) that shows the same widget in its saved look or in the Mascot look, without changing its settings (`?preset=mascot`).
- **A page's `data-preset` is now also asked of the server** (`GET /v1/widgets/{id}/config?preset=…`), so `data-preset="mascot"` brings the mascot's pictures too; an unknown name is ignored.

## Per i clienti

### Novità

- **Un secondo aspetto per la chat: Mascotte.** Nell'editor del widget c'è un nuovo stile (**Stile → Mascotte**), accanto a Predefinito, Istituzionale, Essenziale e Arrotondato; resta spento finché non lo si sceglie, e l'aspetto predefinito non cambia. Mette un personaggio sul pulsante della chat (la sua immagine con il testo del pulsante accanto, 64 px, che si muove una volta all'apertura della pagina se c'è la versione animata), il suo marchio nell'intestazione (nel colore del sito) e accanto alle risposte, e il personaggio sopra il saluto nella pagina di benvenuto. Le immagini sono quelle indicate nel widget; dove non ce ne sono, quelle fornite dall'installazione. Scegliendo lo stile, l'avvio passa alla pagina di benvenuto; lo stile e la dimensione del pulsante e l'avvio si possono comunque cambiare. L'anteprima dell'editor mostra l'aspetto con le immagini dell'installazione.
- **La pagina demo confronta gli aspetti.** In `/demo` una barra «Aspetto del widget: Come impostato · Mascotte» mostra lo stesso widget con l'aspetto salvato o con l'aspetto Mascotte, senza cambiarne le impostazioni.
