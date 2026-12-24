# Privacy and data protection

What m-ai-a stores, where personal data goes, how long it is kept and
how to answer requests from the people it is about. Written for the team that
runs it and for the privacy, security or procurement review of a customer.
Under the GDPR the organization that deploys m-ai-a is usually the
controller; the hosting and model providers it configures are its processors.
This page describes the software; it is not legal advice.

## What is stored

Everything lives in the one Postgres database (and its backups). Nothing is
written to local disk besides logs and backups.

| Data | Contents | Personal data |
| --- | --- | --- |
| Conversations and messages | Questions, answers, citations, tool calls, feedback and comments, handoff reason and summary, page context (the page's address without its query string or fragment, title, locale, the browser time zone, attributes the site passes) | Whatever visitors type; the subject id (`anon:<random>` or `user:<your id>`) |
| Attachments | Images and files (PDF, Word, text) visitors attach when a widget allows it, also to a person of the team while one handles the conversation where the widget turns that on (**Files to the team**, off by default), and the text read from the files. Images are stored without what they say besides the picture: location (GPS), time, camera and software, author and comments (EXIF, XMP, IPTC, PNG text chunks, GIF comments, content credentials, and anything after the end of the picture such as a second picture or a phone's video) are removed on upload; pixels, colour profile and orientation stay. A picture whose structure breaks off is kept only up to that point, and refused when nothing of the picture is left, so these details are never kept because a file is damaged. A picked file is uploaded at once (1.0.50), before the visitor sends it (after the privacy notice is acknowledged, where one is asked for): removed from the tray it is deleted, never sent it is deleted after 24 hours. A document for a person is taken even without text to read (a scanned or password-protected PDF). Once a person hands the conversation back, the text of the files sent to them is part of the conversation the model reads, like the rest of it | Whatever the image or file contains |
| Answer events | What was streamed while each answer was written (its text in pieces, the sources found, tool calls, how it ended), so a stream can resume; and per answer its timings and the model used | The answer's text, which the message also holds; timings hold no text |
| Long-term memory | Short facts about signed-in users (off by default) | Yes, by design; visible to and erasable by the user |
| Searches | Text of `POST /v1/search` and help center search queries and result counts, for Insights | Query text only; no subject id |
| Topic reports | Groups of similar questions with a few example questions | Example question text |
| Notes among colleagues | What the team writes to each other beside a conversation, who wrote it and whom it names. Never sent to the visitor, a model, a webhook or an export; closed to support access; the audit log keeps only a note's length. Masked like the messages when the assistant masks personal data; deleted with the conversation | Whatever colleagues write about the visitor |
| Knowledge | Documents, passages and their vectors | Only what your sources contain |
| Console users and audit log | Name, e-mail, role, when the person last signed in, and with single sign-on the identity the provider gave (issuer and subject). With the console's own passwords: the password as an argon2id hash (with who issued the link that set it), and the two-step verification data: the authenticator secret (encrypted with `SECRET_KEY`), passkeys (public key, the name the person gave it, when it was last used) and recovery codes (a keyed hash, marked when used), each kept until it is replaced or removed, the second factor is reset or the account is deleted. Set-password and invitation links (a hash of the link's token, who created it, when it expires: 30 minutes, an invitation 72 hours), deleted by the hourly clean-up once used or expired. Sign-ins between the password and the second factor (a hash of their token, the address as an HMAC, the number of wrong codes), which expire after 5 minutes and are then deleted by the hourly clean-up. Open sessions with IP address and browser, until sign-out or until they expire (`CONSOLE_SESSION_HOURS`, 12 hours by default) and the hourly clean-up runs. Sign-ins and admin changes in the audit log, with IP, user agent and a redacted request body (`AUDIT_RETENTION_DAYS`, 400 days by default); of what somebody wrote in a conversation (an operator's reply, the note of a transfer) only the length, while entries of earlier versions hold up to its first 500 characters until they expire, or until the hourly clean-up after the conversation is deleted (up to 10,000 entries a round). Failed sign-in counters keyed by an HMAC of the e-mail and of the address (never either itself), removed 7 days after the last attempt. For the e-mail reminder (1.0.55): whether each person turned it on, and for each conversation a person opened in the Inbox, when they last saw it and when a reminder about it last went to them, deleted with the conversation or the person. For alerts with the console closed (`WEB_PUSH`), for each device where a person turned them on: its push service's address and keys (encrypted with `SECRET_KEY`), the language, when it was registered and when it was last sent one, deleted with that sign-in; administrators of the organization see only whether a person has alerts on (1.0.56) | Staff data |
| Rate-limit counters | Counters keyed by an HMAC (keyed from `SECRET_KEY`) of the subject id or IP address | No plain IP addresses; the keyed hashes are kept at most 2 days |
| Usage ledger | Per tenant, widget and UTC day: model tokens in and out and the number of answers | No identifier: no text, no conversation or message id, no subject id |

**The usage ledger survives deleting a conversation.** Deleting a conversation (the visitor in the widget, the
console, an erasure request or the retention period) deletes its messages, answers and events, but not the day's
totals it added to the usage ledger: a widget's daily token budget and the usage figures count tokens that were
spent, and a visitor deleting their conversations must not get the budget back. The ledger holds only those numbers
per widget and day: no identifier of a visitor and nothing of what was asked. On a day when a single visitor uses a
widget, that day's totals are their use, so someone who knows from other records who it was can link the numbers
to them.

**Two notes about use outlive the conversations too**, so that a retention period or an erasure never turns a site in
use back into an example: for each trial widget the installation made, the first day something was asked on it and
whether visitors use it, and for each organization, that visitors use a site or a channel of its own. They hold no
person, no number and nothing of what was asked.

**Masking.** With *Mask personal data* on (per assistant, under *Behavior*; off by default), e-mail addresses
(also with accented letters or other alphabets), Italian tax codes (*codice
fiscale*, also with letters in place of digits), Italian VAT numbers
(*partita IVA*, 11 digits with a valid check digit, optionally after `IT`),
phone numbers (8 to 15 digits, including Italian mobiles and landlines with
`+39`, `39`, `0039` or no prefix), card numbers (Luhn-checked) and IBANs
(mod-97, with their country's length) are replaced before a question, feedback
comment, search or memory is stored, and in the text of a file attached while
masking is on. A detail also counts when joined to other text by `_`, `-`, `.`
or `/` (`RSSMRA80A01H501U_doc.pdf`), glued to its label (`tel3331234567`,
`IBANIT60…`) or, if shaped like a phone number, to `al`, `allo`, `alla`, `n`,
`nr`, `num` or `WA` (`al3331234567`, also with a year or another number after
it: `al3331234567/2024`; unless a reference or technical word comes before;
a code glued to one stays, and a number after it counts on its own:
`nr12345678 3331234567`; an IBAN to any word: `contoIT60…`), written with no-break or thin spaces, Unicode dashes or full-width characters, spaced or
boxed (`R S S M R A…`, `R|S|S|…`), or split by one line break (a card number
too); the text around it is kept as it was.
A run of more than 15 digits is split at spaces, `/` and `-` into numbers
(`3331234567/0612345678` is two phone numbers). A card number is found
anywhere in a run of digit groups (13 to 19 digits, 15 to 19 in one group),
unless the groups form a phone number. A bare number of 8 to 15 digits counts
as a phone number, except as below.

**What stays visible.** A number right after a reference word or a technical
word, unless a phone word (`tel`, `cellulare`, `WhatsApp`…) is nearer to it:
the nearest word decides, and the words before the first number of a list
count for the whole list (`pratiche 12345678, 87654321`). A number shaped like
an Italian mobile or landline (`333…`, `06…`) is a phone number there too
(`S/N 3331234567`), also among short numbers split by spaces, `-`, `/` or `.`
(`modello 730 3479876543`, `modello 730/3479876543` and
`versione 2 3479876543 3` become `modello 730 [phone]`, `modello 730/[phone]`
and `versione 2 [phone] 3`). After a plain `numero` or `n.`, an
international number with `00` is one too (`n. 0041791234567`); `mio numero`
and `al numero` are phone words. After `matricola` only the first number is
the matricola: a number after it counts on its own
(`matricola 12345678 87654321` becomes `matricola 12345678 [phone]`; a
matricola shaped like a phone number, or in groups with the number after it,
is still masked; `matricole` names a list).
Codes with letters glued to digits stay
(`CIG ZA03123456`, `AB0612345678`). The full lists are in `src/lib/pii.ts`:

- references: `pratica n. 12345678`, `protocollo`, `fattura`, `ordine`, `CIG`,
  `ticket`, `case`, `order`, `Aktenzeichen`, `matricola`… (plurals too);
- technical identifiers, for IT and industry: serial numbers (`seriale`,
  `numero di serie`, `serial`, `S/N`, `SN`, `Seriennummer`), part numbers
  (`P/N`, `part number`, `codice articolo`, `SKU`), lots (`lotto`, `lot`,
  `lote`, `batch`), assets (`asset`, `cespite`, `inventario`, `inventory`),
  firmware and versions (`firmware`, `FW`, `build`, `versione`, `version`,
  `release`, `rev.`), models (`modello`, `model`) and incidents (`incident`,
  `issue`), also written in groups or with dots (`S/N 1234-5678-9012`). A
  number that passes the card check is still masked as a card
  (`S/N 4111111111111111` becomes `S/N [card]`). `IP`, `porta` and `port` are
  not in the list: ports are too short to be taken for phone numbers.

Also left alone: years and their ranges (`2025-2026`), dates and date ranges,
times (`08.30-12.30`), amounts (`1.234.567`; `12.500` with `€` or `euro` next
to it or joined to another amount, `1.000-2.000`), IPv4 addresses
(`192.168.1.1`, `10.0.0.0/24`), version numbers like `10.0.26300.1234` or
`Chrome 120.0.6099.109` (others after a word such as `versione` or `build`),
references with a year (`2024/0012345`, `123/2024`; `3331234567/2024` is a
phone number), ISBN or EAN codes and image names such as `logo@2x.png`.

It is pattern based: a safety net, not a guarantee. Images are not changed.
Known gaps: a phone number in groups of three with dots (`347.123.456`), after
a year and `/` (`2024/3331234567`), inside 16 or more digits with no separator
(`0612345678901234`), glued to any other word (`Mario3331234567`), or foreign
without `+` right after a reference or technical word (also with `00`, except
after `numero` or `n.`) stays, and so does an e-mail with spaces around `@`
(`mario @ comune.it`).
Some other numbers are masked: of 8 to 15 digits as phone numbers (account
numbers, PINs, dates written as `01011980`, an 11-digit number that is no
valid partita IVA, a reference after a phone word such as `al n. 12345678 del…`
or `il mio numero cliente 12345678`, a reference padded with zeros to 11 or
more digits after `n.`: `n. 00123456789`, a matricola shaped like a phone
number: `matricola INPS 0612345678`, a second number after a matricola:
`matricola 12345678 87654321`), the digit after a landline or a `+` number
among short numbers (`versione 2 06 12345678 3` becomes `versione 2 [phone]`),
and serial or part numbers that pass the card check as card numbers, also
after their word.

Every prompt is masked the same way when the assistant masks: answers in the
widget, previews in the console, evaluations, the MCP `ask` tool, query
rewriting, follow-up suggestions, handoff summaries and reply drafts. This
covers the visitor's messages, replies written by people on the team (they
often repeat the visitor's details), the page context (address, title,
attributes), memory facts, attached files (names, and the text that fits in
the prompt) and what page tools return, also those saved before masking was turned on (memory is per
user, shared by all assistants). The assistant's own earlier answers, the
sources and the results of actions and MCP tools are given as they are. As
team replies are masked for the model, it cannot repeat contact details a
team member wrote; the visitor sees them as written. The model is told about
placeholders when masking ran, or when text given to it holds one exactly as
the masker writes it (`[email]`…), left from when masking was on.

In both cases an action, MCP tool or page tool called with a placeholder in
its arguments is not run. Square brackets count, and there catching every
placeholder comes first: the placeholder names, their English and Italian
synonyms and short forms (`[e-mail]`, `[mail]`, `[PEC]`, `[tax id]`, `[CF]`,
`[P. IVA]`, `[phone number]`, `[tel]`, `[cellulare]`, `[carta]`, `[conto]`), in
any case or spacing, with `_`, Unicode dashes or invisible characters,
full-width or other brackets, HTML entities (`&#91;email&#93;`) or
URL-encoding (also repeated); with an owner, a number or a note (`[your
email]`, `[email del cittadino]`, `[EMAIL_1]`, `[email hidden]`, `[telefono per
privacy]`, `[REDACTED: email]`, `[e-mail omessa]`); the entity names of
common masking tools (`[IT_FISCAL_CODE]`, `[CREDIT_CARD]`); one of two
names (`[telefono/cellulare]`, `[email o telefono]`); and `[redacted]`,
`[hidden]`, `[omesso]`, `[oscurato]`, `[PII]` alone. So a label such as
`[CF]` in a tool argument is refused too. Markdown counts only where Markdown
puts it: link text before `](` and an address, `#` or `/`
(`[Email](mailto:…)`), before `][` and a numeric or defined reference id
(`[email][1]`, also that id itself), and a reference definition with an
address at the start of a line (`[pec]: mailto:…`); before any other `:`,
`(` or `[` it is a placeholder (`[email]: x`). `<email>`, `{email}`,
`{{email}}` and XML tags are ordinary text. The model is told the detail was
hidden for privacy and points the visitor to the official form or channel.
Otherwise such text is ordinary data and the call runs.

**Page addresses.** The widget may send the address of the page the visitor
is on. The server keeps only its origin and path: the query string and the
fragment are dropped before the address is stored or given to the model,
because on many portals they carry record ids or tokens
(`servizio.php?pratica=123&token=…`). The path is stored as sent, like the
page title and attributes (they also go to the `handoff.requested` webhook);
with masking on a model sees them masked, also a detail URL-encoded in the
path, once or more (`mario%40example.com`, `mario%2540example.com`).
Addresses and titles are full of ids, so there a number is masked as a phone
number only when written like one (after `+`, after `00` and a country code
with 11 digits or more, or in groups split by spaces, dots or brackets) or
after a phone word (`tel 0612345678`); zero-padded ids (`/pratiche/00012345`)
stay. Still avoid personal data in paths.

**Encryption.** Secrets (provider keys, tool and webhook secrets) are encrypted
with AES-256-GCM; admin keys are stored as hashes. Conversation text is not
encrypted by the application: use encryption at rest of the disk or the
managed database. All traffic to the server is HTTPS (Caddy or your ingress).

## In the visitor's browser

The widget sets no cookies and uses no other browser storage than `localStorage` and `sessionStorage`. Its items are
named `m-ai-a:<widget id>:<name>`, except the hint's. "The widget's storage" below is `localStorage`, or
`sessionStorage` (gone when the tab closes) when the widget keeps the conversation only in the open tab
(*Widgets → Edit*, `features.storage: "session"`, or `data-storage="session"` on the page); switching to it deletes
what the widget kept in `localStorage`, except the two `mark:` items and `kept`. Where the browser blocks storage or refuses
to write (for example when it is full), the widget keeps what it needs in memory for the page only.

| Item | Where | What it holds, and why | How long |
| --- | --- | --- | --- |
| `anon` | The widget's storage | A random anonymous id (the visitor's subject id is `anon:` followed by it), so the visitor finds their conversations again | Until the visitor clears the site's data; removed when the page identifies a signed-in user and when it signs the visitor out |
| `session` | The widget's storage | The anonymous session token, with its expiry, subject and language, so a new page does not start a new session | Valid for `SESSION_TTL_SECONDS` (12 hours by default), then replaced at the next use; removed when the server refuses it and at sign-out. Never stored for signed-in users: their tokens come from your site |
| `who` | The widget's storage | Whose items these are: `a` (anonymous) or `u` (signed in) followed by a short tag computed from the subject id (not the id itself), `r…` after a refused sign-in, `x` after a sign-out, so the next person on a shared browser never sees the previous one's conversation | Until the visitor clears the site's data; replaced when someone else uses the widget in this browser |
| `conversation` | The widget's storage | The id of the open conversation | Until the visitor starts a new chat or deletes it, or someone else uses the widget in this browser |
| `handoff` | The widget's storage | An open request for a person: the conversation id, the last event seen, the number of unread replies and when it was last active, so the next pages keep following the replies (the unread badge) | Removed when the request is over; forgotten 24 hours after its last activity |
| `helped` | `sessionStorage` | The conversation a person was asked in from this tab and the anonymous id it was asked under (1.0.55), so that with `features.keep` **Delete conversation** or **No** on another conversation of that id leaves the id in the tab for the one the team answers | Removed with the anonymous id (**Delete conversation** or **No** on that conversation, someone else using the widget); gone when the tab closes |
| `notices` | The widget's storage | The notices the chat showed in the last 5 conversations (at most 20 each) that are not stored with the messages, such as the confirmation of a request for a person: the notice's text and the message it follows | Kept for the last 5 conversations; removed when someone else uses the widget in this browser |
| `privacyAck` | The widget's storage | Only when the widget asks for the acknowledgement of the privacy notice: the version acknowledged and when (`<version>,<time>`) | Until the visitor clears the site's data; asked for again after the days set and when the notice changes; removed when someone else uses the widget in this browser |
| `active` | The widget's storage | When the visitor was last in the chat (1.0.50): when they opened or closed it, or the page was hidden with it open, so a conversation left alone too long starts new ([below](#opening-the-chat-again)). Unchanged while the question whether to continue is on screen | Replaced at each opening and closing; removed when someone else uses the widget in this browser |
| `open` | `sessionStorage` | `1` while this tab has the chat open (1.0.50), so the next pages of the tab show the conversation without asking; another tab, or this one after it is closed, asks first | Removed when the visitor closes the chat; gone when the tab closes |
| `hidden` | The widget's storage | The last 50 conversations deleted from this device with **Delete conversation** in the chat's menu (1.0.50), which History in this browser then no longer lists | Until the visitor clears the site's data; removed when someone else uses the widget in this browser |
| `kept` | `localStorage`, only with `features.storage: "session"` and `features.keep` (1.0.49) | The conversation the visitor chose to keep on this device, from the chat's menu or at the question when the chat is closed: its id, the `anon` id and `who` tag that read it again, when it was kept and until when. One at a time, and the `anon` id is that conversation's own: it is written once the server closed the id to it, and reads no other ([below](#opening-the-chat-again)). A new tab takes it up (`anon`, `who` and `conversation` in its `sessionStorage`). Anyone using the same browser profile in that time can open it; it is never offered to signed-in visitors | `features.keepDays` (7 by default, 1 to 30) calendar days in the visitor's time zone from when it was kept, the date the menu shows; fixed then (fewer days set later shorten it, more never extend it). Removed when the visitor stops keeping it or deletes it, when the server no longer has it (404), and when the setting is off or the widget keeps everything in `localStorage`; once ended, deleted the next time the chat loads on the site (nothing runs while the site is closed) |
| `previous` | `sessionStorage` | The id of the conversation an opening of the chat left for a new one (`resumeConversation: "new"`, 1.0.55), with the `who` tag of the visitor it was left by, so **Continue the previous conversation** stays on the tab's next pages ([below](#opening-the-chat-again)); also of one with a person asked for or answering that the visitor left with **New chat** (1.0.58, marked `p`; with History off too). The line is checked again when pressed, and goes at once when the conversation goes from this device in another tab or someone else uses the widget in this browser | Removed when the visitor asks something, opens a conversation or starts a new chat (not the way back to a person asked for), when the conversation is deleted in History or is gone on the server, and when someone else uses the widget in this browser; gone when the tab closes |
| `aside` | `sessionStorage`, only with `features.keep` | The last 6 conversations used in this tab: for each, its id, the `anon` id and `who` tag it was used with and that id's session, so History in the tab finds them although each has an id of its own | Removed when the conversation is deleted, when the server ended its id or when someone else uses the widget in this browser; gone when the tab closes |
| `asked` | The widget's storage, only with `features.keepAsk` (1.0.55) | The last 20 conversations the chat asked about keeping at a close (each once), so it asks once per conversation; also those the visitor stopped keeping from the menu | Until the visitor clears the site's data (gone with the tab with `features.storage: "session"`); removed when someone else uses the widget in this browser, and when a new conversation starts under a new id |
| `lang` | The widget's storage | The language the visitor chose in the chat's menu (only when they choose one) | Until the visitor clears the site's data; removed when someone else uses the widget in this browser |
| `mark:<answer id>` | The widget's storage, and `sessionStorage` for this tab | The last event of an answer this browser, and this tab, has handled (`<number>,<time>`), so a reload neither shows nor runs it twice | Once an hour old, deleted the next time the chat loads on a page of the site |
| `mark:<answer id>:<call id>` | `localStorage`, whatever the setting | That a tool of your page, called by an answer, was started or answered in this browser (`r` or `a`, and the time), so a reload or another tab never runs it twice | Once an hour old, deleted the next time the chat loads on a page of the site |
| `m-ai-a:teaser:<widget id>` | `sessionStorage` | `1` once its hint has shown or was closed, or the chat was opened, so a hint that shows by itself does so once per tab: a single hint, or a rotating one (1.0.47) on the first page of the tab only; later pages keep the button and its moving image still. Written when the chat opens even if the widget has no hint message. A hint shown on hover does not write it. A paused widget, or a page that opens the chat at load or sets an empty hint, shows no hint and writes it only when the chat opens | Until the tab closes |
| `m-ai-a:moved:<widget id>` | `sessionStorage` | `1` once the button's moving image (`iconUrlAnimated`, 1.0.49) has played, so it plays on the first page of the tab only | Until the tab closes |
| `m-ai-a:label:<widget id>` | `sessionStorage` | `1` once the visitor closed the text beside the picture with its × (1.0.49), so later pages of the tab show the picture alone | Until the tab closes |

Items a version before 1.0.45 kept under the project's former name are moved to these names once, when the page loads (until 1.0.48).

None of them holds what the visitor wrote. They are needed for the service the visitor asks for (keeping their
conversation, following a request for a person, not running a step twice), which is why most sites list them as
strictly necessary rather than asking for consent; check with your own policy.

### Opening the chat again

A conversation stays on the device as the widget's storage says (above). What a later opening shows is set per widget
(*Widgets → Edit*, `theme.resumeConversation` and `theme.resumeAfterMinutes`, 1.0.50), for computers that several people use:

- `new` (the default since 1.0.54): an opening of the chat starts a new conversation, as the menu's **New chat** does,
  and shows nothing of the last one, which stays in the menu's **History** in this browser (as in chat apps: each time
  the visitor closes the chat and opens it again, it starts afresh; with History off, only `ask` leads back to it). The
  start screen then has one quiet line, **Continue the previous conversation**, which opens it again as History does:
  it names nothing of the conversation, stays after a reload and on the tab's next pages (1.0.55), and goes once the
  visitor asks something or starts a new chat. The same line leads back from a **New chat** the visitor starts while a
  person is asked for or answers (1.0.58), also with History off, until they use another conversation. Not while a person on the team handles the
  conversation or a request for one is open: then it shows. Not on the next pages of a tab that had the chat open, nor
  while another tab of this browser shows that conversation in the same widget's open chat, nor for a conversation
  kept on the device (the same exceptions as `ask`, below): then it shows.
- `ask` (the default from 1.0.50 to 1.0.53): an opening of the chat, by the visitor or by the page itself (then without
  taking the focus), first shows "Continue your previous conversation?" with **Continue** and **New chat** under the
  greeting, and nothing of the conversation, which is not read from the server until **Continue** (also not for the
  paused screen, nor while the settings are read again); the suggested questions and links come once the visitor
  chose. A reload or another page while the question is on screen asks again. **New chat**, or a question asked
  instead, starts a new conversation, as the menu's **New chat** does. Not asked: on the next pages of a tab that had
  the chat open (another tab, or a tab closed with the chat open, is asked); while another tab of this browser shows
  that conversation in the same widget's open chat (it is in view there anyway; not History, Help or another screen:
  before asking, the tabs are asked through a `BroadcastChannel` named after the widget, with only the conversation
  id and a random request id, and a tab still deciding does not answer; no answer within 150 ms, or no `BroadcastChannel`, asks); and for a
  conversation the visitor chose to keep on the device (**Keep for 7 days**, whose notice says that anyone using the
  browser can open it). Until the chat has decided, the message box is out of reach, and a question sent meanwhile
  waits, then starts a new conversation if the visitor is asked.
- `continue`: the conversation shows at once, as before 1.0.50.
- `resumeAfterMinutes` (30 when absent, 0 never, at most 1,440): a conversation left alone longer starts new at the next
  opening without asking, whatever the setting, unless a person on the team is handling it or a request for one is open.
- The chat's menu has **Delete conversation**, which removes the open conversation from this device at any time: it is
  no longer kept, and History in this browser no longer lists it. When the browser does not take these records (its
  storage full or blocked), the page lists it no more all the same, no record keeps it, and the anonymous id that
  reaches it goes from the device: the next conversation starts under a new one.
- **Ask when the chat is closed** (`features.keepAsk`, 1.0.55, off by default; with `features.keep`, so only with
  `features.storage: "session"`): the first time the visitor closes the chat (its close button, Escape, the button on
  the page, a phone's Back) or chooses **New conversation**, after a question and its answer, a card in the panel asks
  "Keep this conversation on this device for 7 days?", says that anyone using the browser can open it, to choose Yes only
  on one's own device and not on a public computer, and that the server keeps it under the site's rules (with the
  privacy notice's link when the widget has one). **Yes, keep it** keeps it as **Keep for 7 days** does; **No** does what
  **Delete conversation** does, on this device only, the words typed and not sent included. Either then closes the chat
  or starts the new conversation. Asked once per conversation: closing again without choosing closes, and it is
  not asked again (also after a reload of the tab). Not asked while a person is waited for or answers (the visitor must
  find the reply again), for a conversation already kept, with nothing answered yet, or to signed-in users (keeping is
  not offered to them: their conversations follow their account). With a request left while nobody of the team can answer
  it is asked too (1.0.56), also with nothing answered yet, and the card adds that the request stays active either way and,
  unless the visitor left a contact with it, that without keeping the conversation the reply can be read only while the
  tab is open. **No** then deletes nothing: the conversation goes on in the tab, where the reply comes and where whoever
  uses the tab next finds it, until the tab closes; nothing of it is kept on the device. So it does when
  the request was left in another tab of the same conversation (a duplicated tab), also while the card is on screen: the
  tab that asks for a person tells the others at once, through the `BroadcastChannel` named above, with only the
  conversation id, and says so again every 3 seconds while the request is on its way. 8 seconds after the last such word,
  when nothing more was heard of the request (it failed, or that tab was closed), the tab asks the server, and with no
  request there **No** deletes the conversation again. Closing the tab or
  the browser asks nothing, and the widget adds no "leave this page?" box: then the storage setting decides, so with tab
  storage a conversation not kept is gone. With `ask` as well, a visitor who closed without choosing is asked again at
  the next opening, so `new` goes better with it. It is also what makes keeping fit a site read from shared computers as
  well as from visitors' own devices: nothing stays on the device unless the visitor says yes to a question that says for
  whom. Its texts (the question, the line under it, the buttons, the line on replacing the conversation kept before) can
  be the site's own, in each language ([theming](theming.md#start-screen-and-header));
  the line on the server's own keeping and the privacy notice's link always follow.

  Where visitors can keep a conversation on their device (`features.keep`; since 1.0.56 whether or not the chat asks at
  the close), each conversation is kept on its own. Each new conversation in the tab starts under a new anonymous id
  (and session). When the visitor keeps one, by the card or the menu, the server first closes its id to
  it, and only while that id has no other conversation, counted under the same lock that starts a conversation: from
  then on the id starts no other conversation and reads no other, whoever holds it, so what the device keeps reaches
  that conversation and no other. The closure is never lifted. Past its days, once the visitor stops keeping the
  conversation (**Stop keeping**) or deletes it from the device (**Delete conversation**), or at **No**, the id ends on
  the server, kept or not: it gets no session any more, the sessions it has are refused at once, and a chat open with it
  elsewhere (a copy of the tab) receives nothing more. After **Stop keeping** the conversation goes on in the tab that
  shows it, until the tab closes: the server moves it to a new anonymous id, which no device keeps, as it ends the one it
  was kept with; the new id is closed to it too, until the same end. While a request for a person waits, or a person
  answers, the server does not end the id at once, whichever tab asked: with two tabs on one conversation, what is
  chosen in one never takes the reply from the other. The id ends later: after the days set for keeping
  (`features.keepDays`), counted from the visitor's choice (**No**, also with a request left, **Delete conversation** or
  **Stop keeping**), or, if the conversation was kept on the device, on the day the visitor was told. It ends then also
  while a request waits, and closing the request does not end it sooner, so that the tab that asked still finds the reply.
  Until then it is closed to that conversation, as when kept. Then, and when the server cannot be told (no connection,
  after two more tries), a chat still open after **Delete conversation**, or a **No** that deletes, says that the
  conversation went from this device, but that another tab open on it may still show it; at **Stop keeping** the tab goes
  on under the id it has. What remains then: on the device, only what a tab still open on the conversation holds, until
  it closes; on the server, the id until its day, or, where the server could not be told, until retention deletes the
  conversation. An id that reaches other conversations too (the one started after a person was asked for in a tab shares
  its id until the id is closed) is closed to none of them: it reads them all until the same day and starts no other. In
  the tab it stays for the conversation a person was asked for in, and the one deleted is hidden there.
  The server keeps that record (the anonymous id, the conversation's id and its dates) while the id owns a
  conversation or the one it had goes on under another id, or for its days; retention then deletes it, and so does
  erasing the visitor's data. A choice the server answers after the visitor moved on (**No**, **Delete conversation**, closing, a new conversation, a sign-in or a
  request for a person, from the moment it is sent) keeps nothing. For a record an earlier version kept without that
  closure, the server closes the id at the next load if that conversation is the only one it has, and it stays until the
  day it was kept to; otherwise, and for any but the last one kept, the record goes. One whose closure the server does not
  hold is not taken up either. **Delete conversation**, and **No** where it deletes, drop the conversation's id and session from the tab at once; the language
  chosen, the privacy acknowledgement and another conversation kept on the device stay. One conversation is kept at a
  time on the device: keeping another replaces it, and the card and the menu say so. As a result:
  - History shows the conversations used in the tab (the last 6) and the one kept on the device; each is read,
    downloaded and deleted with its own id, and opening one makes its id the tab's. Once the tab is closed, only the kept
    one can be opened again; the others stay on the server until they expire.
  - In the console, each conversation comes from a visitor of its own. **Answers used** still counts a visitor once:
    the session of each new id names the one the tab held before, and the server links the two ids for this count
    only (the ids, the widget and when; shown nowhere). An id the visitor ended (**Delete conversation**, or **No** to
    keeping) is not linked: its links go when it ends, and afterwards it is not linked again, nor is any id linked to it
    or through it; after **Stop keeping** they name the new id. A link goes with retention once its id owns no conversation
    (a day after it was made at the earliest), and with erasing either id.
  - The limits per visitor (questions, requests for a person, 10 an hour, and uploads a day) count per conversation.
    Limits per address and widget hold across conversations: new anonymous sessions, requests for a person, messages
    to a person and upload bytes ([configuration](configuration.md)), besides the questions per address.
  - The language chosen and the privacy acknowledgement stay for the next conversation.
  - A request for a person followed in the tab keeps its id, also after **New conversation**, so the conversation the
    team answers stays in History; a conversation started meanwhile shares that id and is not offered for keeping.
  - The server's answers on a visitor's session, files and errors included, carry `Cache-Control: no-store`, and the
    widget reads them past the browser's cache: a conversation deleted from the device leaves no copy there.

None of these deletes the conversation on the server. On a site read from public computers too (counters, libraries),
keep the conversation only in the open tab (`features.storage: "session"`); with keeping on, turn on the question at the
close as well. On a kiosk, where every visitor uses the same browser, leave keeping off. The *Public services* template
sets tab storage and `new` on the widgets created from it and, since 1.0.56, keeping with the question at the close;
widgets created before keep the settings they have.

## Where data goes

Data leaves the server only to the services you configure.

| Recipient | What it receives | When |
| --- | --- | --- |
| Model providers (Anthropic, or any OpenAI-compatible API: OpenAI, Azure OpenAI, OpenRouter, a local model) | Assistant instructions, the conversation, retrieved passages, page context, the current date and time, attached images and the text of attached files, tool results, memory facts | Every answer; questions to the fast model for guardrails and query rewriting when those are on; questions to group them into topics when Insights topics run |
| Embeddings provider (`EMBEDDINGS_*`) | Knowledge passages; visitor questions and searches | Indexing and each search. With `LOCAL_EMBEDDINGS=1` the model runs on the same server and nothing leaves it |
| Reranker (`RERANK_*`) | The question and candidate passages | Each search, when configured |
| The model provider's web search (official websites, 1.0.50) | The search words the model writes for `search_official_sources` (which the provider passes to its search engine), without e-mail addresses, phone numbers, tax codes, IBANs, VAT and card numbers, nor a signed-in visitor's own e-mail address and name, which the server takes out before they leave it, whatever the assistant's masking setting: up to six parts, the full name or any two or more of its parts next to each other in any order (`Mario Rossi` for Mario Giuseppe Rossi or ROSSI Mario Giuseppe), a name in a script without spaces, a one-word user name (`mrossi85`), in any case, with or without accents. Particles (`de`, `della`, `di`, `van`, `bin`, `al` …) do not count as parts: a particle with one surname word is one surname and is not masked alone (`sentenza della Corte costituzionale` stays for Francesco Della Corte), though the whole name always is. Two parts besides particles can still match a place named like the visitor (a street or a hospital named after a person), and a two-character Chinese or Japanese name is removed inside a longer word too: accepted, as it errs toward privacy. A single part of the visitor's name or a plain one-word name is left (alone it says little, and it is often a word of the question: `carta`, `conti`, `Roma`), and so is an initial with a surname (`M. Rossi`, too close to street names such as `Via G. Garibaldi`). Names of people other than the signed-in visitor are not masked: there is no reliable way to recognise them; the model is instructed not to put personal data (names, tax codes, addresses, case numbers) into the search words. And the websites to search. Turning the setting on opens the data-protection review again | When an assistant with `officialSources` on searches them (off by default) |
| Official websites the assistant lists | Requests for the pages a search found, with the server's user agent; nothing of the visitor | Each such search, up to three pages |
| Normattiva (national law texts, 1.0.54) | The act's kind, number and year and the article's number (the model writes them; nothing of the visitor), each refused before sending unless it has an act's shape (year 1800 to next year, number up to 5 digits, article up to 4 digits with its Latin suffix, annex 1 to 20), with the server's user agent | When an assistant with `lawSources` on reads an article (off by default) |
| Your HTTP actions and MCP servers | The arguments the model fills in for a tool call | When the assistant calls that tool |
| Your webhooks | Event payloads, with a signed-in visitor's name in the events of a conversation: `message.completed` the question and the answer, `message.received` the message, `feedback.submitted` the answer and the comment, `guardrail.triggered` the question, `insights.digest` up to three example questions a topic, `audit.recorded` the staff's name, IP address and browser, `handoff.requested` the transcript, its summary, the page, a signed-in visitor's e-mail, and the e-mail, phone and message a visitor left with the leave-a-contact form (off by default) | On each event you subscribed to |
| OpenID Connect provider | Standard sign-in requests for console users | Console sign-in |
| Your mail server (`SMTP_URL`), for the e-mail reminder of each operator who turned it on (off by default) | The operator's address, the organization's and the channel's names, since when requests wait and a link to the Inbox; never what anyone wrote, nor the visitor's name or contact | When a request has waited `OPERATOR_REMINDER_MINUTES` unopened by them |
| The browser's push service of each device where an operator turned notifications on (Google for Chrome, Microsoft for Edge, Mozilla for Firefox, Apple for Safari; `WEB_PUSH`) | An encrypted notification (RFC 8291) it cannot read, with its time, size, the server's public key and a tag per request and device that names neither; the words inside are only «New request» or «New message in a request» and the channel's name, never what anyone wrote | When a request or a message comes for that person; `WEB_PUSH=false` sends nothing |
| OpenTelemetry collector (`OTEL_EXPORTER_OTLP_ENDPOINT`) | Ids, model names, token counts and timings; no message text | When tracing is on |
| Off-site backup storage | Full database dumps | Daily, when configured |
| The product's release host (`UPDATE_CHECK_URL`, `UPDATE_NOTES_URL`; by default GitHub: `api.github.com`, and `raw.githubusercontent.com` for the notes of a newer version, 1.0.55) | Nothing of the organisations or the visitors: a request with the server's version in its `User-Agent`. Like any connection, it shows the host the server's IP address and the time | Once a day, and only when `UPDATE_CHECK=true` (off by default) |
| Messaging providers of the channels you switch on (Telegram, Meta for WhatsApp, a partner gateway set as a channel's provider address) | Every message both ways, the person's number or chat id and display name | While a channel is on ([channels](channels.md#privacy-and-data)) |

Choose providers and regions to match your data residency needs; every model
setting accepts a base URL, so EU endpoints or self-hosted models work without
code changes. Each model, the embeddings and the reranker carry a `region`
(`eu`, `non_eu`, `unknown`): the default for their address, or what the
operator set ([configuration](configuration.md#where-a-model-processes-the-data)).
The vendor settings (*Settings → Vendor details*) record who supplies and runs
the installation and the hosting country, where models on your network process
the data ([API](api.md#vendor-settings)). The usage export (*Overview → Export*,
[API](api.md#usage-export)) holds counts, tokens and costs per period and per
assistant, widget or model, and no visitor text. Most model APIs do not train on API traffic by default; confirm
the terms of the providers you use.

The list of processors for your deployment is these rows, filled in with the
providers you configured: hosting (for example the cloud running the server
and the database), each model provider, the embeddings and rerank providers if
they are separate, the backup storage, and the messaging provider of each channel switched on.

## How long it is kept

| Data | Kept |
| --- | --- |
| Conversations, messages, attachments, live events, notes among colleagues | The tenant's *retention days* (`PATCH /v1/admin/settings` `retentionDays`, or *Settings* in the console; owners only), else `DEFAULT_RETENTION_DAYS`; `0` keeps them. Counted from the last message |
| Streamed pieces of an answer's text | 1 hour after the answer ended (the message keeps the full text; only how many pieces there were stays, for the run inspector). The answer's other events follow the conversation |
| What a page tool returns, and the visitor's word on a confirmation card | Until the answer has used it: then only that there was one. When no answer used it (stopped, timed out), it is emptied by the hourly job after the answer ended |
| Long-term memory | The same period, counted from the fact's last use |
| Searches and topic reports | The same period |
| Usage ledger | The same period, in whole UTC days (a day goes once it ended before the period); `0` keeps it. Kept when a conversation or a widget is deleted, deleted with its tenant |
| Attachments uploaded but never sent | 24 hours |
| Audit log | `AUDIT_RETENTION_DAYS` (default 400) |
| Platform log (the provider's actions about each customer, 1.0.55) | `AUDIT_RETENTION_DAYS`, like the audit log. It outlives a deleted customer, but when the customer is deleted its entries about it lose what they held of its people: the details (addresses, a recovery's written request, reasons, notes, tickets) and, where anyone of the customer acted (one of its people or one of its API keys), who it was, the IP address and browser. Each stays as what was done and when; an entry of the provider's own (an operator, a support session, the platform token or the system) stays named. An entry the customer's step writes while the deletion runs is cleared too |
| Rate-limit counters | 2 days |
| Daily counts of searches of official websites (`official_searches`: assistant, day, number; no visitor data) | 2 days |
| Daily counts of law articles read (`law_reads`: assistant, day, number; no visitor data) | 2 days |
| Finished background jobs | 30 days; a webhook delivery loses its body as soon as it was received or given up |
| Backups (single-server install) | 14 days on the server; 35 days in Oracle Object Storage with the off-site script (`KEEP_DAYS`) |

Expired data is deleted permanently by an hourly job, not hidden. Data deleted
from the database stays in backups until those expire.

## Requests from visitors and users

| Request | How |
| --- | --- |
| Access or portability (Art. 15, 20) | `GET /v1/admin/conversations/export?subjectId=user:123` returns every conversation of that subject as NDJSON, with when and which version of the widget's privacy notice they acknowledged in it (`privacyAcknowledgedAt`, `privacyAckVersion`) and the contact they left with the leave-a-contact form (`handoffContact`, 1.0.49); `GET /v1/admin/subjects/{subjectId}/memories` returns what assistants remember. Signed-in users can see their memory in the widget. Notes among colleagues are not in the export, nor in the copy a person asks for in the chat, but they can be personal data about the visitor: the export's `Internal-Notes` header says how many there are, and `GET /v1/admin/conversations/{id}/notes` reads them, for whoever answers the request to assess whether they too belong in the reply |
| Erasure (Art. 17) | `DELETE /v1/admin/subjects/{subjectId}` deletes all their conversations (with messages, attachments and events) and memories. Visitors can delete a conversation themselves in the widget, and users can erase their memory |
| Rectification (Art. 16) | Users correct a remembered fact by telling the assistant, or delete it; conversation history is a record and is not edited |
| Objection or restriction | Delete the subject's data, or stop sending their identity token so they chat anonymously |

For anonymous visitors the subject id is the random id in their browser
(`anon:…`), visible in the console's conversation view; ask them for a
conversation link or the time of the conversation to find it. Copies already
sent to webhooks, tools or your help desk are not reachable from here: erase
them there too. Every export and erasure is recorded in the audit log. Since 1.0.55 an erasure's entry names the
visitor or user by a keyed hash of their id (with `SECRET_KEY`, per organization), not by the id itself:
`?targetId=` with the id finds it, entries written before included, and after a rotation of `SECRET_KEY` while the
former key is in `SECRET_KEY_PREVIOUS` ([operations](operations.md#rotating-secret_key)). Traces and error log lines name a request's route
(`/v1/conversations/:id`), not its path, which holds visitor and conversation ids.

## Checklist before going live

- Pick retention days for each tenant; the default keeps conversations.
- Turn on *Mask personal data* (assistant settings, *Behavior*) for assistants where visitors may type such data.
- Mention the assistant, the model providers and the retention in your privacy notice, and label the assistant as AI (the widget's disclaimer text is configurable; without one, the widget shows its own notice in the visitor's language: a short line, e.g. "AI can make mistakes", whose press shows "AI answers can be wrong. Check important information."). Each widget shows it once at the start of the conversation, always under the input box, or not at all, as a new widget does (`theme.aiNotice`, 1.0.56, [theming.md](theming.md#start-screen-and-header)): then a small fixed "AI" tag stands beside the assistant's name in the header, before the first answer too. Under every answer, after the assistant's name, the widget always shows a small fixed "AI" tag in the visitor's language (not configurable); replies by people on the team carry their name instead.
- If your notice should be read before the first question, switch on the acknowledgement (widget settings, next to *Privacy notice*; `theme.privacyAck`, [api.md](api.md#privacy-acknowledgement)). Visitors see a short text with the link and an "I have read" button, once per visitor and widget, and again when the notice address or the text that visitor reads changes (also a fix of a typo; a text in one language asks again only the visitors who read it, 1.0.50; optionally after a number of days). Until then the server stores none of the visitor's questions, requests for a person (with their reason), messages to the person handling the conversation or files they upload (before 1.0.46 a file was stored, and deleted unsent after 24 hours): they get the same refusal (`428 privacy_ack_required`). Searches (`/v1/search`, and the help center's, `/v1/help/articles?q=`) and new conversations wait for it only where the widget is set so (*Also ask before*, `theme.privacyAck.alsoBefore`; both off by default). A server rolled back to 1.0.45 does not know this setting: there searches and new conversations do not wait, and saving the widget there, in its console or through the API, removes the setting, so set it again after upgrading. Left off, a search is handled as without the acknowledgement: its text is kept for Insights (masked when the assistant masks personal data) and, when they are configured, sent to the embeddings provider and the reranker, as in the tables above; and the `title` an API client may give a new conversation (`POST /v1/conversations`) is stored as sent. The widget sends no title, and starts a conversation only with the first question or request for a person, after the acknowledgement. It is an acknowledgement, not a consent: it is no legal basis for processing. Each conversation records the time the server received the acknowledgement for it (`privacyAcknowledgedAt`): the widget sends the acknowledgement kept in the browser when it starts each conversation, so this is when the conversation started with it, not when the visitor read the notice. The moment a visitor first gives it in their browser is not stored on the server, and a time sent by the browser is never used. The text can be written per language and can link more pages; a variant for minors is a text the admin pastes, as approved by the DPO. It does not replace the AI notice.
- List the processors above in your records and sign their data processing terms.
- What to write in the notice for each feature you turn on is in the [privacy guide](guide/en/privacy-and-data.md#what-to-write-in-your-privacy-notice).
- The readiness check keeps one item for when the contract is signed: who reviewed the notice and this processing. It is confirmed once, never counted as unfinished, and says when a setting that changes the processing has changed since ([operations.md](operations.md#readiness-check) lists them). With `READINESS_PRIVACY_REVIEW=block` it blocks going live and opens again on such a change.
- Keep `OUTBOUND_ALLOW_PRIVATE_NETWORKS` off unless tools must reach internal hosts.
- Give console roles that only read what each person needs (see [access.md](access.md)), and review the audit log of exports and erasures.
- Turn on off-site backups with a lifecycle rule, and test a restore ([operations.md](operations.md#backups-and-restore)).

See also [security.md](security.md) for the threat model and controls.
