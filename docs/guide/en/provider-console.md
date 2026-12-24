# Provider console guide

For the staff of the provider that runs the service for several organisations: who keeps an eye on the customers,
answers their support requests and keeps the provider's details up to date. No technical knowledge is needed: an
operator account with a platform role and two-step verification.

Contents: [Opening it](#opening-it) · [Customers](#customers) · [New customer](#new-customer) · [A customer's page](#a-customers-page) ·
[Managed by us or status only](#managed-by-us-or-status-only) · [Support access](#support-access) · [Operators](#operators) · [Platform log](#platform-log) ·
[Provider settings](#provider-settings) · [What you do not see](#what-you-do-not-see)

## Opening it

Sign in on the console's usual sign-in page with your operator account: the **Provider console** opens on
**Customers**. The first time, open the link of your invitation (it works for 72 hours): choose your password, set up
the authenticator app, save the recovery codes, and you are at **Customers**. Every operator needs the authenticator app
(a passkey alone is not enough: entering a customer's console and changing its management ask for the app's code); if you
do not have it yet, you set it up there, right after signing in. The menu shows only the pages your role may open; your
name and role are at the bottom of the menu, with **Sign out**.

| Role | Can |
| --- | --- |
| Provider administrator | Everything, including operators, keys, provider settings and deleting a customer |
| Operations | Creates, labels and suspends customers; limits, recovery and support access; reads the platform log |
| Support | Reads customers and their health; asks for and uses support access |
| Billing | Reads customers, usage and billing exports |
| Viewer | Reads customers and their health |

## Customers

Every organisation you serve, 50 at a time (**Show more** for the next ones). By default you see them as cards in two
columns, **Managed by us** and **Status only** (see [Managed by us or status only](#managed-by-us-or-status-only));
**List**, beside the title (on a phone among the filters), shows them in a table. Search by name, show only
those being activated, active or suspended, and only those we manage or those we see the state of. Each card, and each
row of the list, has:

- **State**: being activated (until the first owner invited has come in), active, suspended (with the reason, when
  given) or deletion scheduled.
- **Last activity**: the last conversation and the last console sign-in. A customer with neither for weeks may need a
  call.
- **Last 30 days**: conversations and tokens.
- **Today**: tokens used today and a bar with the share of the daily budget of its fullest site.
- **Needs a look**: what someone should act on, each a link to the tab that shows it: the first owner's
  invitation expired or not sent, owners without two-step verification, no owner, sites not ready, sites over their daily budget, sources failing, visitors waiting for a
  person. **All in order** when there is nothing.

## New customer

**New customer**, at the top right of **Customers**, is there for provider administrators and the Operations role. It
asks for little; logo, sites, limits and labels are set later.

1. Enter the **Organisation's name**. If you already have a customer with that name the window says so: if it is a
   different organisation, go on.
2. Choose the **Kind of organisation**: for a public body the customer's console speaks of offices and services, for any
   other it uses neutral words.
3. Give the name and e-mail of the **first owner**, the person who starts the console and then invites their colleagues,
   and the language of the invitation. If they already use the console for another organisation, that access stays as it
   is: here they get a separate one, with a password of its own.
4. Leave **Status only** or, if agreed with the customer, choose **Managed by us**: the invitation tells the owner, and
   where to stop the entries.
5. Type the code from your authenticator app and choose **Create and invite**.

The customer's page opens. A notice at the top says whom the invitation went to, until when it works (72 hours) and that
it has not been accepted yet. Until somebody accepts it you can **Send again** or **Correct the address**: either way the
link sent before stops working at once. Correcting the address also ends a recovery of access you had started for the
old one. While the customer is suspended the link does not work, and the notice says only that. An expired invitation, or
an e-mail that was not sent, is also under **Needs a look**. If the server sends no e-mail, or the e-mail does not leave,
the window shows you the link once: hand it over in a way only that person reads.

Once the owner sets a password, or somebody else can enter, the notice goes, and their address with it: from then on
people and their addresses are the customer's. What the invited person sees: [Getting started](getting-started.md#the-first-time).

## A customer's page

Open a customer by its name. The tabs:

- **Overview**: how we look after the customer (managed by us or status only), what needs a look, the main figures and
  the latest activity.
- **People**: how many people can sign in, owners, owners still without two-step verification. Numbers only. Below,
  the recovery of access (see below).
- **Sites**: each website or messaging channel, its readiness (ready, or how many blocking steps and pieces of
  advice are open, as the customer's own Overview shows them) and today's tokens against its daily budget.
- **Usage**: tokens and conversations of the last 30 days and today, and the daily ceiling of the whole
  organisation, if set.
- **Log**: what operators, platform keys and the shared token did to this customer (roles with the platform log).
- **Support access**: every time someone of the provider asked to enter this customer's console.
- **Settings**: name, your own identifier, labels, state (with Suspend, Reactivate and Schedule deletion), and the
  customer's sign-in rule within the floor every customer has.

## Suspending, deleting and recovering access

Each button appears only if your role allows it.

- **Suspend** (Settings, State): pick the reason, add a note if useful (the customer reads it in its audit log), and
  type the code from your authenticator app. Its sites stop answering at once, its people cannot sign in, its keys
  stop working. Its data is kept. **Reactivate** undoes it.
- **Schedule deletion** (provider administrators, a suspended customer only): type the customer's name exactly, the reason and
  your code. The customer is deleted for good after at least 7 days; until then **Cancel the deletion** stops it. Its
  owners are told by e-mail both times.
- **Daily ceiling** (Usage, **Change**): tokens a day for the whole organisation. Past it, until midnight UTC, its
  answers are quotes from its sources. Each answer checks it as it starts, so answers already running may go a little
  past it.
- **Recovery of access** (People): when none of its owners can sign in. Give the owner's address, or a new address the
  organisation asked for in writing (a second operator approves it), with a reason, a ticket and your code. The link
  goes by e-mail only, after at least 24 hours; the owners are told at once and can cancel it in their Settings.

## Managed by us or status only

Each customer is looked after in one of two ways, agreed with it:

- **Status only** (the starting one): the customer manages itself. You see its state and health; entering its
  console takes a support access request one of its owners approves.
- **Managed by us**: the customer entrusted its management to us. You may enter its console when needed, without
  asking each time.

To change it, open the customer's **Overview** and choose **Change management**. Switching to **Managed by us** asks
for the code of your authenticator app; going back to **Status only** ends our access to its console at once, open
sessions included. Each change is in the platform log and in the customer's audit log.

To enter the console of a customer we manage, choose **Enter its console** on its Overview:

1. Choose what you may do: **Configuration, with changes** (assistants, knowledge, playbooks and quality tests) or
   **Configuration, read only**. Conversations, widgets, people, keys and settings stay out.
2. Write why (the customer reads it in its log) and the code of your authenticator app.
3. Choose **Enter**: the customer's console opens in a new browser tab. A band across the top says whose console it
   is, who is acting and until when; **Leave** ends the access and closes the tab.

The customer stays in charge: every page you open and every change is in its audit log, its owners get an e-mail when
you enter and when the management starts and ends, and if it turns support access off nobody enters any more. If one
of its owners or admins revokes one of our entries, entering without a request stops: the dialog says so, and only one
of its owners can allow it again, in its Settings. A suspended customer cannot be entered. A support session left
unused for 30 minutes ends: the tab says so and offers to close. Reloading the tab keeps you inside; a link opened
from it in another tab leads to your own console instead. Signing out of your own console ends every customer's
console you have open.

If the browser blocks the new tab, no access is opened: allow pop-ups for the site and try again.

## Support access

To look inside a customer's own console you must ask, and an owner of the customer must approve, for a scope
(configuration, conversations) and a number of hours. This page lists every request, its answer and how long it
lasts; the customer sees the same list. On a new installation support access is off until its security review has
passed: the page then says so. For customers managed by us it works regardless, as described above.

## Operators

The provider's staff, their role, whether they have two-step verification and how they sign in, and when they last
did. Customers see the names and roles of the provider's staff. **Roles** explains what each role may do.

## Platform log

What every operator, platform key and the shared token did, newest first. Choose a kind of action (customers,
support access, operators, platform keys, vendor details) or open it from a customer's page to see only that customer.
Every action on a customer is also in that customer's own audit log, where the customer sees it.

## Provider settings

- **Vendor details**: who supplies and runs the service, shown to every customer and quoted in the documents for a
  data protection officer or a tender. A provider administrator changes them with **Edit**; every customer sees the change in
  its audit log.
- **Console sign-in: the floor**: the sign-in rules no customer can go below.
- **Platform keys**: the keys scripts use to call the platform API (provider administrators only).

## What you do not see

The console shows figures, not content: you never see a conversation, a visitor, a person's name or e-mail address,
or the documents of a knowledge source here. They belong to the customer, and you see them only during a support
access an owner approved, within its scope and its hours.
