// ------------------------------------------------------------------ channels
// Channel widgets (1.0.52): the assistant on a messaging service (Telegram, WhatsApp…). A thin page over the admin API
// (/channels, /widgets/{id}/channel and its actions; the widget's pause and resume are the switch). The connection form
// is drawn from each adapter's field list (GET /channels/adapters), so a new adapter needs no code here: its English
// labels show until translations are added below.
import { allowed, isOwner } from "../lib/auth.js";
import { tx } from "../lib/i18n.js";
import { api, busySubmit, confirmAction, copyButton, deleteItem, errorNotice, fmtDate, fmtElapsed, fmtNumber, guardUnsaved, h, hashParam, headRow, markField, unmarkField, MAX_TOKEN_BUDGET, modal, NOT_SIGN_IN, opener, phoneExample, ownerNote, readItem, readOnly, safely, savedMeanwhile, secretInput, showError, technicalDetails, helpLine, formActions, ask, rowAction } from "../lib/ui.js";
import { titleActions } from "../lib/filters.js";
import { route } from "../lib/nav.js";
import { advanced as advancedFold, check, field, narrow, row as fieldRow, setHint } from "../lib/form.js";
import { readinessBox } from "../lib/readiness.js";
import { readSharedLimit, tellAnswers } from "../lib/tokenEstimate.js";
import { installation, installationLanguage, interfaceLanguages } from "../lib/languages.js";

/** The channel's name people know; the adapter's own title says the format. */
export const channelName = (provider) => ({ whatsapp: "WhatsApp", telegram: "Telegram", messenger: "Messenger", instagram: "Instagram", simulator: tx("Simulator") })[provider] ?? provider;

/**
 * Country codes of two digits (ITU-T E.164); 1 and 7 have one, every other code three. Used only to space a number
 * for reading: what is stored and searched stays as the provider gave it.
 */
const CC2 = new Set("20 27 30 31 32 33 34 36 39 40 41 43 44 45 46 47 48 49 51 52 53 54 55 56 57 58 60 61 62 63 64 65 66 81 82 84 86 90 91 92 93 94 95 98".split(" "));

/** A person's address as people read it: a phone number spaced (+39 3xx xxx xxxx); a chat id as it is. */
export function addressText(provider, address) {
  const digits = /^\+?(\d{8,15})$/.exec(address ?? "")?.[1];
  if (!digits || provider === "telegram") return address ?? "";
  const cc = digits[0] === "1" || digits[0] === "7" ? digits.slice(0, 1) : CC2.has(digits.slice(0, 2)) ? digits.slice(0, 2) : digits.slice(0, 3);
  let rest = digits.slice(cc.length);
  const groups = [];
  while (rest.length > 4) {
    groups.push(rest.slice(0, 3));
    rest = rest.slice(3);
  }
  return `+${cc} ${[...groups, rest].join(" ")}`;
}

// ------------------------------------------------------------------ a person on a channel, in the Inbox and Conversations

/** Where a person is reached, inside a sentence: «on WhatsApp», «in the simulator». */
export const onChannel = (provider) => (provider === "simulator" ? tx("in the simulator") : tx("on {0}", channelName(provider)));

/** Whether an address is a phone number people can read and call: not a Telegram chat id nor a simulator's id. */
const isPhone = (provider, address) => provider !== "telegram" && /^\+?\d{8,15}$/.test(address ?? "");
/**
 * Who writes, from a conversation's channel mark or a channel thread: their name, then their number. The name and the
 * number reach only those who may reply. A chat id says nothing to people: never a label (personAddress has it).
 */
function contactOf(p) {
  const name = p?.name ?? p?.displayName ?? null;
  const address = isPhone(p?.provider, p?.address) ? addressText(p.provider, p.address) : null;
  return [name, address].filter(Boolean);
}
/** The person's address as the provider knows it (a number spaced, a chat id as it is), for a tip; "" without one. */
export const personAddress = (p) => (p?.address ? addressText(p.provider, p.address) : "");
/**
 * «Name · number · WhatsApp», or «Person on WhatsApp» for those who do not see who it is. `next`: the text shown right
 * after it; a channel it already names is not named twice.
 */
export const personText = (p, next = "") => {
  const who = contactOf(p);
  if (!who.length) return tx("Person {0}", onChannel(p.provider));
  const channel = channelName(p.provider);
  return (next.toLocaleLowerCase().includes(channel.toLocaleLowerCase()) ? who : [...who, channel]).join(" · ");
};
/** The person's label on their messages: their name, else their phone number, else «Person on Telegram». */
export const personLabel = (p) => contactOf(p)[0] ?? tx("Person {0}", onChannel(p.provider));

/** Whether a reply sent now reaches the person: their last message is less than the provider's window ago. */
export const windowOpen = (w) => !!w.closesAt && Date.parse(w.closesAt) > Date.now();

/**
 * Why a text to a person on a channel was not delivered, in plain words (the provider's own go under technical details).
 * `stopped`: the person asked for no more messages since (STOP, or blocked the channel).
 */
const failedText = (o, stopped) =>
  o.error === "expired"
    ? tx("Not delivered: the person did not write again in time, so it was never sent.")
    : o.error === "opted_out" || stopped
      ? tx("Not delivered: the person asked for no more messages (STOP, or blocked the channel). Nothing is sent until they write again.")
      : tx("Not delivered: the channel did not accept it.");

/** Whether sending a failed text again can help: not after it expired, nor while the person asks for no more messages. */
export const mayRetry = (o, stopped = false) => o.state === "failed" && !stopped && o.error !== "expired" && o.error !== "opted_out";

/**
 * What became of one reply (the texts that carry it: a long one goes in several) or of one line the channel sent by
 * itself; null once all are sent, or «Sent» with `sent`. `withdraw(o)` and `retry(o)` draw the buttons, for those who may
 * reply; `stopped`: the person asks for no more messages now, so nothing is offered to send again. `data-out`: its texts.
 */
export function deliveryLine(items, { withdraw = null, retry = null, stopped = false, sent = false } = {}) {
  const of = (st) => items.filter((o) => o.state === st);
  const ids = items.map((o) => o.id).join(" ");
  const failed = of("failed")[0];
  if (failed) {
    const provider = failed.error !== "expired" && failed.error !== "opted_out";
    return h(
      "div",
      { class: "delivery bad", role: "status", "data-out": ids },
      h("span", { text: failedText(failed, stopped) }),
      retry && mayRetry(failed, stopped) ? retry(failed) : null,
      provider ? technicalDetails(failed.error) : null,
    );
  }
  const kept = of("kept");
  if (kept.length) {
    const until = kept.map((o) => o.expiresAt).filter(Boolean).sort()[0];
    return h(
      "div",
      { class: "delivery warn", role: "status", "data-out": ids },
      h("span", { text: until ? tx("Waiting: sent when the person writes, until {0}.", fmtDate(until)) : tx("Waiting: sent when the person writes again.") }),
      withdraw ? withdraw(kept[0]) : null,
    );
  }
  if (of("waiting").length) return h("div", { class: "delivery muted", "data-out": ids, text: tx("Sending…") });
  if (of("cancelled").length === items.length) return h("div", { class: "delivery muted", "data-out": ids, text: tx("Withdrawn: not sent.") });
  if (sent && of("sent").length === items.length) return h("div", { class: "delivery muted", "data-out": ids, text: tx("Sent") });
  return null;
}

/** Whether a reply or line is not delivered, or waits for the person: what the counts above the thread count. */
export const deliveryState = (items) => (items.some((o) => o.state === "failed") ? "failed" : items.some((o) => o.state === "kept") ? "kept" : null);

/**
 * A conversation's texts on its channel, oldest first, as the timeline needs them: by the message each carries, and the
 * lines the channel sent by itself (who joined, handed back, closed…). Null when they cannot be read now.
 */
export async function channelTexts(conversationId) {
  try {
    let page = await api("GET", `/conversations/${conversationId}/channel?limit=200`);
    const items = [...page.items];
    // Oldest first: a long conversation's newest texts are on the later pages.
    for (let i = 0; page.nextCursor && i < 9; i++) {
      page = await api("GET", `/conversations/${conversationId}/channel?limit=200&cursor=${page.nextCursor}`);
      items.push(...page.items);
    }
    const byMessage = new Map();
    const lines = [];
    // Where each message's first text and each line come in the order they were queued to be sent.
    const order = new Map();
    items.forEach((o, i) => {
      if (o.messageId) {
        byMessage.set(o.messageId, [...(byMessage.get(o.messageId) ?? []), o]);
        if (!order.has(o.messageId)) order.set(o.messageId, i);
      } else {
        lines.push([o]);
        order.set(o.id, i);
      }
    });
    return { ...page, items, byMessage, lines, order };
  } catch {
    return null;
  }
}

