### Changed

- **The console at `/admin/` loads in 3 files instead of about 80.** The build packs its scripts and its stylesheets
  into one file each, compressed (Brotli or gzip) and kept by the browser until the next version, so a first visit asks
  little of a server that takes few requests at once: on shared hosting, a few people opening the console together could
  get an error `508` and a blank page. A tab open during an upgrade goes on with the console it loaded, says that a newer
  version is available, and its **Reload** asks first about unsaved changes. `CONSOLE_BUNDLE=false` gives the source
  files as before.
- **A server too busy for a moment no longer leaves the console blank or a page in error.** The console asks again up to
  three times for a page or a read that the host refused with `503` or `508`, then says that the server is busy, with a
  button to try again. What saves or changes something is never sent twice.

## Per i clienti

### Modifiche

- **La console si apre più in fretta.** Al primo accesso il browser scarica 3 file invece di circa 80, e li conserva
  fino alla versione successiva.
- **Se il server è occupato, la console riprova da sola.** Prima poteva restare una pagina bianca; ora la console
  riprova fino a tre volte e, se non basta, lo dice e mostra il pulsante «Riprova».
