# Export and import of a configuration (packs)

A **pack** is one assistant and everything it uses as one JSON document: its widgets, the knowledge sources it
searches and its feed of suggested questions (with the verified answers of `answers` sources), its playbooks,
actions and MCP servers, and its quality suites with their cases. The same file moves a configuration from a laptop
to staging to production, from a hosted organisation to a server the customer runs and back, and can be kept in a
repository and compared with a normal diff.

1.0.44 has the **export** and the **dry run** of an import. Applying an import comes next: until then a request
with `apply: true` is refused with 400 `apply_unavailable`, never taken for a dry run.

## What is never in a file

| Kind | What | Where it comes from |
|---|---|---|
| Secrets | Request header values of sources, actions and MCP servers; a widget's identity secret; model keys; webhook secrets | Typed by whoever imports, or kept from the target; a new widget gets a new identity secret |
| The installation's | A widget's allowed sites and daily token budget; whether an action or MCP server is on; model connections and the model order an assistant uses | Asked at import (allowed sites), kept from the target, or set by hand |
| The organisation's | Settings, webhooks, API keys, single sign-on | Set by hand |
| People's | Conversations, memories, users, audit log, usage, readiness confirmations, results of quality runs | Never |
| Read again | Crawled pages and documents read from an API | The source reads them again |
| Uploaded documents | Files of `manual` sources | Loaded again by hand; `info.documents` counts them |

A file does hold the team's own texts: instructions, playbooks, verified answers and test cases.

## Export

`POST /v1/admin/assistants/{id}/export` (`config:write`: owners, admins and admin API keys) answers the file itself,
with `Content-Disposition: attachment; filename="<assistant>-<date>.json"` and the checksum in `Pack-Checksum`.

- **Addresses the server calls** (of sources, actions and MCP servers) become `address` inputs: the object holds
  `${source_servizi_url}` and the input suggests part of the address. A key may hide anywhere in an address: in a
  webhook's path (`/services/T0/B0/…`), the query (`?api_key=…`), the fragment (`#access_token=…`) or before `@`
  (`https://user:password@host/…`, also after three slashes, as the URL parser reads it). So the suggestion of an
  action, an MCP server, an `api` or a `suggestions` source is **its scheme and host only**; a crawled source (`url`,
  `sitemap`, `website`), whose pages are public and cited, keeps its path. No suggestion ever has a user name, query
  string or fragment, and no list of secret-looking names is used (it would miss `key`, `code` or `sig`). When
  something was left out the input says `incomplete: true` and the import asks for the address in full.
- **Each request header** becomes a `secret` input with no value; the header in the file is `${source_servizi_authorization}`.
  Header values are never read by the export.
- Addresses shown to visitors (links, the privacy notice, the sign-in page) stay as they are: they are the
  organisation's content.
- A quality case that names an expected source by a document id (`doc_…`, as the console saves one with a verified
  answer) leaves with the document's address, or its title when it has none: ids differ on every installation.
- **One form, byte for byte**: the top-level parts in a fixed order, every other object's keys sorted, the sections
  sorted by slug or machine name, two-space indent, LF, no dates. Two exports of an unchanged assistant are the same
  bytes.
