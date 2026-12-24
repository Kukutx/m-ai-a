### New

- **API: why an MCP server does not connect, in Overview too.** Each of `attention.failedMcpServers` of
  `GET /v1/admin/overview` has `code`, the `lastErrorCode` of `GET /v1/admin/mcp-servers` (`secret_unreadable` while its
  stored headers cannot be read). Both consoles say the reason in words, such as «The server there did not answer in
  time.», instead of one sentence for every failure. A server whose stored headers can be read again is no longer listed
  for that old error, as on the MCP servers page. No migration.

### Changed

- **Classic console: questions name what goes and say what happens.** Deleting a webhook, a conversation or an action,
  removing a person or an MCP server, revoking a key, erasing a person's data and rotating a signing or identity secret:
  the question has the name, and the line under it the consequence, such as the requests a removed person was handling,
  which stay open for a colleague.
- **Classic console: «New link» in Team is asked first.** Where the server cannot send e-mail, «Copy link» made a new
  set-password link and ended the one the person already had, without a word. It is «New link» now, and the question says so.
- **Classic console: icons that say what the action does.** Up and down arrows with their tip in Quick replies, a list
  with a plus for «Add to a test set», the power sign to resume a widget.

### Fixes

- **Classic console: an upload to a source says what it does.** With no file, more than 25, more than 100 MB in all or a
  file over 20 MB, it is said under the field before anything is sent. The window can be closed while the files are read,
  also with the button at its foot, which did nothing then: a message says that the upload goes on, then how it went, and
  opens the results when a file was not read. When files were not read, or the upload failed, it stays until it is closed.
- **New console: an upload to a source says its limits** before anything is sent, in the same words.
- **Classic console: «Default» of a colour leaves nothing to save when nothing changed**, in the console's look and in the
  console frame, also after a colour picked and dropped.
- **Classic console: a long e-mail address or organization name no longer widens the sign-in page on a phone**, in «Check
  your e-mail», on the page of a set-password link and where the organization is chosen; nor do the password's rules
  and fields with large text on a small one.
- **Classic console: a piece of an answer reads in plain words**, without the signs of its Markdown: answers rated not
  helpful in Insights, the list of verified answers, the question before replacing one, the results of a test run.
- **Classic console, Italian:** two hints of Channels name the requests page as the menu does.

## Per i clienti

### Modifiche

- **Conferme più chiare.** Prima di eliminare un webhook, una conversazione o un'azione, di rimuovere una persona o un
  server MCP, di revocare una chiave o di rigenerare un segreto, la console dice quale elemento è e che cosa succede dopo.
- **Nuovo link per la password.** Se il server non invia e-mail, in Utenti e accesso «Copia link» diventa «Nuovo link» e
  chiede conferma: il link consegnato prima smette di funzionare.
- **Icone più chiare.** Frecce su e giù nelle Risposte rapide, un elenco con un più per aggiungere una domanda a una serie
  di test, il simbolo di accensione per riprendere un widget in pausa.
- **Panoramica: perché un server MCP non risponde.** «Da controllare» dice il motivo, per esempio che il server non ha
  risposto in tempo o che il suo certificato non è valido.

### Correzioni

- **Caricamento di file in una fonte.** Se non è stato scelto alcun file, o ne sono stati scelti troppi (al massimo 25 e
  100 MB alla volta, 20 MB ciascuno), la console lo dice subito sotto il campo. La finestra si può chiudere mentre i file
  vengono letti: un messaggio dice poi com'è andata, e resta finché non lo si chiude se qualche file non è stato letto.
- **Pulsante «Predefinito» dei colori:** se non cambia nulla, non resta più l'avviso «Modifiche non salvate».
- **Accesso dal telefono:** un indirizzo e-mail lungo non allarga più la pagina.
- **Risposte in parole semplici** in Analisi, nelle risposte verificate e nei risultati dei test, senza i segni di
  formattazione.
