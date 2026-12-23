### Before you upgrade

- **The readiness check's data protection review is an item for later.** With the default `READINESS_PRIVACY_REVIEW=advice` it moves to a group of its own at the end of the list, *When you sign the contract*. It is no longer counted among the open items, in both consoles and in the API's counts, and it is confirmed once: a later change of a setting no longer opens it again. The confirmation says that something in the chat has changed since, and **Update the confirmation…** gives it again in place, starting from its note. An installation with `READINESS_PRIVACY_REVIEW=block` keeps the earlier behaviour: the item blocks, counts and opens again.

### Changed

- **The console says what a switch does, not whom to ask first.** The texts of the AI models page, the Overview's alerts and the readiness check no longer send people to a data protection officer before they use a feature. They say what the switch does and where the data go, with at most one reminder to say so in the privacy notice.
- **AI models: where a provider processes the data reads as a fact.** The line under **Provider** for a model outside the EU, and the one under **Approved for confidential data**, are plain text instead of an amber warning.
- **API: `later` on a readiness item.** `GET /v1/admin/widgets/{id}/readiness` and `GET /v1/admin/readiness` mark the review with `later: true`. Such an item is last, is not in the counts of open items, and once confirmed stays `confirmed`, also with `confirmation.outdated: true`: it then carries its `fingerprint`, and `POST …/readiness/confirm` accepts it and replaces who, when and the note. A confirmation from before 1.0.43, which does not say what it covered, reads `outdated: false` on such an item.
- **Readiness list: a confirmation's note stands on its own line.** It is no longer run together with the console's own sentence, and in the new console a long web address in it wraps on a phone.
- **Readiness check: a note someone else saved meanwhile is shown before it is replaced.** When an item changed while the confirmation dialog was open, the dialog shows it again; where confirming would replace a colleague's note saved in the meantime, that note is there too, with who and when, in both consoles. If a colleague has already confirmed the same item, nothing is replaced and the dialog says that the item is not open any more.
- **Guides: what to write in the privacy notice is in one place.** The privacy guide has a section with a sentence to paste for each feature that sends or keeps data (attachments, voice input, contacts left, replies by e-mail, webhooks, actions, channels, search services, a model outside the EU…) and the example text; the other guides point to it. *Who receives data* now also lists the messaging services of the channels, a partner's gateway included, the web search for official websites, Normattiva and the official websites that are opened, and the browser's notification service; it says what each kind of webhook event carries.

### Fixes

- **The example privacy text no longer promises masking that is off.** The sentence saying that some data is hidden automatically is now one of its optional parts, in square brackets: masking is off until it is turned on for an assistant. The sentence on deleting a conversation from the assistant is optional too: it holds where the conversation history is on. Whoever copied the example should check these two sentences in their own privacy notice.

## Per i clienti

### Modifiche

- **Le funzioni si attivano senza passaggi in più.** I testi della console non dicono più di sentire prima il responsabile della protezione dei dati: spiegano che cosa fa ogni funzione e dove vanno i dati, e al massimo ricordano di scriverlo nell'informativa privacy.
- **Verifica prima della pubblicazione: la verifica del responsabile della protezione dei dati è un punto per dopo.** Sta in fondo all'elenco, in **Quando firmi il contratto**, e non viene più contata tra i punti da completare. La confermi una volta sola: se poi cambia un'impostazione che riguarda i dati dei visitatori, la conferma resta e puoi aggiornarla con **Aggiorna la conferma…**.
- **Guida: che cosa scrivere nell'informativa privacy.** La guida su privacy e dati ha una frase pronta per ogni funzione, da aggiungere all'informativa quando la attivi, e un testo di esempio.

### Correzioni

- **Testo di esempio per l'informativa.** La frase sull'oscuramento automatico di e-mail e numeri di telefono è ora tra parentesi quadre, da tenere solo se l'oscuramento è attivo: all'inizio è disattivato. Lo è anche quella sull'eliminazione di una conversazione, da tenere se la cronologia delle conversazioni è attiva. Chi ha già copiato l'esempio verifichi le due frasi nella propria informativa.