/** A line the channel sent by itself, small and centred in the timeline, with what became of it. */
export const eventLine = (items, cls, opts) =>
  h(
    "div",
    { class: `chan-event ${cls}`, "data-at": items[0].createdAt, "data-out": items.map((o) => o.id).join(" ") },
    h("span", { class: "chan-event-text", dir: "auto", title: fmtDate(items[0].createdAt), text: items.map((o) => o.text).join("") }),
    deliveryLine(items, opts),
  );

/** Until when a reply reaches the person, on a channel whose window is open; else null. */
export const windowUntil = (provider, w) =>
  w && windowOpen(w) ? tx("Replies reach the person {0} until {1}, {2} hours after their last message.", onChannel(provider), fmtDate(w.closesAt), fmtNumber(w.hours)) : null;

/**
 * The reply window and what waits or was not delivered, in one short line; the whole sentence under «Details».
 * `counts`: the replies the thread shows as waiting (`kept`) and not delivered (`failed`); the channel's own lines show
 * their state where they are.
 */
export function windowBar(provider, w, counts) {
  const parts = [];
  let full = null;
  let closed = false;
  if (w && windowOpen(w)) {
    parts.push(tx("Window open: {0} left", fmtElapsed(Date.parse(w.closesAt) - Date.now())));
    full = windowUntil(provider, w);
  } else if (w) {
    closed = true;
    parts.push(tx("Window closed · replies go when the person writes again"));
    full = w.closesAt
      ? tx("Not delivered if you reply now: {0} takes replies only within {1} hours of the person's last message ({2}). Your reply is kept and sent if they write again.", channelName(provider), fmtNumber(w.hours), fmtDate(Date.parse(w.closesAt) - w.hours * 3_600_000))
      : tx("Not delivered if you reply now: {0} takes replies only within {1} hours of the person's last message. Your reply is kept and sent if they write.", channelName(provider), fmtNumber(w.hours));
  }
  if (counts.kept) parts.push(tx("Replies waiting: {0}", fmtNumber(counts.kept)));
  if (counts.failed) parts.push(tx("Replies not delivered: {0}", fmtNumber(counts.failed)));
  if (!parts.length) return null;
  const cls = `chan-bar${closed ? " warn" : ""}${counts.failed ? " has-failed" : ""}`;
  if (!full) return h("div", { class: cls, role: "status", text: parts.join(" · ") });
  return h("details", { class: cls }, h("summary", {}, h("span", { text: parts.join(" · ") }), h("span", { class: "chan-bar-more", text: tx("Details") })), h("p", { text: full }));
}

/** The adapter's title (its channel and format), translated for the known ones. */
const adapterTitle = (a) => ({ telegram: tx("Telegram (Bot API)"), whatsapp: tx("WhatsApp (Meta Cloud API format)"), simulator: tx("Simulator (no outside account)") })[a.id] ?? a.title;
/**
 * The channel's name alone, for the list to pick it from: an option is not cut on a phone or beside another field
 * (GOV.UK's select guidance: short options, the explanation in the hint); `adapterNote` says what it is under the list.
 */
const adapterName = (a) => ({ telegram: "Telegram", whatsapp: "WhatsApp", messenger: "Messenger", instagram: "Instagram", simulator: tx("Simulator") })[a.id] ?? a.title;
const adapterNote = (a) =>
  ({
    telegram: tx("A Telegram bot, through the Bot API."),
    whatsapp: tx("The Meta Cloud API format: Meta's own, or a partner's that uses it."),
    messenger: tx("The conversations of a Facebook Page, through the Messenger Platform."),
    instagram: tx("The direct messages of an Instagram professional account."),
    simulator: tx("Try the channel here, with no outside account."),
  })[a?.id] ?? null;

/**
 * Labels and help of the known adapters' fields (the API gives them in English, which shows for any other), by name, or
 * by `adapter.name` where one adapter's field says something of its own.
 */
const FIELD_TEXT = () => ({
  phoneNumberId: [tx("Phone number ID"), tx("The number's ID in WhatsApp Manager (not the phone number itself).")],
  accessToken: [tx("Access token"), tx("A system user's permanent token with whatsapp_business_messaging, or the partner's API key.")],
  appSecret: [tx("App secret"), tx("The Meta app's secret: it signs each call (X-Hub-Signature-256). Needed with the signature check.")],
  verifyToken: [tx("Verify token"), tx("Paste it with the callback address in the app's WhatsApp webhook settings.")],
  verification: [tx("How calls are checked"), tx("Meta signs its calls with the app secret (X-Hub-Signature-256); a gateway may send the verify token in a header instead.")],
  verifyHeader: [tx("Header with the verify token"), tx("Only with the header check.")],
  apiBaseUrl: [tx("Provider address"), tx("The provider's API address; change it only for a partner gateway or your own API server.")],
  apiVersion: [tx("API version"), tx("Meta retires versions: use one listed as current in the Graph API changelog.")],
  messagesPath: [tx("Send path"), tx("Path of the send call after the provider address; a gateway may use another (e.g. messages).")],
  authHeader: [tx("Token header"), tx("Authorization sends Bearer <token>; another name sends the token as it is.")],
  botToken: [tx("Bot token"), tx("From @BotFather (/newbot). Paste it here only, never in chat or mail.")],
  groups: [tx("Answer in groups"), tx("Off: private chats only. On: in groups the bot answers only when mentioned or replied to (keep its privacy mode on).")],
  typing: [tx("Show “typing…”"), tx("While an answer is written the person sees “typing…”.")],
  botUsername: [tx("Bot user name"), tx("Read from Telegram when the channel is switched on.")],
  botId: [tx("Bot id"), tx("Read from Telegram when the channel is switched on.")],
  secret: [tx("Signing secret"), tx("Signs the calls that play incoming messages (X-Simulator-Signature).")],
  markup: [tx("Markup"), tx("How bold, italic and links are written: *bold* and _italic_ for WhatsApp, HTML for Telegram.")],
  maxText: [tx("Longest text"), tx("Characters in one message; longer texts are split between paragraphs.")],
  replyWindowHours: [tx("Reply window (hours)"), tx("Replies after this many hours of the person's silence wait for them to write again; 0 = no window.")],
  buttons: [tx("Buttons"), tx("Buttons one message can carry; 0 = options as a numbered list.")],
  buttonLabelMax: [tx("Longest button label"), tx("Characters in one button's label; options with a longer one go as a numbered list. 0 = no limit.")],
  maxTextBytes: [tx("Longest text in bytes"), tx("UTF-8 bytes in one message, where a provider counts bytes; 0 = characters only.")],
  reopen: [tx("Reopen the chat"), tx("Records a message that reopens the chat when a reply waits after the reply window (as a paid template would).")],
  "whatsapp.typing": [tx("Show “typing…”"), tx("While an answer is written the person sees the typing sign; WhatsApp then also marks their message read.")],
  reopenTemplate: [tx("Template that reopens the chat"), tx("Empty: a reply written more than 24 hours after the person's last message waits until they write again. The name of a template approved in WhatsApp Manager, without variables: it is sent once to ask the person to write, and Meta bills it.")],
  reopenLanguage: [tx("Template language"), tx("The language code of the template's approved translation (it, en_US…).")],
  pageId: [tx("Page ID"), tx("The Facebook Page's ID (Page → About → Page transparency, or the Meta app's Messenger settings).")],
  pageAccessToken: [tx("Page access token"), tx("A token of the Page with pages_messaging, from the Meta app's Messenger settings (a system user's token does not expire).")],
  accountId: [tx("Instagram account ID"), tx("The professional account's Instagram ID (the Meta app's Instagram settings list it with its token).")],
  "instagram.accessToken": [tx("Access token"), tx("The account's access token with instagram_business_manage_messages (or, through a Facebook Page, the Page's token).")],
  "messenger.verifyToken": [tx("Verify token"), tx("Paste it with the callback address in the Meta app's webhook settings.")],
  "instagram.verifyToken": [tx("Verify token"), tx("Paste it with the callback address in the Meta app's webhook settings.")],
  "messenger.appSecret": [tx("App secret"), tx("The Meta app's secret: it signs each call (X-Hub-Signature-256).")],
  "instagram.appSecret": [tx("App secret"), tx("The Meta app's secret: it signs each call (X-Hub-Signature-256).")],
  handoffWait: [tx("Waiting for a person"), tx("Within the wait limit: after the assistant's limit the person is told the team is busy, with the office's contacts, as on the website. Until someone answers: the request stays in the Inbox, and the person is told the answer comes in this chat.")],
  dataCommands: [tx("Copy and erasure by chat command"), tx("Off by default. When on, the person can write «export» for a copy of their conversations in this chat from the last 30 days, or «delete my data» to erase them and their contact after confirming.")],
  exportsPerDay: [tx("Copies a day per person"), tx("With copy and erasure by chat command on: how many copies one person can ask for in 24 hours.")],
});
/** A field's label and help in words, for the adapter `adapterId`. */
const fieldText = (f, adapterId) => FIELD_TEXT()[`${adapterId}.${f.name}`] ?? FIELD_TEXT()[f.name] ?? [f.label, f.help];
/** The name of a setting that may be left empty, as its label shows it (the known adapters' in words of their own). */
const OPTIONAL_TEXT = () => ({
  appSecret: tx("App secret (optional)"),
  verifyHeader: tx("Header with the verify token (optional)"),
  apiVersion: tx("API version (optional)"),
  replyWindowHours: tx("Reply window in hours (optional)"),
  buttons: tx("Buttons (optional)"),
  reopenTemplate: tx("Template that reopens the chat (optional)"),
  reopenLanguage: tx("Template language (optional)"),
});
const optionalText = (f, label) => OPTIONAL_TEXT()[f.name] ?? `${label} (${tx("optional")})`;
/** The options of the known adapters' choices in words (another adapter's show as they are). */
const CHOICE_TEXT = () => ({
  // Short enough not to be cut on a phone: the field's hint says the rest (the signature's header, who uses which).
  verification: { signature: tx("Meta's signature"), header: tx("Verify token in a header") },
  markup: { plain: tx("Plain text"), stars: tx("*Bold* and _italic_"), html: tx("HTML") },
  handoffWait: { limit: tx("Within the wait limit"), queue: tx("Until someone answers") },
});
const choiceText = (f, o) => CHOICE_TEXT()[f.name]?.[o] ?? o;
/** A field's label by its name (the readiness check lists missing fields by name). */
export const fieldLabel = (name) => FIELD_TEXT()[name]?.[0] ?? name;

