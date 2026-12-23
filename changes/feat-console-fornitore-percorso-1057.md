### Changed

- **Provider console: signing in leads to the customers.** An operator who signs in to the new console, at any of its
  addresses, is at the list of customers. Without an authenticator app, its set-up comes first, in the same console:
  the password again, the QR code, a code, the recovery codes, then the customers. Before, the platform's pages stayed
  closed until the app had been set up in the classic console.
- **Provider console: an operator's link opens it.** The invitation, a new link or a password reset sent by an
  administrator, and the command line's `password-link`, open the new console for the provider's operators where it is
  served to them (`CONSOLE_PREVIEW` `platform` or `true`): from the link to the customers without the classic console. A
  reset asked for on a sign-in page opens the console it was asked from, now with `platform` too. Everyone else's links,
  and every link with `false`, open the classic console, as before; links sent before the update still work.
- **New console: the sign-in looks and works like the classic one.** The same panel, words, fields with their icons,
  "Show" inside the password field, and the admin key under "Other ways to sign in"; the same steps after the password:
  the code or a passkey, the authenticator app's first set-up with its recovery codes, a forgotten password. The last try says so,
  and after too many wrong codes the step stays, says why, and offers the way back. The admin key, single sign-on and the
  choice of the organization have the same words, places and icons too; without an installation's logo the product's mark
  heads the texts in both. A test compares the two pages.
- **New console: an empty field at the sign-in is marked in the page's language.** The browser's own bubble spoke the
  browser's language and hid when the page scrolled; now the line stands under the field, as in the classic console. A
  server that is busy or cannot be reached is told in the same words in both.
- **Sign-in, both consoles: the field to correct is marked.** After a wrong password, and after a wrong code while the
  authenticator app is set up, its field is outlined in red and has the focus, as at the code step. In the classic
  console's set-up a refused code is now said above the field, and a long button wraps instead of leaving the card.
  "Later (due by …)" says in fewer words until when the set-up can wait.
- **New console: signing in with a passkey.** The code step offers "Use a passkey" under the code, and first where the
  account has no authenticator app, as the classic console does; it asked such an account for a recovery code. A passkey
  that is refused is now said as such in both consoles, not as a wrong code.
- **Sign-in page, both consoles: a plain panel for the picture beside the form.** The panel is one light tint of the
  theme's colour, as tall as the form's card, with the picture centred in it and larger. The background picture no longer
  shows behind it: it fills the panel only when no picture is set.
- **Provider console: cards or list, chosen beside the title.** The choice stood alone on a row under the filters on a
  1366-pixel screen. In the list, "Last activity" takes two short lines instead of five: when the last conversation was,
  and when somebody last signed in.
- **Sign-in code step, both consoles: the account's address is whole.** A long one was cut with dots; it now goes on
  under itself.
- **Provider console: the filters have their names, and no half of the board is empty.** "State" and "Management" stand
  before their choices at every width; both began with an unexplained "All". A column no customer is in is not drawn, and
  the other takes the whole width with its cards from the left. The bar is the one of Conversations and Insights: on a
  phone the filters unfold with their names above them, and folded again, each one that is on is a chip that takes it off.
- **Provider console: wide screens are used.** From 1600 pixels its pages take the width the other pages take, with short
  cards side by side, and its tables are as wide as the page, the room shared among their columns.
- **Provider console: the operator's name and platform role in the menu.** The card named the e-mail address.
- **Provider console: one name for each platform role.** "Platform owner" is now "Provider administrator", the name the
  customers already read on their Settings page.

### Fixes

- **Provider console: a refused code is told as such.** Changing a customer's management, entering its console, suspending
  or deleting it and recovering its access answered a wrong code with "Your role does not allow this", and so a right
  code just used to sign in. The dialog now says whether the code is wrong or was already used, at its field, in view and
  with the focus in it; a code used a moment ago is refused before anything is sent. Only a missing right speaks of the
  role. On a phone the message stood behind the buttons. In the API a refused code keeps `403 step_up` and adds `cause`
  (`code_wrong`, `code_used`); the limit of 10 checks in 15 minutes answers `429` with `code_limit`.
- **Provider console: an operator's invitation names the console.** Its page, the operators' e-mails and the
  authenticator app said "Platform operators", in English everywhere; until the provider's organization has a name of its
  own, they now give the console's: the sign-in page's name, else the product's.
- **New console: a busy server is called busy.** A 503 or 508 from a proxy in front of the server read as a server that
  cannot be reached; it now has the classic console's words.
- **New console, sign-in: with more than one organization the choice has the focus.** It could stay in the password.
- **New console: a wrong code while adding the authenticator app no longer ends the session.** The step stays open and
  says what is wrong. It warns before the last code the account may try, then says that the account has to wait; before,
  it blamed the network. In the API a wrong code at `POST /v1/admin/me/totp/confirm` adds `checksLeft`.
- **Provider console: the customers no longer move while a search or a filter runs.** A line that came and went above the
  list pushed it down and back; the sign that turns is now in the search field.
- **Provider console: nothing goes past the screen on a phone with large text.** With the browser's text at 200 % the
  board and a customer's page went sideways.
- **New console: a part of it that does not download no longer leaves an empty screen.** A file the server refuses is
  asked for once more by itself; if it does not come then either, the page says so with a button to reload, and never
  reloads by itself.
- **Classic sign-in on a phone: the page no longer zooms in when a field is touched.** The fields' text is 16 pixels on
  touch screens.
- **New console, Getting started: the state of each step no longer touches the step's title.** It stood four pixels from
  it; it now has the distance of the other lists.
- **Provider console on a phone: the first customer is on the first screen.** Search stays in view, the filters open
  with their button, which says how many are on. The bar at the top says "Provider console" whole, at any text size, and
  the page no longer repeats it; it was cut there and written again under it.

## Per i clienti

### Modifiche

- **Pagina di accesso: la mascotte su un fondo in tinta unita.** Se è impostata una mascotte, lo sfondo scelto non compare più nella pagina di accesso; compare, nel riquadro accanto al modulo, solo quando non c'è una mascotte.
- **Nuova console: si accede come nella console attuale.** Dove è attiva l'anteprima della nuova console, la sua pagina di accesso ha lo stesso aspetto e gli stessi passaggi: si può usare anche la passkey, **Mostra** è dentro il campo della password, la chiave di amministrazione è in **Altri modi per accedere** e un campo lasciato vuoto è segnalato sotto il campo stesso, nella lingua della pagina.
