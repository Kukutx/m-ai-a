### Changed

- **Quick setup ends with what is still missing, not with «Your assistant is ready».** It says that the assistant was
  created and what to do before publishing it; the items of the readiness check still to complete come first, with a link
  to the whole check, and the code for the website comes after them.
- **Quick setup and New assistant list the starting points in an order that fits the organization.** What serves the
  public comes first, then what serves the organization's own people; for a public administration (Settings, sector)
  Public services is the first. Nothing is chosen in advance, as before. `GET /v1/admin/assistant-templates` returns them
  in this order.
- **Actions, MCP servers and Webhooks say that they are optional.** While its list is empty, each page says what happens
  without it and who prepares it; the line at its top gives an example.
- **The page «Channels» is now «Messaging», in both consoles.** Its address, the API and the permissions stay the same.
  «Channel» still means any place where people write to an assistant, websites included, as in the Inbox's list.
- **A daily limit in tokens says how many answers it is**, in Settings and in the widget editor: an estimate from the
  installation's own last 30 days, shown only once a model has written at least 20 answers. In Italian and Chinese the
  labels of the limit in Settings and on the Overview name the unit, tokens.
- **Both consoles call a model type by the name people see** (Standard, Fast, Private) in alerts, in the readiness check and
  in the table of the model types: they said «alias». The server's settings and scripts that whoever manages the server
  looks for stand under «Technical details» instead of in the sentence.

### Fixes

- **Settings: the weekly insights digest says when nobody receives it.** Ticked while no active webhook has that event, it
  says that the summary reaches nobody, with a link to add a webhook.

## Per i clienti

### Modifiche

- **Configurazione rapida: alla fine dice che cosa manca.** Prima diceva «Il tuo assistente è pronto.» anche con punti
  bloccanti aperti. Ora l'assistente risulta creato, i punti da completare prima della pubblicazione vengono per primi e
  il codice per il sito viene dopo.
- **I modelli di partenza seguono il tipo di organizzazione.** Per una pubblica amministrazione il primo è quello dei
  servizi pubblici; nessuno è scelto in anticipo.
- **Azioni, Server MCP e Webhook dicono di essere facoltativi.** Finché l'elenco è vuoto, la pagina spiega che cosa succede
  senza e chi li prepara.
- **La pagina «Canali» si chiama ora «Messaggistica».** È la pagina di Telegram, WhatsApp e degli altri servizi di
  messaggistica; l'indirizzo non cambia. In **Richieste all'operatore**, **Canali** elenca come prima anche i siti.
- **Limite giornaliero di token: sotto il campo si legge a quante risposte corrisponde**, in **Impostazioni** e nel widget.
  È una stima calcolata sulle risposte degli ultimi 30 giorni; finché sono troppo poche non compare.
- **Meno parole tecniche.** Gli avvisi della **Panoramica** e la **Verifica prima della pubblicazione** parlano di «tipo di
  modello» con il suo nome (Standard, Veloce, Privato); le impostazioni del server da indicare a chi lo gestisce sono sotto
  **Dettagli tecnici**.

### Correzioni

- **Riepilogo settimanale delle analisi:** se nessun webhook lo riceve, le **Impostazioni** lo dicono sotto la casella, con
  il link per aggiungerne uno.
