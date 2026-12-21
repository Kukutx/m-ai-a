### Before you upgrade

- **Migration 094** adds `tenants.search_glossary` (no default) and `tenants.search_glossary_revision` (a constant default, stored once: nothing is rewritten; the lock is waited for at most 5 s). Safe to run again. Rolling back leaves them unused: searches no longer use the glossary.

### New

- **A search glossary for words that mean the same.** Visitors often ask with other words than the pages use: a page about *refuse collection* was not found for *waste collection* when the keyword search alone answers (no embeddings model), and the assistant said the site does not tell. The organization can now list groups of words or phrases that mean the same (*Knowledge → Search glossary* in the classic console, one group per box and one term per line, or `GET`/`PUT /v1/admin/search-glossary`). A question with one term of a group also searches for the others, in both directions, in a search of its own whose passages come after the question's own at each rank: a page that uses the question's own word keeps its place. Terms match whole words in any case, a phrase only as a whole and in its order; pages are searched for a term as written and without its accents; an abbreviation that is a common word (*IT*) is recognised in questions and never searched in pages. A group can apply to one language. It applies to every assistant of the organization and to every search (answers, the model's own searches, `POST /v1/search`, **Test search**), from the next question on. A save names the revision it started from: after someone else's save it is refused (`409 changed`) and the console asks before replacing theirs, keeping what was typed; the Knowledge page no longer redraws itself over unsaved changes to the glossary. Empty by default: nothing changes until groups are saved. Measured on 173 questions of a municipal portal with keyword search only: one group took the expected page from 133 to 135 questions, with none lost. Saving is recorded in the audit log as «Search glossary saved». Later: extra groups per assistant on the same function, and the quote-only answers' relevance check reading the glossary too. [Search](docs/knowledge.md#search).

### Changed

- **The widget's files without a hash are checked on every load.** `loader.js`, `manifest.json`, the texts and the other files whose name stays the same across versions are sent with `Cache-Control: no-cache` (they were cached for 5 minutes): a browser asks each time whether they changed and gets a 304 while they have not, so pages load a new version as soon as the server has it. The hashed bundles stay cached for good. The deployment check says «checked on every load». [Operations](docs/operations.md#checking-a-deployment).

## Per i clienti

### Novità

- **Glossario di ricerca: parole diverse per la stessa cosa.** In **Base di conoscenza → Glossario di ricerca** puoi elencare gruppi di parole o espressioni che vogliono dire la stessa cosa (per esempio *anagrafe* e *servizi demografici*), un termine per riga. Quando un visitatore usa una parola del gruppo, l'assistente cerca anche le altre, così trova la pagina anche se il sito la chiama in un altro modo. Le pagine che usano proprio la parola della domanda restano davanti. Vale per tutti gli assistenti dell'organizzazione dalla domanda successiva; se qualcun altro ha salvato nel frattempo, la console te lo chiede prima di sostituire le sue modifiche. Finché il glossario è vuoto non cambia nulla.

### Modifiche

- **Le pagine del sito ricevono subito la nuova versione dell'assistente.** Dopo un aggiornamento del server, il riquadro della chat sui siti si aggiorna al primo caricamento della pagina, invece che fino a 5 minuti dopo.
