# Console access: people, roles and sign-in

Three kinds of callers use the admin API and console:

- **API keys** (`ga_admin_…`) for automation, CI and break-glass access. They hold every permission and act as an owner, except approving the tools of MCP servers, which only a person does ([mcp.md](mcp.md#approving-tools)). Create them in *Settings*. On the sign-in page the key is under **Other ways to sign in**; on a new installation, where no account has a password and no single sign-on is set up, the key form comes first.
- **People who sign in with single sign-on**: your identity provider, through OpenID Connect.
- **People who sign in with a password of the console's own**, where their organization allows it, with two-step verification (an authenticator app or a passkey) for owners and admins.

Each person has one role, whichever way they sign in.

## Roles

| Role | Can |
|---|---|
| `owner` | Everything, including adding, changing and removing other owners, and the owner-only actions below. |
| `admin` | Everything except managing owners, API keys with the `admin` scope (they hold every permission, like an owner) and the owner-only actions below. |
| `editor` | Maintain knowledge (sources, documents, uploads, syncs). Read configuration, conversations and insights. |
| `analyst` | Read configuration, conversations and insights; export conversations. |
| `agent` | Read conversations and answer handed-off chats. |
| `viewer` | Statistics only: read insights and configuration. No conversations, and none of the lists that quote visitors. |

Permissions behind the roles: `config:read`, `config:write`, `knowledge:write`, `conversations:read`, `conversations:export`, `conversations:reply`, `conversations:delete`, `analytics:read`, `security:manage` (API keys, settings, people, single sign-on, audit log). Every admin endpoint lists the permission it needs in the OpenAPI document (`x-permission`). Endpoints added in future versions need `config:write` unless they say otherwise, so read-only roles never gain access by accident; a new read needs `config:read`, and a server test lists every route the `viewer` role may call, so a new one is checked for visitors' words before a viewer reads it.

| Permission | owner | admin | editor | analyst | agent | viewer |
|---|---|---|---|---|---|---|
| `config:read` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `config:write` | ✓ | ✓ | | | | |
| `knowledge:write` | ✓ | ✓ | ✓ | | | |
| `conversations:read` | ✓ | ✓ | ✓ | ✓ | ✓ | |
| `conversations:export` | ✓ | ✓ | | ✓ | | |
| `conversations:reply` | ✓ | ✓ | | | ✓ | |
| `conversations:delete` | ✓ | ✓ | | | | |
| `analytics:read` | ✓ | ✓ | ✓ | ✓ | | ✓ |
| `security:manage` | ✓ | ✓ | | | | |

A refused request answers `403` with `details: { permission, role }`, so a client can say what is missing. Starting a topic analysis needs `knowledge:write`.

**Owner-only actions.** Some actions delete many conversations at once, decide how long they are kept or who signs in as whom, so only owners (and API keys with the `admin` scope, which act as owners) take them, whatever the other permissions: changing the retention period (`retentionDays` in `PATCH /v1/admin/settings`; another role may send the saved value unchanged with the other settings), deleting an assistant and deleting a widget (their conversations go with them), any change to single sign-on (`PUT /v1/admin/sso`, `DELETE /v1/admin/sso`): setting up, changing or removing the provider (`sso.issuer`: whoever controls it can sign in as any invited person, an owner included), switching it off (`sso.disable`: people who sign in only through it would be locked out) and changing any other value (`sso.settings`: the client id or secret, the allowed e-mail domains, accounts created on first sign-in, trusting the addresses of a provider that never says whether they are verified (`providerOmitsEmailVerified`), switching it on; a wrong one locks everyone out of signing in with it, or lets an address the provider never verified link an invitation). Another role may send the saved values unchanged (domains in any order, without `clientSecret`: any secret it sends is refused, even the stored one, so the answer cannot confirm a guess); the check runs again under the tenant's lock when saving, so an owner's change made meanwhile is not undone. And managing API keys with the `admin` scope. Turning the organization's own passwords on or off (`localPasswords` in `PATCH /v1/admin/settings`, `settings.local-passwords`; another role may send the saved value). Sending a set-password link to an owner or admin, or resetting their second factor (`users.sign-in-reset`): whoever sets another admin's password could take that account over, so admins do these for lower roles only. Others get `403` with `details: { role, reason: "owner_only", action }` (`settings.retention`, `assistants.delete`, `widgets.delete`, `sso.issuer`, `sso.disable`, `sso.settings`, `keys.admin`, `settings.local-passwords`, `users.sign-in-reset`). In the OpenAPI document, routes that are always owner-only carry `x-owner-only`; the description of the others (settings, single sign-on, keys) says when they refuse. Deleting one conversation and erasing one person's data (`DELETE /v1/admin/subjects/{subjectId}`, a legal request with a deadline) stay with `conversations:delete`, so admins keep them.

**Visitors' own words.** Without `conversations:read`, `GET /v1/admin/insights` leaves out the lists that quote visitors (`topQuestions`, `knowledgeGaps`, `downvoted` with its comments, `searches.gaps`) and topic analyses leave out each topic's `examples`, the `error` of an analysis, and the `name` and `suggestion` of a topic whose name is its most frequent question (`namedBy: "question"`, grouped by shared words; also every topic of analyses made before 1.0.43, which do not say); both answer `quotesWithheld: true`. Counts, and the names and suggestions a model wrote, stay.

A viewer still reads what staff saved in the configuration: verified answers, documents, test questions and test runs. A question copied from a visitor (**Write the answer**, **Add to a test set**, **Correct this answer**) is saved with personal data masked (e-mail addresses, tax codes, IBAN, VAT, card and phone numbers: `fromVisitor: true` on `PUT /v1/admin/sources/{id}/answers` and on each case of `POST /v1/admin/evals/{id}/cases`), but the rest of its wording is kept, and text staff type themselves is saved as written. An answer or a test case written from a conversation (`conversationId`, 1.0.59) is saved without what that conversation's visitor gave about themselves, in all its texts: see [knowledge](knowledge.md#suggested-questions-and-the-sources). `POST /v1/admin/conversations/{id}/without-visitor-data`, which shows it first, needs `knowledge:write` and a conversation the person may open. Who cannot read conversations (a support session limited to changes, for one) cannot save from one either: an answer written for a reply is then saved as sent, and nothing tells what was in the conversation.

**Addresses that may hold a credential** (1.0.45). A webhook's address is often the secret itself (Slack, Teams), and an action, MCP server, AI model server or `api` or suggestions source may carry a key in its path or query. Only roles with `config:write` see these whole; the others get only the origin (`https://hooks.example.com`) in every list and detail (`url` of `GET /webhooks`, `/actions`, `/mcp-servers`, `/sources` and their `{id}`, the source returned by `POST /sources/{id}/sync`, `baseUrl` of `GET /model-connections`), and the console shows that. The `list_sources` tool of `/mcp` gives the origin of `api` and suggestions sources too. Crawled sources (`website`, `url`, `sitemap`, llms.txt) show their whole address to every role: the pages they lead to are cited to visitors, so a secret must never be put in such an address.

People cannot change or remove themselves, so nobody locks themselves out by mistake. Changing someone's role or disabling them ends their sessions immediately. When someone becomes an owner or admin, their open set-password links end, and a password they set through a link from someone who is not an owner (an admin, who could have used the link) is cleared together with their second factors: an owner sends them a new link.

## Set up single sign-on

1. In your identity provider, create a **web application** (OpenID Connect, authorization code flow) with the redirect URI shown in the console under *Team and sign-in*: `https://<your server>/auth/oidc/callback`.
2. In the console, enter the **issuer URL**, **client id** and **client secret**, then save. The server checks the issuer's discovery document before saving.
3. Invite people by e-mail and pick their role. They choose *Sign in with single sign-on* on the console's sign-in page.
4. An owner signs in with it once. From then on the organization's own passwords are off ([below](#passwords-and-single-sign-on)).

| Provider | Issuer URL |
|---|---|
| Microsoft Entra ID | `https://login.microsoftonline.com/<directory-id>/v2.0` (single-tenant app) |
| Google Workspace | `https://accounts.google.com` |
| Okta | `https://<org>.okta.com` (or a custom authorization server URL) |
| Auth0 | `https://<tenant>.<region>.auth0.com/` |
| Keycloak | `https://<host>/realms/<realm>` |
| Authentik, Zitadel, Ping, OneLogin, … | The provider's issuer URL |

Options:

- **Allowed e-mail domains**: only these domains may sign in.
- **Create accounts on first sign-in**: off by default (invited people only). When on, anyone from an allowed domain gets an account with the chosen role (never `owner`).
- **The provider never marks e-mail addresses as verified** (`providerOmitsEmailVerified`, 1.0.56): off by default. A first sign-in links an invitation, or creates an account, only through an address the provider says is verified: `email_verified`, or Microsoft Entra ID's optional `xms_edov` claim (add it, with `email`, to the ID token's optional claims). A yes is `true` or `1`, also as text; any other value of a claim that is sent means not verified. Only the ID token is read, not the provider's userinfo: a claim sent only there counts as not sent. Tick it only for a provider that never says it: its addresses then count as verified when it sends neither claim, and one it says is not verified never does. It holds for that provider: with another issuer it is off until an owner ticks it again. People already linked sign in by issuer and subject either way.

A sign-in finishes only with the single sign-on settings it started with: saved again in the meantime, it starts over. The provider's answer is taken only from the provider the sign-in was sent to (its `iss`, RFC 9207, checked when sent, and required from a provider whose discovery document says it always sends one).

**Require multi-factor authentication at your identity provider.** The console asks for no second factor after single sign-on: it relies on the provider, as for every other application your staff use through it. This is the default; whether the console should also check how the provider signed the person in (`amr`) is open for the product owner to decide.

## Passwords of the console's own

Every organization allows passwords until an owner first signs in with its single sign-on ([below](#passwords-and-single-sign-on)).

**Inviting.** Invite the person under *Team and sign-in*: where passwords are allowed, **Invite** also issues their set-password link (`POST /v1/admin/users/{id}/password-link`). With mail set up on the server (`SMTP_URL` and `MAIL_FROM`, [configuration](configuration.md#data)) the link is e-mailed; without it the console shows it once, to copy and hand over yourself. Do not send another right after: a new link ends the older ones. Later, the person's row has **Send set-password link** (with mail) or, without mail, **Copy link** (no password yet) or **New password** (a reset). An invitation link lasts 72 hours, a reset link 30 minutes; each works once. It opens the classic console; an operator's of the provider opens the new one where that is served to them (`CONSOLE_PREVIEW` `platform` or `true`), where their customers are. Whoever may manage a person may send it, except to themselves; for an owner or admin, only an owner (an admin who invites one is told that an owner sends the link).

**Passwords** are 15 to 128 characters (a sentence works well), compared after Unicode normalization (NFKC), and refused when they are a known common password or contain the person's e-mail or the organization's name. They are stored as argon2id hashes ([ADR 0007](adr/0007-console-accounts.md)).

**Signing in.** E-mail and password on the sign-in page. When the same e-mail and password work in several organizations on one server, the page asks for the organization id. Then, if the person has a second factor, it asks for it; an owner or admin without one sets it up first. Every failure gets the same answer (unknown e-mail, wrong password, attempts held, a disabled account with a wrong password), so the page never tells whether an account exists. The one exception (1.0.46): a person whose account is disabled and who enters the right password, when no enabled account of that e-mail takes that password, is told before any second factor that their access was deactivated and to ask an owner or admin, so only someone who knows the password learns it.

**Wrong passwords.** Attempts are counted per e-mail and client address, before anything is checked:

- after 10 attempts from one address without a completed sign-in, that address waits 15 minutes (the right password included);
- over 100 attempts in an hour for one e-mail, from all addresses, each address may try once a minute. This slows an attack down without locking the person out: their own address keeps its own count;
- the person gets an e-mail about it, at most once a day;
- **Unlock** in *Team and sign-in* (`POST /v1/admin/users/{id}/unlock`) lets their attempts through again at once. For an e-mail that also has an account in another organization on the server, it ends the person's own wait after wrong codes, but not the holds of the e-mail, which count for both organizations and end on their own; the answer, and the **sign-in held** mark in the list, are the same either way, so neither tells whether such an account exists. A sign-in to the other organization's account takes back only the attempts it counted itself from the address it completes from (its password, its code checks): it does not reset the wrong guesses counted against this one.

Per client address there are also limits on sign-ins (30 per 15 minutes), forgot-password requests (10 an hour), set-password links (30 an hour) and second-factor steps (30 per 15 minutes). Behind a proxy, set `TRUST_PROXY`, or every person shares the proxy's address ([configuration](configuration.md#core)).

**Forgot password?** Shown on the sign-in page only when the server can send e-mail. It e-mails a 30-minute reset link to each account with that e-mail that has a password, is enabled and whose organization allows passwords, at most 3 an hour per account. The page answers the same, at once, whether or not an account exists.

<a name="second-factor"></a>

## Two-step verification

**Who must use one.** Owners and admins who sign in with a password. A new owner or admin sets it up at their first sign-in. Someone promoted to owner or admin without one may choose **Later** for 7 days, then must. Other roles may add one in **My account**, and are then asked for it at every password sign-in. Single sign-on asks for none (see above).

**Kinds.**

- **Authenticator app** (TOTP: 6 digits, 30 seconds; a code from one step before or after is accepted, and each code works once).
- **Passkey**: this device or a security key, with fingerprint, face or PIN (WebAuthn). Passkeys work only when the console is on `https://` (or `localhost`). They belong to the console's address, the host of `PUBLIC_BASE_URL`: after the console moves to another address, people sign in with a code or a recovery code and add their passkey again.
- **Recovery codes**: 10 one-time codes (`xxxx-xxxx-xxxx`), shown once after the first factor is set up, to copy, download or print. They are a way back in when the factor is lost, not a factor of their own. **Make new recovery codes** replaces the set.

**At sign-in** the person has 5 minutes and 5 wrong codes per attempt; after that they start again. Wrong codes also count like wrong passwords, and after 20 wrong codes for one account from any addresses since its last completed sign-in, the code step waits for the whole account (counted per account: an account with the same e-mail in another organization neither adds to the count nor clears it) (15 minutes, doubling each time up to 24 hours). The person is told by e-mail, at most once a day.

**Reset verification** in *Team and sign-in* (`DELETE /v1/admin/users/{id}/second-factors`) removes a person's two-step verification (authenticator app, passkeys and recovery codes) and signs them out; owners and admins set it up again at their next sign-in. For an owner or admin, only an owner may do it. The person is told by e-mail.

## My account

In the account menu, every person who signs in with a password can:

- change the password (with the current one); their other sessions end;
- add, replace or remove the authenticator app, add, rename or remove passkeys, and make new recovery codes, each after confirming with the current password or a code;
- see their sessions and sign out the others.

Owners and admins cannot remove their last second factor. Adding or removing a factor ends the person's other sessions. The person is told by e-mail of each change to their password or factors.

## Passwords and single sign-on

Each organization has its own switch: **Allow passwords in this organization** (*Team and sign-in → Passwords*, shown once single sign-on is saved or while passwords are off; `localPasswords` in `PATCH /v1/admin/settings`).

- **Turned off by single sign-on.** When an enabled owner first signs in with the organization's single sign-on, its passwords are turned off. This happens once per set-up: if an owner turns passwords back on, they stay on; a new issuer, or removing single sign-on and setting it up again, is a new set-up. Saving the settings alone never turns them off, so a mistyped client, secret or domain cannot lock everyone out. It is audited as a `settings.update` by `system`, and the owners are told by e-mail. Organizations that used single sign-on before 1.0.44 start with passwords off. This default was approved for the product; an owner can change it.
- **Turned off or on by an owner.** Off needs single sign-on enabled (`409 sso_required`) and an enabled owner who has signed in with it since its issuer, client, secret or e-mail domains last changed (`409 sso_owner_required`; `ownerLinked` in `GET /v1/admin/sso` says whether one has). Turning them on again lists the people who still have a password from before: their passwords are cleared unless the owner ticks **Keep their passwords** (`keepPasswords: true`), because a password unused since single sign-on took over may be old or known to others. Second factors stay.
- **While passwords are off**, nothing a password opens works: password sign-in, forgot password, set-password links (issuing, checking and using them: `409 passwords_off`), sign-ins waiting for a second factor, and password sessions (refused at their next request). Turning passwords off ends all of these at once. Single sign-on sessions and admin keys keep working.
- **Single sign-on stays usable while passwords are off.** Removing it, switching it off or moving it to another issuer is refused (`409 passwords_off`: turn passwords on first). So are e-mail domains that leave out every owner who signs in with it, and demoting, disabling or removing the last enabled owner who does (`409 last_sso_owner`). The client id and secret can still be changed, since secrets must be rotated: after saving one, try it in a private window before you sign out.

## When someone is locked out

- **A person forgot their password**: **Forgot password?**, or an admin sends a new link (an owner, for an owner or admin).
- **A person lost their authenticator app or passkey**: a recovery code, or **Reset verification** by an admin (an owner, for an owner or admin).
- **Attempts are held**: wait, or **Unlock**.
- **Nobody can sign in to the console** (the only owner lost their factor, or single sign-on stopped working while passwords are off): an admin API key still works and acts as owner (on the sign-in page, **Other ways to sign in** → **Admin key**). On the server, the [`console-access` command](operations.md#console-access) lists the people of an organization, prints a set-password link, resets a second factor, unlocks an e-mail or turns passwords back on. With a platform token, the operator can also issue a recovery admin key ([tenants](operations.md#tenants)).

## How sign-in works

**Single sign-on.** Authorization code flow with PKCE (S256), `state` and `nonce`. The ID token is verified against the provider's published keys (cached, refreshed when the provider rotates keys): signature (asymmetric algorithms only), issuer, audience, expiry and nonce. The first sign-in links the invitation by **verified** e-mail address; after that the person is recognised by issuer and subject, so a later e-mail change at the provider cannot take over another account. Requests to the provider use the same SSRF protection as crawling; for an identity provider on your internal network set `OUTBOUND_ALLOW_PRIVATE_NETWORKS=true`. After the provider redirects back, the console receives a one-time code (valid for 60 seconds) and exchanges it for a session.

**Sessions.** Either way, the console gets a session token (`ga_cs_…`) that it keeps in tab storage and sends as a bearer token, like an API key. The admin API reads no cookie for it, so it is not exposed to cross-site request forgery ([ADR 0007](adr/0007-console-accounts.md)); the new console's session in the browser, a preview, is the one exception ([below](#the-console-session-in-the-browser)). Sessions last `CONSOLE_SESSION_HOURS` (default 12) and end on sign-out, when the person's role changes or they are disabled, when their password changes (their other sessions), and for password sessions when their organization turns passwords off. Each session records how it was opened (single sign-on or password, and the second factor used).

**Audit.** Sign-ins (with the method and factor), refused sign-ins (with the reason), held attempts, sign-outs, set-password links, password and factor changes, resets and unlocks are written to the [audit log](api.md#audit-log), along with every change people make. Passwords, codes and passkey answers are never recorded. Sign-in entries keep the person's IP address and browser for `AUDIT_RETENTION_DAYS` (400 days by default).

With several tenants on one server, the sign-in page asks for the organization id (the tenant id) when more than one tenant has single sign-on, or when one e-mail and password work in several.

## The console session in the browser

How the new console (`CONSOLE_PREVIEW`, off by default) stays signed in, in both of its modes: `platform` (the provider's staff only) and `true` (everyone). With the preview off, the server neither sets nor reads a session cookie, the routes below answer `404`, and everything above works as it is. The design is [ADR 0008](adr/0008-console-session-cookie.md).

**What it is.** The new console keeps the sign-in in a cookie its page cannot read (`HttpOnly; Secure; SameSite=Strict; Path=/`, host-only), named `__Host-ga_console` on https and `ga_console` on plain http. It holds a session token of its own kind (`ga_cc_…`), never shown to the page. The session is the browser's: a reload and a new tab find it (`GET /auth/console-session`), and signing out in one tab ends it in all of them, which leave their pages at once. A sign-in of the classic console's own (a token in one tab, as an operator's **My account** asks for) is separate: signing out of one does not end the other. One account per browser profile: two accounts at once need two profiles or a private window. One installation per host name: a browser does not keep the cookies of two ports of one host apart, so two installations on the same host name would take each other's sign-in.

**How a session starts.**

- **In the new console**: the sign-in with e-mail and password, on every way it ends (at once, after a code or a recovery code or a passkey, after setting up the second factor or postponing it, from a set-password link), puts the session in the cookie. A sign-in step asks for it with the console's header (`x-m-ai-a-console: 1`) and then keeps the rules of the calls that set the cookie, below; its last answer names the session (`session`) and holds no `token`. Without the header (the classic console, scripts) the same routes answer as ever, with a token and no cookie. A pending sign-in goes on only the way it started: one begun in the new console is `410 pending_expired` without the header, and the other way round, so nobody can finish in somebody's browser a sign-in begun elsewhere, or take out as a token one begun in the browser.
- **From the classic console** (*Try the new console*, with `CONSOLE_PREVIEW=true`; and an operator's sign-in there, in both modes, below): `POST /auth/console-session/handover` with the classic credential in `Authorization`. A session token becomes a session in the cookie for the same person, with the same expiry, sign-in method and second factor; the classic session ends at that moment: a copy of that tab finds the session in the cookie and goes on there. Offered to password sign-ins with an authenticator app or with no second factor, and to admin keys; single sign-on and passkey-only sign-ins get it in a later version (`409 confirm_unavailable`, and the classic session stays). With `platform` only a live session of the provider's staff is moved: any other credential, a customer's or one that has ended, gets `404`, as with the preview off, and stays as it was.
- **An operator who signs in to the classic console** (1.0.57) goes on in the provider's console with that one sign-in: the classic console learns from `GET /v1/admin/me` (`providerConsole: "this-sign-in"`, given to an operator alone) that it is there, and hands the sign-in over by itself. An address that names a page of the classic console the operator may open (`/admin/#/account`) opens that page; **Customers** in the classic console's menu then leads to the provider's console. A sign-in that cannot move (`"own-sign-in"`) stays in the classic console: **Customers** is then a link to another tab, where the provider's console asks for a sign-in of its own, and the classic console's token stays in its own tab.
- **With an admin key**: `POST /auth/console-session/key` with `{ "key": "…" }`. The key becomes a key's session: it acts as the key does (owner, recorded as the key), lasts `CONSOLE_SESSION_HOURS`, and ends at once when the key is revoked or the organization is suspended. The browser keeps nothing of the key.
- All are `POST` with JSON only (`415 json_required`), from the console's own page (`Origin` equal to `PUBLIC_BASE_URL`'s, `403 origin`), limited per address, and end the session of any cookie the request came with. The answer holds who is signed in, never the token.
- **With `CONSOLE_PREVIEW=platform`** only the provider's staff get a session: a customer's person who signs in there, and any admin key, is answered `403 console_platform_only`, with no session made and nothing used up (the same code opens the classic console, where the page sends them, and the attempts of that sign-in are taken back, as after one that is completed). A person with a second factor learns it only after the code, so the password alone says nothing; the refusal is in the audit log (`auth.login-denied`). A session a customer's person still holds from before is refused on every call but signing out.

**Every request with the cookie** goes to `/v1/admin` without an `Authorization` header (with one, the request is handled as before and the cookie is ignored) and must:

1. come from the console's pages: the header `x-m-ai-a-console: 1`; `Sec-Fetch-Site`, when the browser sends it, `same-origin`; `Origin`, when sent, equal to `PUBLIC_BASE_URL`'s origin (else `403` with `reason` `console_header`, `fetch_site` or `origin`). So **`PUBLIC_BASE_URL` must be the address people type**, or nobody can use the new console; an admin key in `Authorization` still works;
2. name its session: `x-m-ai-a-session` with the session's public id (`ses_…`, learned at sign-in or from `GET /auth/console-session`); another id or none is answered `409 session_changed` with who is signed in now;
3. find the session alive, else `401 session_ended`.

Answers carry `Cache-Control: no-store`. Two cookies of the name are refused (`400 cookie_ambiguous`). The `Cookie` header is read as its standard (RFC 6265) writes it: only a space or a tab around a name or a value is left out. `/v1/platform` reads the cookie with the same checks, for an operator's session only; a call that asks for a code takes it beside the call (`x-m-ai-a-code`) or from a confirmation given just before. The cookie is read nowhere else: not on the widget's API, `/mcp` or the other `/auth` calls (a sign-in step only ends the session it replaces).

**Inside a customer's console** (a support session, [provider console](provider-console.md#how-we-look-after-each-customer)). Entered from the new console, the answer holds the session's name (`sps_…`) and no token. The customer's tab sends that name in `x-m-ai-a-session` beside the operator's cookie, and is then the support session alone: its customer, its scope, not the operator's own account. The name is no credential. It opens the customer only beside the very cookie session it was opened from, for that operator, after the three checks; anywhere else (no cookie, another operator's or a customer's, the same operator signed in again, in `Authorization`, in the address) it is refused, with the same `401 support_ended` as a name nobody has. It ends with the grant, its own idle limit, or the operator's session: signing out ends every customer's tab. The name travels from the operator's page to the tab in a message between those two pages, never in the address, and stays in that tab's storage, so a reload stays inside; leaving ends that session only. The tab does not keep it alive: unused, it ends as the customer was told. The name stays in that one tab: a link opened from it in a new tab opens the operator's own console, never a mix of the two.

**When it ends.** Expiry is fixed at sign-in (`CONSOLE_SESSION_HOURS`). A session that no console page has used for `CONSOLE_IDLE_MINUTES` (60 by default; `0` turns the limit off) ends: each open console page sends `POST /v1/admin/session/keep-alive` every few minutes, so the limit runs from when the last console tab was closed or the computer went to sleep, not from when the person stopped typing. Sign out ends the session and clears the cookie. A role change, disabling the person, a password or factor change (their other sessions), turning passwords off (password sessions), revoking the key and suspending the organization end it as they end classic sessions.

**The classic console on the cookie.** Once its sign-in moved (or with nothing in the tab and a session in the cookie, which it asks for with `GET /auth/console-session`), the classic console works on the cookie as well, with the same checks, and asks to confirm again as above. *Try the new console* is remembered in this browser (`localStorage` `m-ai-a-console` = `new`): the next sign-in in the classic console opens the new console. The new console has no way back that clears it yet ([configuration](configuration.md) says what to know before `CONSOLE_PREVIEW=true`).

**When who is signed in changes.** On a sign-out, a sign-in or a hand-over, the console first cancels the requests still on their way and forgets what it kept for the one before, then draws anything for the next one: a late answer never shows for someone else. Another person's session found in the cookie (`409 session_changed`) loads the page again for them. A session found ended (`401 session_ended`) asks to sign in again over the page: the same person, in the same role and sites, keeps the page and what was typed; anyone else, another organization, or a role or sites changed meanwhile, gets the console afresh, and *Go to the sign-in page* clears it first. The same holds when the same person signed in again in another tab (`409 session_changed` naming them): the tab goes on with that session and asks who they are now. When the same person's role or sites changed and something typed is not saved yet, the page reloads instead of being drawn afresh, so the browser asks first: *Stay* keeps the page and what was typed, and a save already sent still answers. A tab looked at again sends the keep-alive at once, so a tab left open learns of a sign-out or another person's sign-in in another tab before it is read. The classic console does this with the preview off too. One that lost its session before (a request of its own was refused first) asks who the browser's session is (`GET /auth/console-session`), and the same rules apply to the answer. It does not go on by itself while a password or a code is being typed or sent in *Sign in again*, and when it cannot be told who the person is now (`429`, `503`) it asks again the next time. A sign-in made inside *Sign in again* of another tab is that tab's own, not the browser's: it is not found. For anyone else the page loads again once for each session: whoever chooses *Stay* is asked to sign in again and saves nothing on the other's session, since every request still names the session it had. A save refused so says in its form that nothing was saved and why, and can be sent again after signing in; what was typed stays. A tab signed out on purpose stays signed out until another session is in the cookie; one with a sign-in of its own (a session token or an admin key in the tab) looks for nothing while it lasts. Once that sign-in ended the tab looks as well, and the same rules apply: it never runs on a session before it knows that it is the same person's of the same organization, and gives it back while the server cannot say who they are. The new console does the same (a changed role gets it afresh; changed sites keep the page, whose data is read again; with something typed and not saved, another person's session leaves the page as it is, under a sign-in, for whoever typed it), and its tabs tell each other (a `BroadcastChannel` that says only that someone signed in or out; the classic console says so too when a sign-in moves from it into the cookie), so the others change at once instead of at their next request; a request refused because the same person had signed in again is sent once more on the new session, and one made for somebody else never is. A sign-out that cannot reach the server says that the browser is still signed in, instead of looking signed out. A `401` or `409` never carries `Set-Cookie`: a late answer to a request sent with an old cookie must not delete the cookie of a session started meanwhile in another tab.

**In My account**, the session list marks sessions in a browser's cookie (`browser: true`) and shows each session's public id.

**Confirming again.** A script in a page can use the cookie while the page is open, so it must not be able to leave with a way in that outlasts the page. On a session in the cookie (never in `Authorization`), these calls ask the person again:

- creating an API key; setting or removing single sign-on; turning passwords on or off;
- inviting a person, raising a role, giving a person more sites (every site after some, or a site they did not have) or enabling a person again, a set-password link, resetting a person's second factor;
- creating a widget and rotating its identity secret (it signs visitors' identities, with the access tags that open restricted knowledge);
- under `/v1/platform`, the calls that need the operator's code ([provider console](provider-console.md)).

Removing a person (`DELETE /v1/admin/users/{id}`) is not asked: it takes a way in away. With single sign-on that makes accounts on first sign-in (`autoProvisionRole`), the removed person's next sign-in through the provider makes their account again, in that role and with every site; to keep them out, disable them instead (a disabled person stays refused), or remove them at the provider.

The OpenAPI document marks each with `x-confirm`. Such a call is refused with `403 confirm_required`, with the `action` and the proofs this session can give (`methods`). The console asks the person and sends `POST /v1/admin/session/confirm` with the exact request it is about to repeat (`method`, `path` with its query, `body`) and one proof:

- `code` from the authenticator app, for a person who has one: the password alone is not enough;
- `password`, for a person without a second factor;
- `key`, for a key's session: the same key, still valid.

The server keeps the proof for this session and this exact request for two minutes, once: another body, path, method or session does not match it. The body of such a call on a session in the cookie is JSON (`application/json` or a `+json` type) or none: one of another type is refused (`415 json_required`) before any proof is used, so the proof always binds the body the call acts on. If the repeated call then fails (a conflict, a rule), the proof is given back. Single sign-on sessions and people whose only factor is a passkey cannot confirm in this version (`409 confirm_unavailable`). The person's own password, authenticator app, passkeys and recovery codes take the same proofs in their own body on a session in the cookie: with an authenticator app a code, and to change the password the current password as well.

Not asked, with the reason: a webhook's signing secret (it signs what we send out and opens nothing of ours); unlocking sign-in attempts (it grants nothing); renaming or revoking a key, removing a person, ending sessions (they take ways in away); webhooks, model connections, MCP servers and actions (not ways in; each change is in the audit log). A test walks every route and fails when one that returns a credential or changes who can sign in has neither the mark nor a listed reason.

**Nothing runs as a page.** Every answer of the API that is not JSON (attachments, logos, exports, event streams, metrics) carries `Content-Security-Policy: default-src 'none'; sandbox` with `nosniff`: bytes somebody else chose never run as a page or a script on the console's address.

**No page here is framed, and no `GET` changes anything.** A frame trial (Chrome and Edge 159) measured that a page of the console's host, framed in a browser extension's side panel that holds a host permission for it, receives the session cookie. So:

- **The console's host never serves a page meant to be framed.** Every page the server serves (both consoles, the demo page, their icons) says `frame-ancestors 'none'`, and a test fails on one that does not. A page made to be embedded, such as the planned full-page chat, goes on another host. One document is framed by the classic console itself: the widget editor's preview of a picture on another site (`/admin/preview-picture`, 1.0.55). It runs no script and is sandboxed (an origin of its own), loads only that picture, reads no cookie, says `frame-ancestors 'self'` and is refused outside a frame of this server's pages ([security](security.md)), so a frame of it holds nothing the cookie could reach.
- **Our own browser extension never asks for a host permission on the console's host.**
- **No `GET` of the console changes anything.** A refused frame's request still reaches the server, so a test requests every `GET` of the admin API, `/auth` and the consoles' files on real data and fails on any row written. Allowed: the session's time of use, the count of requests per address and the audit entry of a conversations export. The one `GET` that writes is the single sign-on return (`/auth/oidc/callback`), a `GET` by the protocol, which finishes only a sign-in this browser started. A request with the cookie but without the console's header is refused before the session is read.

**Plain `http`.** In production (`NODE_ENV=production`) the server makes no session in the cookie on a plain `http` address other than this machine's (`localhost` and the like): the new console's sign-in, the hand-over and the key sign-in answer `403 https_required` (the page says to use the classic console), the classic console stays on its own sign-in, and the server warns at start when `CONSOLE_PREVIEW` is on there. It tells `https` by `PUBLIC_BASE_URL`, as it picks the cookie's name. The reason: without `Secure` and the `__Host-` prefix, the cookie could be read on the network and set by another host of the same site. Outside production it is allowed, for development and trials on an internal address, with these limits: the cookie is readable on the network and can be set by another host of the site, and browsers send no `Sec-Fetch-Site` there, so an extension holding a permission for that host could pass the check that a request comes from the console's pages (a judgement, not measured; such an extension can script the console's pages anyway).

**Audit.** A sign-in that ends in the cookie is an `auth.login` like any other, with `carrier: "cookie"`. A hand-over (`auth.console-handover`, with method and factor) and a key's session (`auth.key-session`, by the key) are recorded, and so is a hand-over refused for a known person (`auth.console-handover-denied`, with `reason` and method); a credential that cannot be handed over names nobody and is not recorded, as a wrong key is not, nor is one answered `404` with `platform`. A proof given (`auth.step-up`, with its kind, method and path, never the proof itself) and one refused (`auth.step-up-denied`) are recorded; the confirm call and the keep-alive leave no other entry. A classic sign-in of a person who has a live session in a browser's cookie (not expired, and used within `CONSOLE_IDLE_MINUTES`) is marked (`browserSession: true` in its `auth.login` entry): as long as the classic console is served, a script on the console's address could start a classic sign-in, and this is where it shows.

**What the console keeps in the browser.** For signing in:

| Where | Name | What it holds | Cleared |
|---|---|---|---|
| cookie (HttpOnly: no page can read it) | `__Host-ga_console` on `https`, `ga_console` on `http` | the session's token | on sign-out, by a sign-in or hand-over that replaces it, when the browser session ends; the server's limits end the session itself |
| `sessionStorage` (one tab) | `m-ai-a-admin-key` | the classic console's own credential (a session token or an admin key) | on sign-out, and when the sign-in moves into the cookie |
| `sessionStorage` (one tab) | `m-ai-a-admin-cookie` | `1` while the tab runs on the cookie's session: no credential, only so that the console's colours are painted before it loads | when the tab stops running on it (sign-out, the session ended, someone else's found) |
| `sessionStorage` (one tab) | `m-ai-a-admin-loaded-for` | in the classic console, the public id (`ses_…`) of the session the page was last loaded again for, so that it is once: no credential | with the tab |
| `sessionStorage` (one tab) | `m-ai-a-support-session` | in a tab inside a customer's console, the support session's name (`sps_…`): no credential, it opens nothing without the operator's own cookie | on leaving, and when the session is found ended |
| `sessionStorage` (one tab) | `m-ai-a-support-from` | in the same tab, the public id (`ses_…`) of the operator's session it was entered from, to say why it ended: no credential | with the one above |
| `localStorage` (this browser) | `m-ai-a-console` | `new`: this browser chose the new console (*Try the new console*) | by the new console's way back (to come, see above) |

Besides these the console keeps preferences that hold no credential: the theme and language, the cached look of the organization (colour, name, logo, support line), the inbox's alert settings, the visitors waiting per organization and the name shown to visitors per person.

**Behind a proxy.** Nothing to set: the cookie is host-only and the checks compare with `PUBLIC_BASE_URL`, not with the `Host` header. A proxy must pass the `Cookie`, `Origin`, `Sec-Fetch-Site` and `x-m-ai-a-*` headers through unchanged, and must not cache `/v1/admin` or `/auth` answers.
