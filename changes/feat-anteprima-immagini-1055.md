### Fixes

- **The widget editor's preview shows pictures on other sites.** A picture set as an `https://` address on another site (the button's image, the header image, the image beside the answers, the picture in the welcome message, the Mascot style's pictures) shows in the preview as the widget shows it on the website, loaded by your browser straight from that site. Each one shows in a small frame of its own (`/admin/preview-picture`), a document with no script that loads only that picture, so the console itself still loads images only from this server. An address that is not `https://` still shows a picture frame, with the line under the preview; a picture that does not load shows the picture frame inside its place. A browser that does not send Fetch Metadata (`Sec-Fetch-*` headers; every current browser does, over `https://` or on `localhost`) shows the picture frame, as before.

## Per i clienti

### Correzioni

- **L'anteprima del widget mostra le immagini di altri siti.** Un'immagine indicata con un indirizzo `https://` di un altro sito (l'immagine del pulsante, dell'intestazione, accanto alle risposte, nel messaggio di benvenuto, le immagini dello stile Mascotte) compare nell'anteprima della console come il widget la mostra sul sito, caricata dal browser direttamente da quel sito. La console continua a caricare immagini solo dal proprio server.
