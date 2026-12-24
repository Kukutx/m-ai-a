### Fixes

- **Insights' weekly summary leaves out what is written from reserved sources.** A suggested article written from sources
  that only some visitors may read, or that only assistants on `private` read, stays in the console: the
  `insights.digest` webhook gives `suggestion: null` and `suggestionWithheld: true`
  ([webhooks](docs/tools.md#webhooks)).
- **Topic analysis gives a model only the sources it may read.** With assistants on `private` beside others, the model
  that suggests an article and an outside reranker no longer get the text, name or description of a source that only
  the assistants on `private` read ([models](docs/configuration.md)).

## Per i clienti

### Correzioni

- **Riepilogo settimanale delle analisi: gli articoli suggeriti scritti a partire da fonti riservate restano nella console** e non vengono più inviati al webhook.
