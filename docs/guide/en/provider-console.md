# Provider console guide

For the staff of the provider that runs the service for several organisations: who keeps an eye on the customers,
answers their support requests and keeps the provider's details up to date. No technical knowledge is needed: an
operator account with a platform role and two-step verification.

Contents: [Opening it](#opening-it) · [Customers](#customers) · [A customer's page](#a-customers-page) ·
[Support access](#support-access) · [Operators](#operators) · [Platform log](#platform-log) ·
[Provider settings](#provider-settings) · [What you do not see](#what-you-do-not-see)

## Opening it

Sign in on the console's usual sign-in page with your operator account: the **Provider console** opens on
**Customers**. If it asks you to set up two-step verification first, do it in **My account** and come back. The menu
shows only the pages your role may open; your name, e-mail and role are at the bottom of the menu, with **Sign out**.

| Role | Can |
| --- | --- |
| Platform owner | Everything, including operators, keys, provider settings and deleting a customer |
| Operations | Creates, labels and suspends customers; limits, recovery and support access; reads the platform log |
| Support | Reads customers and their health; asks for and uses support access |
| Billing | Reads customers, usage and billing exports |
| Viewer | Reads customers and their health |

## Customers

Every organisation you serve, 50 at a time (**Show more** for the next ones). Search by name, or show only active or
suspended ones. Each row has:

- **State**: active, suspended (with the reason, when given) or deletion scheduled.
- **Last activity**: the last conversation and the last console sign-in. A customer with neither for weeks may need a
  call.
- **Last 30 days**: conversations and tokens.
- **Today**: tokens used today and a bar with the share of the daily budget of its fullest site.
- **Needs a look**: what someone should act on, each a link to the tab that shows it: owners without two-step
  verification, no owner, sites not ready, sites over their daily budget, sources failing, visitors waiting for a
  person. **All in order** when there is nothing.

## A customer's page

Open a customer by its name. The tabs:

- **Overview**: what needs a look, the main figures and the latest activity.
- **People**: how many people can sign in, owners, owners still without two-step verification. Numbers only.
- **Sites**: each website or messaging channel, its readiness (ready, or how many blocking steps and pieces of
  advice are open, as the customer's own Overview shows them) and today's tokens against its daily budget.
- **Usage**: tokens and conversations of the last 30 days and today, and the daily ceiling of the whole
  organisation, if set.
- **Log**: what operators, platform keys and the shared token did to this customer (roles with the platform log).
- **Support access**: every time someone of the provider asked to enter this customer's console.
- **Settings**: name, your own identifier, labels, state, deletion, and the customer's sign-in rule within the floor
  every customer has.

## Support access

To look inside a customer's own console you must ask, and an owner of the customer must approve, for a scope
(configuration, conversations) and a number of hours. This page lists every request, its answer and how long it
lasts; the customer sees the same list. On a new installation support access is off until its security review has
passed: the page then says so.

## Operators

The provider's staff, their role, whether they have two-step verification and how they sign in, and when they last
did. Customers see the names and roles of the provider's staff. **Roles** explains what each role may do.

## Platform log

What every operator, platform key and the shared token did, newest first. Choose a kind of action (customers,
support access, operators, platform keys, vendor details) or open it from a customer's page to see only that customer.
Every action on a customer is also in that customer's own audit log, where the customer sees it.

## Provider settings

- **Vendor details**: who supplies and runs the service, shown to every customer and quoted in the documents for a
  data protection officer or a tender. A platform owner changes them with **Edit**; every customer sees the change in
  its audit log.
- **Console sign-in: the floor**: the sign-in rules no customer can go below.
- **Platform keys**: the keys scripts use to call the platform API (platform owners only).

## What you do not see

The console shows figures, not content: you never see a conversation, a visitor, a person's name or e-mail address,
or the documents of a knowledge source here. They belong to the customer, and you see them only during a support
access an owner approved, within its scope and its hours.
