### Fixes

- **Insights' weekly summary leaves out what is written from reserved sources.** A suggested article written from sources
  that only some visitors may read, or that only assistants on `private` read, stays in the console: the
  `insights.digest` webhook gives `suggestion: null` and `suggestionWithheld: true`
  ([webhooks](docs/tools.md#webhooks)).
- **Topic analysis gives a model only the sources it may read.** With assistants on `private` beside others, the model
  that suggests an article and an outside reranker no longer get the text, name or description of a source that only
  the assistants on `private` read ([models](docs/configuration.md)).
- **The confirmation card in the chat shows everything that is sent**: every value, and the whole of a long text. It
  showed the first ten, each up to 200 characters.
- **Webhooks: a 2xx is a delivery, whatever the answer holds.** One longer than 64 KB counted as a failure, and the event
  was sent again. An event still waiting when its webhook is disabled reads «not delivered» with the reason, no longer
  «delivered», and failed deliveries are tried again for about 4 hours, as the console says, no longer for 2.
- **Insights counts the days the overview counts.** A figure opened from the overview is the same on the page it opens:
  whole days in the viewer's time zone, and requests for a person of the conversations begun in them.
  `GET /v1/admin/insights` takes `tz` for that; without it, it reads the last `days` times 24 hours as before.
- **Audit log: «To» takes in the whole day when the clocks change.**

## Per i clienti

### Correzioni

- **Riepilogo settimanale delle analisi: gli articoli suggeriti scritti a partire da fonti riservate restano nella console** e non vengono più inviati al webhook.
- **Chat: la richiesta di conferma mostra tutto ciò che verrà inviato**, anche i testi lunghi per intero.
- **Analisi: i valori sono gli stessi della Panoramica**, contati sugli stessi giorni.
- **Webhook: un evento ricevuto non viene più inviato di nuovo** quando la risposta è molto lunga; gli invii non riusciti si ripetono per circa 4 ore.