/** scheme://host:port of an address; null when it is not one. */
const originOf = (url) => {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
};

/**
 * A channel setting's control with its name. As everywhere in the console (GOV.UK) only a setting that may be left empty
 * says so, «(optional)» in `shown`; a required one says it on its control (aria-required: a saved secret's empty box
 * keeps it, so the browser does not ask for it). Error texts name the field by the control's data-label, the name alone.
 */
export function settingField(label, input, hint, required, shown = label) {
  input.dataset.label = label;
  if (required) input.setAttribute("aria-required", "true");
  return field(shown, input, hint);
}

/** A value to read or copy (an address, a token to paste at the provider): not a form field, so not a label. */
const readout = (label, value, help, copy = true) =>
  h(
    "fieldset",
    { class: "field" },
    h("legend", { text: label }),
    // Copy beside the value it copies (a label around a button would press it on a click on the label).
    h("div", { class: "row readout-value" }, h("code", { class: "mono", text: value }), copy && value ? copyButton(value) : null),
    help ? h("span", { class: "hint" }, help) : null,
  );

/**
 * A value the server made, to paste into the provider's console (a verify token, a signing secret): hidden until the
 * person asks for it, then shown with «Copy». `reveal` gets it (POST …/channel/reveal, which may first ask the person to
 * confirm it is them); `hideValue()` hides it again, for a value that a save may have made anew.
 */
export function generatedReadout(label, help, reveal) {
  const masked = "••••••••";
  const code = h("code", { class: "mono", "aria-hidden": "true", text: masked });
  const show = h("button", { class: "btn", type: "button", text: tx("Show") });
  const box = h("div", { class: "row readout-value" }, code, show);
  const msg = h("div");
  show.onclick = async () => {
    msg.replaceChildren();
    show.disabled = true;
    try {
      const value = await reveal();
      code.textContent = value;
      code.removeAttribute("aria-hidden");
      const copy = copyButton(value);
      box.replaceChildren(code, copy);
      copy.focus();
    } catch (err) {
      msg.replaceChildren(errorNotice(err));
    } finally {
      show.disabled = false;
    }
  };
  const el = h("fieldset", { class: "field" }, h("legend", { text: label }), box, help ? h("span", { class: "hint" }, help) : null, msg);
  el.hideValue = () => {
    code.textContent = masked;
    code.setAttribute("aria-hidden", "true");
    box.replaceChildren(code, show);
  };
  return el;
}

/** The state of an outgoing text, in words. */
export const OUT_STATES = () => ({ waiting: tx("sending…"), sent: tx("sent"), failed: tx("not delivered"), kept: tx("waiting for the person to write again"), cancelled: tx("withdrawn") });

/** On, off, or what keeps it from being switched on, as a badge. */
function stateBadge(c) {
  if (!c) return h("span", { class: "badge bad", text: tx("not connected") });
  if (c.secretsUnreadable) return h("span", { class: "badge bad", text: tx("secrets to enter again") });
  if (c.enabled) return h("span", { class: "badge ok", text: tx("On") });
  if (c.missing.length) return h("span", { class: "badge warn", text: tx("Off: fields to fill in") });
  return h("span", { class: "badge", text: tx("Switched off") });
}

/** Whether a real message arrived: until the first one, the panel says it waits for it. */
const firstMessage = (c) =>
  c.status.lastInAt
    ? h("div", { text: tx("Last message received: {0}", fmtDate(c.status.lastInAt)) })
    : h("div", { class: "muted", text: c.enabled ? tx("Waiting for the first message: write to the channel from a phone.") : tx("Waiting for the first message (after switching on).") });

/** Why a register, check or test did not work, in words; a refusal names only the fields the provider has (no IDs on Telegram). */
const actionWhy = (r, adapter = null) =>
  (r.code === "refused" && adapter && !adapter.fields.some((f) => f.kind !== "readonly" && /Id$/.test(f.name)) ? tx("The provider refused the request: check the token.") : null) ??
  ({
      not_supported: tx("This provider is set up in its own console: paste the address above there."),
      not_https: tx("The provider calls https:// addresses only: the server's public address must be https."),
      unreachable: tx("The provider could not be reached: check the address and the server's outgoing connection."),
      refused: tx("The provider refused the request: check the token and the IDs."),
      window_closed: tx("The person has not written in the last 24 hours: the provider allows a reply only after they write."),
      opted_out: tx("The person blocked this channel."),
      missing_fields: tx("Fill in the required fields first."),
    })[r.code] ?? tx("It did not work.");

/** What a register, check or test answered, in words. */
function actionText(r, ok, adapter = null) {
  if (r.ok) return h("span", { class: "badge ok", text: ok + (r.detail ? ` (${r.detail})` : "") });
  return h("div", { class: "bad" }, actionWhy(r, adapter), technicalDetails(r.detail));
}

/**
 * A channel's last error in plain words, by what it was about: the provider did not take this server's address (a
 * register), a «Test connection» failed, or one text to one person was not delivered, which says nothing of the channel
 * as a whole. The provider's own words go under technical details.
 */
export function lastErrorLine(c, adapter = null) {
  const s = c.status;
  if (!s.lastError) return null;
  const about =
    s.lastErrorAbout === "register"
      ? tx("{0} did not take this server's address: messages may not arrive.", channelName(c.provider))
      : s.lastErrorAbout === "check"
        ? tx("Test connection: {0}", actionWhy({ code: /^check: (\w+)/.exec(s.lastError)?.[1] ?? null }, adapter))
        : tx("One text to one person was not delivered.");
  return h("div", { class: "bad" }, h("span", { text: `${tx("Last error, {0}:", fmtDate(s.lastErrorAt))} ${about}` }), technicalDetails(s.lastError));
}

