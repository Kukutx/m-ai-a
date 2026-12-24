### Changed

- **The Inbox shows a request as its notification comes, without a reload.** The list, the numbers beside the views, the one
  in the menu and the one in the tab's title change together, usually within a second or two, also for people who
  read conversations and do not answer. Before, the list was read every 8 seconds, so it could come after them.
- **Nothing moves under one's hand.** While the pointer is over the Inbox's list, or a row has the focus, however long, the
  rows stay in their places: what changed in a row shows in it, one that is no longer in the list turns pale, and a button
  says how many came in above («2 new requests ↑»). They take their places as soon as the hand has gone, or when the button
  is pressed. The same in Conversations («1 new conversation ↑»), also for someone further down the page.
- **Overview and Conversations keep up by themselves.** Overview's figures, its chart and «Needs attention» change in their
  place, within about 10 seconds. Conversations follows at once what happens in a request, and reads again every 30 seconds
  for what the assistant answers alone. Filters, selection and focus stay.
- **A tab nobody looks at reads only the number in its title**; the page reads what changed as soon as someone looks at it, as
  when the connection is back or a dialog closes. Requests that came meanwhile light up then.
- **Nothing changes by itself while a dialog is open or the console asks whether to leave what is written**; what came
  meanwhile is there as soon as the person goes on.
- **Fewer requests to the server in quiet times, and no rush in busy ones.** While the console's stream is open the Inbox
  checks once a minute instead of every 8 seconds; open tabs ask for the shared number once. Several requests that come
  together are read at once; while they keep coming, every two or three seconds. Each console reads at a moment of its own,
  one thing after the other, so many people at work do not fill the server at the same instant. Without the stream it checks
  every 8 seconds, as before.
- **A tab nobody has looked at for a minute keeps no connection of its own** for the request open in it, and follows it again as
  soon as someone looks.
- **A server that refuses is asked less and less**: again after about 8, 12 and then 20 seconds, whatever happens
  meanwhile, and within 5 seconds for someone who comes back to the page. One that takes longer than 15 seconds is waited for
  longer the next time, up to a minute.
- The new console's preview reads its Overview again each minute and when the window is looked at again.
- API: the events of `GET /v1/admin/conversations/events` say in `request` whether the request itself changed (asked for,
  taken over, closed) or only a message was written; the stream tells of a conversation deleted too, and ends within about
  15 seconds when the caller's role or sites change. Its `X-Stream-Rights` header is an opaque mark of them: when it is
  another one than before, read again what is shown.

### Fixes

- **Live updates start again by themselves after the computer slept or the network dropped.** A stream that had gone silent
  was taken for open; now one silent for 40 seconds is opened again, and at once when the tab is shown or the network is back.
- **The number in the menu is right in every tab** also while the tab that follows the stream for all is in the background, or
  once its sign-in has ended.
- **Ticked requests keep the focus on their buttons** when the list is read again.
- **A press on a view or a figure is no longer lost** when its number changes at that very moment.

## Per i clienti

### Modifiche

- **Le richieste compaiono nell'elenco insieme alla notifica: non serve più ricaricare la pagina.** L'elenco, i numeri accanto
  alle viste, quello nel menu e quello nel titolo della scheda cambiano insieme.
- **Niente si sposta sotto il puntatore.** Finché sei sull'elenco le righe restano al loro posto; una richiesta che non ne fa
  più parte diventa più chiara, e un pulsante dice quante ne sono arrivate, ad esempio **2 nuove richieste ↑**.
- **Tornando alla scheda della console, o quando torna la connessione, l'elenco è subito aggiornato.**
- **Anche Panoramica e Conversazioni si aggiornano da sole**, senza far perdere il punto a chi sta leggendo.

### Correzioni

- **Gli aggiornamenti riprendono da soli dopo la sospensione del computer o una caduta della rete.**
