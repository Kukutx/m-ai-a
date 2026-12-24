# The provider console

The provider's operators (the staff of whoever runs a multi-tenant installation, each with a platform role) work in
a section of the new console at `/console/platform/`. It shows every organisation the installation serves, its
state, its activity and what needs a look, with figures only: an operator never sees a conversation, a visitor, a
person's address or the content of a knowledge source there (the one address they enter themselves, a new customer's
first owner's, shows until it is accepted: [A new customer](#a-new-customer)). Entering one organisation's own console is support
access: into a customer that entrusted its management to the provider («Managed by us», see
[How we look after each customer](#how-we-look-after-each-customer)) an operator enters at once; into any other, only
when one of its owners approves a request, and only on an installation where `SUPPORT_ACCESS` is on.

It needs the platform API (`PLATFORM_API=on`, or `PLATFORM_ADMIN_TOKEN` set; [operations.md](operations.md#tenants))
and the new console (`CONSOLE_PREVIEW`, still a preview; [configuration.md](configuration.md)). With
`CONSOLE_PREVIEW=platform` the new console is the provider's alone: a customer's person who signs in there is sent to
the classic console, and the support sessions operators open are let in. Operators sign in on
the console's usual sign-in page, or on the classic one at `/admin/`, and land on **Customers**, whatever address of the
new console they opened: the classic console hands the sign-in over by itself. It keeps an operator only on a page of its own that the
address names, or when the sign-in cannot move yet (single sign-on, a passkey as the only second factor); **Customers** in
its menu then opens the provider's console, for a sign-in that cannot move in another tab, where it asks for one of its own. Their session is
the browser's: a reload and a new tab stay signed in, and signing out in one tab ends it in all of them, with every
customer's console open beside it ([access.md](access.md#the-console-session-in-the-browser)). In production this needs
an `https` address (`PUBLIC_BASE_URL`): on plain `http` the new console's sign-in is refused. The section
opens only for an operator with two-step verification: one without it sets up the authenticator app right after signing
in, on the same page (the password again, the QR code, a code, the recovery codes), and goes on to **Customers**. An
account without a password, or whose only second factor is a passkey, is told what to do instead. The card at the foot
of the menu names the operator and their platform role; **My account** in its menu opens the page in the classic
console, in a new tab: with `CONSOLE_PREVIEW=platform` the operator signs in there once more (the menu says it may ask),
then changes their password, authenticator app, passkeys and recovery codes, or ends their other sessions. Anyone
else who opens the address sees "Page not found": the server refuses every `/v1/platform/` call to a customer's
session (403) whatever the page does. The section's code is downloaded only when an operator opens it.

## Pages and roles

Each page needs one platform permission; the menu shows only the pages the operator's role holds, and the server
checks every call against the role as well.

| Page | What it shows | Permission | Roles |
| --- | --- | --- | --- |
| Customers | Every organisation, 50 at a time, as cards in a column per [management](#how-we-look-after-each-customer) (the default) or as a list, searchable by name and filtered by state and management, with its [health](#health) | `platform:tenants.read` | all |
| A customer | Tabs: Overview (with how we look after it: the mode, changing it with `platform:tenants.write`, entering its console with `platform:support`), People (with [recovery of access](#a-customers-lifecycle), `platform:recovery`), Sites, Usage (with its [daily token ceiling](#a-customers-lifecycle)), Log, Support access, Settings (its labels, its [state, suspension and deletion](#a-customers-lifecycle), sign-in rule) | `platform:tenants.read`; Log `platform:log.read`; Support access `platform:support` | all; Log: owner, operations; Support access: owner, operations, support |
| Support access | Each time an operator asked to enter a customer's console: the customer's answer, the scope, how long | `platform:support` | owner, operations, support |
| Operators | The provider's staff, their roles, two-step verification and how they sign in; what each role may do | `platform:operators.read` | all |
| Platform log | What every operator, platform key and the shared token did, newest first, by kind or customer | `platform:log.read` | owner, operations |
| Provider settings | The vendor details every customer sees (changed with `platform:vendor.write`), the sign-in floor under every customer, and the platform keys (with `platform:keys.manage`) | `platform:vendor.read` | all |

The console reads in this release, except the vendor details, [a new customer](#a-new-customer), the management of each customer (and entering a
managed one) and a customer's [lifecycle](#a-customers-lifecycle). Inviting operators and platform keys go through the
platform API ([api.md](api.md#platform-api)).

## A new customer

**New customer** on *Customers* (`platform:tenants.write`: owner, operations) asks for the organisation's name and kind
(`sector`: public body or not, which decides the built-in words, «Offices» for its groups included), its first owner's
name and e-mail, the invitation's language, how we look after it and, optionally, the provider's own identifier. It calls
`POST /v1/platform/tenants` with `owner` (1.0.59):

- **No admin key.** The first owner gets a set-password link, 72 hours, by e-mail in the language chosen; the answer and
  the page never hold a link that was e-mailed. When the server sends no e-mail, or the e-mail fails, the link is shown
  once, to hand over.
- **All or nothing.** The customer, its owner, the link and the entries in both logs are one transaction; the e-mail goes
  after it. Confirmed once with the operator's code, whatever is chosen; «Managed by us» only by a named operator, never by
  a key or the shared token, and the invitation tells the owner what it means.
- **One customer per request.** The window sends a `requestKey`: a second click, or a try again after an answer that never
  arrived, answers the customer already made (`repeated`) without asking for the code again and without a link. The same key
  with other values is refused (`409 request_key_used`).
- **Allowed, and said.** A name another customer has. An address a person already uses at another customer: they get a
  separate access, with its own password, and nothing in the answer says that the address is known. Refused: an
  identifier in use (`external_id_taken`) and an operator's address (`address_is_operator`).

Until the owner sets a password or signs in, the customer's page says whom the invitation went to, until when it works,
that it expired or that its e-mail does not appear to have been sent (`ownerInvitation`; the name and the address only for
`platform:tenants.write`), and offers **Send again** and **Correct the address**
(`POST /v1/platform/tenants/{id}/owner-invitation`, with a code): the older link stops at once, and with a corrected address
so does a recovery of access started for the older one. While the customer is suspended the page says only that the link
does not work now. The page reads again when its window comes back to the front.

It ends for good as soon as anybody has a way into that organisation, a person or an admin key: the page and the list then
wait for nobody, its owners invite people, or its access is [recovered](#a-customers-lifecycle). What is kept:
`tenant_owner_invitations`, one row per customer made this way (language, expiry, whether the e-mail is due, left or
failed, the request's key and hash; no address and no link), deleted with the owner or the customer.

## A customer's lifecycle

A customer is active, suspended, or suspended with its deletion scheduled. Each step is a button on the customer's
page, offered only to the roles that may take it, and the server checks it again. Every step is in the platform log
and in the customer's audit log (the deletion itself in the platform log only).

| Step | Where | Permission | What happens |
| --- | --- | --- | --- |
| Suspend | Settings, State | `platform:tenants.write` | With a reason (payment missing, contract ended, asked by the customer, security, misuse, other), an optional note the customer reads, and the operator's authenticator code. Its widgets stop answering, its answers and quality-test runs in progress end, its people cannot sign in, its keys stop working and its queued jobs wait. Its data is kept. |
| Reactivate | Settings, State; the notice under its name | `platform:tenants.write` | Everything works again; the reason is cleared. Refused while a deletion is scheduled. |
| Schedule deletion | Settings, State | `platform:tenants.delete` | Only for a suspended customer: its exact name typed again, a reason, and the operator's authenticator code. Deleted for good `TENANT_DELETION_DAYS` later (7 at least), by the server's own job, only if it is still suspended and scheduled. Its owners are told by e-mail. |
| Cancel the deletion | Settings, State; the notice under its name | `platform:tenants.write` | Nothing is deleted; it stays suspended until reactivated. Its owners are told by e-mail. |
| Daily token ceiling | Usage | `platform:limits.write` | Tokens a day for the whole organisation, every site together, counted as the sites' daily budgets are. Each answer checks it as it starts, so answers already running may go a little past it. Past it, until midnight UTC, its answers are quotes from its sources. None by default: each site keeps its own daily budget. The customer sees it. |
| Recovery of access | People | `platform:recovery` | When none of its owners can sign in. With a reason, a ticket and the operator's code, to an owner on record, or to a new address the customer asked for in writing, which a second operator approves (a new address is never started by the shared token or a platform key). The link to set a password goes by e-mail only, after `TENANT_RECOVERY_WAIT_HOURS` (24 at least); the owners are told at once and an owner or admin can cancel it until then, in the classic console's Settings. |


## How we look after each customer

Each customer has a management mode, agreed with it and set by an operator (`tenants.management`, migration 069):

| Mode | Meaning | What operators may do |
| --- | --- | --- |
| `status_only`, «Status only» (the default) | The customer manages itself. | See its state and health. Entering its console takes a support request one of its owners approves, where `SUPPORT_ACCESS` is on. |
| `managed`, «Managed by us» | The customer entrusted its management to the provider. | Enter its console at once, without a request, to read or change its configuration. |

`PUT /v1/platform/tenants/{id}/management` `{ management }` sets it (`platform:tenants.write`). Only a named operator
sets `managed`, with the code again (a platform key or the shared token gets `403 operator_required`; they may set
`status_only`). The server stores who set the mode and when, shows it in the customer's **What the provider can see and when** section in Settings, and
e-mails the customer's owners when the management starts and when it ends. Going back to `status_only` asks nothing and ends at once
every grant the management opened (with `SUPPORT_ACCESS` off, every grant of that customer) and their sessions. Each
change is `tenant.management` in the platform log and in the customer's own audit log, with the mode before and the
grants it ended. `GET /v1/platform/tenants?management=` filters by it.

`POST /v1/platform/tenants/{id}/enter` `{ scope, reason, ticket? }` enters a managed customer's console
(`platform:support`, the operator's code every time). `scope` is `configuration` (read only) or `write` (assistants,
knowledge, playbooks and quality tests, also changed); never conversations, which only an owner's approval opens, and
never widgets, people, keys or settings. The server approves a grant for the operator at once, or takes the
operator's active one that covers the scope, opens a support session and answers its name (`session`; its token instead to an operator whose own session is in
`Authorization`). The customer's audit log
gets `support.request` and `support.approve` (marked `management: true`, nobody is asked by e-mail) and
`support.enter`; its owners get the e-mail that says support access started. Each grant says what approved it
(`approvedBy`: `owner`, `standing` or `management`, with who set the management and when). A grant approved by the
management never reads quality-test cases and runs, which hold visitors' words. Inside, every page the operator opens
and every change is in the customer's audit log as actor type `support`.

The console opens the customer's console in a new tab (`/console/assistenza`). The session's name passes from the
operator's page to that tab only, by a message between the two pages on the same origin, never through the address, and
is forgotten after two minutes if the tab never asks for it. The operator's page listens from the moment the tab opens,
and the tab asks again every half second until the name comes, so a tab that loads before the server answers is not
missed. The tab keeps the name in its own storage, so a reload stays inside the customer's console; the name is no
credential: it opens nothing but beside the operator's own session in this browser, the one it was opened from. A blocked tab asks the server nothing (no session, no log entry, no e-mail), and a
tab closed before the answer has its session ended at once. Once in, the tab lets go of the operator's page
(`window.opener`). The tab shows a banner across the top: whose console it is, who acts, until when, and **Leave**,
which ends the support session and closes the tab. A support session unused for `SUPPORT_IDLE_MINUTES` (30) ends, and so
do all of them when the operator signs out or someone else signs in in that browser; the tab then drops the customer's pages, their name in its title included, says so, naming a new sign-in or the end of the operator's own when that is why, and offers to close. When the same operator signs in again there, their customers' tabs go on (1.0.59). When the operator's sign-in expires, or is ended from another device, a customer's tab is covered, says until when (`CONSOLE_IDLE_MINUTES`, an hour when that is `0`), and then drops the customer's pages too. Operators need an authenticator app: every entry and every change of
management is confirmed with its code, which a passkey alone cannot give.

The customer stays in charge: its support rule `off` refuses every entry (`403 support_off`) and ends open sessions;
its **What the provider can see and when** section in Settings lists every grant, the management's included, and keeps its history in every mode; a
suspended customer is never entered (`409 tenant_suspended`). A customer that is `status_only` answers
`409 not_managed`. When an owner or admin revokes an entry of the management, the management pauses: every other
entry of the management ends with it, of any operator, with its sessions, and entering answers `409 management_paused`
until an owner chooses **Allow entries again** (`POST /v1/admin/support/management/allow`). Setting `status_only` and
then `managed` again does not lift the pause: the owners' e-mail then says that entries stay stopped.

## Health

`GET /v1/platform/tenants?health=true` adds `health` to each organisation of the page asked for; `GET
/v1/platform/tenants/{id}` always has it, with `siteList`, each site's own figures. The figures come from what each
organisation already stores, computed when asked (`computedAt`), never kept.

| Figure | How it is computed |
| --- | --- |
| `lastConversationAt` | The latest change of any of its conversations. |
| `lastSignInAt` | The latest console sign-in of any of its people. |
| `people` | `active`: people who can sign in (not disabled). `owners`: of them, owners. `ownersWithoutSecondFactor`: owners who sign in with a password and have neither an authenticator app nor a passkey. An owner who signs in through single sign-on gets the second factor from the organisation's identity provider and is not counted. |
| `ownerInvitation` | Its first owner's invitation while nobody has a way in (1.0.59): `pending`, `not_sent` (the e-mail failed, or two minutes after it was due nothing says that it left) or `expired`; `null` when none is open. While one is open an active customer reads «Being activated», not «Active»: only shown so, `status` stays `active`; `?ownerInvitation=open` or `none` filters the list by it. |
| `sites` | `total`, `paused`, and from each site's readiness check (as the customer's own Overview shows it) `notReady` and `blockingSteps`. A readiness that cannot be computed is logged and reads `null` (unknown), never ready. |
| `tokensToday` | Tokens of the current UTC day from the usage ledger, deleted conversations included, as the daily budgets count them. |
| `budgetUsedToday` | The fullest site's share of its daily budget (1 is the whole budget), `null` when no site has one. A site's budget is its own, else the organisation's, else `DEFAULT_DAILY_TOKEN_BUDGET`; 0 is no limit. |
| `sitesOverBudget` | Sites that have used their whole daily budget today. |
| `failingSources` | Knowledge sources whose last sync failed, and since when the first of them fails. |
| `handoffsWaiting` | Visitors who asked for a person and are still waiting (not answered by one yet, the conversation not deleted). |
| `siteList[]` | Each site: `name`, `kind` (website or messaging channel), `paused`, `ready` and `open` (blocking steps and advice of its readiness check), `tokensToday` and `dailyBudget`. |

The console turns these into what an operator should look at (an invitation expired or not sent, owners without two-step verification, no owner,
sites not ready or over budget, failing sources, visitors waiting), each linking to the customer's tab that shows
it. A cost estimate comes once the installation's model connections have prices.

### Cost

Four queries over the page's organisations (the figures measured below are of the first three), each figure read through an index on `tenant_id` (the latest
conversation, the waiting ones through the inbox's partial index, the sources, the ledger's key), then each
organisation's readiness check, two organisations at a time, as the console's reports share the database pool with
visitors' answers. The list without `health=true` computes none of it.

Measured on PostgreSQL 16 with 50 organisations, 150 sites, 200 000 conversations, 1000 people and a year of ledger
rows (54 750): the three queries take about 6 ms together, the readiness checks about 2.4 ms per organisation, the
health of a page of 50 a median of 90 ms, and `GET /v1/platform/tenants?limit=50` went from 162 ms to 223 ms with
`health=true`. One customer's page, with its sites: 4 ms.
