### Changed

- **Provider console: signing in again in the same browser keeps the customers' consoles open.** An operator who signs in
  again in another tab, in either console, goes on in the customers' tabs, with what was typed there. They still end when
  the operator signs out, when someone else signs in in that browser, and no later than they would have.
- **New console: single sign-on is no button where it does not lead there.** The provider console's sign-in says that it
  takes an e-mail address and a password, with a link to the classic console. Before, the button led to the classic
  console, whose menu led back.

### Fixes

- **New console: signing out in one tab no longer drops what was typed in another.** That tab is covered by the sign-in:
  the same person signs in there and goes on, anyone else starts afresh and sees nothing of it, also on paper: printed or
  saved as a PDF, the page is the sign-in alone. The page waits as long as an idle session (`CONSOLE_IDLE_MINUTES`, or an
  hour when that is `0`) and says until when; then the tab drops it. A session that ended by itself keeps waiting, as
  before. Recovery codes that were not saved yet, and a file chosen in a dialog, count as typed. A tab with nothing typed
  leaves its page at once, as before. A file on its way when that happens is not saved, nor is one on its way when the
  session ends by itself: it is to be asked for again after signing in.
- **Provider console: a customer's page is gone once its support session is over.** The tab says why it ended on a page of
  its own, without the customer's data behind it or the customer's name in its title. What was typed there and not saved
  goes with it, since nobody could save it any more. When it ended with the operator's own
  sign-in, the tab says that. When the operator's own sign-in expired or was ended elsewhere, the tab covers the page and
  says until when it waits (as long as any covered page) before it goes.
- **Both consoles: under «Sign in again» the page is not printed.**
- **Classic console: opened while the server is busy, it stays signed in.** It says that the server is not answering yet
  and goes on by itself, with *Back to sign-in* beside it; before, the tab lost its sign-in. A server that takes the
  request and never answers counts as busy too. It asks less often the longer it waits (down to about four times a
  minute, once in a tab nobody sees) and not before the time the server names (`Retry-After`); looked at, it asks at once.
  *Back to sign-in* is a sign-out: until the server has confirmed it, the page says that this browser may still be signed
  in, and signs it out as soon as it can. It ends the session of that tab and no other, stops this browser's alerts, and
  says after three minutes whom to tell and what to do before leaving the computer. When the browser may be signed in to
  the new console all the same, the sign-in page names and links it (`/console/`).
- **Both consoles: a page in the place of the server's answer ends nobody's sign-in**, also while somebody works: a `401`
  or `403` counts only when it carries the server's own error code. So it is for a customer's tab of the provider console,
  and right after a right password, a recovery code or an admin key. The live updates of the Inbox are asked for again
  too, where one such page ended them until a reload.
- **Classic console: a sign-in that is refused after the right password** says «This sign-in has expired. Start again.»
  instead of «error 401», and the text of the page that waits is read out by screen readers.
- **Provider console: a customer's tab is not lost in the moment between two sign-ins of the same operator.** What it asks
  then is asked again, or the tab waits and goes on by itself.
- **New console: a password or a code being typed at the sign-in is not cut short** when someone signs in in another tab.
  Once it is emptied and the tab is looked at again, it goes on with them; an address alone does not hold it.
  So it is on the classic console's sign-in page.
- **A sign-out that does not reach the server is not taken for one**, nor is one answered by a page that comes in the place
  of the server's answer (a firewall's, a maintenance page). The classic console says that the browser is still
  signed in, as the new one does; the new console ends that session as soon as it is opened again, and its other tabs hear
  of it. A sign-out repeated in the background no longer touches the cookie of whoever signed in meanwhile
  (`x-m-ai-a-keep-cookie` on `POST /v1/admin/logout`).
- **Provider console: the app set up in another tab.** The first tab goes on to the customers by itself, and no longer
  calls the right password wrong.
- **New console: «you are still signed in» goes away** once the session ended in another tab.
- **New console: after signing in again over a page, the tab has the page's title and colours again.**
- **Signing out of the classic console reaches the new console's open tabs at once.**
- **`PUBLIC_BASE_URL` written with `HTTPS://` counts as https** for the session's cookie, single sign-on and web push.
- **New console: «Continue» after the recovery codes says why it cannot go on** when the server does not answer, and can be
  pressed again. It said nothing, as did the page with how many codes are left.
- **«Wait one minute»** where the sign-in said «1 minutes».
- **New console: a server that has too much to do is said as such when the console opens** (429, 502, 503, 504): it asked to
  check the connection.

## Per i clienti

### Correzioni

- **Se esci in una scheda, quello che stavi scrivendo in un'altra non va perso**: la scheda chiede di accedere di nuovo e
  poi riprende da dove eri. Chi accede con un altro account non ne vede nulla, e chi stampa la pagina ottiene solo
  l'accesso. La scheda dice fino a che ora aspetta.
- **Se il server è occupato quando apri la console, non devi accedere di nuovo**: la pagina lo dice e continua da sola
  appena risponde.
- **La password che stai digitando non viene interrotta** quando qualcuno accede in un'altra scheda.
- **Se l'uscita non arriva al server, la console lo dice**, invece di mostrare la pagina di accesso come se fossi uscito.
