### Before you upgrade

- **The readiness check's data protection review is an item for later.** With the default `READINESS_PRIVACY_REVIEW=advice` it moves to a group of its own at the end of the list, *When you sign the contract*. It is no longer counted among the open items, in both consoles and in the API's counts, and it is confirmed once: a later change of a setting no longer opens it again, the confirmation says that settings have changed since. An installation with `READINESS_PRIVACY_REVIEW=block` keeps the earlier behaviour: the item blocks, counts and opens again.

### Changed

- **The console says what a switch does, not whom to ask first.** The texts of the AI models page, the Overview's alerts and the readiness check no longer send people to a data protection officer before they use a feature. They say what the switch does and where the data go, with at most one reminder to say so in the privacy notice.
- **AI models: where a provider processes the data reads as a fact.** The line under **Provider** for a model outside the EU, and the one under **Approved for confidential data**, are plain text instead of an amber warning.
- **API: `later` on a readiness item.** `GET /v1/admin/widgets/{id}/readiness` and `GET /v1/admin/readiness` mark the review with `later: true`. Such an item is last, is not in the counts of open items, and once confirmed stays `confirmed`, also with `confirmation.outdated: true`.
- **Guides: what to write in the privacy notice is in one place.** The privacy guide has a section with a line for each feature (attachments, files to the team, voice input, contacts left, channels, memory, a model outside the EU…) and the example text; the other guides point to it.

## Per i clienti

### Modifiche

- **Le funzioni si attivano senza passaggi in più.** I testi della console non dicono più di sentire prima il responsabile della protezione dei dati: spiegano che cosa fa ogni funzione e dove vanno i dati, e al massimo ricordano di scriverlo nell'informativa privacy.
- **Verifica prima della pubblicazione: la verifica del responsabile della protezione dei dati è un punto per dopo.** Sta in fondo all'elenco, in **Quando firmi il contratto**, e non viene più contata tra i punti da completare. La confermi una volta sola: se poi cambi un'impostazione, la conferma resta.
- **Guida: che cosa scrivere nell'informativa privacy.** La guida su privacy e dati ha un elenco con una riga per ogni funzione, da aggiungere all'informativa quando la attivi, e un testo di esempio.
