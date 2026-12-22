### Before you upgrade

- **The new console signs in only over https in production.** With `CONSOLE_PREVIEW=platform` or `true`, and `NODE_ENV=production`, its sign-in needs an `https` `PUBLIC_BASE_URL` (or this machine's own address). On plain `http` it is refused (`403 https_required`), and the server says so in its log at start. The classic console is not affected.
- **Operators sign in once more.** Whoever has the new console open during the upgrade is asked to sign in again, once. There is no migration, and going back to the previous version loses nothing: people sign in again there.

### New

- **Inside a customer's console, a reload stays inside.** Entering a customer's console from the provider's console no longer gives the page a token: the tab names its support session, which counts only beside the operator's own session in that browser. `POST /v1/platform/tenants/{id}/enter` and `POST /v1/platform/support-grants/{id}/enter` answer `session` to every operator, and `token` only to one whose own session is in `Authorization`, as before.

- **An operator who signs in to the classic console is at the customers at once.** Where the new console is served, a sign-in of the provider's staff at `/admin/` moves to the provider's console by itself, without a second one. `/admin/#/account` and the other pages of the classic console they may open still open there, and its menu has **Customers**. With single sign-on, or a passkey as the only second factor, the operator stays in the classic console for now. Nothing changes for customers. `GET /v1/admin/me` has `providerConsole: true` for an operator there.

### Changed

- **Signing out ends every tab.** Signing out of the new console in one tab signs out the others at once, and closes the customers' consoles the operator had open. Signing in again in one tab brings the others along; if it is someone else, they start afresh.
- **The sign-in steps answer a session instead of a token to the new console.** `POST /auth/password` and the steps after it, called with the console's header (`x-m-ai-a-console: 1`) where the new console is served, set the session's cookie and answer `session` without `token`. Without the header they answer as before.

### Fixes

- **The new console stays signed in.** With `CONSOLE_PREVIEW=platform` or `true`, reloading the page, opening a new tab or following a link in a new one signed the person out. The new console now keeps the session in a cookie its page cannot read (`docs/access.md`, "The console session in the browser").

## Per i clienti
