### Changed

- **The Inbox shows a request as soon as its notification comes, without a reload.** The list, the numbers beside the views,
  the one in the menu and the one in the tab's title change together, within about a second, in every open tab, also for
  people who read conversations and do not answer. Before, the list was read every 8 seconds, so it could come after them.
- **A tab one comes back to, a connection that is back and a dialog that closes read at once** what changed meanwhile.
  Requests that came while nobody looked light up then.
- **Overview and Conversations keep up by themselves.** Overview's figures, its chart and «Needs attention» change in their
  place. New conversations come in at the top of the list; to someone further down, or at a row, a button says how many
  there are («1 new conversation ↑») and nothing moves until it is pressed. Filters, selection and focus stay.
- **Nothing changes by itself while a dialog is open or the console asks whether to leave what is written**; what came
  meanwhile is there as soon as the person goes on.
- **Fewer requests to the server.** While the console's stream is open, the Inbox checks about once a minute instead of every
  8 seconds; several requests that come together are read at once; open tabs ask for the shared number once.
- The new console's preview reads its Overview again each minute and when the window is looked at again.
- API: the events of `GET /v1/admin/conversations/events` say in `request` whether the request itself changed (asked for,
  taken over, closed) or only a message was written.

### Fixes

- **Live updates start again by themselves after the computer slept or the network dropped.** A stream that had gone silent
  was taken for open; now one silent for 40 seconds is opened again, and at once when the tab is shown or the network is back.
- **The number in the menu is right in every tab** also while the tab that follows the stream for all is in the background.
- **Ticked requests keep the focus on their buttons** when the list is read again.

## Per i clienti

### Modifiche

- **Le richieste compaiono nell'elenco appena arrivano, insieme alla notifica: non serve più ricaricare la pagina.** L'elenco,
  i numeri accanto alle viste, quello nel menu e quello nel titolo della scheda cambiano insieme, in ogni scheda aperta.
- **Tornando alla scheda della console, o quando torna la connessione, l'elenco è subito aggiornato.**
- **Anche Panoramica e Conversazioni si aggiornano da sole.** Chi sta leggendo più in basso non perde il punto: un pulsante,
  ad esempio **1 nuova conversazione ↑**, porta alle ultime arrivate.

### Correzioni

- **Gli aggiornamenti riprendono da soli dopo la sospensione del computer o una caduta della rete.**
