# Channels: the assistant on Telegram, WhatsApp, Messenger and Instagram

A **channel** puts the assistant on a messaging service: people write to your organization's Telegram bot, WhatsApp number, Facebook Page or Instagram account, the assistant answers there from the same knowledge, and a request for a person reaches the same **Inbox** as the website's. A channel is a widget of kind `channel`: its assistant, language, daily budget, retention, privacy notice and readiness check work as for a website widget, and its conversations are ordinary conversations.

Nothing more is installed: the adapters are part of the server (1.0.52), and every channel is **off** until someone switches it on. The server needs its public HTTPS address (`PUBLIC_BASE_URL`, with a certificate from a public authority) and outgoing HTTPS to the provider.

- [Set up Telegram](#telegram)
- [Set up WhatsApp with Meta's test number](#whatsapp)
- [Set up Messenger](#messenger) and [Instagram](#instagram)
- [Settings every channel has](#settings-every-channel-has)
- [The simulator](#the-simulator)
- [Switching a channel on and off](#switching-a-channel-on-and-off)
- [What a person sees](#what-a-person-sees)
- [Security](#security)
- [Privacy and data](#privacy-and-data)
- [What was tried, and how](#what-was-tried-and-how)
- [API](#api)
- [Adding a channel](#adding-a-channel)
- [Not in this version](#not-in-this-version)

## How it works

```text
provider ──call──▶ /v1/channels/{widgetId}/webhook ──verify, store──▶ 200
                                                        │
                    channel worker (every server process, one person at a time)
                    ├─ asks the waiting messages as one question (the widget's own ask path)
                    ├─ turns what the conversation stores into outgoing texts
                    └─ sends them in order, with retries and the provider's limits ──▶ provider API
```

- **Check, store, answer the provider, then work.** Each call is checked first (a signature or a secret token: `401` when it does not match, before anything is stored). Every message becomes a row unique by the provider's message id, so a call the provider repeats is dropped (rows stay 8 days, longer than providers repeat calls); only then does the provider get its `200`.
- **Never lose, rarely repeat.** Incoming messages and outgoing texts are rows before anything is done with them. A signal (a call, a finished answer, a conversation event) wakes the worker at once, and a sweep every minute catches what a signal missed. A crash between sending a text and recording it can send that text twice; nothing is lost.
- **Several server processes** share the work: each person on each channel is handled by one process at a time, under a lease.
- **One ask path.** A channel's question goes through the same code as `POST /v1/conversations/{id}/runs` (`apps/server/src/runs/ask.ts`): the same limits, budget, retrieval, answer languages, safeguards and audit. Only what a text cannot carry differs (see [What a person sees](#what-a-person-sees)).
- **The core names no provider.** An adapter (`apps/server/src/channels/adapters/`) is the only code that knows one. See [Adding a channel](#adding-a-channel).

The waiting times are named in `apps/server/src/channels/timing.ts`:

| Rule | Value |
| --- | --- |
| Several short messages are one question: asked after this much quiet, or this long after the first | 2 s, 6 s |
| A conversation ends after this much silence (unless a request for a person is open); the next message starts a new one | 24 hours |
| A conversation a person took over, with no message from either side, returns to the assistant by itself (audit log: `conversations.release` by the system actor `channels`) | 72 hours |
| A question the server refuses (busy, restarting) is asked again; after this long one line asks to try later | 1 minute |
| A failed send is tried again after 10 s, doubling up to 1 hour; after 12 tries it fails | about 4.5 hours |

## Connect a channel

In the console: **Channels → New channel** (name, assistant, language, channel), then fill in the form that opens. The same through the API: `POST /v1/admin/widgets` with `kind: "channel"`, then `PUT /v1/admin/widgets/{id}/channel`. The form is drawn from the adapter's own field list (`GET /v1/admin/channels/adapters`): a new adapter needs no console code.

- **Secrets are write-only.** The API says only whether each is set; they are stored encrypted with `SECRET_KEY` (rotated by `rotate-secrets` like every other secret) and never logged; the audit log keeps none.
- **Address to paste at the provider** is `PUBLIC_BASE_URL/v1/channels/{widgetId}/webhook`.
- **Test connection** asks the provider whether the settings in the form reach it (Telegram: `getMe`; WhatsApp: the phone number id). **Send a test message** sends one text now (WhatsApp delivers it only within 24 hours of the person's last message). Both try what is typed without saving it: a wrong token tried on a channel that is on does not replace the working one. Only a check of the saved settings is noted as the connection's state; a saved secret is never sent to an address typed and not saved.
- The **State** box shows **Waiting for the first message** until a real message arrives, then the time of the last one in and out, the last error said by what it was about (Telegram did not take this server's address, a **Test connection** that failed, or one text to one person not delivered, the provider's words under **Technical details**; `status.lastErrorAbout`: `register`, `check` or `send`), the texts sent this month (providers may bill past a free number) and the texts waiting for a person to write again.
- A channel widget is for everyone: nobody signs in to your site on a messaging service, so `access: "signed-in"` is refused (`400`, reason `channel_access`). Its allowed websites, look and start screen are not used.

### Telegram

1. In Telegram, open **@BotFather**, send `/newbot`, choose a name and a user name ending in `bot`. BotFather answers with the **bot token** (`123456789:AA…`). Keep it secret: anyone with it controls the bot.
2. In the console: **Channels → New channel**, channel **Telegram (Bot API)**, then paste the token in **Bot token** and fill in **Privacy notice** under **Answers**.
3. Press **Switch on**. The server reads the bot's name (`getMe`), sets its own address with `setWebhook` (a `secret_token` of its own, `allowed_updates: message, callback_query`, `max_connections: 1` so a chat's messages arrive in order) and switches the channel on. The address must be `https://` (otherwise `not_https`).
4. Write to the bot from a phone. **Test connection** at any time checks the token.

| Field | What to enter |
| --- | --- |
| Bot token | From @BotFather. Paste it in the console only, never in a chat or an e-mail |
| Answer in groups | Off by default: private chats only. On: in groups the bot reads only messages that mention it or reply to it (keep the bot's privacy mode on at BotFather) |
| Show "typing…" | On by default: `sendChatAction` while an answer is written |
| Bot API address (advanced) | `https://api.telegram.org`, or your own Bot API server (in production its host must be in `CHANNEL_PROVIDER_HOSTS`, see [Security](#security)) |

- Texts up to 4,096 characters, split between paragraphs; formatting with `parse_mode` HTML (`<b>`, `<i>`, `<s>`, `<code>`, `<pre>`, `<a href>`), everything else escaped; link previews off. A text Telegram cannot read as HTML (`can't parse entities`) is sent again once as plain text, links written out.
- `/start` gets the greeting with the assistant's suggested questions as buttons. A button carries an opaque id (`c_…`), never the person's words, and is answered in the webhook's own answer (`answerCallbackQuery`).
- Repeated updates are dropped by `update_id` (with the bot's id, so a new bot token starts afresh). On a `429` the worker waits for `retry_after`. A person who blocks the bot (`403`) receives nothing more until they write again.
- No reply window: replies are sent whenever they are ready.
- Deleting the channel, or its assistant, removes its webhook at Telegram when that is still the server's address (`deleteWebhook`); a failure is only logged. So does saving another bot's token: the old bot's webhook is removed with the old token, under the same condition.
- A new token makes a new webhook secret, so a leaked pair stops working together. While the channel is on, the save itself registers again (`setWebhook` with the new secret) whenever the token, the webhook secret or the Bot API address changed, or the last register failed; the answer's `register` says how it went. A refusal is kept as the connection's last error (`register: …`), shown on the Channels page, until a register works: a check, a test or a send that works does not clear it. What Telegram holds is kept apart from errors, as a fingerprint (SHA-256, never the values) of the token, the webhook secret, the Bot API address and the webhook address set there; the readiness check says `not_registered` whenever it is not the saved connection's. Two saves of one channel follow each other; when a save lands while a register is still at Telegram, the register is made again with the newer connection. Two registers close together can still reach Telegram in an order its answers do not show; then it may keep the older values while the readiness check says ok. If the bot's messages stop arriving after two quick saves, register again (**Switch off**, then **Switch on**, or `POST …/channel/register`). Switching on, in the console or with `POST …/resume`, registers first when needed.
- Telegram is a sub-processor of the channel, with its own terms and servers (see [Privacy and data](#privacy-and-data)).

### WhatsApp

The adapter speaks Meta's **WhatsApp Cloud API** format: an organization's own Meta app, a partner gateway that speaks the same format, or a Tech Provider's app. The provider's address, API version, send path, the token's header and how calls are checked are settings.

**First test, with Meta's test number** (free, no phone number of your own; Meta's [Cloud API get started](https://developers.facebook.com/docs/whatsapp/cloud-api/get-started)):

1. At [developers.facebook.com](https://developers.facebook.com/apps), create an app of type **Business** and add the **WhatsApp** product. Meta gives the app a **test phone number** and a **temporary access token** (valid 24 hours; for longer, a system user's permanent token with `whatsapp_business_messaging`).
2. In **WhatsApp → API Setup**: copy the test number's **Phone number ID**, and add your own phone as a recipient (the test number writes only to numbers listed there).
3. In **App settings → Basic**: copy the **App secret**.
4. In the console: **Channels → New channel**, channel **WhatsApp (Meta Cloud API format)**; paste **Phone number ID**, **Access token** and **App secret**, fill in **Privacy notice**, and **Save**. The form now shows the **Address to paste at the provider** and the server's **Verify token**.
5. In Meta's **WhatsApp → Configuration**: **Callback URL** = the address, **Verify token** = the server's, **Verify and save** (Meta calls the address with `hub.challenge`; the server answers only with the right token), then subscribe to the **messages** field.
6. Back in the console: **Switch on**, then **Test connection**. Write to the test number from your phone.

| Field | What to enter |
| --- | --- |
| Phone number ID | The number's ID in WhatsApp Manager or API Setup (not the phone number) |
| Access token | A system user's permanent token with `whatsapp_business_messaging` (or the temporary one for a first test), or the gateway's API key |
| App secret | The Meta app's secret: Meta signs each call with it (`X-Hub-Signature-256`) |
| Verify token | Made by the server: **Show**, then paste it at Meta with the callback address |
| How calls are checked (advanced) | `signature` (Meta) or `header` (a gateway that sends the verify token in a header you name) |
| Show "typing…" | On by default: while an answer is written the person sees the typing indicator on their latest message, which WhatsApp also marks read (blue ticks) |
| Template that reopens the chat | Empty by default. The name of a template approved in WhatsApp Manager, without variables (for example «You have a reply from our office: write to us to read it»). See the reply window below |
| Template language | With a template: the language code of its approved translation (`it`, `en_US`…) |
| Provider address, API version, send path, token header (advanced) | `https://graph.facebook.com`, `v24.0`, `{version}/{phoneNumberId}/messages`, `Authorization` (sent as `Bearer <token>`; another name sends the token as it is). Meta retires API versions: keep one listed as current in Meta's changelog. In production another host than Meta's must be in `CHANNEL_PROVIDER_HOSTS` |

- 4,096 characters per text; bold and italic as `*…*` and `_…_`; links stay as addresses, previews off.
- Options come as reply buttons when there are at most 3, each label fits 20 characters and the text fits 1,024; otherwise as a numbered list ("Reply with the number of your choice"). A pressed button comes back as the option's opaque id.
- **Reply window:** 24 hours from the person's last message. Above the reply box the Inbox says until when a reply reaches the person and, once the window has closed, that replies go when the person writes again, with how many replies wait or were not delivered. A reply written after it (or refused with Meta error `131047`) is kept, marked under it as not delivered and why, and sent when the person next writes, for up to `CHANNEL_KEPT_DAYS` days (7 by default); then it is marked not delivered (`expired`) and never sent. **Withdraw reply** cancels a kept one (all its texts, and the "<name> joined" line before it when no reply of theirs is left). A kept "<name> joined" line goes out only with a reply, or while that person still handles the conversation. With **Template that reopens the chat** set (1.0.55), a reply from the team kept this way also sends that template once per closed window: the person reads it, writes back, and the kept replies go at once. Meta bills each template it delivers (a utility or marketing message, by country); the Inbox lists it among the outgoing texts as `reopen`. Without a template nothing is billed and the replies wait, as before.
- Meta's rate-limit errors and `Retry-After` wait and try again.
- Meta bills per message past its free service replies, by country and category: see Meta's pricing page before going live. Without a payment method, delivery stops past the free replies.
- Several numbers in one Meta app call the same app-level address: give each number its own channel and its own callback override at Meta, or the server reads only the messages of the number the channel names.

- A photo or a document the person sends reaches the person of the team handling the chat (see [Settings every channel has](#settings-every-channel-has)): the server reads the media id's address at Meta and fetches the file with the same token, from Meta's own hosts only.

### Messenger

The conversations of a Facebook Page, through the Messenger Platform (`messenger`).

1. At [developers.facebook.com](https://developers.facebook.com/apps), in a Meta app of type **Business**, add **Messenger**, connect the Page and generate its **Page access token** (`pages_messaging`; for a token that does not expire, a system user's in Business Manager).
2. In **App settings → Basic**, copy the **App secret**.
3. In the console: **Channels → New channel**, channel **Messenger**; paste **Page ID**, **Page access token** and **App secret**, fill in **Privacy notice**, **Save**. The form shows the **Address to paste at the provider** and the server's **Verify token**.
4. In the app's **Messenger → Webhooks**: callback address and verify token, then subscribe the Page to `messages` and `messaging_postbacks`.
5. **Switch on**, then **Test connection** (it reads the Page's name).

- Texts up to 2,000 characters, plain (Messenger shows no markup); options as quick replies (up to 13, labels of 20 characters), otherwise numbered.
- Reply window: 24 hours, as WhatsApp's (a reply after it is kept until the person writes again; tagged messages after it are not used). Typing sign (`typing_on`) on by default. Photos and documents the person sends come from Meta's CDN addresses in the call.

### Instagram

The direct messages of an Instagram professional account (`instagram`), through the Instagram API with Instagram Login (`graph.instagram.com`, an Instagram user access token with `instagram_business_manage_messages`) or, set as the provider address, the older way through a Facebook Page (`graph.facebook.com`, the Page's token). Both send to `me/messages`.

1. In the Meta app, add **Instagram** and connect the professional account; generate its **access token**; copy the **Instagram account ID** and the app's **App secret**.
2. In the console: **Channels → New channel**, channel **Instagram**; paste the three values, fill in **Privacy notice**, **Save**.
3. In the app's **Instagram → Webhooks**: callback address and verify token, subscribe to `messages` and `messaging_postbacks`.
4. **Switch on**, then **Test connection** (it reads the account's user name).

- Texts up to 1,000 bytes (about 500 characters in Chinese or Japanese), split between paragraphs; quick replies as on Messenger; 24-hour window; typing sign on by default; photos and documents as on Messenger.
- Meta reviews an app that answers people other than its own testers (Advanced Access for the messaging permission): until then only the app's roles can write to the account.

## Settings every channel has

Under the provider's own fields, every channel's form has these (1.0.55; `PUT /v1/admin/widgets/{id}/channel`, `settings`):

| Setting | Default | What it does |
| --- | --- | --- |
| **Waiting for a person** (`handoffWait`) | `limit` | `limit`: a request for a person waits the assistant's wait limit (**Handoff** settings), then the person is told the team is busy, with the office's contacts, as on the website. `queue`: the request stays in the Inbox until someone of the team answers, whoever made it (the person, or the assistant passing them on); the person is told the answer comes in this chat and that they may close the app. Someone on a messaging app is not watching a page, so `queue` is how help desks run their messaging channels; the default keeps the website's behaviour until you choose |
| **Copy and erasure by chat command** (`dataCommands`) | on | The person writes «export» (or «esporta», «/export», in any language the server speaks) and gets a copy of their conversations on this channel in the chat: one line per message with its time and who wrote it, the 300 most recent at most. «Delete my data» («cancella i miei dati»…) asks first, with two options; **Yes** erases what `DELETE /v1/admin/subjects/channel:<thread>` erases (conversations, memories, the number and the channel's rows), stops answers being written, writes `subjects.erase` in the audit log (actor `channels`, no number) and sends one last line. The website chat lets a visitor delete a conversation in the same way |

**Files to a person.** With the website widget setting **Files to a person** on (the channel widget's **Features**), a photo or a document the person sends while someone of the team handles the conversation reaches that person in the Inbox, as a file sent from the website does: the type is read from the bytes (images PNG, JPEG, GIF, WebP up to 3.75 MiB, stored without their location and camera data; PDF, Word, text and CSV up to 10 MiB), with the same limits (30 files an hour per person, the daily bytes, the organization's storage). A file that cannot be taken gets one line saying what can be sent. Otherwise, and for voice notes, videos and stickers, the one polite line per conversation stays.

### The simulator

A channel with no outside account, for demos, training and tests. **Try it** in the console writes as from a phone (`POST /v1/admin/widgets/{id}/channel/simulate`) and shows what the assistant sent back, with its options as buttons and its markup as a messaging app shows it. Its settings play any channel's capabilities (markup, longest text, reply window, buttons, typing). A test can also call its webhook: `POST /v1/channels/{widgetId}/webhook` with `X-Simulator-Signature: sha256=<hex HMAC-SHA256 of the body with the channel's signing secret>` and `{"messages":[{"id":"…","from":"+39…","name":null,"text":"…","kind":"text"}]}` (`kind`: `text`, `start`, `choice`, or one it does not read: `image`, `audio`, `video`, `file`, `location`, `contact`, `sticker`, `other`).

## Switching a channel on and off

The switch is the widget's **pause** (1.0.45): a channel widget is created paused, **Switch on** resumes it and **Switch off** pauses it (`POST /v1/admin/widgets/{id}/resume` and `/pause`).

- **Switch on** is refused until the channel is ready: `409 not_connected`, `secret_unreadable` (secrets saved under another `SECRET_KEY`: enter them again) or `missing_fields` (`details.fields`). The console saves the form first. On Telegram the address is registered first, through the API too, when Telegram does not hold the saved connection's; when Telegram refuses it, the channel stays off (`409 not_registered`).
- **While off**, the provider's handshake still works and messages are still checked and stored; a person who writes is told once per pause that the assistant is paused (nothing with the pause mode `hide`), and what they sent meanwhile is not answered later. Conversations a person has taken over go on.
- The **readiness check** of a channel widget has a `channel` item instead of allowed websites: `not_connected`, `secrets_unreadable`, `missing_fields` (`params.fields`), `not_registered` (the provider does not hold this server's address for the connection as saved: a register refused or never made since the token, the webhook secret or an address changed, or `PUBLIC_BASE_URL` moved; switch the channel off and on again), `not_https` (`PUBLIC_BASE_URL` is not `https://`; the simulator works without) or `off`. Its "not paused" advice does not apply (the channel item says off). Items fixed in the widget's settings open **Channels**. The data-protection review covers the channel's provider and the site of its provider address: connecting one, changing it, or moving the provider address to another site (a gateway) opens the review again.

## What a person sees

Each feature of the website chat, as a text-only client shows it:

| Feature | On a channel |
| --- | --- |
| AI notice | The first answer of each conversation starts with the assistant's notice (or the built-in one) and, under it, the widget's privacy notice address |
| Privacy acknowledgement (widget setting) | As on the website: before the first question the person gets the notice with one option to confirm it; questions wait and are asked once they confirm. The person's confirmation holds for later conversations until the notice changes or the widget asks again |
| Answer | Whole, when complete (no streaming); one message when it fits, split between paragraphs otherwise. Markdown becomes the channel's markup; tables become lines |
| "typing…" | While an answer is written, where the channel shows it (Telegram, WhatsApp, Messenger, Instagram; a setting of each, on by default) |
| Sources («Fonti») | Under the answer: one line per cited page, `n. title: address` (a link on Telegram), each `[n]` of the answer findable in it. Off when the widget's **Show sources** is off |
| Suggested questions | On `/start` (Telegram): buttons with opaque ids. Where the options do not fit the channel's buttons (none, too many, a label or the text too long): a numbered list and "Reply with the number of your choice"; the number or the option's exact words pick it. On Telegram the buttons come off a message once one of them is pressed |
| Answer languages | As on the website: the person's language when the assistant answers in it; the server's own lines follow the person's language, else the channel's |
| Events of a period | As on the website (the same search) |
| Asking for a person | First a card "Do you want to talk to a person?" with Yes / No; nothing reaches the team before Yes. Asking only for a person costs no model call |
| Waiting for a person | The handoff message with the contact page, and an option to cancel. When someone replies: "<name> joined the conversation", then each reply as "<name>: …". The take-over greeting (Quick replies) is not sent on a channel: this line says who answers. While a person handles it, the person's messages go to them without an AI answer |
| Waiting with **Waiting for a person** `queue` | One more line: someone will answer in this chat, and the person may close the app. No limit: the request stays in the Inbox until someone answers |
| Nobody joined within the wait limit | "All operators are busy…", the office's contact page, phone and e-mail, and, with **Let people leave their request to the team**, an option to leave the request: it waits in the Inbox, and the team replies in the same chat |
| Outside operator hours | The closed text with when the team is back, the contacts, and the same option to leave the request |
| End of a request | One line: closed, handed back to the assistant, or cancelled |
| Confirmations and forms of actions | Declined at once; one line says the step can be completed on the website |
| Follow-up suggestions, feedback | Not on channels |
| Photos and documents | To the person of the team handling the chat, with **Files to a person** on (see [Settings every channel has](#settings-every-channel-has)); otherwise, and voice notes, videos, positions and contacts, one polite line per conversation for each kind |
| A copy of the person's data, its erasure | By chat command, with **Copy and erasure by chat command** on |
| Failed answer, restart in the middle | The run's own line (the answer failed, write again) |
| Server busy or restarting | The question waits and is asked again; after a minute one line asks to try later |
| Over the daily budget, no model | Passages of the sources, as on the website |
| "STOP" (or the word of the person's language) | One line confirms; nothing more is sent until the person writes again |

## Security

- **Telegram:** `setWebhook` gets a `secret_token` made by the server (never shown); every call must carry it in `X-Telegram-Bot-Api-Secret-Token`. It is compared in constant time (SHA-256 of both values, then `timingSafeEqual`, so the length leaks nothing either).
- **WhatsApp, Messenger, Instagram:** every call must carry `X-Hub-Signature-256`, an HMAC-SHA256 of the **raw body** with the app secret, compared in constant time. The `GET` handshake answers `hub.challenge` only with the server's verify token. With `verification: header` (a gateway), the verify token in the header you name, in constant time.
- **Where calls go.** A token travels with every call to the provider, so in production a channel calls only `https://` addresses on the provider's own hosts (`api.telegram.org`, `graph.facebook.com`, `graph.instagram.com`; for the files people send, Meta's CDN hosts under `fbcdn.net`, `fbsbx.com` and `cdninstagram.com`) and those in `CHANNEL_PROVIDER_HOSTS` (a partner gateway, your own Bot API server): saving another address is refused with `400` (`reason: "channel_host"`), and a call to one is never made. A port other than 443 is taken only when listed with its host (`host:port`). `OUTBOUND_ALLOW_PRIVATE_NETWORKS=true` does not widen the list: a gateway in your own network is listed in `CHANNEL_PROVIDER_HOSTS` too. A provider's redirect is not followed: the call fails and says so, so the token never reaches an address nobody saved. An address with a user name or password is refused (`400`, `reason: "channel_credentials"`): secrets go in their own fields. Outside production any address is taken.
- **A saved secret goes only where it was saved for.** Saving a provider address on another site (scheme, host or port) clears each saved secret sent to it unless it is entered again in the same save; the console says which before saving. Secrets never sent to the provider stay (WhatsApp's app secret and verify token), and Telegram gets a new webhook secret. A new bot token gets a new webhook secret too: the old bot's calls no longer pass.
- **The simulator:** `X-Simulator-Signature`, the same HMAC with its own signing secret; an empty secret never passes.
- A call that does not pass gets `401` before anything is stored; an unknown or not connected channel `404`; secrets that cannot be read `503` (the provider tries again later).
- **Secrets** (tokens, app secrets, signing secrets) are encrypted with `SECRET_KEY`, never returned (only whether each is set), never logged, and redacted from the audit log, as is the recipient of **Send a test message**. Generated values to copy at the provider (WhatsApp's verify token, the simulator's signing secret) are returned only to roles with `config:write`: with a gateway the verify token is what checks its calls. Error messages of the providers are stored without them.
- **Dedupe and retries:** Telegram's `update_id` (per bot) and WhatsApp's message id are unique per channel, so a repeated call is dropped, before it counts against the person's rate limit. Outgoing texts are tried again with backoff; `429` waits for `retry_after` (Telegram) or `Retry-After` (WhatsApp).
- **Rate limits per person:** 30 incoming messages a minute (more are not stored; the provider still gets its `200`), the same question limits as the website (`run:sub`, `run:ip`), 30 messages a minute to a person handling the conversation, 10 requests for a person an hour, 3 left requests an hour.
- **Off by default:** every channel starts off; Telegram groups are off until switched on.

## Privacy and data

- **Where the number is.** The person's address at the provider (phone number, chat id) and display name are in one table (`channel_threads`). Their conversations' subject is `channel:<thread id>`, of kind `anonymous`: webhooks, exports, actions, MCP servers and Insights never carry the number. The Inbox shows it to those who may reply (`conversations:reply`).
- **Retention.** Conversations follow the organization's retention; outgoing texts go with their conversation; incoming rows keep only the provider's message id once their text is in the conversation, and go after 8 days; a person's thread (their number) goes once their conversations have and nothing happened for the retention period.
- **Erasure.** `DELETE /v1/admin/subjects/channel:<thread id>` (or **Channels → Find a person → Erase this person's data**) deletes the conversations, the number and every incoming and outgoing row.
- **Sub-processors.** The provider (Meta for WhatsApp, Telegram) receives every message both ways and keeps them by its own terms. Name it in the privacy notice and the list of processors before switching a channel on: that, and whether an impact assessment is needed, is for your data protection officer.

## What was tried, and how

Every adapter declares, for each capability, how it was tried (`evidence` in `GET /v1/admin/channels/adapters`): `real_account`, `simulator` (through the whole core), `unit_test` (the provider's documented formats and a local stand-in of its API) or `blocked` (not tried, with the reason). In 1.0.52 **no capability has been tried with a real account yet**: Telegram with a real bot and WhatsApp with Meta's test number come next, and their entries change to `real_account` once done.

| Capability | Telegram | WhatsApp | Simulator |
| --- | --- | --- | --- |
| Call check | unit test | unit test | unit test |
| Receive, dedupe | unit test | unit test | simulator |
| Send | unit test | unit test | simulator |
| Markup, 4,096 split | unit test | unit test | simulator |
| Options | buttons, unit test | numbered, unit test | simulator |
| Retry, 429 | unit test | unit test | simulator |
| Blocked by the person | unit test | unit test | simulator |
| Reply window | none | unit test | simulator |
| Register the address | unit test | blocked: set in Meta's dashboard | blocked: nothing to register |
| Test connection | unit test | unit test | simulator |
| "typing…" | unit test | blocked: Meta's indicator also marks the message read; unverified | simulator |

## API

All under the admin API (see [API](api.md)); the console uses nothing else.

| Endpoint | What it does | Permission |
| --- | --- | --- |
| `GET /v1/admin/channels` | Every channel widget with its connection (`null`: not connected yet) | `config:read` |
| `GET /v1/admin/channels/adapters` | Adapters: fields, capabilities and evidence | `config:read` |
| `GET /v1/admin/widgets/{id}/channel` | The connection: settings, which secrets are set, the address to paste, missing fields, status | `config:read` |
| `POST /v1/admin/widgets/{id}/channel/reveal` | The values the server made, to paste at the provider (`generated`: WhatsApp's verify token, the simulator's signing secret). Only here: on a console session in the browser's cookie the person confirms it is them first. Each call is in the audit log as `channels.reveal` with the channel, never with the values | `config:write` |
| `PUT /v1/admin/widgets/{id}/channel` | Create or change it (`provider`, `settings`, `secrets`: a value replaces, `null` clears, left out keeps; a provider address moved to another site clears the secrets sent to it unless given again) | `config:write` |
| `POST /v1/admin/widgets/{id}/pause`, `/resume` | Switch off, switch on (a channel already on is left as it is) | `config:write` |
| `POST /v1/admin/widgets/{id}/channel/register` | Set the server's address at the provider (Telegram) | `config:write` |
| `POST /v1/admin/widgets/{id}/channel/check` | Whether the provider is reachable with the saved settings, or with `settings`/`secrets` typed and not saved (nothing stored) | `config:write` |
| `POST /v1/admin/widgets/{id}/channel/test` | Send one text now (`to`, `text`; optional unsaved `settings`/`secrets`) | `config:write` |
| `POST /v1/admin/widgets/{id}/channel/simulate` | Play an incoming message (simulator only) | `config:write` |
| `GET /v1/admin/channels/threads?address=` | Find a person by number or chat id (exact, or the last digits) | `conversations:reply` |
| `GET /v1/admin/conversations/{id}/channel?limit=&cursor=` | The person, the reply window (`window`: `hours`, `closesAt`, `open`; `null` on a channel without one), `waitingForContact`, the counts `kept`, `waiting` and `failed`, and a page of the outgoing texts (oldest first) with their state (`waiting`, `sent`, `failed`, `kept`, `cancelled`), the conversation's message each carries (`messageId`) and when a kept one expires (`expiresAt`) | `conversations:read` |
| `POST /v1/admin/conversations/{id}/channel/outgoing/{outId}/cancel` | Withdraw a kept text, so it is never sent, with the rest of its reply and a "joined" line left without a reply (`409 not_kept` once sent, failed or being sent) | `conversations:reply` |
| `POST /v1/admin/conversations/{id}/channel/outgoing/{outId}/retry` | Send a text the provider did not take again, with the rest of its reply (`409 not_retryable` unless `failed`, or when it expired unsent, or while the person asks for no more messages, by STOP or by blocking the bot: those go only when the person writes) | `conversations:reply` |
| `DELETE /v1/admin/subjects/channel:{threadId}` | Erase the person | `conversations:delete` |
| `GET`, `POST /v1/channels/{widgetId}/webhook` | The provider's handshake and calls (no admin key; checked by the adapter) | — |

A person limited to some sites (`widgetScope`) gets only their channels in `GET /v1/admin/channels`, `/channels/threads` and `/widgets?kind=channel`; another site's `/widgets/{id}/channel…` and `/conversations/{id}/channel…` (and reply, assign, release) answer `404`, as an id that does not exist.

`Widget` and `WidgetInput` have `kind` (`website`, the default, or `channel`; set at creation); `GET /v1/admin/widgets?kind=` lists one kind. `AdminConversation` has `channel: { provider, threadId }`. The public widget API does not know channel widgets (`404`).

Errors carry a stable code: `409` `not_a_channel`, `not_connected`, `missing_fields` (`details.fields`), `secret_unreadable`, `unknown_provider`, `not_simulator`, `not_kept`; `400` with `details[].reason` `channel_setting`, `channel_secret`, `channel_provider`, `channel_access`, `channel_host`. The provider actions answer `ok` with a `code` (`not_supported`, `not_https`, `unreachable`, `refused`, `window_closed`, `opted_out`, `missing_fields`) and the provider's own words in `detail`.

## Adding a channel

A new messaging service is **one adapter file and one line**, with no change to the core, the API or the console:

1. `apps/server/src/channels/adapters/<name>.ts` exporting a `ChannelAdapter` (`apps/server/src/channels/adapter.ts`):
   - `id`, `title`, `docsUrl`;
   - `fields`: the connection's fields, each with `name`, `kind` (`text`, `secret`, `url`, `number`, `boolean`, `choice` with `options`, `generated` by the server, `readonly` learned at the provider), `label`, `required`, `default`, `help`, an optional `helpUrl` (where to find it at the provider) and `advanced`; for a secret or generated value, `sentTo`: the url fields it is sent to (absent: all of them; `[]`: never sent, such as a key that only checks the provider's calls); for a generated value, `renewWith`: the secrets it goes with, whose change makes it again (Telegram's webhook secret with the bot token); for a url field, `hosts`: the provider's own hosts, the only ones allowed in production besides `CHANNEL_PROVIDER_HOSTS`; `onlyWith: { field, value }` for a field used only with one choice of another (WhatsApp's header name, with the header check), which the console shows only then. The console draws its form from them; secrets are write-only;
   - `capabilities(conn)`: `maxText`, `markup` (`plain`, `stars`, `html`), `replyWindowHours`, `buttons` (0: numbered options), `perSecond`, `perChatPerSecond`, `register`, `simulate`, `typing`;
   - `evidence`: one entry for each topic of `EVIDENCE_TOPICS` (verify, receive, send, markup, split, choices, retry, opt_out, reply_window, register, check, typing), with how it was tried;
   - `verify(req, conn)`: true only for a real call from the provider, in constant time, before anything is stored;
   - `parse(req, conn)`: the messages with the provider's message id (for dedupe), the reply address, a display name, a kind and the provider's time; optionally an answer for the provider's call;
   - `send(conn, { address, text, choices })`: the provider's id, or an error that says whether to try again (`retry`, `retryAfterMs`), whether the reply window closed (`windowClosed`) or the person blocked the channel (`optedOut`);
   - optional: `handshake` (a `GET` check), `register`, `unregister` (on deletion, best effort), `check`, `typing`, `requiredFor` (fields required with some settings), `local` (no outside service calls the server, so its address need not be `https://`: the simulator only).
2. One line in `apps/server/src/channels/adapters/index.ts`.
3. Tests: recorded payloads in the provider's documented format (`apps/server/test/fixtures/channels/`), a local stand-in of its API (`apps/server/test/channelAdapters.test.ts`), and a mutation run of its `verify`. `test/channelText.test.ts` checks every adapter's manifest (evidence for every topic, field names, secret defaults, help links). Never the real service in tests.
4. Optionally, the field labels in the console's languages (`static/admin/views/channels.js`, `FIELD_TEXT`); without them the adapter's English shows.

For example, **Messenger** and **Instagram** on the same Meta app are one adapter each (`messenger.ts`, `instagram.ts`): the same `X-Hub-Signature-256` check and verify-token handshake as WhatsApp, their own payloads, send endpoint and 24-hour window.

## Not in this version

- Messages the organization sends first, and paid templates after the reply window.
- Reading images, voice notes, files, positions and contacts (one line says they are not read).
- Follow-up suggestions, feedback, confirmations and forms on a channel.
- WhatsApp interactive buttons and typing indicator.
- A signed HTTP channel for a third party's own client: when someone needs one, it is an adapter of its own with an HMAC signature, a timestamp window and a callback.
- Not planned: random delays to look human, web automation of personal accounts, keyword replies before the assistant.
