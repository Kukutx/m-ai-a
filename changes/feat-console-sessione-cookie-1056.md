### Before you upgrade

- **The new console signs in only over https in production.** With `CONSOLE_PREVIEW=platform` or `true`, and `NODE_ENV=production`, its sign-in needs an `https` `PUBLIC_BASE_URL` (or this machine's own address). On plain `http` it is refused (`403 https_required`), and the server says so in its log at start. The classic console is not affected.
- **Operators sign in once more.** Whoever has the new console open during the upgrade is asked to sign in again, once. There is no migration, and going back to the previous version loses nothing: people sign in again there.

### New

- **Inside a customer's console, a reload stays inside.** Entering a customer's console from the provider's console no longer gives the page a token: the tab names its support session, which counts only beside the operator's own session in that browser. `POST /v1/platform/tenants/{id}/enter` and `POST /v1/platform/support-grants/{id}/enter` answer `session` to every operator, and `token` only to one whose own session is in `Authorization`, as before.

- **An operator who signs in to the classic console is at the customers at once.** Where the new console is served, a sign-in of the provider's staff at `/admin/` moves to the provider's console by itself, without a second one. `/admin/#/account` and the other pages of the classic console they may open still open there, and its menu has **Customers**. With single sign-on, or a passkey as the only second factor, the operator stays in the classic console for now, and **Customers** opens the provider's console in another tab, with a sign-in of its own: the entry says so. Nothing changes for customers. `GET /v1/admin/me` has `providerConsole` for an operator there (`this-sign-in` or `own-sign-in`).

### Changed

- **Signing out ends every tab.** Signing out of the new console in one tab signs out the others at once, and closes the customers' consoles the operator had open. Signing in again in one tab brings the others along, also with a sign-in that moves over from the classic console; if it is someone else, they start afresh. The classic console's own sign-in is separate, the one **My account** of the provider's console opens with included: sign out there too.
- **The sign-in steps answer a session instead of a token to the new console.** `POST /auth/password` and the steps after it, called with the console's header (`x-m-ai-a-console: 1`) where the new console is served, set the session's cookie and answer `session` without `token`. Without the header they answer as before.

### Fixes

- **Operators can change their own sign-in.** In the classic console, **My account** told the provider's staff that they were signed in with an admin key, their menu did not have it, and after a session that ended they were asked for a key. It was so since 1.0.55. They now change their password and second factor, make new recovery codes and end their other sessions there; **My account** of the provider's console opens that page, and says before the click that it may ask to sign in again. An admin key, which has no account, reads the same sentence as before.
- **Classic console: a refused code says why.** Where a code of the authenticator app confirms an action, and in **My
  account**, a right code that had just been used was called wrong. The console now says that it was already used and to
  wait for the next one; after too many checks in a short time it says to wait a few minutes.
- **Closing the recovery codes asks first.** They are shown once: in the classic console, closing their window in **My
  account** now asks first, until **I have saved them** is ticked. In both consoles a sign-in in another tab does not take
  them off the page.
- **New console: a sign-in that is left stays left.** After **Change account** or **Back to sign-in**, an answer still on
  its way signs nobody in and shows nothing. Whoever leaves while the first code of a new authenticator app is checked may
  find the app set up: they sign in with its code, and **My account** makes new recovery codes.
- **New console: after too many wrong codes the sign-in says how many minutes to wait.** It said a few minutes; the
  classic console gives the number.
- **A tab of the classic console whose session ended does not stay on someone else's.** On the browser's session (`CONSOLE_PREVIEW=true`), when someone else signed in meanwhile the page is loaded again for them, once. Whoever stays on the page to keep what they typed reads in the form that nothing was saved and why, and saves it after signing in again; its button stayed busy before. A tab whose own sign-in ends does the same: it goes on with the browser's session only when that is the same person's, and the browser asks before typed text is lost. In the new console what is typed stays under a sign-in when someone else signs in in another tab.
- **The new console stays signed in.** With `CONSOLE_PREVIEW=platform` or `true`, reloading the page, opening a new tab or following a link in a new one signed the person out. The new console now keeps the session in a cookie its page cannot read (`docs/access.md`, "The console session in the browser").

## Per i clienti

### Correzioni

- **Codici di recupero.** In **Il mio account**, chiudere la finestra con i codici prima di aver selezionato **Li ho salvati** ora
  chiede conferma: i codici si vedono una volta sola.
