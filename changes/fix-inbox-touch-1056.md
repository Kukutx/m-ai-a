### Changed

- **The Inbox opens on one's own groups.** Someone who belongs to at least one group (or office) sees its requests and
  the general queue; «All groups» is one press away and says how many wait in all. The last choice is kept in that
  browser. Someone without a group sees everything, as before, and a request of another group still opens from its
  address or an alert. `GET /v1/admin/me` gives `teams.mine`, how many groups the caller belongs to.
- **«My groups» leaves out nothing one would miss.** `team=mine` (the list, the counts and `waitingBySite`) also has the
  requests the caller handles, whatever their group, and those of a group where nobody may answer, which already
  alerted everybody; never one of a site the person does not work on. When nobody waits for one's groups, or nobody for
  long enough to be in «Unanswered», the page says so of one's groups and offers «All groups» with their number.
- **The Inbox fits the window and stays in it.** With the installation's frame on or off, only the list and the open
  conversation scroll, each with a thin bar that takes no room from the text. The menu, the frame's band and its footer
  are where they are on every other page: a menu taller than the window goes by with the page, the footer comes after it,
  and the reply box stays in sight, also under the line about a newer console.
  In a window up to 760 px high (950 with text at 125 %) the page's title gives its room to the conversation (the menu and
  the list say where one is; screen readers still read it).
- **The Inbox's column of views always shows whole**, with Available, Alerts, Unanswered after and Quick replies at its
  bottom. Where the channels do not all fit, the one chosen and as many of those with requests waiting as there is room for
  stay in sight; the others are under «More channels», with how many wait there, and its list opens beside it.
