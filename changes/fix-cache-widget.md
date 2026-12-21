### Changed

- **The widget's files without a hash are checked on every load.** `loader.js`, `manifest.json`, the texts and the other files whose name stays the same across versions are sent with `Cache-Control: no-cache` (they were cached for 5 minutes): a browser asks each time whether they changed and gets a 304 while they have not, so pages load a new version as soon as the server has it. The hashed bundles stay cached for good. The deployment check says «checked on every load». [Operations](docs/operations.md#checking-a-deployment).

## Per i clienti

### Modifiche

- **Le pagine del sito ricevono subito la nuova versione dell'assistente.** Dopo un aggiornamento del server, il riquadro della chat sui siti si aggiorna al primo caricamento della pagina, invece che fino a 5 minuti dopo.