- **Checksum**: computed again from any file the server reads, so a file an editor reformatted or reordered has the
  same checksum ([below](#the-checksum)).
- **Links**: the first export gives the assistant a pack `id` and each widget, source and suite a `slug` (made from
  its name); later exports write the same ones, so a renamed widget keeps its slug. Actions, MCP servers and
  playbooks use their machine name. The links are kept in `pack_links` (migration 050) and never appear in the API
  of the objects.
- **Limits**: 20 widgets, 100 sources and a feed, 50 actions, 20 MCP servers, 50 playbooks, 20 suites of 500 cases,
  1,000 verified answers per source and 5,000 in all, 200 inputs, 32 levels of nesting, and 3 MiB for the file
  without indentation (`PACK_LIMITS.bytes`: an admin request takes 4 MiB, and the rest is room for the import's
  answers, decisions and allowed sites). An assistant beyond them is refused with 400 `too_many` and `details.items`
  (`what`, the object's `name`, `count`, `limit`), or 400 `too_large` (`maximum`, `size`): nothing is cut, and every
  file an export writes can be imported.
- **Up to 60 exports a minute** per organisation.
- **Audit**: one entry `assistants.export` with the pack id, the checksum and the counts; never the file.

`GET /v1/admin/pack-format` (`config:read`) gives the format's JSON Schema, generated from the same types the import
reads, its limits, the features this version knows in `requires`, the safeguard fields and the fields a pack leaves
out.

## The file

```json
{
  "format": "assistant-pack",
  "formatVersion": 1,
  "minProductVersion": "1.0.44",
  "requires": [],
  "id": "pk_01M9…",
  "name": "Sportello",
  "description": "",
  "version": null,
  "inputs": [
    { "name": "source_servizi_url", "type": "address", "required": true, "suggested": "https://portale.example/api/servizi" },
    { "name": "source_servizi_authorization", "type": "secret", "required": false }
  ],
  "assistant": { "name": "Sportello", "sources": ["servizi"], "actions": [], "mcpServers": [], "playbooks": [], "suggestionSources": { "feedSource": null, "verifiedAnswers": false }, "…": "…" },
  "widgets": [{ "slug": "sito", "name": "Sito", "theme": {}, "…": "…" }],
  "sources": [{ "slug": "servizi", "name": "Servizi", "type": "api", "url": "${source_servizi_url}", "config": { "headers": { "Authorization": "${source_servizi_authorization}" }, "…": "…" } }],
  "playbooks": [], "actions": [], "mcpServers": [], "evalSuites": [],
  "info": { "documents": {} }
}
```

Each section is the admin API's input type (`AssistantInput`, `WidgetInput`, `KnowledgeSourceInput`,
`PlaybookInput`, `ActionInput`, `McpServerInput`, `EvalSuiteInput` with its `EvalCaseInput` cases), with database
ids replaced by slugs and the installation's fields left out; every field is written out, defaults included. `info`
is not applied and not part of the checksum.

**Inputs.** `address`: an `http` or `https` address with no user name or password; its `${name}` stands only at the
very start of the address of a source, an action or an MCP server, followed by `/`, `?`, `#` or nothing. `secret`:
one line of up to 4,096 characters; its `${name}` stands only as the whole value of a request header, and it is never
suggested. A declared `${name}` anywhere else is refused (`placeholder_misplaced`): `"${site}.example.org/x"` would
send a typed key to a host the file chose. An undeclared `${…}` is ordinary text. Places are compared as lists of
keys, so a key with a dot in it (`"sources.0.url"`) never stands for a path. A header whose value is not exactly one
secret input is refused (`header_not_secret`), and an address written in the file has no user name
(`address_credentials`) and no query string or fragment (`address_query`): a literal key in a file would be kept in
every copy of it. One secret is sent to one host: a secret whose answer would go to two hosts is refused
(`secret_many_hosts`, with the hosts), so a file cannot send the key typed for a source to a host it chose for an
action. An action's `{placeholders}` (filled from what the model sends) stand only in its path and query: one in its
scheme or host is refused (`placeholder_in_host`), since the model would choose where the request and its headers go.

**Versions.** A file with a newer `formatVersion` (`format_newer`) or a newer `minProductVersion` (`product_older`)
is refused, as is one that names in `requires` a feature this version does not know (`requires_unknown`; 1.0.44
knows none). A field this version does not know is reported (`unknown_field`) and not applied.

## The checksum

So that a tool outside the product computes the same one: SHA-256 (hex) of the file **without `info`**, after

1. sorting `inputs`, `playbooks`, `actions` and `mcpServers` by `name`, and `widgets`, `sources` and `evalSuites` by
   `slug` (UTF-16 code-unit order), other lists keeping their order;
2. putting every string and every key in Unicode NFC (a text typed on another system may arrive decomposed);
3. writing it as RFC 8785 (JCS) JSON: no whitespace, object keys in UTF-16 code-unit order (also keys that look like
   numbers, which JavaScript's own `JSON.stringify` would put first), numbers and string escapes as ECMAScript writes
   them.

The file's own bytes use the same key order (the top-level parts in their fixed order) with two-space indentation.

## The dry run

`POST /v1/admin/imports` (`config:write`) without `apply`. It writes nothing to the configuration (it runs in a
read-only transaction) and calls nothing outside: no address is read and no model is asked. Up to 60 dry runs a
minute per organisation.

| Field | Meaning |
|---|---|
| `file` | The pack, read by the pack module (so unknown fields are reported, not dropped) |
| `mode`, `assistantId` | `new`, or `replace` with the assistant to replace (404 when the organisation has none with this id) |
| `name` | A name for a new assistant instead of the file's |
| `inputs` | Answers by input name. A secret's is never shown back: the answer says only whether one was given |
| `origins` | Allowed sites of each widget the import creates, by slug |
| `modelAlias` | The model order: of a new assistant when this installation has not the file's; of a replaced one, to change it (never off `private`) |
| `decisions` | By object key (`assistant`, `sources/servizi`, `actions/order_status`): `action` (`create`, `update`, `keep`), `target` (an id of this organisation), `addresses` (`keep`, `file`), `guards` (`keep`, `file`), `rows` (`merge`, `file`). A key of no object is reported (`unknown_field`) |
| `attached` | By object id, for what the target uses and the file lacks: `keep` or `detach`. An id of nothing the file lacks is reported |

Checked before anything else: the file is a JSON object no deeper than 32 levels (lists count), with no key
`__proto__`, `constructor` or `prototype` anywhere (`file_invalid`), its format and versions, its size (`too_large`,
as the export: 3 MiB without indentation) and its counts (`too_many`); a file without an assistant is refused
(`no_assistant`). Names in the request (inputs, decisions, sites) and in the file (slugs, `info.documents`) are read
as their own keys only: an input named `constructor` is a name, not a property every object has. Text with NUL is refused like everywhere in the API (400, reason
`text_unstorable`). Then the placeholders, then the whole file with its addresses filled in (the answer, else the
suggestion) by the API's own rules: a problem is `file_invalid` with its path and reason, or, when an answer caused
it, an `invalid` input.

**Matching.** For each object of the file:

| The file's object | Target found by | Default |
|---|---|---|
| Has a link on the target assistant | The link | Update |
| Action, MCP server or playbook whose machine name exists in the organisation | The name | Update |
| Source, widget or suite, in a replace: exactly one of the assistant's own has the same name (and, for a source, type) | The name | Update |
| Nothing found | | Create |

An object other assistants use too is **kept as it is** by default, however it was found (`shared`, with the
assistants): an update would change it for them. A source never changes type (`target_type_differs`); two objects of
the file never share one target (`target_used_twice`); a target must be this organisation's (`target_not_found`); a
machine name that exists cannot be created again (`name_taken`).

**What an update keeps.** The model order: a replace keeps the target's (the file's never applies) unless the request
names another in `modelAlias`, and an assistant on `private`, whose answers stay on the customer's network, is never
moved off it (`private_kept`). A source's, action's or MCP server's address and headers, unless `addresses: "file"`:
then the headers are the answers, a header without one is removed (`header_missing`) and a stored key never follows
the object to the new address. The dry run says when the addresses differ (`address_differs`) with the scheme and
host of each and `part` (`host` or `path`), never a stored path or query. An action or MCP server that changes in any
way is off after the import (`will_be_off`).

**Safeguards.** Where the file is weaker than the target, the target's value is kept and flagged (`safeguard_kept`
with both values) unless `guards: "file"`; for the blocked lists the file's new entries are added. A field that is
equal or stricter in the file is applied. On a new object each safeguard the file leaves off is listed
(`safeguard_off`).

| Object | Field | The file is weaker when |
|---|---|---|
| Assistant | `guardrails.moderation`, `guardrails.promptInjection`, `redactPii`, `groundedOnly`, `guardrails.checkAnswers` | It is on here and off in the file |
| Assistant | `guardrails.blockedTerms`, `guardrails.blockedTopics` | An entry here is missing in the file |
| Assistant | `templateId` | One is named here and the file names another or none |
| Widget | `access` | `signed-in` here, `everyone` in the file |
| Source | `access` | The file lets in a group this source does not (a source already open to `public` cannot be widened) |
| Action, MCP server | `confirm`, `requireUser` | It is on here and off in the file |
| MCP server | `allowedTools` | The file allows a tool not allowed here, or all of them |
| Widget | `theme.privacyAck.enabled` | Visitors confirm the privacy notice here, and not with the file |
| Assistant | `memory`, `clientTools` | It is off here and on in the file |
| Widget | `features.voice`, `features.attachments` | It is off here and on in the file |

The last two rows (kind `enable`) are features that collect or send more (what signed-in users share, the page's
own tools, speech sent to a browser's vendor, files): a file may not switch them on in a replace unless a person takes
the file's, like a weaker guard.

The list is `PACK_GUARDS` in the protocol; a new field that guards something is added there with the field.

**Rows** (verified answers, test cases) are merged and never removed. Answers are matched by their first question
line (lower case, spaces collapsed, as the product's own import of answers), cases by question, earlier turns and
access groups together. Each object counts rows `added`, `unchanged`, `updated` (it differs, and the row here is as
the last imported file of this pack had it) and `kept` (edited here, or no earlier import; `rows_kept`), unless
`rows: "file"`. A suite that would hold more than 500 cases is a blocker.

**What the file lacks.** A source, action, MCP server or playbook the target uses and the file does not have stays
attached, unless the last imported file of this pack had it: then it was removed from the pack and is detached (never
deleted; `detached`). After an export alone nothing is detached. Widgets and suites the file lacks are untouched.

**The answer** (`ImportPlan`): the pack's id, name, version and checksum; `blockers`; `objects` with their action,
choices, target, how it was found, the fields that change (`changes`), `rows` and `flags` (also `changed_here` when the
target changed since the last export or import); `attached`; `warnings` (`safeguard_off`, `groups` for sources whose
access groups the site's sign-in must send, `pack_differs`, `unknown_field`, `uploads_missing`, `address_incomplete`,
`document_id_dropped`, `detached`); every outside address by host in `hosts` (`server`: what the server will call with
the answers given so far, `links`: addresses visitors are shown, `texts`: addresses inside texts); `inputs`, each with
`needed`, `state` (`given`, `suggested`, `missing`, `invalid` with `code`, `unused`) and `hosts`, every host that will
receive its answer (none when no object that uses it takes the file's address: an object kept as it is keeps its own);
`modelAlias`; `notInFile` (what to set by hand) and `uploads`; `ready`; and `state`, a fingerprint of the file, the
mode and target, the decisions, the answers (a secret only as given or not), the sites and the target objects as they
are now, which an apply will name.

## Decisions after the review (2026-12-09), for the design note

An independent review of the first build found gaps in the design; these decisions closed them and are what the code
does. The design note (*Pacchetti e configurazione*, §3 to §8) should take them in.

- **Addresses that may carry a key:** the suggestion of an action, an MCP server, an `api` or a `suggestions` source
  (and of webhooks, when they are exported) is the scheme and host only, marked `incomplete` when anything was left
  out; a crawled source keeps its path; no suggestion has a fragment, a query string or a user name. No heuristic of
  what "looks like a token". `address_differs` shows hosts only.
- **An address written in a file** has no user name, query string or fragment (`address_credentials`,
  `address_query`), as an answer has no user name.
- **One secret, one host:** each input lists every host its answer goes to (`hosts`), and a secret whose uses would
  send it to two hosts is a blocker (`secret_many_hosts`). The alternative, a confirmation per host, was not chosen:
  one secret for each receiver is what a file should declare.
- **An action's host is never a `{placeholder}`** (`placeholder_in_host`). The admin API accepts one today; that is
  fixed in the security batch.
- **Size:** export and import agree on one limit (`PACK_LIMITS.bytes`, 3 MiB without indentation, with 1 MiB of the
  4 MiB admin request left for the answers); beyond it an export is refused (`too_large`).
- **Settings a replace could switch off or on:** `theme.privacyAck.enabled` is a guard field; `memory`, `clientTools`,
  `features.voice` and `features.attachments` are guarded the other way round (kind `enable`: off here, on in the file).
- **The model order:** a replace keeps the target's unless the request names another, and never moves an assistant
  off `private` (§5.4).
- **The checksum** is RFC 8785 JSON over NFC text, so tools outside JavaScript compute the same one; the file's bytes
  sort keys by code unit too.
- **Exports are rate-limited** like the dry run (60 a minute per organisation).
