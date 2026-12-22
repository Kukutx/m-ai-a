### Changed

- **What can be done with a row of a list looks the same in every row and every list of the classic console.** On a small laptop and on a phone the secondary actions (Edit, History, Embed, Deliveries…) are icons, with their name on hover, on keyboard focus and for screen readers; on a large screen they are words, as before. Delete, Revoke and a page's main action always keep their word. All stand on one line, equally tall, however long the row's other texts are, unless large text in a small window leaves no room for the columns beside them, in Offices, Quick replies and the passkeys of My account too, and pointing at a row no longer draws its buttons as boxes while the other rows show none. On a touch screen each is at least 44 px.
- **Settings on a wide screen: its cards fill two or three columns that end together.** No column goes on beside empty ones, each card keeps its place when it is opened or grows, and the Tab key follows the columns, one after the other.
- **A long form's save bar stays at the bottom of the window only while there are changes to save.** With nothing changed it rests at the end of its form, over no field. After a save it stays five seconds to say when it was saved. On a phone it is one row, the state and Save; «Restore the default look» and «Remove single sign-on» stand at the end of their form, and an error takes a third of the screen at most, then it scrolls. The type of organization has the same bar.

### Fixes

- **Overview's figures keep their words whole with larger text.** With the browser's text at 125 % on a 1366 px screen the five figures cut words and ran under their icons; they now stand as three and two.
- **One conversation, one question and one page more are said as one**, in Overview, in Insights and where a model or a server says what uses it.
- **Team in the provider's own organization shows each operator's platform role, and so does their account card.** Every operator was shown as Viewer, in a menu whose choices the server refuses. The role is now read there and still changed in the provider's console. The row offers no limit to some sites either: the server never applies one to an operator. The card no longer adds the organization's name, which was cut there. `GET /v1/admin/users` and `GET /v1/admin/me` carry it as `platformRole`, for that organization's people only.
- **Search glossary: «Remove» stands in its group's row,** beside the group's language, instead of on a line of its own above «Add group».
- **API keys: Rename and Revoke stand on one line,** each under the same action of the row above.
- **Overview's figures are level.** Every number stands on one line whatever the length of its label, in «Health and forecast» too, where the tiles are wider and no longer end in a row of one. «Who answered» is a figure like the others: the share of the most used kind, with the other kinds below.
- **Single sign-on: the example of the issuer's address stands under its box, where it wraps.** Inside the box it was cut on a phone.
- **The message of a save no longer covers Save.** On every screen but a phone it stood for five seconds over the save bar's button and over «Saved at …», or «Unsaved changes» for whoever went on typing. It now stands above the bar, or above any other bar it would cover, does not move when the bar comes or goes, and leaves at the next change or with its page, so «Saved» never stands over a form changed again or over another page's.
- **Overview's figures leave no number or short word alone on a line,** and the lines under a number use the whole tile. On a phone a figure with nothing to compare with keeps no empty line.
- **Closing a person's sites (Team) with a choice not saved asks first,** as the other dialogs do. The choice was lost without a word.
- **My account tells a provider's operator where their own sign-in is.** It said they had signed in with an admin key.
- **What Save answers in a dialog shows above Save, wherever the form is scrolled.** An error that names no field (no network, a refusal by the server) was written at the end of the form, out of sight. A long one scrolls in a third of the dialog, so the field it speaks of stays in view, on a phone held sideways too.

## Per i clienti

### Modifiche

- **Le azioni di ogni riga sono uguali in tutti gli elenchi della console.** Su un portatile piccolo e sul telefono le azioni secondarie (Modifica, Cronologia, Incorpora…) sono icone, con il nome al passaggio del mouse e con la tastiera; su uno schermo grande restano parole. Elimina e Revoca hanno sempre la loro parola. Le azioni stanno su una sola riga e sono alte uguali.
- **Impostazioni su uno schermo largo: i riquadri riempiono due o tre colonne che finiscono insieme,** senza spazi vuoti; un riquadro che si apre non sposta gli altri in un'altra colonna.
- **La barra Salva resta in fondo allo schermo solo quando ci sono modifiche da salvare.** Senza modifiche sta alla fine del modulo e non copre i campi; dopo un salvataggio resta visibile cinque secondi con l'ora. Sul telefono è una sola riga e un errore non copre più di un terzo dello schermo.

### Correzioni

- **Panoramica: con il testo più grande le parole dei riquadri restano intere** e non finiscono sotto le icone.
- **«1 conversazione», «1 domanda»:** Panoramica e Analisi usano il singolare quando si tratta di uno solo.
- **Glossario di ricerca: «Rimuovi» sta nella riga del suo gruppo,** accanto alla lingua, e non più da solo sopra «Aggiungi gruppo».
- **Chiavi API: Rinomina e Revoca stanno sulla stessa riga,** allineate con quelle delle altre chiavi.
- **Panoramica: i numeri dei riquadri stanno tutti sulla stessa linea,** anche in «Stato e previsioni»; «Chi ha risposto» mostra per prima la quota più alta, con le altre sotto.
- **Accesso unico (SSO): l'esempio dell'URL dell'emittente sta sotto il campo** e sul telefono si legge per intero.
- **L'avviso «Salvato.» non copre più il pulsante Salva** né lo stato accanto: sta sopra la barra e sparisce alla modifica successiva.
- **Utenti e accesso: la scelta dei siti di una persona non si perde più** chiudendo la finestra senza salvare: la console lo chiede prima.
- **Nelle finestre di modifica la risposta di Salva si vede sempre,** sopra il pulsante: un errore non resta più nascosto in fondo al modulo.
