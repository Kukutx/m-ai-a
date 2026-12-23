### Changed

- **Provider console: signing in again in the same browser keeps the customers' consoles open.** An operator who signs in
  again in another tab, in either console, goes on in the customers' tabs, with what was typed there. They still end when
  the operator signs out, when someone else signs in in that browser, and no later than they would have.
- **New console: single sign-on is no button where it does not lead there.** The provider console's sign-in says that it
  takes an e-mail address and a password, with a link to the classic console. Before, the button led to the classic
  console, whose menu led back.

### Fixes

- **New console: signing out in one tab no longer drops what was typed in another.** That tab is covered by the sign-in:
  the same person signs in there and goes on, anyone else starts afresh and sees nothing of it. Recovery codes that were
  not saved yet stay the same way. A tab with nothing typed leaves its page at once, as before.
- **New console: a password or a code being typed at the sign-in is not cut short** when someone signs in in another tab.
  So it is on the classic console's sign-in page.
- **A sign-out that does not reach the server is not taken for one.** The classic console says that the browser is still
  signed in, as the new one does; the new console ends that session as soon as it is opened again.
- **Provider console: the app set up in another tab.** The first tab goes on to the customers by itself, and no longer
  calls the right password wrong.
- **New console: after signing in again over a page, the tab has the page's title and colours again.**
- **Signing out of the classic console reaches the new console's open tabs at once.**
- **`PUBLIC_BASE_URL` written with `HTTPS://` counts as https** for the session's cookie, single sign-on and web push.
- **«Wait one minute»** where the sign-in said «1 minutes».

## Per i clienti

### Correzioni

- **Se esci in una scheda, quello che stavi scrivendo in un'altra non va perso**: la scheda chiede di accedere di nuovo e
  poi riprende da dove eri. Chi accede con un altro account non ne vede nulla.
- **La password che stai digitando non viene interrotta** quando qualcuno accede in un'altra scheda.
- **Se l'uscita non arriva al server, la console lo dice**, invece di mostrare la pagina di accesso come se fossi uscito.
