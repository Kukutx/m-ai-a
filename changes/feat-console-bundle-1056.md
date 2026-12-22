### Before you upgrade

- **A file of the console changed by hand on the server no longer has an effect.** The console at `/admin/` is now served
  from the files the build makes (`apps/server/dist/admin/`), not from `apps/server/static/admin/`. To keep a change made
  there (a rule added to `look.css`, say), make it in the sources and build again (`pnpm build`, or a new image), or set
  `CONSOLE_BUNDLE=false`: the source files are then served as before, one request each. Nothing to migrate; going back to
  1.0.55 loses nothing.

### Changed

- **The console at `/admin/` asks for 8 files instead of 83.** The build packs its scripts and its
  stylesheets into one file each and gives the translation the same treatment: compressed (Brotli or gzip), with a name
  made from the content, kept by the browser until the next version. Measured on the sign-in page in Italian, everything
  the page asks for included (fonts, the ways to sign in): a first visit went from 86 requests and 2,226 KB to
  11 requests and 383 KB, the next one from 81 and 40 KB to 4 and 1.6 KB. On shared hosting, which
  takes few requests at once, a few people opening the console together could get an error `508` and a blank page. A tab
  open during an upgrade goes on with the console it loaded, says that a newer version is available, and its **Reload**
  asks first about unsaved changes. A built server that finds no bundle serves the source files and says so in a warning
  at start; `CONSOLE_BUNDLE=false` asks for them.
- **A server too busy for a moment no longer leaves the console blank, without its look or with a page in error.** A
  script or a stylesheet the host refused (`503`, `508`, a connection lost) is asked for again up to three times, by code
  written in the page itself, which the host cannot refuse apart from the page. From the second refusal the page says
  «The server is very busy and the page did not load completely.» in the reader's language, with **Try again**, until
  everything is there. A page's data is asked for again up to three times too; after that the page says «The server is
  busy. Try again in a moment.», with **Try again**. What saves or changes something is never sent twice: its form says
  the same sentence and keeps what was typed. The page's Content-Security-Policy allows the scripts written in it by
  their hashes; `script-src` still has no `'unsafe-inline'`.

## Per i clienti

### Prima di aggiornare

- **File della console modificati a mano sul server.** Se chi gestisce il server ha modificato a mano un file della
  console, la modifica non ha più effetto dopo l'aggiornamento: va riportata nei sorgenti, oppure si imposta
  `CONSOLE_BUNDLE=false`. Chi non ha modificato nulla non deve fare niente.

### Modifiche

- **La console si apre più in fretta.** Al primo accesso il browser scarica 8 file della console invece di 83 (in tutto
  circa 380 KB invece di circa 2,2 MB), e li conserva fino alla versione successiva.
- **Se il server è occupato, la console riprova da sola.** Prima poteva restare una pagina bianca; ora la console
  riprova fino a tre volte e, se non basta, dice che il server è occupato e mostra il pulsante «Riprova». Un salvataggio
  non viene mai inviato due volte: se il server non lo accetta, la console lo dice e quanto scritto resta nel modulo.
