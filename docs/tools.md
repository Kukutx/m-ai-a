# Tools, handoff and webhooks

An assistant can do more than answer from documents. It can call your HTTP endpoints, run functions in the visitor's page, hand the conversation to a person, and tell your systems what happened. Everything here is plain HTTP, JSON Schema and HMAC, so it works with any backend language.

## How a run uses tools

Each run is a short agent loop (at most 6 model steps). On every step the model may answer or call tools:

| Tool | Where it runs | Enabled by |
|---|---|---|
| `search_knowledge` | Server (hybrid search over the assistant's sources) | Assistant setting *agentic search* |
| `read_source_page` | Server (one indexed page of the assistant's own sources, whole, by a source's number or address; at most 3 per answer; nothing is fetched), see [Whole pages](knowledge.md#search) | Assistant setting *agentic search* |
| HTTP actions | Your API, called by the server | Attaching actions to the assistant (`actionIds`) |
| Page tools | The visitor's browser | `MAiA.registerTool(...)` and the assistant setting *page tools* |
| `handoff_to_human` | Server (records the request, sends the webhook) | Assistant setting *handoff* |
| `search_official_sources` | Server (the model provider's web search finds pages on the listed official websites; the server reads them) | Assistant setting `officialSources` (off by default), see [Official websites](#official-websites) |
| `read_law_article` | Server (reads the text in force of a national law article from Normattiva: a local copy, its open-data API, then the article's public page) | Assistant setting `lawSources` (off by default), see [National law texts](#national-law-texts) |
| `open_playbook` | Server (returns a playbook's steps) | Attaching playbooks to the assistant (`playbookIds`), see [Playbooks](#playbooks) |
| `remember`, `forget` | Server (the signed-in user's memory) | Assistant setting *memory*, see [identity.md](identity.md#long-term-memory) |
| Remote MCP tools (`<server>__<tool>`) | A remote MCP server | Attaching MCP servers to the assistant (`mcpServerIds`); each tool only once an owner or admin, signed in to the console, approved it as the server lists it (*MCP servers → Tools*), see [mcp.md](mcp.md#approving-tools) |

Tool arguments are validated against the tool's [JSON Schema](#json-schema) before anything runs; invalid calls go back to the model as errors. Tool calls appear in the event stream (`tool.started`, `tool.completed`) so any UI can show progress. Tool calling works with Claude and with any OpenAI-compatible model that supports function calling. The offline extractive mode never calls tools.

## JSON Schema

The parameters of actions, MCP tools and page tools are checked by a complete JSON Schema validator (1.0.60), tested against the [official test suite](https://github.com/json-schema-org/JSON-Schema-Test-Suite). Nothing is fetched and no code is made from a schema.

- **What is read**: [2020-12](https://json-schema.org/draft/2020-12), every keyword that limits a value but `$dynamicRef`. Of the drafts before it also `definitions`, `dependencies`, `items` as a list with `additionalItems`, and `exclusiveMinimum` and `exclusiveMaximum` as `true` or `false`. The draft a schema declares changes nothing: limits beside a `$ref` count in all of them.
- **What cannot be read is not called.** With a limit written wrong (`maxLength: "3"`, `required: true` in a property, a `type` that does not exist, a `pattern` that is none), a `$ref` that leads nowhere or to another document, `$dynamicRef`, or an `$id` beside a `$ref` inside the schema, every call of the tool is refused, and the model goes on without it. An action with such parameters cannot be saved (`400`, `details[].reason: schema_unread` at `parameters`, with the `place`); a saved one, and an MCP tool, carry `schemaUnread`, the place of the first problem (`properties.code.maxLength`, or `time` when reading does not end in time), which the console shows; at start the server's log names those in use. `node dist/cli/checkTools.js` lists them, also before an upgrade: it only reads the database.
- **Formats that are checked**, beside a `type` or not: `date`, `date-time`, `time`, `duration`, `email`, `uri`, `url` (as `uri`), `uri-reference`, `uri-template`, `uuid`, `hostname`, `ipv4`, `ipv6`, `regex`, `json-pointer`, `relative-json-pointer`; and, not in the standard, `guid`, `mac`, `cidr`, `cidr-v6`, `base64`, `base64url`, `e164`, `credit_card`, `iban`, `jwt`, `emoji`, `nanoid`, `cuid`, `cuid2`, `ulid`, `xid`, `ksuid`. Some are narrower than the standard: no 60th second, no small `t` and `z`, an e-mail address without quotes and with a domain in two parts at least. Any other format, `phone` or `password` for example, is told to the model and not checked.
- **Patterns** are JavaScript's, read with Unicode (`\p{Lu}`). One that is good only without it, as `[\w-.]` or `\-`, matches what it matches there.
- An `integer` past 9,007,199,254,740,991 is refused: a number does not hold it exactly.
- A `default` is told to the model and never filled in: what is `required` must be sent.

How long a check may take: [HTTP actions](#http-actions).

## Playbooks

A playbook is a procedure written in plain language: how to handle a refund,
reset a password, troubleshoot a device, qualify a sales lead. It has a
`name` (what the model uses, e.g. `refund_request`), a `description` (when to
use it) and the steps (`instructions`, Markdown, up to 20,000 characters).

```bash
curl -X POST $BASE/v1/admin/playbooks -H "authorization: Bearer $KEY" -H 'content-type: application/json' -d '{
  "name": "refund_request", "title": "Refunds",
  "description": "When a customer asks for their money back for an order.",
  "instructions": "1. Ask for the order number if you do not have it.\n2. Look it up with get_order_status.\n3. Delivered more than 30 days ago: explain the policy and offer store credit.\n4. Otherwise call create_refund and confirm the amount.\n5. Upset customer or more than 500 EUR: hand off to a person."
}'
curl -X PATCH $BASE/v1/admin/assistants/ast_... -H "authorization: Bearer $KEY" -H 'content-type: application/json' -d '{"playbookIds": ["pbk_..."]}'
```

Only the names and descriptions of an assistant's playbooks are in its
system prompt. When a request matches one, the model calls `open_playbook`
and gets the steps, then follows them: asking for missing details, calling
the actions they name, handing off when they say so. So an assistant can
carry dozens of playbooks without slowing down every answer, and the steps
can be long. Playbooks are written by the site owner and take precedence
over the model's habits, but never over the safety rules; they cannot enable
a tool the assistant does not have.

Playbooks are versioned with the assistant (`playbookIds`), run in
evaluations (cases can test that a procedure is followed, including over
several turns, see [quality.md](quality.md)), and show up in the answer
inspector as `open_playbook` calls. Disabled playbooks are not offered;
deleting one detaches it from every assistant.

## Official websites

Some questions are about rules the organization does not set: the fee of an identity card, the documents for a
passport, a national deadline, the text of a law. The organization's site may not say, or may say it out of date.
With `officialSources` on, the model may search official websites the assistant lists, when its own sources do not
answer such a question (1.0.50), or answer only part of it (1.0.54): a page that tells how to book the identity card
but not the documents, the cost or the time still leaves those to an official website. A question the organization's
own sources answer in full, or one about the organization's own offices, hours, services, events, people or local
fees, opens no search. To turn it on, in the console: **Assistants** → **Edit** → **Knowledge** → **Official
websites** (1.0.55: the starter list below in one click, the websites one per line, the limits); or through the API:

```bash
curl -X PATCH $BASE/v1/admin/assistants/ast_... -H "authorization: Bearer $KEY" -H 'content-type: application/json' -d '{
  "officialSources": { "enabled": true, "domains": ["normattiva.it", "interno.gov.it", "inps.it"], "perConversation": 3, "perDay": 100 }
}'
```

- **What runs.** The model calls `search_official_sources` with a few search words. A model of the assistant (its
  fast model first) that has a web search runs it, limited to the listed websites and their subdomains
  (Anthropic models: the `web_search` tool with `allowed_domains`); only the addresses and titles of the results are
  used. The server then reads up to three of those pages itself, like any page (`https` only, no address on its own
  network, every redirect checked to stay on the listed websites, up to 3 redirects, 4 MB and about 8 seconds per
  request), and gives the model the
  passages that fit the search: a short page whole, of a longer one the best passages, at most 8 passages and 9,000
  characters a search. With an embedding model the passages are compared by meaning, so a page in another language or
  in other words still gives the answer; without one, by their words. Pages are read when asked about, so they are
  as current as the website; the pages themselves are not stored, but an answer's citations are stored with it, as
  any answer's: each passage cited, with its title, address and a snippet of up to 240 characters.
- **What the visitor sees.** The step «Checking official websites», then an answer that gives the organization's
  own part (booking, office, local fees) from its own sources and says, in the visitor's language, before the part
  taken from an official website, that this information is not on the site and which website it comes from, named by its host without
  `www.`, with the page's link (in Italian always in these words: «Questa informazione non è presente nel sito: l'ho
  presa dal sito interno.gov.it (link).», `officialNotOnSite` in the server's texts), and cites the page: its citation carries the
  website (`official`, the host) and shows it after the title (`Carta d'identità elettronica ·
  www.cartaidentita.interno.gov.it`). A fee or deadline with a national and a local part (the identity card's state
  fee plus the municipality's own fees) is never given as one sum unless the organization's own sources state it. The
  model is told that the organization's own sources come first for its own procedures, offices and local rules, and
  to mention a difference.
- **Limits.** `perConversation` (1–10, default 3) searches per conversation, counted when each is made (a cancelled
  answer's too); `perDay` (1–5,000, default 100) per assistant and UTC day, counted atomically across runs. Past a
  limit the model is told so and answers from what it has. A failed search (a refusal of the provider's API, no
  connection, its time limit) or a page that cannot be read is never an error of the answer: the model is told the
  search failed, answers from its own sources and says that official websites could not be checked, and the model
  stays available for answers. `ga_official_searches_total` counts the searches of visitors (not of previews and
  evaluations) by `outcome`: `searched`, `no_results`, `failed`, `limit`. Previews and evaluations search too, on a daily count of their own, so tests never use up the
  visitors' searches.
- **Which models.** Models with a web search (today Anthropic's own API, also when connected in the console; not Claude
  on AWS Bedrock, which has no web search tool); with none, the tool is not offered, and the readiness check gives
  advice while the setting is on (`official_sources`). Whether another search engine (one in the EU, say) takes its
  place there is for whoever runs the service to decide. Never for the `private` alias: the search words would reach a search engine. Its tokens count
  in the run's totals and the daily budget like a helper call's.
- **Cost.** A search is one short call of the searching model plus the provider's search fee (Anthropic: 10 USD per
  1,000 searches at the time of writing), and the passages are read by the answer as tokens (about 2,500 at most).
- **Domains.** Host names only, at most 40: a pasted address keeps its host without `www.` (`https://www.Inps.it/x` is
  kept as `inps.it`, which covers `servizi2.inps.it` too), a name in another script its ASCII form. A platform where
  anyone can have a site or publish pages (`github.io`, `blogspot.com` and Blogger's other endings such as
  `blogspot.it`, `wordpress.com`, `sites.google.com`, `docs.google.com`, `drive.google.com`, `weebly.com`,
  `weeblysite.com`, `medium.com`, `netlify.app`, `vercel.app`, `pages.dev`, or a site on one) is refused (`400`,
  `reason: official_domain_platform`); so is a name that is not on a public ending (`intranet.local`,
  `metadata.google.internal`, an IP address: `reason: official_domain_not_public`) and an ending names are registered
  under (`co.uk`, `com.br`, `roma.it`, `go.it`: `reason: official_domain_public_suffix`). Whether an ending belongs to a
  government cannot be told from its letters (`go.it` is Gorizia's, as `roma.it` is Rome's), so only the endings whose
  registry lets public bodies alone register under them may be listed whole, and then cover every name under them:
  `gov.it` (AgID: public administrations only), `gov.uk`, `gouv.fr`, `gob.es`, `govt.nz` and `go.jp`
  (`GOVERNMENT_SUFFIXES` in the server, each with its registry's source; others, such as `gv.at`, are added once their
  registry's rule is confirmed). Otherwise list each body's website (`interno.gov.it`). Addresses are matched with the
  Public Suffix List, label by label: a listed website covers its subdomains within the same registered name, a page on
  a platform is never read (a Google Site or Google Doc when `google.com` is listed), and a host the list does not know
  is never read. An address in a list of results that is not on one of the listed websites is never read.
  `PUBLIC_ADMINISTRATION_DOMAINS` in `@m-ai-a/protocol` is a starter list for Italian public administration (Normattiva,
  Gazzetta Ufficiale, Governo, Ministero dell'Interno, ANPR, Agenzia delle Entrate, INPS, INAIL, Ministero della Salute,
  MIT, Portale dell'Automobilista, Esteri, Polizia di Stato, Ministero del Lavoro, Ministero dell'Istruzione e del
  Merito, AgID, Garante privacy); add the region's own site. Normattiva addresses that search indexes rewrite (the URN
  cut at its `;`) are read as Normattiva serves them.
- **Privacy.** The search words the model writes go to the model provider (as any tool call), which passes them to its
  search engine. Before they leave the server, e-mail addresses, phone numbers, tax codes, IBANs, VAT and card numbers
  are taken out of them, whatever the assistant's masking setting, and so are a signed-in visitor's own e-mail address
  and name, in the forms people write it, in any case, with or without accents: up to six parts, the full name or any
  two or more of its parts next to each other, in any order (`Mario Rossi`, `ROSSI, Mario`, `Giuseppe Rossi` for Mario
  Giuseppe Rossi, `Mario Rossi` for ROSSI Mario Giuseppe, since records often put the surname first; a longer name
  whole, in the order given), a name in a script written without spaces wherever it appears (`王小明`), and a single word
  that looks like a user name (`mrossi85`, `m.rossi`). Particles (`de`, `della`, `di`, `van`, `von`, `bin`, `al` …) do
  not count as parts: a particle with one surname word is one surname and is not masked alone (`sentenza della Corte
  costituzionale` stays for Francesco Della Corte), though the whole name always is. Two parts besides particles can
  still match a place named like the visitor (a street or a hospital named after a person), and a Chinese or Japanese
  name of two characters is removed inside a longer word too: accepted, since the words leave for an outside search
  engine and this errs toward privacy. Left on purpose: a single part of the name or a one-word name (alone it says
  little of who asks, and it is often an ordinary word of the question: a visitor named Maria Carta asking about the
  `carta d'identità`, Paolo Conti about `conti correnti`, Rosa Roma about the `TARI Roma`), and an initial with a
  surname (`M. Rossi`), too close to street and building names (`Via G. Garibaldi`). Names of other people are not
  masked: there is no reliable way to recognise them; the model is told to keep personal data (names, tax codes,
  addresses, case numbers) out of the search words. The official websites receive only the server's requests for their
  pages, with the server's user agent and nothing of the visitor.
  See [privacy](privacy.md#where-data-goes).

## National law texts

When the organization's pages do not answer a question governed by a national law (how to self-certify residence, the
deadline to report a change of address, who pays the TARI), the model may read the article's text in force and answer
from it, with that article's own link, instead of pointing to a site in general (1.0.54). Today's provider is Normattiva
(Italy):

```json
"lawSources": { "enabled": true, "provider": "normattiva", "perConversation": 6, "perDay": 300,
  "articles": [{ "topic": "Autocertificazione al posto dei certificati", "ref": "urn:nir:presidente.repubblica:decreto:2000-12-28;445~art46" }] }
```

- **What runs.** The model calls `read_law_article` with up to three articles: one of the assistant's chosen `articles`
  (`ref`), or an act named by kind, number and year with the article (`legge 241 1990, art. 10-bis`), with the commi it
  needs. The chosen articles come first in the tool's description, so a usual question finds the right act; the model
  names another act only when none fits. `MUNICIPAL_LAW_ARTICLES` (in `@m-ai-a/protocol`) is a starting list of 16
  articles for a Comune (environmental information listed before the general right of access); it applies only when sent as `articles`. The console sets all of it (1.0.55: **Assistants** → **Edit** → **Knowledge** →
**National laws**): on or off, this list in one click, articles added with what people ask and the article's link as
copied from normattiva.it (the form keeps the identifier in it), and the two limits. The server finds
  the act (the API's advanced search), then reads the article: from a local copy of Normattiva's collections when one is
  set (`LAW_TEXTS_DIR`, only `VIGENZA_` files, the newest version of an act wins, a copy older than 45 days not used),
  else from the open-data API (not for decrees of the President, whose addresses it refuses), else from the article's
  own public page (`/uri-res/N2Ls?urn:…`, never a search page; robots.txt obeyed). The version used is the one in force
  today, chosen by its dates, never by its place in a list; a version that comes into force later is never used. From
  the API and the page, the link carries today's date (`!vig=`) and opens the text that was read; from the local copy,
  the text is the act's version in the file, said in force on the day of the copy (the file's date is the whole act's
  version, not the article's), and the link opens today's version on normattiva.it, which may be newer.
- **What the model gets.** The article as passages, each with the act's title, the article's heading, the commi asked (a
  long article without them: the first ones, with how many there are), the date in force and the link. Update notes
  are never given as the rule: an article without commi is given without them, and the local copy gives them marked as
  notes. A comma asked and not in the text (the API and the page stop at comma 100 of the longest articles) is said to
  be missing; a repealed comma is said to be repealed; an article that only amends others, a repealed article and one
  not yet in force are said as such. A failure of Normattiva (an error, a timeout, a 5xx) is said as «the text could not
  be read now», never as «not found» or «repealed»: the model is told not to answer from memory or other websites and to
  point to the competent office.
- **Follow-ups.** A follow-up keeps the law in context: when the question is a follow-up as the search reads one (a
  short question after another) and the previous answer cited articles read from Normattiva, those articles (at most
  three) are read again, in force today, with the commi read for that answer (a citation of an article read in part
  keeps them as `commi`; one read from its first comma is read whole), and given to the model with this answer's
  sources, so «e se pago dopo?» is answered from the same article and its sentences pass the check without a new read.
  The model gets each one as the tool gives it (an article that only amends other acts, commi repealed or not read, how
  many commi it has), and is told of one that is now repealed, not found or not read in time; all of it as information
  for a follow-up of that topic: a question on another subject or article reads the right article with the tool. An
  article read in the day comes from the server's cache (it is kept whole for the day, whatever commi were asked); one
  read again from Normattiva waits its turn in the queue, and the answer waits at most 3 seconds for the first and one
  queue gap more for each other one, while the question is searched. In a widget run these reads take no limit: they
  were counted when first read. Carried passages are the earlier topic's: they are not counted in the run's
  `source_count`, and an answer that cites none of them and found nothing else counts as without an answer in Insights.
  Single answers (previews, quality tests) given a history do the same with the article links in its answers (the commi
  its text names for each, or the whole article); there the caller wrote that history, so these reads are taken from
  the answer's `perConversation` and from the day's count (the previews' own) before anything is read.
- **The check.** Before the visitor sees it, each sentence of the answer that names or cites a law is checked: each act
  and article it names must have been read in this run (the comma it names too, when only some commi were read), or be
  named by the organization's own pages; each number it gives (a deadline, an amount, in digits or in Italian words such
  as «dieci»; number words of other languages are not read) and each month it names must be in the passages of the
  articles it names or cites, or in an own page that names that law. A sentence that names and cites no law is left as
  it is, its numbers included. A sentence that fails goes whole, with the list (bulleted or numbered) it introduces;
  the «taken from normattiva.it» sentence goes when no law is left; the answer then says, in the visitor's language,
  that the text of the law it relied on was not found, with the link of the article it named when that was read. The
  same check runs however the run ends: a normal answer, a refusal, a failure half-way or a stop.
- **What the check proves.** Only that each act, article, number and month a sentence gives appears in what was read.
  It does not prove that the article is the right one for the question, and it does not catch a claim that gives no
  reference and no number (a «yes» or «no» about the law, such as «il silenzio non vale come accoglimento»): the chosen
  articles and their topics steer that.
- **What the visitor sees.** The step «Lettura della norma» (in the visitor's language), then the answer: sentences are
  shown as they are written while each already passes the check; from the first that might not, and from the «taken from
  normattiva.it» sentence, the rest waits and arrives once checked.
- **Limits.** `perConversation` articles per conversation (default 6, at most 20) and `perDay` per assistant (default
  300, UTC days); previews count apart. A read that never reached Normattiva (refused by the queue, or stopped while it
  waited for its turn) is given back to both. All requests of the server to Normattiva are spaced by at least 2 seconds
  and wait their turn: each tenant has its own queue and the tenants take turns, visitors before previews and quality
  tests, so one busy tenant never holds the others' places; a request whose answer is stopped leaves its queue, and one
  that would wait more than 12 seconds for its turn is not queued (the text «could not be read now»). One call of the
  tool reads its articles together and takes at most 20 seconds; those not read by then are said as such. An act and
  robots.txt are asked once however many reads of one queue need them at the same time. After a 5xx the API is not asked again for 5
  minutes, also by the reads already waiting their turn (they read the page); acts and articles are kept for a day.
  Commi the model names are kept only when shaped as a comma's number («738», «5-bis»). Normattiva receives only the act's
  kind, number and year and the article, each checked against the shape an act has before anything is sent (a year from
  1800 to next year, a number of at most 5 digits, an article of at most 4 digits with its Latin suffix, an annex from 1
  to 20): nothing of the visitor, digits of a phone number or a tax code included.
- **Not official.** Normattiva's texts are not the official ones (the Gazzetta Ufficiale's are); the answer says so once.

## HTTP actions

Create actions in the console (*Actions*) or with `POST /v1/admin/actions`:

```json
{
  "name": "get_order_status",
  "title": "Checking your order",
  "description": "Look up the shipping status of an order by its id.",
  "method": "GET",
  "url": "https://api.example.com/orders/{orderId}",
  "parameters": {
    "type": "object",
    "properties": { "orderId": { "type": "string", "description": "Order id, e.g. A-42" } },
    "required": ["orderId"]
  },
  "headers": { "Authorization": "Bearer …" },
  "confirm": false,
  "requireUser": true,
  "timeoutMs": 10000
}
```

- `{param}` placeholders in the URL are filled from the arguments (URL-encoded). Other arguments go in the query string for `GET`/`DELETE` and in a JSON body otherwise.
- `headers` are encrypted at rest and never returned by the API (only their names). They are sent only to the origin of the action's `url`: changing `url` to another origin needs them again (`400`, `details[].reason: secret_origin_changed`, 1.0.45).
- `{placeholder}`s may stand in the path and the query only. An address whose scheme, host or port is one (also after extra slashes, `https:///{host}/…`, which a URL parser skips, or behind a percent-encoded character the host drops) cannot be saved (`400`, `details[].reason: placeholder_in_host` at `url`): the model fills placeholders, so a visitor who steers it would choose where the action calls. An action saved so before 1.0.45 is not called (`code: "placeholder_in_host"`) until its address names the site.
- `confirm: true` makes the widget ask the visitor before the call ("Allow" / "Deny"). Use it for anything that changes data. Left out when the action is created, it follows the method (1.0.57): POST, PUT, PATCH and DELETE ask, GET does not; an action that only reads with POST can be set to `false`. An action already saved keeps its setting; only a change of its method from GET to one that writes, without `confirm` in the same save, makes it ask. **Use GET only for an address that reads:** a GET is called without asking and may be called again after a failure. A [channel](channels.md) cannot show the question, so an action that asks is never performed there: the readiness check names such actions. A confirmation applies to the call it was given for: this action, these exact arguments, the action as it was saved when the visitor was asked; it is used once. A later call asks again, also of the same action with the same arguments in the same answer. An action saved again, turned off or deleted while the visitor is asked is not performed, and the model is told so (1.0.55).
- `parameters` and the arguments of a call are checked within a time limit, and so are those of MCP tools and page tools: half a second for one check, reading the schema included, and in all, for the calls of one answer, 0.3 seconds for the tools the page sent with the question and 1 second for actions and MCP tools. A call whose arguments cannot be checked in time is not made: the model is told, and the server logs a warning with the tool's name, once per answer. `parameters` that cannot be read in time are refused when the action is saved. An ordinary schema needs a few milliseconds. What can need far longer: a `pattern` with one repetition inside another, as `(a+)+` (write `a+`), and parts that refer to each other over and over.
- `requireUser: true` hides the action from anonymous visitors and forwards the signed-in user to your API.
- Responses are given to the model as text (JSON is compacted, at most 16 KB). HTTP status ≥ 400 is reported to the model as an error.
- **Done, not done or unknown (1.0.57).** A call that writes (any method but GET), went out and got no clear answer (no answer within `timeoutMs`, a dropped connection, a 5xx, an answer too large to read, a redirect other than those below) may have been done: its outcome is *unknown*. The model is told so, not to call it again by itself, and to tell the visitor that it is not known and how they can check; the same call with the same arguments is not sent again in that answer. It is *not done*, a plain error, when nothing of it was sent (the name did not resolve, no connection was made in time, the certificate was refused) and after a 4xx, a 307 or a 308. After a 303 it is done: only its result is at another address. A redirect of a call that writes is never followed. A GET that fails is a plain error too. MCP tools count the same way (a server error, a time-out or a dropped connection after the call was sent is unknown; a refusal of the call is an error), and so does a page tool when the page did not answer, was closed or reloaded while it ran, or was still running it after a minute. A tool its MCP server marks read-only counts as a read (a plain error, may be called again) only where a person approved it to run without asking. Clients see it as `outcome: "unknown"` in [`tool.completed`](api.md), the console as «outcome not known» in the answer's details.
- **The answer's journal.** Each call to an action, an MCP tool or a page tool is written to the answer's message (`tool_calls`, with `outcome`) when it starts, as unknown (one that only reads, not until it ends), and again when it ends. It is not made when the visitor has stopped the answer meanwhile, whichever server took the stop. The next question's model is told what was done and what may have been, however the answer ended. After a stop, the next question waits (409 `run_active`) only while a call that writes is under way.
- **What the visitor reads.** An answer the model finished says itself what it did. Where no model finished it after a call that writes (an error, the visitor stopping it, the server lost, quotes from the sources or a refusal in its place), the server adds a line in the chat's language, with the steps' titles and no argument: «Already done: … It is not known whether this was done: …; please check. To have it done again, ask in other words.»
- **The same question sent again** (the widget's «Try again», or the same words typed again; files count by their content, also when sent without words) does not repeat by itself what the answer before did. As long as no model has finished an answer that tells the visitor, a call that writes with the same arguments is not sent: the model gets its outcome, done or unknown, instead. The same tool with other arguments asks the visitor first, also with `confirm: false`; on a channel, where nobody can be asked, it is not performed. This holds for every further press, also after one no model answered. Once a model has finished such an answer, a call of the same tool asks the visitor first, also with `confirm: false` and whatever its arguments, and the card says that a request to the same service was already sent in this conversation: the answer was finished, but nobody knows that it reached the visitor (their connection may have been lost for good). «Allow» makes the call. So does a short reply sent twice («ok», then «ok» to another question): the card shows what the second one would do. Asked for in other words, a call that was done is made again as its action is set.
- **On a channel, what counts is what was sent.** Until the answer that tells of a call has gone out, all of it, the person writing again does not know of it: the same call is not made again, whatever their words, and the model says that it was done. This holds too when that answer could not be delivered. Once it has gone out before they write, the call is made as its action is set. Another request, with other details and in other words, is made as its action is set.
- **A new conversation starts without this memory.** What an earlier conversation did is not looked at: the same request in a new one is made as its action is set. An action that must not run twice needs its own check in the system that carries it out.
- **A call to an action or an MCP tool whose outcome is unknown is made again only through the card.** Whatever the visitor's words («Yes» to «Shall I do it again?» too) and also with `confirm: false`, the same call asks first, and the card says that a request to the same service was already sent and may have been done (`note` in [`tool.input_required`](api.md)). It asks so until a call with the same arguments has a known outcome, within the conversation's last 40 messages. On a channel, which cannot show the card, it is made: the visitor's words answer the question put to them.
- **What a call returned is not stored.** An action that only reads with POST therefore gives no result on «Try again» once it was done: the visitor asks in other words. A [page tool](#page-tools) that was done runs again on «Try again», because its result is only on the page.
- To know the same call again, its arguments are kept with the answer as a digest keyed with the installation's `SECRET_KEY` and the conversation: never in the clear, never exported or sent to a webhook, and deleted with the message.
- When the assistant masks personal data, or text given to the model (messages, page, files, memory) still holds a placeholder from when it did, a call whose arguments contain a placeholder for a masked detail (`[email]`, `[phone]`…, also written another way, see [masking](privacy.md)) is never sent, to actions, MCP tools or page tools alike: the model is told the value was hidden for privacy and points the visitor to the official form or channel. Otherwise such text is ordinary data and the call is sent.
- The trade-off: an argument with a data name in square brackets meant as a label (`[CF]`, `[tel]`) is refused too, because a missed placeholder would reach a real service; `{cf}`, `<tel>` and Markdown links are not.
- With masking on, what a page tool returns is masked before the model sees it (the page runs in the visitor's browser). Action and MCP results are given as they are.
- Requests go through the same SSRF-safe client as the crawler: private and loopback addresses are blocked unless `OUTBOUND_ALLOW_PRIVATE_NETWORKS=true`, and non-`GET` requests never follow redirects.
- `POST /v1/admin/actions/{id}/test` calls the action with sample arguments, so you can check it before attaching it. Arguments that do not match its parameters are not sent (`code: "invalid_arguments"`, 1.0.55), as a run refuses them; `details` names each one at fault (`path`, `message`, the zod issue `code`, and `keys` for names the parameters do not have).

### Verifying requests

Every action request carries:

| Header | |
|---|---|
| `GA-Signature` | `t=<unix seconds>,v1=<hex HMAC-SHA256>` |
| `GA-Conversation-Id` | The conversation that triggered the call |
| `GA-User-Id`, `GA-User-Email`, `GA-User-Name` (URL-encoded), `GA-User-Groups` (comma-separated) | Only with `requireUser`, for signed-in users |

Until 1.0.48 at the earliest each of these headers also comes under its name before 1.0.45 (`EA-Signature`, `EA-Conversation-Id`, `EA-User-Id`...), with the same value: a backend that checks the old names keeps working; switch it to the `GA-` names.

The HMAC key is the widget's **identity secret** (the one your backend already uses to sign user tokens). The signed string is:

```
<t>.<METHOD>.<full URL>.<GA-User-Id or empty>.<raw body or empty>
```

Reject requests whose `t` is more than 5 minutes old. Example in Node.js; any language with HMAC-SHA256 works the same way:

```js
import { createHmac, timingSafeEqual } from "node:crypto";

function verify(req, rawBody, secret) {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(req.headers["ga-signature"] ?? "");
  if (!m || Math.abs(Date.now() / 1000 - Number(m[1])) > 300) return false;
  const url = `https://api.example.com${req.url}`; // the exact URL configured in the action
  const signed = `${m[1]}.${req.method}.${url}.${req.headers["ga-user-id"] ?? ""}.${rawBody}`;
  const expected = createHmac("sha256", secret).update(signed).digest();
  return timingSafeEqual(expected, Buffer.from(m[2], "hex"));
}
```

## Page tools

Page tools run in the visitor's browser, with the page's own session and data. They are the generic way to let the assistant read the cart, open a screen, prefill a form or start a tour, without exposing a new API:

```js
MAiA.registerTool({
  name: "get_cart",
  description: "Items currently in the visitor's shopping cart.",
  parameters: { type: "object", properties: {} },
  handler: async () => window.store.cart.items(),
});

MAiA.registerTool({
  name: "open_page",
  description: "Navigate the app to one of its pages.",
  parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
  handler: ({ path }) => { router.push(path); return "opened"; },
});
```

- The handler's return value (string or JSON) goes back to the model; a thrown error is reported as a tool error. Handlers have 60 seconds.
- A handler runs at most once per call, in one page: the page that asked the question, while it follows the answer. Once that page is closed, reloaded or has left the conversation (on sites of several pages, a link clicked while the answer is written), one other page following the answer, or the reloaded page, runs the calls no page has started. A call a page started is never run again (the model is told its outcome is unknown, once), and a call the server has already answered is not run. A page the browser keeps in its back/forward cache counts as closed (it stops waiting to take over too); shown again, it follows the answer as after a reload, and a tool it was still running sends its own result. This needs Web Locks (current browsers); elsewhere only the page that asked runs page tools, and the server answers for it after its 2-minute wait once it is gone. Tool events the page already received are not sent to `onEvent` again.
- Registration returns a function that unregisters the tool; `MAiA.unregisterTool(name)` works too.
- At most 20 page tools are sent with a run. Names must match `^[a-zA-Z][a-zA-Z0-9_-]{0,63}$`.
- **A page tool that must not run twice asks in its handler.** Page tools have no confirmation card, and one the visitor asks for once more runs again, also when its outcome is unknown. That is always so for a tool that loads another page in place of the one it runs in (`location.href = …`; an app's own router does not), because that page is gone before it can answer: the model is told that the tool may have been done. Only the same question sent again before a model has told the visitor does not run it (1.0.57, see [HTTP actions](#http-actions)).
- Page tools are declared by the page, so treat them like any client input: never expose something through a page tool that the visitor could not already do in your UI.

Custom UIs (not using the widget) can offer the same thing over HTTP: send `clientTools` with `POST /v1/conversations/{id}/runs`, wait for the `tool.input_required` event with `kind: "client"`, then `POST /v1/runs/{runId}/tool-results` with `{ callId, output, isError? }`. Confirmations use the same endpoint with `{ callId, approved: true | false }`. Unanswered requests time out after 2 minutes. Each `callId` is unique in its run and is answered once (a second answer: `409`, `already_answered`; an answer after the time-out: `409`, `not_waiting`), and the answer applies to that call only (1.0.55).

## Human handoff

Turn on *handoff* in an assistant to give visitors a "talk to a person" button in the header, and to let the model offer it when it cannot help (`handoff_to_human` tool). Settings: the message shown to the visitor, the same message in other languages (`messages`, see below), an optional URL (your contact form, ticket page or live-chat tool), a button label and the team name visitors see when the person answering has no name of their own (`agentName`, e.g. "Customer service"; see [the name visitors see](#the-name-visitors-see)), and (1.0.47) whether to ask the visitor first, the limit on a wait and the office's phone and e-mail ([below](#asking-first-the-wait-limit-and-cancelling)).

**The message in the visitor's language.** `handoff.messages` holds the message in other languages, by language code: the language alone, lowercase (`{ "en": "…", "zh": "…", "pt": "…" }`; at most 30, each up to 1000 characters; `pt-BR` or `ZH` are refused). A visitor gets the one for the language of their latest messages (the newest of their last three that shows one, so an "ok" after a question in Chinese counts as Chinese), also a language the server has no texts of its own for (such as Dutch). The language of the page, the session or the widget (`pt-BR` as `pt`) counts only when they have written nothing with words yet (the button pressed before writing) or what they wrote could be in it. Otherwise they get `message` (no version for that language, or nothing that shows one: "ok" alone, a language the server does not tell apart): the built-in text in their language, any other text as written. A text clearly in another language than theirs (by its own words, else by the assistant's `mainLanguage`) stays as written too, since it may say what to do, after one line in their language when the server has texts for it (`it`, `en`, `zh`, `es`, `fr`, `de`, `ja`, `pt`, `sl`, `ro`, `sq`, `ar`, `uk`): the request was passed to the team, and its message follows in its original language (1.0.46). In another language the text stays as written, and the model's tool result asks it to say once, in the visitor's language, only that the team has been notified. The handoff box, the `handoff.requested` event, the model's tool result and one-off answers all use the same text; the event and the button's answer also give its parts (the line and each part's language, see [api.md](api.md#texts-in-other-languages)), and the widget shows the line small and grey above the text. An update without `messages` keeps the saved ones; `{}` removes them. In the console: the **Message shown to the visitor** field in each language's tab of **Texts for visitors**.

A handoff:

1. marks the conversation (visible in the console and the API as `handoffRequestedAt`),
2. shows the message and link in the widget (the model is told that the visitor sees them, so it does not repeat them and writes only what else the visitor asked, in the question's language; when its answer still says the message, it is shown once: the box keeps only the link, and an answer that says nothing else has no copy or rating buttons) and fires the `handoff` event on the page:
   ```js
   MAiA.on("handoff", ({ conversationId, url }) => liveChat.open({ ref: conversationId }));
   ```
3. sends the `handoff.requested` webhook with the transcript and a short summary, so a help desk can open a ticket with full context (without the summary while the widget is paused, or once the day's model tokens are used up). The transcript has the complete messages, and in place of an answer that broke off after an action the line that tells the visitor what was done, or may have been (1.0.59).

One-off answers (console preview, quality tests, MCP `ask`) only record the handoff and have no box: there an answer left empty is the message (and the link).

Asking again while the request is still open keeps its time and reason (the visitor keeps their place in the inbox queue) and sends the webhook again at most every 10 minutes after the last one; while a person handles the conversation, nothing changes. After a hand-back, asking again keeps the visitor's place (from the hand-back) and the first reason, and always sends the webhook. After the request was resolved, asking again is a new request: it waits from then, with the new reason, and always sends the webhook. API: `POST /v1/conversations/{id}/handoff` with `{ reason? }`.

When the answer comes from the extractive mode (no language model for the assistant, the daily token budget used up, or every model failed), nothing can call the tool: a visitor who types a short request for a person ("I want to talk to a human", "operatore", "转人工"…) is handed over all the same, with an empty answer and the `handoff.requested` event (1.0.42). Questions that only mention people are answered as usual.

A message that does nothing but ask for a person ("vorrei parlare con un operatore", "operator please", "转人工") is handled at once, in every mode (1.0.47): no safety check, knowledge search or model is called, and the visitor gets what the tool gives: the confirmation card with *ask first* on (the default, below), else the same `handoff.requested` event and message. Next to the request may stand only words of wanting or being able to, yes, greetings, excuse me, please and thanks, articles and prepositions, "real" or "human", "now", and the office or team asked for ("una persona dell'ufficio"), in the languages the server has texts for (Italian, English, Spanish, French, German and Portuguese by word lists, Chinese and Japanese by pattern). Anything else sends the message to the model as before, so what else it asks is answered: a question, a topic, a place or a visit in person ("allo sportello", "di persona", "in person"), a negation, a number, a word of another language, attached files, a blocked term (refused as usual), or a handoff message that is in another language than the visitor's. The answer has no text and no `mode`, `answerMode` is `null`, and the run has no deployment and no search; its tokens are those of the summary written for the team, if any (none for the card). Insights count it as a handoff, not as a question without an answer (the card alone: neither a question nor an answer). One-off answers (console preview, quality tests, MCP `ask`) still ask the model.

### Asking first, the wait limit and cancelling

Three handoff settings (1.0.47; an assistant saved before reads as the defaults, an update without them keeps them):

| Setting | Default | |
|---|---|---|
| `confirm` | `true` | Ask the visitor before passing them to a person. |
| `waitMinutes` | `3` | How long a request waits for a person (1 to 60 minutes) before the server ends it. |
| `afterWait` | `contacts` | What the visitor gets then: the contact page (`url`) and, new, the office's `phone` and `email` (each optional; a phone such as `+39 06 1234 5678`, else a `400`). |

**Asking first.** With `confirm` on, the person button, a typed request for a person and the model's `handoff_to_human` tool all lead to one card: «Parlare con un operatore?», with the line «La richiesta arriva al personale dell'ufficio.» and the buttons «Sì, parlare con un operatore» and «No, continuare con l'assistente» (in the visitor's language: `languages[L].handoff` of the public config, and the `handoff.proposed` run event). Nothing reaches the team and no request is made before «Sì»: the button shows the card from the config; a typed request gets it with no model call and no search (0 tokens); the model's tool only offers (its tool result tells the model that nothing was sent and not to ask the question itself), and the model may still answer what else was asked. «Sì» is `POST /v1/conversations/{id}/handoff` (with `proposalId`, the card's message, when it came from an answer: the request then takes the visitor's words, or the model's reason, and the webhook's `trigger` is `assistant`); «No» sends nothing. The card's message is not an answer: it has `handoffProposed: true`, the console shows it as an offer (no «Correggi questa risposta»), the model never sees an empty one in the history, and Insights count an answer that is only the card neither as a question nor as an answer (one with text from the model counts as usual). A visitor who already waits is not asked again: typing a request then keeps their place and reminds the team, as with `confirm` off. That is decided when the answer hands over, on the conversation as it is then: a visitor who pressed the person button while the answer was written is reminded too, and if their request ended meanwhile (cancelled, at the limit, closed), nothing reaches the team and they get the card instead. With `confirm` off, everything works as in 1.0.46 (the button and the tool hand over at once, `handoff.requested`). One-off answers (console preview, quality tests, MCP `ask`) do not ask first: nobody could accept a card there, so they answer as in 1.0.46, with the handoff message and the link.

**The wait limit.** A new request (or one back in the queue after a hand-back) waits `waitMinutes`; asking again while it is open keeps its limit. The server ends it at the limit, not the browser: every server checks every `HANDOFF_EXPIRY_INTERVAL_MS` (5 s) and ends each wait past its limit once, under the conversation's row lock, so a person who joins first wins and two servers never end the same wait. Then the conversation's `handoffEnded` is `expired`, every open tab gets `conversation.updated`, the request leaves the Inbox's waiting list (it is listed as closed), the `handoff.expired` webhook is sent once, and the person button works again; the widget shows «In questo momento gli operatori sono tutti occupati. Puoi continuare a scrivere qui all'assistente.» and the contacts. A person can still join and write afterwards; the visitor sees it while the chat is open. A request recorded outside the operator hours has no limit, and neither have requests already waiting when the server was upgraded to 1.0.47, nor requests a 1.0.46 server records during a rolling update (a limit left for an earlier request does not apply to them). The minutes waited are the same in every tab, on the server's clock: `handoffWaitingSince`, `handoffAskedAt`, `handoffExpiresAt` and, once it ended, `handoffEndedAt` on the conversation ([api.md](api.md)); after a hand-back the visitor waits from asking again, while the Inbox keeps the hand-back time for the queue. The Inbox has `handoffWaitedSeconds` once a wait ended.

**Leaving a contact** (1.0.49, the widget's `features.contactForm`, off by default). Where the visitor would only get the office's contacts (after the wait limit, or outside operator hours in `contact` mode), the widget offers a form: an e-mail or a phone (at least one; 400 `contact_needed`, `contact_email`, `contact_phone`) and an optional message of up to 500 characters, with a privacy line and the widget's privacy notice link. `POST /v1/conversations/{id}/handoff/contact` (the visitor's session; 403 `contact_form_off` with the form off; the privacy acknowledgement and the request limit as for a request, plus 3 contacts per conversation and `CONTACTS_PER_HOUR_IP` per client IP per hour; 409 `handoff_taken` when a person already joined, and nothing is stored) stores it on the conversation with a request for a person (a new one, also outside hours, or the open one), with no limit on the wait, notifies the team (`handoff.requested` with `contact`) and shows it in the Inbox. It is deleted with the conversation (retention, erasure), and the message is masked like questions when the assistant masks personal data.

**Cancelling.** `POST /v1/conversations/{id}/handoff/cancel` (the visitor's session) ends a waiting request as `cancelled` («Annulla la richiesta» in the widget): `conversation.updated` to every tab and the `handoff.cancelled` webhook. Without a waiting request (none, ended, or a person joined) nothing changes; it answers with the conversation either way.

### The groups an assistant offers

With [groups of people who answer requests](api.md) set up, every assistant offers all of them. `handoff.teamIds` (1.0.56) limits one assistant to some, for example a tourism assistant to the tourism office:

| `teamIds` | |
|---|---|
| `null` (default, and assistants saved before 1.0.56) | Every group, those added later too. |
| A list of group ids (up to 50) | Only these, in the organization's order; a group added later is not offered until it is listed. |
| `[]` | None: the card has no groups, and requests go to the general queue. |

The limit holds wherever a group is offered or accepted: the public settings (`handoff.teams`), the card, the group the visitor's words or the model suggest, the numbered choices of a messaging channel, and a `teamId` sent by hand to `POST /v1/conversations/{id}/handoff` or `…/handoff/contact` (409 `team_not_offered`, nothing recorded). What counts is the assistant the site has now, also in a conversation started while it had another. An id that is no group of the organization is a 400 with `path: "handoff.teamIds"`, `reason: "unknown_team"` and `missing`, except one already in the saved list that has since gone: the save leaves it out. An update without the field keeps it. Groups are offered only while the assistant asks first (`confirm`), or when requests find their group by themselves (below).

- **An open request whose group is no longer offered** stays in that group's queue, with that group's hours, contacts and alerts, also when the visitor asks again or leaves a contact. A person can transfer a request to any group of the organization, offered or not.
- **A chosen group that is deleted** leaves the list, saved as a new version of the assistant; its open requests go to the general queue. Restoring an older version leaves out the groups deleted since.
- **An assistant whose chosen groups are all gone** has an empty list: it offers no group and its requests go to the general queue. It never goes back to every group by itself, which would show the ones the limit kept out.

### Requests that find their group by themselves

Who chooses a request's group is a setting of the organization (1.0.56, `choice` of `PUT /v1/admin/team-settings`, on the groups page of the console):

| `choice` | |
|---|---|
| `visitor` (default, and every organization before 1.0.56) | The card lists the groups and the visitor taps one. |
| `auto` | The request goes to the group it clearly concerns. The visitor reads which one before anyone is told, and can choose another one then and while nobody has taken the request. When no group clearly fits, or two do, the card with the groups asks. |

**What fits clearly.** The server looks words up, with no model call: accents, letter case and singular or plural do not matter, and a word never matches by how it starts. Only a `topic` decides, all its words close together in one sentence of the visitor's, or a group's name when the visitor asks for that office itself («put me through to the tax office»); the words of a `description` and a single word of a name never do. The visitor's newest message with a subject decides alone: only one without a subject («can I talk to someone?», «thanks») lets the message before it speak, up to 4 back.

A wrong group told with confidence is worse than a question, so the visitor is asked when no topic is named or two groups are; when the newest subject is one no group has, whatever was asked before it; when the message says what it is not about, leaves something aside or speaks of something over («it's not about the refund», «another office», «I already spoke to billing»: one table of words for each language the server has texts for, and in any other language every request is a question; where it is not clear what such a word is about, it counts); when it is longer than 1,600 characters; and when the model, passing the request on with its tool, names another group or answers «None of them». The model never decides alone. A topic is found wherever its words stand together, «residence» also in «a residence for the elderly»: a longer one («change of residence») is safer. A topic that has one of those words in it («nulla osta», «PAS», «NIE») is read before them. On the card that asks nothing is marked: the groups some word points to come first, the others in the organization's order. With `visitor` the same rule decides whether a group is marked as suggested (`proposedTeamId`).

**What a client does.** `handoff.auto: true` in the public settings says that the setting is on.

- A run's card (`handoff.proposed`) has `team` when one group fits, and `line` names it; «yes» goes there, also when the topics or the setting changed since. While there is another group it also has `change`, the card with every group, and `changeLabel`, the words of the button that shows it in this card's place: a visitor who wants another office says so before anyone is told. Its answer is this card's (`proposalId`), with the chosen `teamId`.
- The person button, in a conversation with messages, sends `POST /v1/conversations/{id}/handoff` with `ask: true`. When the assistant asks first, the answer is 409 with `reason: "handoff_ask"` and `details.card`, the card to show (the same fields as `handoff.proposed`): it names the group, or lists them. Nothing is recorded, and it does not count as one of the requests a visitor (10 an hour) or an address (`HANDOFFS_PER_HOUR_IP`) may make: cards have limits of their own, ten times as wide. «Yes» sends the request again without `ask`, with the `teamId` chosen if there was a list. Before the visitor has written there is nothing to go by, and the card lists the groups at once.
- The result, and the run's `handoff.requested`, have `team`, the group the request is with, which `message` names, and, where it went there by itself, `change`: the card with the other groups, and `label`, the words of the button that opens it. The choice is the same route with `teamId` (null: the general queue) and `change: true`, which moves only the request that waits: once it was cancelled, ended or was handed back, 409 `handoff_not_waiting` and nothing is recorded, so close that card when the wait ends. Once a person has taken the request or moved it, or the setting was switched off, a choice changes nothing, and the answer says where the request is.
- A client that knows none of this, such as an older widget, shows the list in `handoff.teams` as before, and the visitor's choice holds.

**What stays as it is.** The assistant's limit (`teamIds`) holds first: a group outside it is never assigned and never accepted. An assistant that does not ask first (`confirm` off) sends a request that clearly fits straight to its group, and any other to the general queue. A group nobody of which can answer now is treated as one the visitor chose: outside its hours in `contact` mode nothing is recorded, and the visitor reads who the request is for, when that group is back and its contacts, with the button to choose another one. Every request is in the Inbox for everyone, as before. The messaging channels do the same: the card that names the group offers another one beside yes and no, in the same message, and so does the message after yes; either answer sends the groups as numbered choices.

**What is kept.** `GET /v1/admin/conversations/{id}/teams` has the proposal, the assignment with the topic that showed it, the visitor's change and every later transfer; `GET /v1/admin/teams` counts, for each group, the requests that first went to it and how many of them stayed.

### While nobody from the team can answer

With operator hours set (1.0.49), nobody from the team can answer outside the hours, and within them while nobody who answers in the Inbox is online. Since 1.0.54 the assistant and the widget then say so instead of offering a person:

- The model is told that nobody can answer now: it does not offer to pass the visitor to a person and does not promise a reply. The person button, a typed request for a person and the model's handoff tool show the card in its away form: one line saying that nobody is available (or when the team is back), the office's contacts (the contact page, phone and e-mail that are set), the buttons «Lascia la richiesta al team» and «Continua con l'assistente», and under them a small note on what leaving the request leads to («Se la richiesta viene lasciata, il team risponderà qui quando qualcuno sarà disponibile.»; the leave-a-contact form, when on, shows itself after the press). The office's contacts look as in the notices; they, the buttons and the note are as wide as the card. A run's card is all in the language of its answer, the note and the contacts' names included, and the contact link's own text in its version in that language, else «Contact page» in that language (`leaveNote` and `contacts` in the `handoff.proposed` event); a card in a right-to-left language reads right to left in a panel that does not. The person button's card is in the language its texts are in (the assistant's main one when the visitor's has none), its contacts' names too. Answered or gone by, the card keeps its line and the office's contacts, and only its buttons give way to the answer chosen; a screen reader hears that line, not a question the card did not ask. What follows the card is in its language, and direction: the answer chosen, the request's notice and its contacts, the leave-a-contact form and its thanks, the waiting line with its cancel button, and the header's status. «Lascia la richiesta al team» records the request (`POST /v1/conversations/{id}/handoff`), and the reply says that nobody is available now and that the team will answer there when someone is available, with no time; outside the hours in `message` mode it says when the team is back and that it will answer there. The office's contacts follow the reply, as on the card. The notice with the reply, and the leave-a-contact form after it, show from their start. Within the hours too the request then has no wait limit (`expiresAt: null`), as outside them in `message` mode: it waits in the Inbox until someone answers or resolves it. The waiting line reads «Richiesta lasciata al team» (outside the hours, with when the team is back) instead of the minutes waited, still with «Annulla la richiesta», and until the visitor writes again the input invites them to say what they need («Descrivere qui la richiesta…»). «Continua con l'assistente» records nothing.
- The widget reads whether someone is online again when the person button is pressed (the settings it read at the start may be minutes old), and decides whether a person is waited for from the request's answer (`available`, `expiresAt`), not from those settings.
- Outside the hours in `contact` mode a request would reach nobody, so there is nothing to confirm: the person button, a typed request and the model's tool show at once when the team is back and the office's contacts, with the leave-a-contact form when it is on (`handoff.requested` with `recorded: false`, no card).
- A request made while someone was online keeps its wait limit. At the limit the widget (reading the settings again) and the channels check who is online then: «In questo momento gli operatori sono tutti occupati» while someone is, else «Nessuno del team ha potuto rispondere in tempo…».
- The leave-a-contact form promises no call back: it says the team can also answer at the contact left, and its confirmation that the team will answer in the chat or at that contact when someone is available.
- After a contact left with the form, the chat shows one state: the confirmation in the chat and «Richiesta inviata» in the header (short enough for a phone with large text in every language), without the waiting line; after a reload, and in other tabs open on the conversation, the confirmation in place of the form. A request made again after a hand-back keeps that contact and has no limit either.
- While a person answers, the footer says so («Risponde una persona del team, non l'intelligenza artificiale.», or the widget's own line, `theme.humanNotice`, 1.0.55) in place of the AI notices, the widget's and the assistant's own (also where no AI notice stands under the input box, `theme.aiNotice`, 1.0.56).
- A request a person moves to a group where nobody can answer now (1.0.56), waiting or already taken, tells the visitor where it went and when that group is back, by the group's own hours and in the conversation's language («La richiesta è stata passata a: Anagrafe. Al momento non c'è nessuno disponibile. Il servizio riprende domani alle 9:00: la risposta arriverà qui.»), with its contacts; within its hours with nobody online, that the answer comes when someone is available. The messaging channels send the same line and contacts.
- On a messaging channel the card is the same, as text: the line, the contacts, the note on what leaving the request leads to, and the options to leave the request or go on with the assistant. The contact page's line uses the assistant's **Contact link text** in the person's language when it is set (its main text in the main language, its version in another), else the channel's own words.

### Live takeover from the console (or your helpdesk)

Handed-off conversations wait in the console's **Inbox**. A person with the `agent` role (or higher) opens one and takes over, or simply replies, which takes over automatically:

- The conversation switches to `human` mode. The AI stops answering (an answer in progress is cancelled).
- The visitor sees "Maria joined the conversation" and the reply immediately; their messages go to the person.
- *Hand back to assistant* returns the conversation to the AI, which then sees what the person wrote; the request goes back to the waiting queue. *Resolve* closes it and removes it from the inbox; a new handoff request puts it back.
- Either way, even when nobody had written yet, the widget tells the visitor in their language: the request was closed (resolve: no longer waiting), or the assistant answers again while the request stays in the queue and a person can still reply there (hand back: still "Waiting for an operator"). The conversation's `handoffEnded` (`resolved` or `released`) says which.
- While waiting, after about 2 minutes without a person the widget adds one line: the visitor can keep asking the assistant, and a person's reply will appear in the chat. A reply that arrives while the chat is closed, or after the visitor moved to another page of the site, shows a red badge with the number of new messages on the chat button (read out by screen readers); it goes once the chat is opened. The request, the "[name] joined" notices and the handoff box stay in place after a reload; pages stop following the request 24 hours after its last message or change (page views do not count), or once the server says the conversation is gone or not this visitor's (a network error or a page the server refuses does not end it). Where the visitor must be identified first (a widget for signed-in users only, or a request kept for a signed-in user) they wait for `identify()`; the badge shows once the session confirms the request is this visitor's.
- While the widget is [paused](api.md#pausing-a-widget), conversations a person handles go on (also one the team takes over during the pause: the visitor sees it instead of the paused screen), and a request for a person in a conversation already started still reaches the team, without the AI summary (`summary: null` in `handoff.requested`).

Everything goes through the API, so a helpdesk or chat tool can carry the conversation instead of the console, with an `admin` API key:

| Step | API |
|---|---|
| Find waiting conversations | `GET /v1/admin/conversations?handoff=waiting` (or the `handoff.requested` webhook); add `sort=waiting_oldest` for the longest waiting first. Each one has `waitingSince`: the last hand-back after the request (`handoffReleasedAt`), else the request (`handoffRequestedAt`) |
| Take over | `POST /v1/admin/conversations/{id}/assign` `{ displayName?, force? }` (409 `already_handled` when someone else is handling it; `force: true` takes it from them) |
| Reply | `POST /v1/admin/conversations/{id}/reply` `{ content, displayName? }` (takes over when nobody handles it; 409 `already_handled` when someone else does: take over first) |
| Receive the visitor's messages | `message.received` webhook |
| Hand back or resolve | `POST /v1/admin/conversations/{id}/release` `{ resolve }` |

Widgets and custom UIs follow `GET /v1/conversations/{id}/events` (Server-Sent Events: `conversation.updated`, `message.created`; resume with the last frame's `id:`, an opaque position since 1.0.55, see [api.md](api.md#compatibility)) and, in `human` mode, send messages with `POST /v1/conversations/{id}/messages` instead of starting runs (`POST /runs` returns `409` with `details.reason = "human_mode"` and `details.mode = "human"`). Messages written by people carry `author: { type: "human", name }`.

#### The name visitors see

The person answering is the title of the widget's header while they answer (1.0.59: the name whole on two lines at most, with a person's icon in place of the widget's picture and "Person from the team" under it where there is room; a screen reader hears "You're talking to …"; the person button is away and the header keeps its height), and appears under their messages and in the input box. The name is, in this order:

1. the `displayName` sent with *Take over* or the reply: the console sends the one typed under *Your name for visitors* (kept in that browser, per account);
2. for a console user, their own name (never their e-mail address);
3. the assistant's team name (`handoff.agentName`, *Team name people see* in the console), e.g. "Customer service";
4. a default in the visitor's language: "Operator", *Operatore*, *Operador*, *Conseiller*, *Ansprechperson*, 人工客服 (English for other languages). The language is read from the visitor's latest messages, then the page's locale, then the widget's default locale.

The label of an API key is never shown to visitors. Without `displayName`, a take-over or reply by whoever already handles the conversation keeps the name it showed, even if the team name or the visitor's language changed since. Who is handling a conversation does not depend on that name: a console user is identified by their account, an API key by the key. One key is one handler: a helpdesk bridge may answer as another person (`displayName`), which changes the name visitors see from then on, while another key, or another console user, gets 409 `already_handled`. So two bridges without a `displayName` are two handlers even though visitors see the same team name; a bridge that carries several people who must not answer each other's conversations needs a key per person. Take-overs, replies and hand-backs of one conversation happen one at a time: of two simultaneous take-overs one wins, and a reply never lands after a hand-back it did not see. Take-overs made by 1.0.41 (before the upgrade, or during a rollback) do not record the key and are recognised by name only: there every key, the one that took over included, must send the same `displayName` with each reply, or take over again; a bridge that sends `displayName` only when taking over gets 409 on them. A take-over without `displayName`, where 1.0.41 stored the key's label, goes back to that key on its next reply. The input box then says "Write a message…" in the visitor's language, without the name, which the header shows (since 1.0.54).

## Webhooks

Webhooks follow the [Standard Webhooks](https://www.standardwebhooks.com/) specification, so existing verification libraries for most languages work unchanged.

| Event | Data |
|---|---|
| `conversation.created` | `{ conversation, subject }` |
| `message.completed` | `{ conversationId, widgetId, assistantId, runId, subject, question, answer, tools, sourceCount, deploymentId, usage, guardrail }` (`guardrail` is null unless a [guardrail](quality.md) refused or replaced the answer; `usage`, `deploymentId` and `subject.name` are null for an answer whose server was lost just after storing it, 1.0.57) |
| `insights.digest` | `{ reportId, period: { from, to, days }, summary: { conversations, questions, resolutionRate, satisfaction, handoffs }, topics: [{ name, questions, problemRate, examples, suggestion, private? }], url }`: the [weekly digest](quality.md#topics-and-the-weekly-digest) (tenants with `weeklyDigest`). A topic with questions asked under the `private` alias comes with `private: true`, `name: ""`, `examples: []` and `suggestion: null`: only its counts leave the server. |
| `guardrail.triggered` | `{ conversationId, widgetId, assistantId, runId, subject, rule, detail, question }`: a [guardrail](quality.md) refused a question (`term`, `topic`, `harmful`, `injection`) or replaced an answer (`answer_term`) |
| `feedback.submitted` | `{ conversationId, messageId, rating, comment }` |
| `handoff.requested` | `{ conversation, subject, trigger, reason, summary, pageContext, transcript, requestedAt }`; with operator hours set (1.0.49) also `outsideHours` (recorded outside them) and `opensAt` (when the team is back, or null); with a contact left with the leave-a-contact form (1.0.49) also `contact` (`{ email, phone, message, at }`, each null when not given). Receivers that ignore unknown fields need no change |
| `handoff.expired` | `{ conversation: { id, widgetId, assistantId, title }, reason, requestedAt, endedAt, waitedSeconds }`: nobody joined within the assistant's `waitMinutes`, the server ended the request (1.0.47). `requestedAt` is the request's time as in `handoff.requested`; `waitedSeconds` counts from when the visitor asked (after a hand-back: from asking again) |
| `handoff.cancelled` | Same data: the visitor cancelled their waiting request (1.0.47) |
| `message.received` | `{ conversationId, message, assignee, subject }`: the visitor wrote while a person handles the conversation |
| `source.synced` | `{ sourceId, status, pages?, failures?, skipped?, error?, acceptedShorterList? }` (`skipped`: linked pages of a website crawl that are gone or need a sign-in; `acceptedShorterList`: `{ accepted, items, lastComplete, removed }` when an admin [accepted a shorter list](knowledge.md#accepting-a-shorter-list) and this sync applied it, 1.0.45) |
| `audit.recorded` | An [audit log](api.md#audit-log) entry: `{ id, at, actor, action, target, changes, … }` |
| `subject.erased` | `{ subjectId, by, deletedConversations, conversationIds, deletedMemories, deletedChannelThreads? }`: a person's data was erased (1.0.55), by an admin (`by: "admin"`: `DELETE /v1/admin/subjects/{subjectId}`, which the console's **Settings → Erase a visitor's data** and **Messaging → Find a person → Erase this person's data** call) or by the person (`by: "person"`: the chat command on a messaging channel). A visitor deleting a conversation in the website chat, the erasure of a memory and `DELETE /v1/admin/conversations/{id}` send no event. It is queued in the erasure's own transaction and delivered afterwards, with retries like every event, only if the erasure is committed. It tells whoever received the person's data by webhook (a helpdesk, an archive) to delete their copies too (GDPR art. 19). In the same transaction, deliveries whose data names the subject or one of the erased conversations are dropped, whether waiting (a first try, or a retry after a failure) or being sent at that moment; one being sent still arrives once, and is never retried, so a receiver should drop any event older (by `timestamp`) than a `subject.erased` for the same subject or conversation. `subjectId` is the `subject` of the earlier events (`user:…`, `anon:…`, `channel:<thread id>`), `conversationIds` lists at most 1,000 of the erased conversations (`deletedConversations` has the full count), and `deletedChannelThreads` is there for a channel person. It carries no content and no address |

Body: `{ "type": "<event>", "timestamp": "<ISO 8601>", "data": { … } }`. The payload is fixed when the event happens, so retries send identical bytes.

Headers: `webhook-id` (stable across retries; use it to deduplicate), `webhook-timestamp` (unix seconds), `webhook-signature` (`v1,<base64 HMAC-SHA256>`). The key is the base64 part of the `whsec_…` secret and the signed string is `<webhook-id>.<webhook-timestamp>.<body>`.

```js
import { createHmac, timingSafeEqual } from "node:crypto";

function verifyWebhook(headers, rawBody, secret /* "whsec_…" */) {
  const key = Buffer.from(secret.slice("whsec_".length), "base64");
  const signed = `${headers["webhook-id"]}.${headers["webhook-timestamp"]}.${rawBody}`;
  const expected = createHmac("sha256", key).update(signed).digest();
  return headers["webhook-signature"].split(" ").some((s) => {
    const sig = Buffer.from(s.replace(/^v1,/, ""), "base64");
    return sig.length === expected.length && timingSafeEqual(sig, expected);
  });
}
```

Delivery: any `2xx` within 15 seconds counts as received. Otherwise it is retried with exponential backoff (about 15 s up to 1 h, 9 attempts in total). Recent deliveries, with status and response code, are listed in the console and at `GET /v1/admin/webhooks/{id}/deliveries` (404 for a webhook that does not exist or is another organization's). Secrets can be rotated, and `POST /v1/admin/webhooks/{id}/test` sends a signed test event right away. A failed delivery keeps only the status and its standard phrase (`HTTP 500 Internal Server Error`), never what the receiver answered, which goes to the server logs (1.0.45).
