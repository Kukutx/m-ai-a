### Changed

- **Overview, and Usage in the new console, show the daily limit the provider set for the whole organization**, with today's use and when it
  ends at this pace, and alert when it is used up: from then on every site answers with quotes, while the page said that
  each budget lasted the day. A person limited to some sites is told that it is used up, without its figures.
  `GET /v1/admin/usage/ceiling` answers them 403 (`site_scope`).
  `GET /v1/admin/capacity` gives `ceiling` and the alerts `ceiling_used_up` and `ceiling_runs_out_today`
  ([alerts](docs/operations.md#capacity-and-forecast)).

### Fixes

- **Insights' weekly summary leaves out what is written from reserved sources.** A suggested article written from sources
  that only some visitors may read, or that an assistant on `private` or no assistant reads, stays in the console: the
  `insights.digest` webhook gives `suggestion: null` and `suggestionWithheld: true`
  ([webhooks](docs/tools.md#webhooks)). The other suggestions do not name those sources, and a source reserved while the
  analysis runs counts as such.
- **Topic analysis gives a model only the sources it may read.** With assistants on `private` beside others, the model
  that suggests an article and an outside reranker no longer get the text, name or description of a source that an
  assistant on `private` reads, or that no assistant uses ([models](docs/configuration.md)).
- **The confirmation card in the chat shows everything that is sent**: every value, and the whole of a long text. It
  showed the first ten, each up to 200 characters. A long title of a value no longer leaves the value a narrow strip.
- **Webhooks: a 2xx is a delivery, whatever the answer holds.** One longer than 64 KB, or left open, counted as a failure,
  and the event was sent again. An event still waiting when its webhook is disabled reads «not delivered» with the reason, no longer
  «delivered», and failed deliveries are tried again for about 4 hours, as the console says, no longer for 2.
- **Insights counts the days the overview counts.** A figure opened from the overview is the same on the page it opens:
  whole days in the viewer's time zone, and requests for a person of the conversations begun in them.
  `GET /v1/admin/insights` takes `tz` for that; without it, it reads the last `days` times 24 hours as before.
- **Audit log: «To» takes in the whole day when the clocks change.**

## Per i clienti

### Modifiche

- **La Panoramica, e Consumi nella nuova console, mostrano il limite giornaliero di token fissato dal fornitore per tutta l'organizzazione**, quando c'è: quanto ne è stato usato oggi, quando si esaurirà di questo passo e un avviso quando è esaurito.

### Correzioni

- **Riepilogo settimanale delle analisi: gli articoli suggeriti scritti a partire da fonti riservate restano nella console** e non vengono più inviati al webhook.
- **Chat: la richiesta di conferma mostra tutto ciò che verrà inviato**, anche i testi lunghi per intero.
- **Analisi: i valori sono gli stessi della Panoramica**, contati sugli stessi giorni.
- **Webhook: un evento ricevuto non viene più inviato di nuovo** quando la risposta è molto lunga; gli invii non riusciti si ripetono per circa 4 ore.
