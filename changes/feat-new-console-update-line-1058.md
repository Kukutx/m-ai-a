### New

- **New console: a tab left open over an upgrade says so.** When the server has another version than the tab's own, a
  line at the top of the page and on the sign-in's first step offers **Reload**, as the classic console's does. The
  server's version is read when the tab is shown again, once a minute at most, and every 5 minutes. The console never
  reloads by itself, and in the forms that ask before leaving the browser asks first. It works in tabs loaded from this
  version on.

### Fixes

- **Both consoles: a tab brought back by the browser after an upgrade offers Reload at once.** A console took the version
  the server had when the tab opened for its own, so a tab restored from the browser's cache stayed silent until the next
  upgrade. The server now writes its version on the console's page (`data-console-version` on `<html>`), and a tab reads
  its own there, also for the version in the frame's footer. The line goes when the server is back at the tab's version.

## Per i clienti

### Novità

- **Nuova console (anteprima): una riga avvisa degli aggiornamenti.** Se la console viene aggiornata mentre è aperta,
  una riga in alto lo dice e propone «Ricarica». La pagina non si ricarica mai da sola.

### Correzioni

- **L'avviso di aggiornamento anche nelle schede riaperte.** La riga che propone «Ricarica» dopo un aggiornamento della
  console compare subito anche nelle schede che il browser riapre da sé.