export async function channels(main) {
  const write = allowed("config:write");
  const [channelList, assistants, adapters] = await Promise.all([api("GET", "/channels"), api("GET", "/assistants"), api("GET", "/channels/adapters"), installation()]);
  const items = channelList.items;
  const adapterOf = (id) => adapters.items.find((a) => a.id === id);
  const forms = { opening: false };
  const edit = (w, at = null) => opener(async (e, signal) => {
    // As saved now: another administrator may have changed it since the page loaded, or deleted it (see readItem).
    const [now, conn, assistantsNow] = await Promise.all([
      readItem(
        `/widgets/${w.id}`,
        tx("The channel “{0}” was deleted meanwhile.", w.name),
        tx("The channel “{0}” is no longer available to you: it was deleted, or it is no longer one of your sites.", w.name),
      ),
      api("GET", `/widgets/${w.id}/channel`).catch(() => null),
      api("GET", "/assistants"),
    ]);
    if (!signal.aborted) connectionForm(now, conn, assistantsNow, adapters.items, at);
  }, forms);
  // main is a plain element: its append would print a missing part as "null".
  main.append(
    ...[
      helpLine(tx("The assistant on messaging services."), tx("People write to your bot or number and the assistant answers there; requests for a person reach the Inbox. A new channel is off until you switch it on."), "muted"),
      write ? titleActions(main, h("button", { class: "btn primary", disabled: !assistants.length, onclick: opener((e, signal) => newChannel(assistants, adapters.items, signal), forms), text: tx("New channel") })) : null,
      h(
        "div",
        { class: "card" },
        items.length
          ? h(
              "table",
              { class: "stacked" },
              headRow(tx("Name"), tx("Channel"), tx("Activity"), ""),
              h(
                "tbody",
                {},
                items.map(({ widget: w, connection: c }) =>
                  h(
                    "tr",
                    { "data-widget": w.id },
                    h("td", { "data-label": tx("Name") }, h("strong", { dir: "auto", text: w.name }), h("div", { class: "small muted", dir: "auto", "data-label": tx("Assistant"), text: assistants.find((a) => a.id === w.assistantId)?.name ?? "" })),
                    h("td", { "data-label": tx("Channel") }, c ? h("div", { text: channelName(c.provider) }) : null, c?.settings?.botUsername ? h("div", { class: "small muted", dir: "ltr", text: `@${c.settings.botUsername}` }) : null, stateBadge(c)),
                    h(
                      "td",
                      { class: "small", "data-label": tx("Activity") },
                      c
                        ? [
                            firstMessage(c),
                            c.status.lastOutAt ? h("div", { text: tx("Last message sent: {0}", fmtDate(c.status.lastOutAt)) }) : null,
                            c.status.sentThisMonth ? h("div", { text: tx("Sent this month: {0}", fmtNumber(c.status.sentThisMonth)) }) : null,
                            c.status.kept ? h("div", { class: "warn", text: tx("Waiting for the person to write again: {0}", fmtNumber(c.status.kept)) }) : null,
                            c.status.failed ? h("div", { class: "bad", text: tx("Texts not delivered: {0}", fmtNumber(c.status.failed)) }) : null,
                            lastErrorLine(c, adapterOf(c.provider)),
                          ]
                        : "—",
                    ),
                    h(
                      "td",
                      { class: "row" },
                      // What only some channels have comes first, so the rest keeps one column down the list.
                      write && c && adapterOf(c.provider)?.capabilities.simulate ? rowAction("play", tx("Try it"), { onclick: opener(() => tryIt(w, c), forms) }) : null,
                      // Switch on, the row's main action, keeps its word. With fields to fill in, it opens the window at the
                      // first of them, marked, as the window's own button does.
                      write && c
                        ? switchButton(w, c, adapterOf(c.provider), {
                            done: () => route(),
                            inRow: true,
                            beforeOn: async () => {
                              if (!c.missing?.length) return true;
                              await edit(w, "missing")();
                              return false;
                            },
                          })
                        : null,
                      // The sliders of Settings: the wrench is MCP servers' «Tools».
                      rowAction(write ? "settings" : "view", write ? tx("Set up") : tx("View"), { onclick: edit(w) }),
                      write && isOwner()
                        ? rowAction("trash", tx("Delete"), {
                            danger: true,
                            onclick: safely(async () => {
                              if (!(await confirmAction(ask(tx("Delete channel \"{0}\"? Its conversations are deleted too."), w.name), tx("Delete")))) return;
                              await deleteItem(`/widgets/${w.id}`);
                              route();
                            }),
                          })
                        : null,
                    ),
                  ),
                ),
              ),
            )
          : h("p", { class: "muted", text: assistants.length ? tx("No messaging service in this list. Without one, the assistant answers only on websites.") : tx("Create an assistant first.") }),
        items.length > 0 && write && !isOwner() ? ownerNote(tx("Only an Owner can delete a channel: its conversations are deleted with it.")) : null,
      ),
      allowed("conversations:reply") && items.length ? findPerson() : null,
    ].filter(Boolean),
  );
  // Links from the readiness check and the overview: open the channel (?open=<id>), or open it at its readiness check
  // (?readiness=<id>), once.
  const open = items.find((x) => x.widget.id === hashParam("open"));
  const check = items.find((x) => x.widget.id === hashParam("readiness"));
  if (open || check) {
    history.replaceState(null, "", "#/channels");
    edit((open ?? check).widget, open ? null : "readiness")();
  }
}

/**
 * Switch on: what the form shows is saved first (`beforeOn`); where the server sets its own address at the provider
 * (Telegram) it registers first, then the widget is resumed. Switch off: paused, people who write are told so.
 * A provider's refusal goes to `report` (the form's status line), or to a message dialog.
 */
function switchButton(w, c, adapter, { done, beforeOn = async () => true, report = (r) => showError([actionWhy(r, adapter), r.detail].filter(Boolean).join("\n\n")), inRow = false }) {
  if (c.enabled) {
    // In a list's row an icon on a small screen (rowAction); in the channel's window its words.
    const props = {
      "data-focus-key": "switch",
      onclick: safely(async () => {
        const question = ask(tx("Switch off \"{0}\"? People who write are told that the assistant is paused; what they send meanwhile is not answered later. Conversations with a person go on."), w.name);
        if (!(await confirmAction(question, tx("Switch off")))) return;
        await api("POST", `/widgets/${w.id}/pause`, { mode: "notice" });
        await done();
      }),
    };
    return inRow ? rowAction("power", tx("Switch off"), props) : h("button", { class: "btn", type: "button", text: tx("Switch off"), ...props });
  }
  // The main action once it can work; until then a quiet button, the badge (or the window) saying what is missing. It
  // still answers when pressed: with what to fill in, never a disabled button without a reason.
  return h("button", {
    class: c.missing?.length || c.secretsUnreadable ? "btn" : "btn primary",
    type: "button",
    "data-focus-key": "switch",
    text: tx("Switch on"),
    onclick: safely(async () => {
      if (!(await beforeOn())) return;
      if (adapter?.capabilities.register) {
        const r = await api("POST", `/widgets/${w.id}/channel/register`);
        if (!r.ok) return report(r);
      }
      await api("POST", `/widgets/${w.id}/resume`);
      await done();
    }),
  });
}

