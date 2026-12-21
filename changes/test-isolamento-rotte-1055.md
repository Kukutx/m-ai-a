### Changed

- **A test proves that one organization never reaches another's data, over every route.** `apps/server/test/tenantIsolation.test.ts` takes the routes from the server's own route list, so a route added later is walked too, and asks for every new id to be classified. Two organizations, each with one of everything a route can name (assistants, widgets, sources, conversations, people, model connections, keys and, where the app has them, groups and support grants); the first calls every route of the admin API, the widget's API, the channels and the platform API with the second's ids, in the path, the query and the body, with each of its ways in: its console session, its admin key, a visitor of its widget and, where support access is on, a support session of the provider inside its console. Each call must be refused, answer nothing of the other's, change nothing of the other's and link nothing of the two; then the same routes with the first's own ids must answer, so each refusal came from the organization's filter. The exceptions (the public routes, and the platform API for the provider's operators) are listed in the test with their reasons. Nothing else changes in the product.

### Fixes

- **Admin API: a webhook's delivery list answers 404 for another organization's webhook.** `GET /v1/admin/webhooks/{id}/deliveries` answered an empty list for a webhook that does not exist or belongs to another organization; it now answers 404, as every other route naming a webhook. It never showed another organization's deliveries.

## Per i clienti

### Modifiche

- **La separazione tra organizzazioni è verificata su ogni chiamata.** A ogni versione un controllo automatico prova che un'organizzazione non può leggere né modificare i dati di un'altra, con nessuno dei suoi accessi (sessione della console, chiave API, visitatore del widget, accesso di assistenza).