- **In a window narrower than 1280 px (1500 px with the browser's text at 125 %) and on a phone the list's title opens the
  views in a panel**, in place of a bar cut at the screen's edge. «My groups» and the channel chosen are named above the
  list, with × to remove them. The second press of a double click on the title chooses no view.
- **«My groups» says that requests without a group are there too**, under its name; what else it holds is in its tip.
- **On a laptop the conversation has a short header**: the title, the buttons, and the wait and the reason on one line;
  «Show all», at the title's end, opens the rest, which only informs, so more messages are in sight. The buttons are always
  in sight. Wider conversations keep their header.
- **Available, Alerts, Unanswered after and Quick replies are four rows of one kind**, with their icon, the text of the
  views above them and their value at the end: Alerts says whether they are on for this computer.
- **A request's title takes two lines in the Inbox before «…».** It was cut after one, so requests that start with the
  same words looked alike. The rows of a list keep one height whatever their titles' length and with or without a group,
  which is named beside the channel, and a list of short titles stays compact. A row with something more to say (a contact
  left, written outside hours) has a line for it.

### Fixes

- **Opening the Inbox no longer moves the page one leaves.** It went down by 12 px for a moment while the Inbox was read.
- **An open request in the Inbox no longer shakes.** At some window widths a reason just too long for its line made the
  head of the conversation change height on every frame, and the messages under it with it. «Show all» now keeps its room
  while it is not needed.
- **Ticking a request no longer moves the list.** The actions for the requests ticked take the place of the list's title
  and search (on a phone, the bottom of the screen) and of nothing else, so a second tick hits the request it is on and a
  notice under them stays readable. Requests can be ticked
  only in the views where something can be done to several: in Resolved the bar said «nullnull».
- **The column of views holds still when a request is opened or the view changes.** «Available» went away and came back
  each time, and the channels were laid out again under the eyes.
- **Quick replies open at the height they keep**, not in two steps, and inside the conversation in a low window too; and **«Show all» stays where it was pressed**.
- **The bar of channels no longer jumps between 901 and 1180 px.** At some widths it measured itself with the numbers it
  had before and was laid out again on every frame. The panel of views replaces it.
- **The knob of «Available» is in the middle of its switch**, and turning it off moves nothing: what «away» means shows
  over the rows, and screen readers read it with the switch.
- **«Available» always says what is stored.** Pressed again while the first press was being saved, the second was lost:
  the last one counts now. A change that could not be saved left the switch as pressed: it goes back. While the state
  could not be read the switch showed as off, as if one were away: the row says so, without a switch.
- **The keyboard's focus stays on a view of the Inbox when the list updates.** It was lost every 8 seconds.
- **A request opened by its address is in its place at once.** With a slow answer the Inbox stood 68 px lower, under
  «Loading…», and jumped up when the messages came.
- **Taking over a request leaves the conversation where it was being read.** On a slow connection the greeting that a
  take-over sends moved it to its end. A new message of the person, and the reply one sends, are still brought in sight,
  the reply now also when it was sent from further up and the page was drawn again before it was read.
- **No word of the column of views is broken in two** with larger text in the browser.
- **On a touch screen the «?» of a help text answers on 44 × 44 px** (it was 42 × 34) and takes no tap from the field,
  button or link beside it: its circle looks as before. Between two fields with the text at 100 %, where they leave less
  than 44 px, the target is as tall as the space (41 px).

## Per i clienti

### Modifiche

- **Le Richieste all'operatore si aprono sui propri uffici.** Chi fa parte di almeno un ufficio vede subito le
  richieste dei suoi e quelle della coda generale; **Tutti gli uffici** è a un clic e dice quante persone attendono in
  tutto. L'ultima scelta resta in quel browser. Restano sempre in vista anche le richieste che si sono prese in carico,
  di qualunque ufficio siano, e quelle di un ufficio in cui nessuno può rispondere. Sotto **I miei uffici** è scritto che
  ci sono anche quelle senza ufficio.
- **Le Richieste all'operatore stanno intere nella finestra.** Scorrono solo l'elenco e la conversazione, ognuno con una
  barra sottile, e la colonna di sinistra mostra sempre anche le sue ultime voci. Se i canali sono molti, restano in
  vista quelli con richieste in attesa che ci stanno; gli altri sono in **Altri canali**, con il numero di chi attende.
- **Su un portatile piccolo, su un tablet e sul telefono le viste si aprono dal titolo dell'elenco**, in un riquadro che
  le mostra tutte: prima erano una barra tagliata sul bordo dello schermo.
- **Sullo schermo di un portatile si leggono più messaggi**: l'intestazione della conversazione è più bassa, con i
  pulsanti sempre in vista, e **Mostra tutto** apre le altre informazioni.
- **Disponibile, Avvisi, Senza risposta dopo e Risposte rapide sono quattro righe uguali**, con il loro valore in fondo:
  **Avvisi** dice se sono attivi su questo computer.
- **Nelle Richieste all'operatore il titolo di una richiesta occupa fino a due righe** prima dei puntini: le richieste
  che iniziano con le stesse parole si distinguono a colpo d'occhio. L'ufficio è scritto accanto al canale, e le righe
  hanno la stessa altezza con titoli lunghi o corti, con o senza ufficio.

### Correzioni

- **La conversazione aperta nelle Richieste all'operatore non trema più.** Con certe larghezze della finestra un motivo
  della richiesta appena più lungo della riga faceva cambiare altezza di continuo all'intestazione, e con lei ai messaggi.
- **Selezionare più richieste non sposta più l'elenco**: le azioni prendono il posto del titolo e della ricerca, e sul
  telefono stanno in fondo allo schermo. Così il secondo clic cade sulla richiesta giusta.
- **Una richiesta aperta da un collegamento o da un avviso è subito al suo posto**: prima, con la rete lenta, il riquadro
  compariva più in basso e poi saliva.
- **Prendere in carico una richiesta non sposta più la conversazione che si sta leggendo**: con la rete lenta il saluto
  automatico la portava in fondo. I nuovi messaggi della persona e la risposta inviata restano sempre in vista.
- **Le risposte rapide si aprono in un solo passo e «Mostra tutto» resta sotto il puntatore.**
- **L'interruttore Disponibile è disegnato al centro e premerlo non sposta più nulla.** Mostra sempre lo stato salvato:
  conta l'ultima pressione anche se la prima si sta ancora salvando, e se il salvataggio non riesce torna com'era.
- **Dal telefono il «?» di un testo di aiuto si tocca più facilmente**, senza premere per errore il campo o il pulsante
  accanto.
