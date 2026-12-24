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

In the console: **Messaging → New channel** (name, assistant, language, channel), then fill in the form that opens. The same through the API: `POST /v1/admin/widgets` with `kind: "channel"`, then `PUT /v1/admin/widgets/{id}/channel`. The form is drawn from the adapter's own field list (`GET /v1/admin/channels/adapters`): a new adapter needs no console code.

- **Secrets are write-only.** The API says only whether each is set; they are stored encrypted with `SECRET_KEY` (rotated by `rotate-secrets` like every other secret) and never logged; the audit log keeps none.
- **Address to paste at the provider** is `PUBLIC_BASE_URL/v1/channels/{widgetId}/webhook`.
- **Test connection** asks the provider whether the settings in the form reach it (Telegram: `getMe`; WhatsApp: the phone number id). **Send a test message** sends one text now (WhatsApp delivers it only within 24 hours of the person's last message). Both try what is typed without saving it: a wrong token tried on a channel that is on does not replace the working one. Only a check of the saved settings is noted as the connection's state; a saved secret is never sent to an address typed and not saved.
- The **State** box shows **Waiting for the first message** until a real message arrives, then the time of the last one in and out, the last error said by what it was about (Telegram did not take this server's address, a **Test connection** that failed, or one text to one person not delivered, the provider's words under **Technical details**; `status.lastErrorAbout`: `register`, `check` or `send`), the texts sent this month (providers may bill past a free number) and the texts waiting for a person to write again.
- A channel widget is for everyone: nobody signs in to your site on a messaging service, so `access: "signed-in"` is refused (`400`, reason `channel_access`). Its allowed websites, look and start screen are not used.

### Telegram

1. In Telegram, open **@BotFather**, send `/newbot`, choose a name and a user name ending in `bot`. BotFather answers with the **bot token** (`123456789:AA…`). Keep it secret: anyone with it controls the bot.
2. In the console: **Messaging → New channel**, channel **Telegram (Bot API)**, then paste the token in **Bot token** and fill in **Privacy notice** under **Answers**.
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
4. In the console: **Messaging → New channel**, channel **WhatsApp (Meta Cloud API format)**; paste **Phone number ID**, **Access token** and **App secret**, fill in **Privacy notice**, and **Save**. The form now shows the **Address to paste at the provider** and the server's **Verify token**.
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
- Options come as reply buttons when there are at most 3, each label fits 20 characters and the text fits 1,024; up to 10 options of at most 24 characters come as a list the person opens with a button labelled «Options» in their language; more or longer ones as a numbered list ("Reply with the number of your choice"). A pressed button or a picked row comes back as the option's opaque id.
- **Reply window:** 24 hours from the person's last message. Above the reply box the Inbox says until when a reply reaches the person and, once the window has closed, that replies go when the person writes again, with how many replies wait or were not delivered. A reply written after it (or refused with Meta error `131047`) is kept, marked under it as not delivered and why, and sent when the person next writes, for up to `CHANNEL_KEPT_DAYS` days (7 by default); then it is marked not delivered (`expired`) and never sent. **Withdraw reply** cancels a kept one (all its texts, and the "<name> joined" line before it when no reply of theirs is left). A kept "<name> joined" line goes out only with a reply, or while that person still handles the conversation. A kept line that says a request moved to another group is written again as it goes out (1.0.56), so what it says of when that group is back is still true; it is left out once the person no longer waits after that move. With **Template that reopens the chat** set (1.0.55), a reply the person waits for (an answer, a reply from the team, the offer of a person or a request for one) kept this way also sends that template, once per closed window, never to a person who wrote STOP nor to one silent for longer than `CHANNEL_KEPT_DAYS`; when Meta answers that it cannot take it now it is tried again, but not after a call that got no answer (a timeout: Meta may have sent it), and it is withdrawn if the person writes first. The person reads it and writes back, or presses the template's quick-reply button: the kept replies go at once, and the button press is not asked to the assistant; a button whose words are a stop word («Stop») stops, as writing it does. Meta bills each template it delivers (a utility or marketing message, by country); the Inbox lists it among the outgoing texts as `reopen`. Without a template nothing is billed and the replies wait, as before.
- Meta's rate-limit errors and `Retry-After` wait and try again.
- Meta bills per message past its free service replies, by country and category: see Meta's pricing page before going live. Without a payment method, delivery stops past the free replies.
- Several numbers in one Meta app call the same app-level address: give each number its own channel and its own callback override at Meta, or the server reads only the messages of the number the channel names.

- A photo or a document the person sends reaches the person of the team handling the chat (see [Settings every channel has](#settings-every-channel-has)): the server reads the media id's address at Meta and fetches the file with the same token, from Meta's own hosts only.

### Messenger

The conversations of a Facebook Page, through the Messenger Platform (`messenger`).

1. At [developers.facebook.com](https://developers.facebook.com/apps), in a Meta app of type **Business**, add **Messenger**, connect the Page and generate its **Page access token** (`pages_messaging`; for a token that does not expire, a system user's in Business Manager).
2. In **App settings → Basic**, copy the **App secret**.
3. In the console: **Messaging → New channel**, channel **Messenger**; paste **Page ID**, **Page access token** and **App secret**, fill in **Privacy notice**, **Save**. The form shows the **Address to paste at the provider** and the server's **Verify token**.
4. In the app's **Messenger → Webhooks**: callback address and verify token, then subscribe the Page to `messages` and `messaging_postbacks`.
5. **Switch on**, then **Test connection** (it reads the Page's name).

- Texts up to 2,000 characters, plain (Messenger shows no markup); options as quick replies (up to 13, labels of 20 characters), otherwise numbered.
- Reply window: 24 hours, as WhatsApp's (a reply after it is kept until the person writes again; tagged messages after it are not used). Typing sign (`typing_on`) on by default. Photos and documents the person sends come from Meta's CDN addresses in the call.

### Instagram

The direct messages of an Instagram professional account (`instagram`), through the Instagram API with Instagram Login (`graph.instagram.com`, an Instagram user access token with `instagram_business_manage_messages`) or, set as the provider address, the older way through a Facebook Page (`graph.facebook.com`, the Page's token). Both send to `me/messages`.

1. In the Meta app, add **Instagram** and connect the professional account; generate its **access token**; copy the **Instagram account ID** and the app's **App secret**.
2. In the console: **Messaging → New channel**, channel **Instagram**; paste the three values, fill in **Privacy notice**, **Save**.
3. In the app's **Instagram → Webhooks**: callback address and verify token, subscribe to `messages` and `messaging_postbacks`.
4. **Switch on**, then **Test connection** (it reads the account's user name).

- Texts up to 1,000 bytes (about 500 characters in Chinese or Japanese), split between paragraphs; quick replies as on Messenger; 24-hour window; typing sign on by default; photos and documents as on Messenger.
- Meta reviews an app that answers people other than its own testers (Advanced Access for the messaging permission): until then only the app's roles can write to the account.

## Settings every channel has

Under the provider's own fields, every channel's form has these (1.0.55; `PUT /v1/admin/widgets/{id}/channel`, `settings`):

| Setting | Default | What it does |
| --- | --- | --- |
| **Waiting for a person** (`handoffWait`) | `limit` | `limit`: a request for a person waits the assistant's wait limit (**Handoff** settings), then the person is told the team is busy, with the office's contacts, as on the website. `queue`: the request stays in the Inbox until someone of the team answers, whoever made it (the person, or the assistant passing them on); the person is told the answer comes in this chat and that they may close the app. Someone on a messaging app is not watching a page, so `queue` is how help desks run their messaging channels; the default keeps the website's behaviour until you choose |
| **Copy and erasure by chat command** (`dataCommands`) | off | Off unless switched on, also for channels saved before 1.0.55. The person writes «export» (or «esporta», «/export», in any language the server speaks) and gets a copy of their conversations in this chat: one line per message with its time and who wrote it, only since this person's thread began on this channel and of the last 30 days, the most recent within 16,000 bytes (300 messages at most); an answer that broke off after it did something is there with the line that said what was done, never with its unfinished words (1.0.59). «Delete my data» («cancella i miei dati»…) asks first, with two options; **Yes**, within 10 minutes and while that question is still the chat's last one with options (else nothing is erased, and they are asked again as below), erases what `DELETE /v1/admin/subjects/channel:<thread>` erases (conversations, memories, the number and the channel's rows), stops answers being written, writes `subjects.erase` in the audit log in the same transaction (actor `channels`, no number) and sends one last line. Only the option itself confirms: pressed, or typed in its whole words (by its number where options are a numbered list); a plain typed «Yes» goes to the assistant as any message. A no keeps everything: the option **No**, or a message that is a no in the chat's language or asks not to delete; one that says nothing else and certainly came after **Yes** is their answer too. Erasing cannot be undone, so a doubt keeps the data as well: when the person wrote, sent or pressed anything else after **Yes** and before the erasure was done, whatever it says and in whatever language, nothing is erased and one line says so at once. What they wrote is answered as usual, then the question is put again with its two options, as the chat's last message: also when the answer fails or is refused, straight after the line while a person of the team has the chat, and after the privacy notice when they are asked to acknowledge it first. It is not put again once they say no to that line, ask anew or write STOP; a no to an answer that came after the line goes to the assistant. A second **Yes** to the same question is no doubt, nor is what certainly came before it. A **Yes** typed after the line that a voice note, a photo or a file is not read is a doubt too (1.0.58; the option pressed still erases); where the provider gives a pressed option no time of its own (Telegram), what they wrote since the question counts as a doubt. What is erased is this chat's: the same person on another channel or on the website keeps their data there. A message sent after the erasure starts a new thread and is answered. A keyed hash of the number (HMAC with a key derived from `SECRET_KEY`; one kept under a former key still counts while it is listed in `SECRET_KEY_PREVIOUS`, so after a rotation the former key stays until the date [`rotateSecrets`](operations.md#rotating-secret_key) prints) and the time stay for 8 days, no content: what the person sent before the erasure, delivered again by the provider, and a second tap on **Yes**, are dropped and bring nothing back, also when they arrive while the erasure runs (one at a time per number); a press that answers no option of the chat starts nothing, not even a conversation; writing again starts afresh. In a group chat (Telegram) the bot asks to write to it in a private chat. The website chat lets a visitor delete a conversation in the same way |
| **Copies a day per person** (`exportsPerDay`) | 1 | How many copies one person can ask for in 24 hours; a further ask gets one line saying when to ask again |

**Files to a person.** With **Photos and documents to the person handling the chat** ticked in the channel's form (the widget feature `attachmentsToPerson`, off by default), a photo or a document the person sends while someone of the team handles the conversation reaches that person in the Inbox, as a file sent from the website does: the type is read from the bytes (images PNG, JPEG, GIF, WebP up to 3.75 MiB, stored without their location and camera data; PDF, Word, text and CSV up to 10 MiB), with the same limits (30 files an hour per person, the daily bytes, the organization's storage). A file that cannot be taken gets one line saying what can be sent. Otherwise, and for voice notes, videos and stickers, the person gets the polite line that the assistant does not read them (below). Words sent with a photo or a file (its caption) are always read: answered by the assistant, and the line then says so, or passed to the person handling the conversation.

**What the assistant does not read.** Voice notes, photos and videos (stickers too), files, and everything else (positions, contacts) are four groups, each with its line («I can't listen to voice messages yet: please write your question.»). A message without words gets the line of its group (1.0.58; before, once per conversation) the first time, again when another text went out in the chat since that line (an answer, a reply, a notice), and again when that line is more than 10 minutes old. Otherwise it belongs to the same burst: ten photos in a row get one line. A line still waiting to go, or kept for the person's next message, is not doubled; one that was not delivered is said again. Sent with words, the words are answered, and the line that says so goes once per conversation («I can't open attachments or voice messages yet: I'm answering what you wrote.»). A photo without words that waits together with words of theirs (a question typed just before or after it, the words of another photo of the same album) gets that line instead of one asking for words, by the same rule as above and once for all the kinds sent together; a number, an option's words or a command are not such words. So that the words can come (1.0.59), a message without them waits as long as words wait for more of them (2 seconds after the last one of the burst, 6 at most); whatever else the person sends or presses ends the wait, and its line goes before the answer to that. While the answer to their words is being written, the line says so at once. A question that comes after the line has gone is simply answered. While a person of the team has the chat, or the channel is off, the assistant answers no words: the line of the group goes at once, with or without them. While the channel is off, each group's line goes once per conversation as well. The line asks nothing, so what was asked before it can still be answered by typing its number or its words: the offer of a person, the privacy notice. Only a **Yes** to erasing the data typed after it erases nothing: the person is told so and asked again.

**Form of address.** A channel's own lines (the unread line, the wait, the copy, «<name> joined»…) follow the assistant's **Form of address** (Answer style), as its answers do: in Italian, «Lei» when it is formal. The options the person presses keep their own words.

### The simulator

A channel with no outside account, for demos, training and tests. **Try it** in the console writes as from a phone (`POST /v1/admin/widgets/{id}/channel/simulate`) and shows what the assistant sent back, with its options as buttons and its markup as a messaging app shows it. Its settings play any channel's capabilities (markup, longest text and its bytes, reply window, buttons and the longest label, typing, the template that reopens a chat). A test can also call its webhook: `POST /v1/channels/{widgetId}/webhook` with `X-Simulator-Signature: sha256=<hex HMAC-SHA256 of the body with the channel's signing secret>` and `{"messages":[{"id":"…","from":"+39…","name":null,"text":"…","kind":"text"}]}` (`kind`: `text`, `start`, `choice`, `reopen` (the reopening template's button), or one it does not read: `image`, `audio`, `video`, `file`, `location`, `contact`, `sticker`, `other`; a photo or file may carry `"media":{"ref":"…","mime":"…","name":"…"}` naming a file a test put with `simulatorLog.putMedia`, its `text` the caption).

## Switching a channel on and off

The switch is the widget's **pause** (1.0.45): a channel widget is created paused, **Switch on** resumes it and **Switch off** pauses it (`POST /v1/admin/widgets/{id}/resume` and `/pause`).

- **Switch on** is refused until the channel is ready: `409 not_connected`, `secret_unreadable` (secrets saved under another `SECRET_KEY`: enter them again) or `missing_fields` (`details.fields`). The console saves the form first. On Telegram the address is registered first, through the API too, when Telegram does not hold the saved connection's; when Telegram refuses it, the channel stays off (`409 not_registered`).
- **While off**, the provider's handshake still works and messages are still checked and stored; a person who writes is told once per pause that the assistant is paused (nothing with the pause mode `hide`), and what they sent meanwhile is not answered later. Conversations a person has taken over go on.
- The **readiness check** of a channel widget has a `channel` item instead of allowed websites: `not_connected`, `secrets_unreadable`, `missing_fields` (`params.fields`), `not_registered` (the provider does not hold this server's address for the connection as saved: a register refused or never made since the token, the webhook secret or an address changed, or `PUBLIC_BASE_URL` moved; switch the channel off and on again), `not_https` (`PUBLIC_BASE_URL` is not `https://`; the simulator works without) or `off`. Its "not paused" advice does not apply (the channel item says off). Items fixed in the widget's settings open **Messaging**. The data-protection review covers the channel's provider and the site of its provider address: after connecting one, changing it, or moving the provider address to another site (a gateway), a confirmed review stays confirmed and says that something has changed since; with `READINESS_PRIVACY_REVIEW=block` it opens again ([operations.md](operations.md#readiness-check)).

## What a person sees

Each feature of the website chat, as a text-only client shows it:

| Feature | On a channel |
| --- | --- |
| AI notice | The first answer of each conversation starts with the assistant's notice (or the built-in one) and, under it, the widget's privacy notice address |
| Privacy acknowledgement (widget setting) | As on the website: before the first question the person gets the notice with one option to confirm it; questions wait and are asked once they confirm. The person's confirmation holds for later conversations until the notice changes or the widget asks again |
| Answer | Whole, when complete (no streaming); one message when it fits, split between paragraphs otherwise. Markdown becomes the channel's markup; tables become lines |
| "typing…" | While an answer is written, where the channel shows it (Telegram, WhatsApp, Messenger, Instagram; a setting of each, on by default) |
| Sources («Fonti») | Under the answer: one line per cited page, `n. title: address` (a link on Telegram), each `[n]` of the answer findable in it. Off when the widget's **Show sources** is off |
| Suggested questions | On `/start` (Telegram): buttons with opaque ids. Where the options do not fit the channel's buttons (none, too many, a label too long): a numbered list and "Reply with the number of your choice"; the number or the option's exact words pick it, and a number picks only from a numbered list. On WhatsApp up to 10 options come as a list. On Telegram the buttons come off a message once one of them is pressed, so an old option cannot be pressed again |
| Answer languages | As on the website: the person's language when the assistant answers in it; the server's own lines follow the person's language, else the channel's |
| Events of a period | As on the website (the same search) |
| Asking for a person | First a card "Do you want to talk to a person?" with Yes / No; nothing reaches the team before Yes. Asking only for a person costs no model call |
| Waiting for a person | The handoff message with the contact page, and an option to cancel that request: pressed once a newer one waits, it cancels nothing and one line says so (1.0.59). A request left to the team after its wait has ended is a new one, with its own option to cancel. When someone replies: "<name> joined the conversation", then each reply as "<name>: …". The take-over greeting (Quick replies) is not sent on a channel: this line says who answers. While a person handles it, the person's messages go to them without an AI answer. An answer cut off when someone takes the chat over is not sent; what it had already done, or may have done, is said in one line («Already done: …», 1.0.59); one that had done nothing is not mentioned, then or once the chat is handed back |
| Waiting with **Waiting for a person** `queue` | One more line: someone will answer in this chat, and the person may close the app. No limit: the request stays in the Inbox until someone answers |
| Nobody joined within the wait limit | "All operators are busy…" (1.0.54: "Nobody from the team could answer in time…" when nobody of the team is online by then, with operator hours), the office's contact page (named by the assistant's **Contact link text** when set), phone and e-mail, and, with **Let people leave their request to the team**, an option to leave the request: it waits in the Inbox, and the team replies in the same chat |
| Outside operator hours | The closed text with when the team is back, the contacts, and the same option to leave the request |
| End of a request | One line: closed, handed back to the assistant, or cancelled |
| Confirmations and forms of actions | Declined at once; one line says the step can be completed on the website |
| Follow-up suggestions, feedback | Not on channels |
| Photos and documents | To the person of the team handling the chat, with **Photos and documents to the person handling the chat** ticked (see [Settings every channel has](#settings-every-channel-has)); otherwise, and voice notes, videos, positions and contacts, one polite line for each kind, once for what comes in a row and again in a new exchange or after 10 minutes. Words sent with them are answered |
| A copy of the person's data, its erasure | By chat command, with **Copy and erasure by chat command** on; in a Telegram group the bot asks to write to it in a private chat |
| Form of address | The server's lines in the assistant's form of address (in Italian, «Lei» when formal) |
| Failed answer, restart in the middle | The run's own line (the answer failed, write again), with the steps already done and those that may have been. Also when the server stopped before it could store the run's last event (1.0.59: they are read from the answer itself). When the channel is switched off without a notice, only the line on the steps, if there are any |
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
- **Erasure.** `DELETE /v1/admin/subjects/channel:<thread id>` (or **Messaging → Find a person → Erase this person's data**) deletes the conversations, the number and every incoming and outgoing row, and keeps the person erased as the chat command does: the keyed hash of the number and the time stay 8 days, so what they sent before, delivered again by the provider, brings nothing back, also when it arrives while the erasure runs (one at a time per number). With **Copy and erasure by chat command** switched on (off by default) the person can do the same from the chat, and get a copy first (see [Settings every channel has](#settings-every-channel-has)). Both erasures send the [`subject.erased` webhook](tools.md#webhooks), so a helpdesk or an archive that received the person's data can delete its copies, and drop the webhook deliveries, waiting or being retried, that name the person or one of their conversations (one being sent at that moment arrives once, and is not retried). Copies made before stay where they went: deliveries already sent, exports someone downloaded.
- **Who is the same person.** A person is one address at one provider on one channel. Changing a channel's provider ends its threads (their conversations stay in the Inbox): a Telegram id with the same digits as an earlier WhatsApp number is someone else. A WhatsApp change of number (`user_changed_number`) ends the old number's thread and keeps the same hash as an erasure, so whoever is later given that number starts afresh and gets nothing of the earlier holder's, and the old number's messages delivered again are not answered again.
- **Files a person sends, and the token.** WhatsApp's file lookup and download carry the access token, so the file is fetched only from the provider's own host: the saved address (a partner gateway serves its files itself), and with Meta's Graph API also Meta's file hosts; in every environment. Messenger and Instagram files are fetched without a token.
- **Sub-processors.** The provider (Meta for WhatsApp, Telegram) receives every message both ways and keeps them by its own terms. Remember to name it in the privacy notice and in the list of processors ([what to write in the privacy notice](guide/en/privacy-and-data.md#what-to-write-in-your-privacy-notice)).

## What was tried, and how

Every adapter declares, for each capability, how it was tried (`evidence` in `GET /v1/admin/channels/adapters`): `real_account`, `simulator` (through the whole core), `unit_test` (the provider's documented formats and a local stand-in of its API) or `blocked` (not tried, with the reason). As of 1.0.55 **no capability has been tried with a real account yet**: Telegram with a real bot and WhatsApp with Meta's test number come next, and their entries change to `real_account` once done.

| Capability | Telegram | WhatsApp | Messenger | Instagram | Simulator |
| --- | --- | --- | --- | --- | --- |
| Call check | unit test | unit test | unit test | unit test | unit test |
| Receive, dedupe | unit test | unit test | unit test | unit test | simulator |
| Send | unit test | unit test | unit test | unit test | simulator |
| Markup, split | HTML, 4,096 | `*bold*`, 4,096 | plain, 2,000 | plain, 1,000 bytes | simulator |
| Options | 6 buttons of 64, unit test | 3 buttons or a list of 10, unit test | 13 quick replies, unit test | 13 quick replies, unit test | simulator |
| Retry, 429 | unit test | unit test | unit test | unit test | simulator |
| Blocked by the person | unit test | unit test | unit test | unit test | simulator |
| Reply window | none | unit test | unit test | unit test | simulator |
| Register the address | unit test | blocked: set in Meta's dashboard | blocked: set in Meta's dashboard | blocked: set in Meta's dashboard | blocked: nothing to register |
| Test connection | unit test | unit test | unit test | unit test | simulator |
| "typing…" | unit test | unit test | unit test | unit test | simulator |
| Files to a person | unit test | unit test | unit test | unit test | simulator |
| Reopen after the window | blocked: no window | unit test (template) | blocked: needs Meta's human-agent permission | blocked: needs Meta's human-agent permission | simulator |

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
   - `fields`: the connection's fields, each with `name`, `kind` (`text`, `secret`, `url`, `number`, `boolean`, `choice` with `options`, `generated` by the server, `readonly` learned at the provider), `label`, `required`, `default`, `help`, an optional `helpUrl` (where to find it at the provider) and `advanced`; for a secret or generated value, `sentTo`: the url fields it is sent to (absent: all of them; `[]`: never sent, such as a key that only checks the provider's calls); for a generated value, `renewWith`: the secrets it goes with, whose change makes it again (Telegram's webhook secret with the bot token); for a url field, `hosts`: the provider's own hosts, the only ones allowed in production besides `CHANNEL_PROVIDER_HOSTS`; `onlyWith: { field, value }` for a field used only with one choice of another (WhatsApp's header name, with the header check), which the console shows only then; `neededWith: { field, value }` for a field required only while another holds that value, or any value without one (WhatsApp's app secret with the signature check, its template's language with a template), which the server lists as missing then and the console says as the form is typed. The console draws its form from them; secrets are write-only;
   - `capabilities(conn)`: `maxText`, `markup` (`plain`, `stars`, `html`), `replyWindowHours`, `buttons` (0: numbered options), `perSecond`, `perChatPerSecond`, `register`, `simulate`, `typing`; optional (1.0.55): `buttonLabelMax` (options with a longer label go numbered), `maxTextBytes` (where the provider counts UTF-8 bytes: the core splits to fit), `reopen` (with `reopen()`), `media` (with `fetchMedia()`);
   - `evidence`: one entry for each topic of `EVIDENCE_TOPICS` (verify, receive, send, markup, split, choices, retry, opt_out, reply_window, register, check, typing, media, reopen), with how it was tried;
   - `verify(req, conn)`: true only for a real call from the provider, in constant time, before anything is stored;
   - `parse(req, conn)`: the messages with the provider's message id (for dedupe), the reply address, a display name, a kind (`reopen` for the reopening message's button), the provider's time and, for a photo or file, `media` (`ref`, `mime`, `name`) with its caption as `text`; optionally an answer for the provider's call;
   - `send(conn, { address, text, choices, menu })`: `menu` labels the button that opens the options where the provider needs one (WhatsApp lists); the provider's id, or an error that says whether to try again (`retry`, `retryAfterMs`), whether the reply window closed (`windowClosed`) or the person blocked the channel (`optedOut`);
   - optional: `handshake` (a `GET` check), `register`, `unregister` (on deletion, best effort), `check`, `typing` (with the person's latest message id, for providers that show it against one) and `typingRepeatMs`, `clearChoices` (take the buttons off a message once one is pressed), `reopen` (the provider's message that asks the person to write again after the window), `fetchMedia` (a file the person sent, at most `maxBytes`, `null` when gone; download only from the provider's own hosts), `shared` (an address other people read, such as a group: no copy or erasure there), `local` (no outside service calls the server, so its address need not be `https://`: the simulator only). The settings every channel has (`CHANNEL_FIELDS`) are added to every adapter in `index.ts`.
2. One line in `apps/server/src/channels/adapters/index.ts`.
3. Tests: recorded payloads in the provider's documented format (`apps/server/test/fixtures/channels/`), a local stand-in of its API (`apps/server/test/channelAdapters.test.ts`), and a mutation run of its `verify`. `test/channelText.test.ts` checks every adapter's manifest (evidence for every topic, field names, secret defaults, help links). Never the real service in tests.
4. Optionally, the field labels in the console's languages (`static/admin/views/channels.js`, `FIELD_TEXT`); without them the adapter's English shows.

For example, **Messenger** and **Instagram** (1.0.55) are one adapter each (`messenger.ts`, `instagram.ts`), with what Meta's channels share in `meta.ts`: the same `X-Hub-Signature-256` check and verify-token handshake as WhatsApp, their own payloads, send endpoint and 24-hour window.

## Not in this version

- Messages the organization sends first (campaigns, notifications); the only template sent is the one that asks a person to write again after the window.
- The assistant reading images, voice notes, files, positions and contacts: a photo or a document goes to the person of the team handling the chat (with **Photos and documents to the person handling the chat**), the words sent with it are answered, and one line says the rest is not read.
- Messenger and Instagram messages after the 24-hour window (Meta's `HUMAN_AGENT` tag needs Meta's approval of that permission for the app).
- Follow-up suggestions, feedback, confirmations and forms on a channel.
- A signed HTTP channel for a third party's own client: when someone needs one, it is an adapter of its own with an HMAC signature, a timestamp window and a callback.
- Not planned: random delays to look human, web automation of personal accounts, keyword replies before the assistant.