/** A new channel: its name, assistant, language and provider; the connection follows. */
async function newChannel(assistants, adapters, signal) {
  await installation();
  // Given up meanwhile (another dialog opened, the page was left): nothing opens (see opener).
  if (signal.aborted) return;
  const name = h("input", { ...NOT_SIGN_IN, name: "name", required: true, maxlength: 100 });
  const assistant = h("select", { name: "assistant" }, assistants.map((a) => h("option", { value: a.id, text: a.name })));
  const language = h("select", { name: "language" }, interfaceLanguages().map(([code, label]) => h("option", { value: code, selected: code === installationLanguage(), text: label })));
  const provider = h("select", { name: "provider" }, adapters.map((a) => h("option", { value: a.id, text: adapterName(a) })));
  const providerField = field(tx("Channel"), provider, adapterNote(adapters[0]));
  // The name's example and the channel's hint follow the channel chosen (no example for the simulator, or a channel
  // the console does not know).
  const example = () => {
    const brand = { telegram: "Telegram", whatsapp: "WhatsApp" }[provider.value];
    name.placeholder = brand ? tx("e.g. {0} help desk", brand) : "";
    setHint(providerField, adapterNote(adapters.find((a) => a.id === provider.value)));
  };
  provider.addEventListener("change", example);
  example();
  const msg = h("div");
  const form = h(
    "form",
    {
      // One column as wide as the dialog: a long word in a hint (an address, a header's name) wraps instead of
      // widening every field past its box on a phone (form{display:grid} takes its widest word otherwise).
      style: "grid-template-columns:minmax(0,1fr)",
      onsubmit: (ev) =>
        busySubmit(ev, async () => {
          msg.replaceChildren();
          try {
            const { widget } = await api("POST", "/widgets", { kind: "channel", name: name.value.trim(), assistantId: assistant.value, defaultLocale: language.value });
            const conn = await api("PUT", `/widgets/${widget.id}/channel`, { provider: provider.value });
            dlg.close();
            route();
            connectionForm(widget, conn, assistants, adapters);
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    // The channel first, whole, with what it is under it; then the short fields side by side.
    providerField,
    fieldRow(field(tx("Name"), name), field(tx("Assistant"), assistant)),
    narrow(field(tx("Language"), language, tx("The language of automatic messages."))),
    h("p", { class: "small muted", text: tx("The channel starts off: switch it on once it is set up.") }),
    formActions(h("button", { class: "btn primary", type: "submit", text: tx("Create") }), { msg }),
  );
  guardUnsaved(form);
  const dlg = modal(tx("New channel"), form);
}

/**
 * A connection's settings as form rows, drawn from the adapter's fields (`c`: the saved connection, or null), those rarely
 * changed folded under «Advanced settings»; `inputs`: each field's control, by field.
 */
export function settingRows(adapter, c, write) {
  const inputs = new Map();
  // Each secret's box and its «Saved» line, shown as saved again after a save (markSaved).
  const savedMarks = new Map();
  // Generated values shown on request, hidden again after a save (it may make them anew).
  const generated = [];
  // For each address field: the saved secrets that saving clears, as the address stands now (see moved), and what it
  // takes again from a save's answer.
  const clearing = [];
  const resaved = [];
  // Fields needed only with another setting's value: [field, control, its label's name, label].
  const depends = [];
  const row = (f) => {
    const [label, help] = fieldText(f, adapter.id);
    const hint = f.helpUrl ? [help, " ", h("a", { href: f.helpUrl, target: "_blank", rel: "noopener", text: tx("Where to find it") })] : help;
    // Saved empty while required (now or by these settings): an empty box, as the server counts it, not the default.
    const value = c?.settings && c.settings[f.name] === null && (f.required || c.missing?.includes(f.name)) ? null : (c?.settings?.[f.name] ?? f.default);
    let input;
    let savedMark = null;
    if (f.kind === "secret") {
      // Write-only: the saved value is never shown, only that there is one (to those who only read, in words).
      if (!write) return field(label, h("span", { style: "font-weight:normal", text: c?.secrets?.[f.name] ? tx("saved") : tx("Not set") }));
      // Saved: dots in the box (a sentence there is cut on a phone), and what to do under it.
      // The dots stand for the saved value, which an empty box keeps: not an example.
      input = secretInput({ name: `secrets.${f.name}`, placeholder: c?.secrets?.[f.name] ? "••••••••" : "", "data-placeholder": "default" });
      savedMark = h("span", { text: `${tx("Saved: leave empty to keep it.")} ` });
      savedMark.hidden = !c?.secrets?.[f.name];
      savedMarks.set(f.name, [input, savedMark]);
    } else if (f.kind === "generated") {
      // Only for those who may change the channel, and only when asked: the server gives it out on its own call.
      if (!f.shown || !write) return null;
      if (!c?.widgetId) return readout(label, "", hint);
      const shown = generatedReadout(label, hint, async () => (await api("POST", `/widgets/${c.widgetId}/channel/reveal`)).generated?.[f.name] ?? "");
      generated.push(shown);
      return shown;
    } else if (f.kind === "readonly") {
      return value ? readout(label, String(value), hint, false) : null;
    } else if (f.kind === "boolean") {
      input = h("input", { name: `settings.${f.name}`, type: "checkbox", checked: value === true });
      input.dataset.label = label;
      inputs.set(f, input);
      return check(input, label, hint);
    } else if (f.kind === "choice") {
      input = h("select", { name: `settings.${f.name}` }, (f.options ?? []).map((o) => h("option", { value: o, selected: o === value, text: choiceText(f, o) })));
    } else {
      input = h("input", { ...NOT_SIGN_IN, name: `settings.${f.name}`, type: f.kind === "number" ? "number" : f.kind === "url" ? "url" : "text", min: f.kind === "number" ? 0 : undefined, value: value ?? "", required: f.required });
    }
    inputs.set(f, input);
    // An address moved to another origin: the saved secrets sent there are cleared on saving unless typed again (said here first).
    const moved = f.kind === "url" && write ? h("p", { class: "small warn", style: "margin:0", "aria-live": "polite", hidden: true }) : null;
    if (moved) {
      // As the server reads them: the address saved (its default when saved empty) and the saved secrets sent there,
      // taken again from each save's answer (markSaved), so a later save is judged against what it replaces.
      let saved = "";
      let cleared = [];
      const fromSaved = (conn) => {
        saved = originOf(String(conn?.settings?.[f.name] ?? f.default ?? ""));
        cleared = adapter.fields.filter((x) => x.kind === "secret" && conn?.secrets?.[x.name] && (x.sentTo ? x.sentTo.includes(f.name) : true));
      };
      fromSaved(c);
      const movedNow = () => originOf(input.value.trim() || String(f.default ?? "")) !== saved;
      const say = () => {
        moved.hidden = !cleared.length || !movedNow();
        moved.textContent = moved.hidden ? "" : tx("With this address, these saved secrets are cleared unless you enter them again now: {0}.", cleared.map((x) => fieldText(x, adapter.id)[0]).join(", "));
      };
      // Read by the window: a secret cleared on saving is not counted as there.
      clearing.push(() => (movedNow() ? cleared.map((x) => x.name) : []));
      resaved.push((conn) => {
        fromSaved(conn);
        say();
      });
      input.addEventListener("input", say);
    }
    // Required by the adapter, or by these settings (the server lists what is missing).
    // One flat list: a list inside it would be printed as text (a link as its address).
    const needed = f.required || c?.missing?.includes(f.name);
    // A required secret not saved yet is asked for by the browser on saving, on the field, as every required box; a saved
    // one's empty box keeps it.
    if (f.kind === "secret" && f.required && !f.onlyWith) input.required = !c?.secrets?.[f.name];
    const shown = settingField(label, input, savedMark ? [savedMark, ...[hint].flat()] : hint, needed, needed ? label : optionalText(f, label));
    if (f.onlyWith) only.push([shown, f.onlyWith]);
    // Needed by another setting's value: named as required or optional as that setting stands (see needs), in the
    // name of the label (form.js field()).
    if (f.neededWith && shown.fmParts?.name) depends.push([f, input, shown.fmParts.name, label]);
    return [shown, moved];
  };
  // A field used only with one choice of another (a header for one way of checking calls) shows only with it.
  const only = [];
  const showOnly = () => {
    for (const [el, w] of only) {
      const choice = [...inputs].find(([x]) => x.name === w.field)?.[1];
      if (choice) el.hidden = choice.value !== w.value;
    }
  };
  // Settings rarely changed (a gateway's address, an API version) are folded away.
  const advanced = adapter.fields.filter((f) => f.advanced).flatMap(row).filter(Boolean);
  const folded = advancedFold(...advanced);
  const rows = [...adapter.fields.filter((f) => !f.advanced).flatMap(row), advanced.length ? folded : null];
  showOnly();
  for (const w of new Set(only.map(([, x]) => x.field))) [...inputs].find(([x]) => x.name === w)?.[1].addEventListener("change", showOnly);
  /** Shows which secrets are saved now: after a save their boxes are emptied, and say so. */
  const markSaved = (conn) => {
    for (const g of generated) g.hideValue();
    for (const [name, [input, mark]] of savedMarks) {
      const saved = !!conn?.secrets?.[name];
      mark.hidden = !saved;
      // Saved: its empty box keeps it, so it is no longer asked for.
      if (saved) input.required = false;
      input.setAttribute("placeholder", saved ? "••••••••" : "");
    }
    for (const f of resaved) f(conn);
  };
  /** The saved secrets that saving the form as it stands would clear (an address moved to another origin). */
  const clearedNow = () => clearing.flatMap((f) => f());
  /** Names each field needed only with another setting's value as required or optional, by `needed` (its names now). */
  const needs = (needed) => {
    for (const [f, input, name, label] of depends) {
      const now = needed.includes(f.name);
      name.textContent = now ? label : optionalText(f, label);
      if (now) input.setAttribute("aria-required", "true");
      else input.removeAttribute("aria-required");
    }
  };
  return { rows, inputs, markSaved, clearedNow, needs };
}

/**
 * The connection: fields from the adapter, the address to paste at the provider, how answers read, and the state.
 * `at`: "readiness" opens it at its readiness check (below the settings); "missing" at the first field still to fill
 * in before switching on.
 */
function connectionForm(w, c, assistants, adapters, at = null) {
  const write = allowed("config:write");
  const adapter = adapters.find((a) => a.id === c?.provider) ?? adapters[0];
  const { rows, inputs, markSaved, clearedNow, needs } = settingRows(adapter, c, write);
  const assistant = h("select", { name: "assistant" }, assistants.map((a) => h("option", { value: a.id, selected: a.id === w.assistantId, text: a.name })));
  const privacy = h("input", { name: "privacyUrl", type: "url", value: w.theme?.privacyUrl ?? "", placeholder: tx("e.g. {0}", "https://www.example.com/privacy") });
  const ack = h("input", { name: "privacyAck", type: "checkbox", checked: w.theme?.privacyAck?.enabled === true });
  const sources = h("input", { name: "sources", type: "checkbox", checked: w.features?.sources !== false });
  const leave = h("input", { name: "contactForm", type: "checkbox", checked: w.features?.contactForm === true });
  const files = h("input", { name: "attachmentsToPerson", type: "checkbox", checked: w.features?.attachmentsToPerson === true });
  const budget = h("input", { name: "budget", type: "number", min: 1, max: MAX_TOKEN_BUDGET, value: w.dailyTokenBudget ?? "", placeholder: tx("installation default"), "data-placeholder": "default" });
  const out = h("div", { "aria-live": "polite" });
  const msg = h("div");
  // Something the list shows changed (a save, a refused switch-on, a test's result): the list is drawn again on closing.
  let changed = false;
  // Marks the form as saved (a switch-on saves it first and the form stays open when the provider refuses).
  let clean = () => {};
  // Only for the test message: never an unsaved setting.
  // Needed to send the test (aria-required: it sits in the channel's form, whose saving it must not hold up).
  const testTo = h("input", { ...NOT_SIGN_IN, name: "testTo", maxlength: 64, placeholder: adapter.id === "whatsapp" ? tx("e.g. {0}", phoneExample(true)) : "", "data-unsaved": "ignore", "aria-required": "true" });
  /** What the connection fields hold now: the settings, and the secrets typed (an empty one keeps the saved value). */
  const values = () => {
    const settings = {};
    const secrets = {};
    for (const [f, input] of inputs) {
      if (f.kind === "secret") {
        if (input.value.trim()) secrets[f.name] = input.value.trim();
      } else if (f.kind === "boolean") settings[f.name] = input.checked;
      else if (f.kind === "number") settings[f.name] = input.value === "" ? null : Number(input.value);
      else settings[f.name] = input.value.trim() === "" ? null : input.value.trim();
    }
    return { settings, secrets };
  };
  // The settings as last saved, to tell values typed since (a check or test tries what the form shows, saved or not).
  const settingsNow = () => JSON.stringify(values().settings);
  let savedSettings = settingsNow();
  let savedSecrets = c?.secrets ?? {};
  // Secrets the server could not read: each is to be entered again, saved or not.
  let unreadable = !!c?.secretsUnreadable;
  // The widget's revision this form started from: a save over a newer one is asked about first (see savedMeanwhile).
  const base = { revision: w.revision };
  /** Saves the form; null when someone else saved the widget meanwhile and the person chose not to save over it. */
  const save = async () => {
    const { settings, secrets } = values();
    const theme = { ...w.theme, privacyUrl: privacy.value.trim() || null, privacyAck: { ...(w.theme?.privacyAck ?? {}), enabled: ack.checked } };
    const features = { ...w.features, sources: sources.checked, contactForm: leave.checked, attachmentsToPerson: files.checked };
    const next = await savedMeanwhile("PATCH", `/widgets/${w.id}`, { assistantId: assistant.value, dailyTokenBudget: budget.value ? Number(budget.value) : null, theme, features }, base, { ask: tx("Someone else saved this channel meanwhile. Replace their version with yours? To see their changes, close this window and open the channel again."), notSaved: tx("Not saved. To see their changes, close this window and open the channel again.") }, msg);
    if (!next) return null;
    w = next;
    changed = true;
    const saved = await api("PUT", `/widgets/${w.id}/channel`, { provider: adapter.id, settings, secrets });
    // Saved secrets are not typed again: their boxes say they are saved.
    for (const [f, input] of inputs) if (f.kind === "secret") input.value = "";
    markSaved(saved);
    savedSecrets = saved.secrets ?? {};
    unreadable = !!saved.secretsUnreadable;
    savedSettings = settingsNow();
    clean();
    return saved;
  };
  // What the provider is asked with is what the form shows: saved first.
  const saveFirst = async () => {
    msg.replaceChildren();
    try {
      return await save();
    } catch (err) {
      msg.replaceChildren(errorNotice(err, form));
      return false;
    }
  };
  const fieldOf = (n) => adapter.fields.find((f) => f.name === n);
  // What the server makes itself (a verify token) is never to type: it is not named, and it is made again on saving.
  const typed = (missing) => missing.filter((n) => fieldOf(n)?.kind !== "generated");
  /** What is still to fill in before switching on, by the fields' labels. */
  const missingText = (missing) => tx("To fill in before switching on: {0}", missing.map((n) => fieldText(fieldOf(n) ?? { name: n, label: n }, adapter.id)[0]).join(", "));
  const missingLine = h("p", { class: "small bad", id: `missing-${w.id}`, style: "margin:0", hidden: !typed(c?.missing ?? []).length, text: typed(c?.missing ?? []).length ? missingText(typed(c.missing)) : "" });
  /** Switching on: saved first; with fields still to fill in, the line says which and the first of them gets the focus. */
  // The state: as saved, then, while off, as typed (see follow); one badge and one line of fields to fill in, never the
  // ones of before a save. Not a live region: a screen reader reads it with the box, not at each key.
  const badge = h("span", {}, stateBadge(c));
  const filled = (n) => {
    const entry = [...inputs].find(([f]) => f.name === n);
    if (!entry) return false;
    const [f, input] = entry;
    // A saved secret's empty box keeps it, unless the server cannot read it or saving clears it (an address moved).
    if (f.kind === "secret" && !input.value.trim()) return !!savedSecrets[n] && !unreadable && !clearedNow().includes(n);
    return input.type === "checkbox" ? input.checked : input.value.trim() !== "";
  };
  /** A setting as the form holds it now, its default when empty (as the server reads it). */
  const settingNow = (name) => {
    const entry = [...inputs].find(([f]) => f.name === name);
    const v = entry ? (entry[1].type === "checkbox" ? String(entry[1].checked) : entry[1].value.trim()) : "";
    return v || String(fieldOf(name)?.default ?? "").trim();
  };
  // Every field required now, as the server counts them (requiredFor in the server's channels/adapter.ts): those the
  // provider always needs, and those a setting needs as the form holds it (an app secret with the signature check, a
  // template's language with a template). What the server makes itself is never to type.
  const requiredNow = () =>
    adapter.fields
      .filter((f) => f.kind !== "generated" && f.kind !== "readonly")
      .filter((f) => f.required || (f.neededWith && (f.neededWith.value === undefined ? settingNow(f.neededWith.field) !== "" : settingNow(f.neededWith.field) === f.neededWith.value)))
      .map((f) => f.name);
  // The fields showMissing marked: unmarked as soon as they are no longer missing (see follow).
  const marked = new Set();
  /** Each field still to fill in marked where it is, as a server's error about a field is, and the first one shown. */
  const showMissing = (all) => {
    const missing = typed(all);
    missingLine.hidden = !missing.length;
    missingLine.textContent = missing.length ? missingText(missing) : "";
    if (!missing.length) return;
    for (const [f, input] of inputs)
      if (missing.includes(f.name)) {
        markField(input, tx("Required to switch the channel on."));
        marked.add(f.name);
      }
    const first = [...inputs].find(([f]) => missing.includes(f.name))?.[1];
    if (first) {
      const fold = first.closest("details");
      if (fold) fold.open = true;
      first.focus();
      first.scrollIntoView({ block: "center" });
    }
  };
  const beforeOn = async () => {
    out.replaceChildren();
    const saved = await saveFirst();
    if (!saved) return false;
    badge.replaceChildren(stateBadge(saved));
    switchOn?.classList.toggle("primary", !saved.missing.length);
    showMissing(saved.missing);
    return !saved.missing.length;
  };
  // The State box's buttons wrap their words within it on a phone with larger text, instead of passing its edge.
  const fits = "white-space:normal;max-width:100%;text-align:start";
  const action = (label, path, ok, body) =>
    h("button", {
      class: "btn",
      type: "button",
      style: fits,
      text: label,
      onclick: safely(async () => {
        // What the form shows is tried as it is, and saved only with Save: a wrong token typed here never replaces a working one.
        out.replaceChildren(h("span", { class: "muted", text: tx("Working…") }));
        msg.replaceChildren();
        try {
          const typed = values();
          const r = await api("POST", `/widgets/${w.id}/channel/${path}`, { ...typed, ...body?.() });
          changed = true;
          // Values typed and not saved were what was tried: the saved connection is as it was.
          const unsaved = Object.keys(typed.secrets).length > 0 || JSON.stringify(typed.settings) !== savedSettings;
          out.replaceChildren(actionText(r, ok, adapter), ...(unsaved ? [h("p", { class: "small muted", style: "margin:4px 0 0", text: tx("Tried with the values typed here; the saved connection is unchanged until you save.") })] : []));
        } catch (err) {
          out.replaceChildren();
          msg.replaceChildren(errorNotice(err, form));
        }
      }),
    });
  // A refused switch-on: said in the form's status line; the list shows it once the form closes.
  const refused = (r) => {
    changed = true;
    out.replaceChildren(actionText(r, "", adapter));
  };
  const reopen = async () => {
    changed = false;
    dlg.close();
    await route();
    const [now, conn, assistantsNow] = await Promise.all([api("GET", `/widgets/${w.id}`), api("GET", `/widgets/${w.id}/channel`), api("GET", "/assistants")]);
    connectionForm(now, conn, assistantsNow, adapters);
  };
  // A message to a real person, the other check: a button beside the connection test that shows its recipient
  // (closed until asked, as Stripe's «Send test webhook» is a button), not a second fold beside «Advanced settings».
  const testRow = write
    ? h(
        "div",
        { class: "row", style: "align-items:end", id: `chan-test-${w.id}`, hidden: true },
        field(tx("Recipient"), testTo, tx("A phone number in international format (WhatsApp), or a chat id (Telegram). WhatsApp delivers it only if the person wrote in the last 24 hours.")),
        action(tx("Send"), "test", tx("Sent"), () => ({ to: testTo.value.trim() || "-" })),
      )
    : null;
  const testOpen = write
    ? h("button", {
        class: "btn",
        type: "button",
        style: fits,
        text: tx("Send a test message"),
        "aria-expanded": "false",
        "aria-controls": testRow.id,
        onclick: () => {
          const show = testRow.hidden;
          testRow.hidden = !show;
          testOpen.setAttribute("aria-expanded", String(show));
          if (show) testTo.focus();
        },
      })
    : null;
  const switchOn = c && write ? switchButton(w, c, adapter, { done: reopen, beforeOn, report: refused }) : null;
  // The line of what is missing is read with the button it explains (not a live region: it changes as one types).
  if (switchOn && !c.enabled) switchOn.setAttribute("aria-describedby", missingLine.id);
  const state = c
    ? h(
        "fieldset",
        { class: "box" },
        h("legend", { text: tx("State") }),
        h("div", { class: "row" }, badge, switchOn),
        missingLine,
        // The box's gap between its lines, not the status line's own margin (it has one in a table's cell).
        h("div", { class: "small status-line", style: "margin-top:0" }, firstMessage(c), lastErrorLine(c, adapter)),
        write
          ? h(
              "div",
              { class: "row" },
              action(tx("Test connection"), "check", tx("Reachable")),
              testOpen,
            )
          : null,
        testRow,
        out,
      )
    : null;
  const form = h(
    "form",
    {
      // One column as wide as the dialog: a long word in a hint (an address, a header's name) wraps instead of
      // widening every field past its box on a phone (form{display:grid} takes its widest word otherwise).
      style: "grid-template-columns:minmax(0,1fr)",
      onsubmit: (ev) =>
        busySubmit(ev, async () => {
          msg.replaceChildren();
          try {
            const saved = await save();
            if (!saved) return;
            // On, and the provider refused the new settings: said here, the dialog stays open.
            if (saved.register && !saved.register.ok) return msg.replaceChildren(h("div", { class: "bad", role: "alert" }, tx("Saved, but the provider did not accept the new settings: its messages may not arrive."), " ", actionWhy(saved.register, adapter), technicalDetails(saved.register.detail)));
            changed = false;
            dlg.close();
            route();
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    state,
    h(
      "fieldset",
      { class: "box" },
      h("legend", { text: tx("Connection") }),
      h("p", { class: "small muted", style: "margin:0" }, tx("Format: {0}.", adapterTitle(adapter)), " ", h("a", { href: adapter.docsUrl, target: "_blank", rel: "noopener", text: tx("Provider documentation") })),
      readout(tx("Address to paste at the provider"), c?.webhookUrl ?? "", adapter.capabilities.register ? tx("Set at the provider when you switch the channel on.") : tx("The provider sends the messages here. It must be this server's public https address."), write),
      rows,
    ),
    h(
      "fieldset",
      { class: "box" },
      h("legend", { text: tx("Answers") }),
      field(tx("Assistant"), assistant),
      field(tx("Privacy notice (optional)"), privacy, tx("Linked under the AI notice that opens every conversation.")),
      check(ack, tx("Ask to confirm the privacy notice before the first question"), tx("As on the website: questions wait until the person picks the confirmation.")),
      check(sources, tx("Show sources")),
      check(leave, tx("Let people leave their request to the team"), tx("Outside operator hours, or when nobody joined in time: the team replies in this chat.")),
      check(files, tx("Photos and documents to the person handling the chat"), tx("While someone of the team handles the conversation, what the person sends reaches them in the Inbox, as files sent from the website.")),
      // Empty: the limit in Settings, as for a widget of a website.
      narrow(
        tellAnswers(
          field(tx("Daily token budget (optional)"), budget, tx("Past it, answers are passages of the sources, as on the website.")),
          budget,
          readSharedLimit(),
          tx("Past it, answers are passages of the sources, as on the website."),
        ),
      ),
    ),
    // The readiness check before Save, which stays at the dialog's foot as in every dialog; its items link to the
    // other pages where they are fixed, not to Messaging, where this dialog is.
    h("h3", { class: "rd-heading", text: tx("Readiness check") }),
    readinessBox(w.id, { here: "channels" }),
    // What Save or a test answers goes in the dialog's foot (formActions), in sight wherever the dialog is scrolled.
    write ? formActions(h("button", { class: "btn primary", type: "submit", text: tx("Save") }), { msg }) : msg,
  );
  if (write) clean = guardUnsaved(form);
  else readOnly(form);
  // A field needed by another setting is named required or optional as that setting stands. Off, also: «Switch on»
  // turns primary as the required fields are typed (it saves first), quiet again if one is emptied; the line above names
  // what is still missing now, and goes when nothing is; a field marked as missing loses its mark once it is no longer.
  // Secrets the server cannot read count as missing until entered again. Once at opening too: what the server makes
  // itself (a simulator's secret it could not read) is never to type, so a channel lacking only that is ready.
  if (write) {
    const off = switchOn && !c.enabled;
    const follow = () => {
      const required = requiredNow();
      needs(required);
      if (!off) return;
      const missing = required.filter((n) => !filled(n));
      switchOn.classList.toggle("primary", !missing.length);
      // The badge says what the line and the button say: «Switched off» once nothing is missing, back to «Off: fields to fill in»
      // when a required field is emptied; secrets the server cannot read, while one of them is still to enter. The list
      // outside keeps the saved state.
      const now = stateBadge({ ...c, secretsUnreadable: unreadable && missing.some((n) => fieldOf(n)?.kind === "secret"), missing });
      if (badge.textContent !== now.textContent) badge.replaceChildren(now);
      missingLine.hidden = !missing.length;
      // Empty when nothing is missing: the button still points at it (aria-describedby).
      missingLine.textContent = missing.length ? missingText(missing) : "";
      for (const n of [...marked])
        if (!missing.includes(n)) {
          const input = [...inputs].find(([f]) => f.name === n)?.[1];
          if (input) unmarkField(input);
          marked.delete(n);
        }
    };
    form.addEventListener("input", follow);
    form.addEventListener("change", follow);
    follow();
  }
  const dlg = modal(write ? tx("Edit {0}", w.name) : w.name, form, { wide: true });
  // Opened by a row's «Switch on» with fields to fill in: the first of them, marked, as the window's own button shows it.
  if (at === "missing" && write) showMissing(c?.missing ?? []);
  if (at === "readiness") {
    // At its start, the heading with the focus. Its items load after the form opens: until then the box keeps the
    // dialog's height, so the heading reaches the top at once and stays there when they are listed. What loaded
    // shorter (an error, a short list) keeps that height, as room below, rather than moving the heading down.
    const heading = form.querySelector(".rd-heading");
    const box = form.querySelector(".rd-box");
    const reserved = dlg.querySelector(".dlg-body").clientHeight;
    box.style.minHeight = `${reserved}px`;
    box.loaded.then(() => {
      const loaded = document.createRange();
      loaded.selectNodeContents(box);
      if (loaded.getBoundingClientRect().height >= reserved) box.style.removeProperty("min-height");
    });
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: "start" });
  }
  dlg.addEventListener("close", () => changed && route());
}

/**
 * A text as a messaging app shows it, by the simulator's markup setting: *bold*, _italic_, ~struck~ and `code` (stars), or
 * the small HTML subset (html). Built as elements and text, never parsed into the page.
 */
function rendered(text, markup) {
  if (markup === "html") {
    const allowed = { B: "strong", STRONG: "strong", I: "em", EM: "em", U: "u", S: "s", CODE: "code", PRE: "pre", A: "a" };
    const walk = (node) =>
      [...node.childNodes].map((n) => {
        if (n.nodeType === Node.TEXT_NODE) return n.textContent;
        const tag = allowed[n.nodeName];
        if (!tag) return n.textContent;
        const href = tag === "a" && /^https?:\/\//i.test(n.getAttribute("href") ?? "") ? n.getAttribute("href") : undefined;
        return h(tag, href ? { href, target: "_blank", rel: "noopener" } : {}, walk(n));
      });
    return walk(new DOMParser().parseFromString(`<body>${text}</body>`, "text/html").body);
  }
  if (markup !== "stars") return [text];
  const out = [];
  const re = /\*([^*\n]+)\*|_([^_\n]+)_|~([^~\n]+)~|`([^`\n]+)`/g;
  let at = 0;
  for (const m of text.matchAll(re)) {
    out.push(text.slice(at, m.index));
    out.push(m[1] ? h("strong", { text: m[1] }) : m[2] ? h("em", { text: m[2] }) : m[3] ? h("s", { text: m[3] }) : h("code", { text: m[4] }));
    at = m.index + m[0].length;
  }
  out.push(text.slice(at));
  return out;
}

/** The simulator: write as a person would, and read what the assistant sent back, with its options as buttons. */
function tryIt(w, c) {
  const markup = c?.settings?.markup ?? "stars";
  const from = h("input", { name: "from", value: "+390000000001", maxlength: 64 });
  const text = h("input", { name: "text", maxlength: 500, placeholder: tx("Write a question…") });
  const log = h("div", { class: "sim-log", "aria-live": "polite" });
  const mine = [];
  let polling = 0;
  // Reads the answers for a while after each message, in the background: the next message can be written meanwhile.
  const poll = async () => {
    const run = ++polling;
    for (let i = 0; i < 24 && run === polling && log.isConnected; i++) {
      await new Promise((r) => setTimeout(r, 750));
      if (run === polling && log.isConnected) await refresh().catch(() => {});
    }
  };
  const send = async (body) => {
    mine.push({ at: Date.now(), text: body.kind === "choice" ? body.label : body.text });
    await api("POST", `/widgets/${w.id}/channel/simulate`, { from: from.value.trim(), text: body.kind === "choice" ? body.id : body.text, kind: body.kind });
    await refresh();
    void poll();
  };
  const refresh = async () => {
    const found = await api("GET", `/channels/threads?address=${encodeURIComponent(from.value.trim())}`).catch(() => ({ items: [] }));
    const thread = found.items.find((t) => t.widgetId === w.id);
    const sent = thread?.conversationId ? (await api("GET", `/conversations/${thread.conversationId}/channel?limit=200`)).items : [];
    const bubbles = [
      ...mine.map((m) => ({ at: m.at, out: false, text: m.text })),
      ...sent.map((o) => ({ at: Date.parse(o.createdAt), out: true, text: o.text, choices: o.choices ?? [], state: o.state })),
    ].sort((a, b) => a.at - b.at);
    const last = bubbles.findLast((b) => b.out);
    log.replaceChildren(
      ...(bubbles.length
        ? bubbles.map((b) =>
            h(
              "div",
              { class: `sim-msg ${b.out ? "sim-out" : "sim-in"}` },
              h("div", { dir: "auto", style: "white-space:pre-wrap" }, b.out ? rendered(b.text, markup) : b.text),
              b.out && b.state !== "sent" ? h("div", { class: "small muted", text: OUT_STATES()[b.state] ?? b.state }) : null,
              b.out && b.choices?.length && b === last
                ? h("div", { class: "row sim-choices" }, b.choices.map((c) => h("button", { class: "btn", type: "button", text: c.label, onclick: safely(() => send({ kind: "choice", id: c.id, label: c.label })) })))
                : null,
            ),
          )
        : [h("p", { class: "muted small", text: tx("Nothing sent yet.") })]),
    );
    log.scrollTop = log.scrollHeight;
  };
  const form = h(
    "form",
    {
      onsubmit: (ev) =>
        busySubmit(ev, async () => {
          const words = text.value.trim();
          if (!words) return;
          text.value = "";
          await send({ text: words });
        }),
    },
    h("p", { class: "small muted", text: tx("The simulator needs no outside account: what you write here arrives as from a phone, and the assistant's texts show as the person would read them.") }),
    field(tx("Sender's number"), from),
    log,
    h("div", { class: "row", style: "align-items:end" }, field(tx("Message"), text), h("button", { class: "btn primary", type: "submit", text: tx("Send") }), h("button", { class: "btn", type: "button", text: tx("Refresh"), onclick: safely(refresh) })),
  );
  modal(tx("Try {0}", w.name), form, { wide: true });
  void refresh();
}

/** Find a person by their number or chat id: for a question about their data, or to erase it. */
function findPerson() {
  // Its label says what it takes: no placeholder to say it again.
  const input = h("input", { name: "address", type: "search", minlength: 3, maxlength: 64 });
  const out = h("div", { "aria-live": "polite" });
  const search = async () => {
    const r = await api("GET", `/channels/threads?address=${encodeURIComponent(input.value.trim())}`);
    out.replaceChildren(
      r.items.length
        ? h(
            "table",
            { class: "stacked" },
            headRow(tx("Person"), tx("Last message"), ""),
            h(
              "tbody",
              {},
              r.items.map((t) =>
                h(
                  "tr",
                  {},
                  h("td", { "data-label": tx("Person") }, h("div", { text: [channelName(t.provider), addressText(t.provider, t.address), t.displayName].filter(Boolean).join(" · ") }), h("div", { class: "small muted mono", text: t.subjectId }), t.optedOutAt ? h("span", { class: "badge", text: tx("asked for no more messages") }) : null),
                  h("td", { class: "small", "data-label": tx("Last message"), text: fmtDate(t.lastInAt) }),
                  h(
                    "td",
                    {},
                    allowed("conversations:delete")
                      ? h("button", {
                          class: "btn danger",
                          type: "button",
                          text: tx("Erase this person's data"),
                          onclick: safely(async () => {
                            if (!(await confirmAction(ask(tx("Erase every conversation of {0} and their number? This cannot be undone."), t.displayName || addressText(t.provider, t.address) || t.subjectId), tx("Erase")))) return;
                            await api("DELETE", `/subjects/${encodeURIComponent(t.subjectId)}`);
                            await search();
                          }),
                        })
                      : null,
                  ),
                ),
              ),
            ),
          )
        : h("p", { class: "muted small", text: tx("Nobody found.") }),
    );
  };
  return h(
    "form",
    { class: "card", onsubmit: (ev) => busySubmit(ev, search) },
    h("h2", { text: tx("Find a person") }),
    h("div", { class: "row", style: "align-items:end" }, field(tx("Number or chat id"), input), h("button", { class: "btn", type: "submit", text: tx("Find") })),
    out,
  );
}
