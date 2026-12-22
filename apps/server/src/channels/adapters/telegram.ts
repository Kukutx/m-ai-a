/**
 * Telegram through the Bot API, by webhook only (never long polling on a shared server): the secret-token check in
 * constant time, setWebhook with `allowed_updates` and one connection at a time (updates of a chat arrive in order),
 * link previews off, 400/401/403 as permanent failures and 429 waiting for `retry_after`.
 *
 * Formats (Telegram's documentation, https://core.telegram.org/bots/api):
 * - Update, Message, CallbackQuery: #update, #message, #callbackquery
 * - the webhook and its secret token (X-Telegram-Bot-Api-Secret-Token): #setwebhook
 * - sendMessage with parse_mode HTML and an inline keyboard: #sendmessage, #html-style, #inlinekeyboardmarkup
 * - answering a button in the webhook's own answer: #making-requests-when-getting-updates
 * - limits: https://core.telegram.org/bots/faq#my-bot-is-hitting-limits-how-do-i-avoid-this [U: ~30/s per bot, ~1/s per chat]
 * - taking the buttons off a message: #editmessagereplymarkup
 * - a file the person sent (getFile, then /file/bot<token>/<file_path>, up to 20 MB): #getfile, #photosize, #document
 */
import type { ChannelAdapter, InboundKind, InboundMessage, SendResult } from "../adapter.js";
import { retryableStatus } from "../adapter.js";
import { callProvider, downloadFromProvider, networkFailure, providerText, sameSecret, str } from "./http.js";

export const TELEGRAM_SECRET_HEADER = "x-telegram-bot-api-secret-token";
/** sendMessage takes at most 4096 characters of text (after entities are parsed). */
export const TELEGRAM_TEXT_MAX = 4096;
/** callback_data holds 1–64 bytes: an opaque id fits, a visitor's words may not (and never travel there). */
const CALLBACK_DATA_MAX = 64;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});

const UNREAD: [string, InboundKind][] = [
  ["photo", "image"],
  ["sticker", "sticker"],
  ["animation", "video"],
  ["video", "video"],
  ["video_note", "video"],
  ["voice", "audio"],
  ["audio", "audio"],
  ["document", "file"],
  ["location", "location"],
  ["venue", "location"],
  ["contact", "contact"],
];

function apiUrl(settings: Record<string, string | number | boolean | null>, token: string, method: string): string {
  const base = str(settings.apiBaseUrl, "https://api.telegram.org").replace(/\/+$/, "");
  return `${base}/bot${token}/${method}`;
}

/** The chat a thread's address sends to: a private chat's id, or the group's part of `group:user`. */
const chatOf = (address: string) => address.split(":")[0]!;

export const telegram: ChannelAdapter = {
  id: "telegram",
  title: "Telegram (Bot API)",
  docsUrl: "https://core.telegram.org/bots/api",
  fields: [
    { name: "botToken", kind: "secret", label: "Bot token", required: true, default: null, help: "From @BotFather (/newbot). Paste it here only, never in chat or mail.", helpUrl: "https://core.telegram.org/bots/features#botfather" },
    { name: "webhookSecret", kind: "generated", label: "Webhook secret", required: true, default: null, shown: false, renewWith: ["botToken"], help: "Sent by Telegram with every call; set by Register." },
    { name: "apiBaseUrl", advanced: true, kind: "url", label: "Bot API address", required: true, default: "https://api.telegram.org", hosts: ["api.telegram.org"], help: "Telegram's, or your own Bot API server." },
    { name: "groups", kind: "boolean", label: "Answer in groups", required: false, default: false, help: "Off: private chats only. On: in groups the bot answers only when mentioned or replied to (keep its privacy mode on)." },
    { name: "typing", kind: "boolean", label: "Show \"typing…\"", required: false, default: true, help: "While an answer is written the person sees \"typing…\" (sendChatAction)." },
    { name: "botUsername", kind: "readonly", label: "Bot user name", required: false, default: null, help: "Read from Telegram when the channel is switched on." },
    { name: "botId", kind: "readonly", label: "Bot id", required: false, default: null, help: "Read from Telegram when the channel is switched on." },
  ],
  capabilities: (conn) => ({
    maxText: TELEGRAM_TEXT_MAX,
    markup: "html",
    replyWindowHours: null,
    buttons: 6,
    // The apps cut a longer label: options with one go as numbered lines.
    buttonLabelMax: 64,
    perSecond: 25,
    perChatPerSecond: 1,
    register: true,
    simulate: false,
    typing: conn.settings.typing !== false,
    reopen: false,
    media: true,
  }),
  // The test record: automated tests only so far (a test bot comes next); "real_account" once tried on one.
  evidence: [
    { capability: "verify", kind: "unit_test", note: "secret_token of setWebhook, compared in constant time; a wrong, partial or missing one is refused" },
    { capability: "receive", kind: "unit_test", note: "the bot's id and update_id as the message id (a repeat is dropped); text, /start, voice note, button; groups off by default" },
    { capability: "send", kind: "unit_test", note: "sendMessage with HTML and link previews off, against a local stand-in of the Bot API" },
    { capability: "markup", kind: "unit_test", note: "the Bot API's HTML subset; everything else escaped; a text Telegram cannot parse goes again as plain text" },
    { capability: "split", kind: "unit_test", note: "at 4,096 characters between paragraphs, every piece's HTML whole" },
    { capability: "choices", kind: "unit_test", note: "inline keyboard with opaque callback_data; the press answered in the webhook's own answer" },
    { capability: "retry", kind: "unit_test", note: "a 429 waits its retry_after" },
    { capability: "opt_out", kind: "unit_test", note: "a 403 (the bot blocked) stops sending to that person" },
    { capability: "reply_window", kind: "unit_test", note: "Telegram has no reply window" },
    { capability: "register", kind: "unit_test", note: "getMe, then setWebhook with a secret_token and only message and callback_query updates; deleteWebhook when the channel is deleted" },
    { capability: "check", kind: "unit_test", note: "getMe with the saved token" },
    { capability: "typing", kind: "unit_test", note: "sendChatAction typing while the answer is written" },
    { capability: "media", kind: "unit_test", note: "a photo (its largest size) or a document: getFile, then the file from the Bot API's file address" },
    { capability: "reopen", kind: "blocked", note: "nothing to reopen: Telegram has no reply window" },
  ],
  verify: (req, conn) => sameSecret(req.headers.get(TELEGRAM_SECRET_HEADER), conn.secrets.webhookSecret),
  parse: (req, conn) => {
    let update: Obj;
    try {
      update = obj(JSON.parse(new TextDecoder().decode(req.body)));
    } catch {
      return { messages: [] };
    }
    const updateId = Number(update.update_id);
    if (!Number.isSafeInteger(updateId)) return { messages: [] };
    // Repeats of a call carry the same update_id: with the bot's id (the token's first part) it is the message's id for
    // the core. Each bot counts its update_ids on its own: another bot on this channel starts its own sequence.
    const bot = str(conn.secrets.botToken).split(":")[0] || str(conn.settings.botId);
    const id = bot ? `${bot}:${updateId}` : String(updateId);
    const groups = conn.settings.groups === true;
    const username = str(conn.settings.botUsername).toLowerCase();
    const botId = str(conn.settings.botId);

    const cb = obj(update.callback_query);
    if (update.callback_query) {
      const from = obj(cb.from);
      const chat = obj(obj(cb.message).chat);
      const data = str(cb.data);
      const answer = { body: JSON.stringify({ method: "answerCallbackQuery", callback_query_id: str(cb.id) }), contentType: "application/json" };
      if (from.is_bot === true || !data || data.length > CALLBACK_DATA_MAX) return { messages: [], response: answer };
      const isPrivate = str(chat.type) === "private";
      if (!isPrivate && !groups) return { messages: [], response: answer };
      const address = isPrivate ? str(chat.id) : `${str(chat.id)}:${str(from.id)}`;
      if (!str(chat.id)) return { messages: [], response: answer };
      return { messages: [{ id, address, name: personName(from), kind: "choice", text: data, sentAt: new Date(), locale: localeOf(from) }], response: answer };
    }

    // Edited messages, channel posts and member changes are not questions.
    const m = obj(update.message);
    if (!update.message) return { messages: [] };
    const from = obj(m.from);
    const chat = obj(m.chat);
    if (from.is_bot === true || !str(chat.id)) return { messages: [] };
    const type = str(chat.type);
    const isPrivate = type === "private";
    if (!isPrivate && !(groups && (type === "group" || type === "supergroup"))) return { messages: [] };
    let text = typeof m.text === "string" ? m.text : null;
    // A photo or a document may carry the person's words (its caption): they are answered.
    let caption = typeof m.caption === "string" ? m.caption : null;
    if (!isPrivate) {
      // In a group only a message to the bot is read: it names the bot (in its text or caption), or replies to one of its messages.
      const mentioned = !!username && (text ?? caption ?? "").toLowerCase().includes(`@${username}`);
      const replyToBot = !!botId && str(obj(obj(m.reply_to_message).from).id) === botId;
      if (!mentioned && !replyToBot) return { messages: [] };
      const mention = new RegExp(`@${username.replace(/[^a-z0-9_]/g, "")}\\b`, "gi");
      if (text && username) text = text.replace(mention, "").trim();
      if (caption && username) caption = caption.replace(mention, "").trim();
    }
    const address = isPrivate ? str(chat.id) : `${str(chat.id)}:${str(from.id)}`;
    const seconds = Number(m.date);
    const sentAt = Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000) : new Date();
    const base = { id, address, name: personName(from), sentAt, locale: localeOf(from) };
    let msg: InboundMessage;
    if (text !== null) {
      // /start (the chat's start button) and /help open the chat: the greeting answers them. Another command is read as words.
      const command = /^\/([a-z0-9_]+)(?:@[a-z0-9_]+)?(?:\s+([\s\S]*))?$/i.exec(text.trim());
      if (command && (command[1]!.toLowerCase() === "start" || command[1]!.toLowerCase() === "help")) msg = { ...base, kind: "start", text: null };
      else msg = { ...base, kind: "text", text: command ? (command[2] ?? command[1]!).trim() : text };
    } else {
      const kind = UNREAD.find(([k]) => m[k] !== undefined)?.[1] ?? "other";
      msg = { ...base, kind, text: caption?.trim() || null, ...mediaOf(m) };
    }
    return { messages: [msg] };
  },
  send: async (conn, msg, signal): Promise<SendResult> => {
    const token = conn.secrets.botToken;
    if (!token) return { ok: false, retry: false, error: "no bot token" };
    const keyboard = (msg.choices ?? []).filter((c) => Buffer.byteLength(c.id) <= CALLBACK_DATA_MAX).map((c) => [{ text: c.label.slice(0, 64), callback_data: c.id }]);
    const sendMessage = (text: string, html: boolean) =>
      callProvider(
        conn,
        apiUrl(conn.settings, token, "sendMessage"),
        {
          method: "POST",
          json: {
            chat_id: chatOf(msg.address),
            text,
            ...(html ? { parse_mode: "HTML" } : {}),
            // The text is the assistant's: an address in it must not make Telegram fetch a third party's page.
            link_preview_options: { is_disabled: true },
            ...(keyboard.length ? { reply_markup: { inline_keyboard: keyboard } } : {}),
          },
        },
        signal,
      );
    let res;
    try {
      res = await sendMessage(msg.text, true);
      // Markup Telegram cannot read ("can't parse entities"): the same words as plain text, rather than no answer.
      if (res.status === 400 && /can't parse entities/i.test(str(obj(res.json).description))) res = await sendMessage(htmlToPlain(msg.text), false);
    } catch (err) {
      return networkFailure(err, conn.allowPrivate);
    }
    const body = obj(res.json);
    if (res.status >= 200 && res.status < 300 && body.ok === true) return { ok: true, id: str(obj(body.result).message_id) || null };
    const code = Number(body.error_code ?? res.status);
    const error = `HTTP ${res.status}: ${providerText(body.description ?? "")}`;
    if (code === 429) {
      const after = Number(obj(body.parameters).retry_after);
      return { ok: false, retry: true, retryAfterMs: Number.isFinite(after) ? after * 1000 : undefined, error };
    }
    // Blocked by the person, or the bot was removed from the chat.
    if (code === 403) return { ok: false, retry: false, optedOut: true, error };
    if (retryableStatus(res.status) && code !== 400 && code !== 401 && code !== 404) return { ok: false, retry: true, error };
    return { ok: false, retry: false, error };
  },
  typing: async (conn, address, signal) => {
    const token = conn.secrets.botToken;
    if (!token) return;
    await callProvider(conn, apiUrl(conn.settings, token, "sendChatAction"), { method: "POST", json: { chat_id: chatOf(address), action: "typing" } }, signal);
  },
  pressesUntimed: true,
  // An inline keyboard stays on its message: once one of its options is pressed it comes off, so it cannot be pressed again.
  // A group's address is its chat and the person: «chat:person».
  shared: (address) => address.includes(":"),
  clearChoices: async (conn, address, messageId, signal) => {
    const token = conn.secrets.botToken;
    if (!token || !/^\d+$/.test(messageId)) return;
    await callProvider(conn, apiUrl(conn.settings, token, "editMessageReplyMarkup"), { method: "POST", json: { chat_id: chatOf(address), message_id: Number(messageId), reply_markup: { inline_keyboard: [] } } }, signal);
  },
  fetchMedia: async (conn, media, maxBytes, signal) => {
    const token = conn.secrets.botToken;
    if (!token) return null;
    const res = await callProvider(conn, apiUrl(conn.settings, token, "getFile"), { method: "POST", json: { file_id: media.ref } }, signal);
    const file = obj(obj(res.json).result);
    // A file the Bot API no longer has, or one over its 20 MB: "file is too big" or "wrong file_id".
    if (res.status !== 200 || obj(res.json).ok !== true || !str(file.file_path)) {
      if (res.status === 400) return null;
      throw new Error(`HTTP ${res.status}: ${providerText(obj(res.json).description ?? "")}`);
    }
    const size = Number(file.file_size);
    if (Number.isFinite(size) && size > maxBytes) throw new Error(`the file is larger than ${maxBytes} bytes`);
    const base = str(conn.settings.apiBaseUrl, "https://api.telegram.org").replace(/\/+$/, "");
    const path = str(file.file_path).split("/").map(encodeURIComponent).join("/");
    const got = await downloadFromProvider(conn, `${base}/file/bot${token}/${path}`, { maxBytes }, signal);
    return got ? { data: got.data, mime: media.mime ?? got.mime } : null;
  },
  register: async (conn, signal) => {
    const token = conn.secrets.botToken;
    if (!token) return { ok: false, code: "missing_fields", detail: "botToken" };
    if (!/^https:\/\//i.test(conn.webhookUrl)) return { ok: false, code: "not_https", detail: "Telegram calls https:// addresses only: set PUBLIC_BASE_URL to the server's public https address." };
    try {
      const me = await callProvider(conn, apiUrl(conn.settings, token, "getMe"), { method: "GET" }, signal);
      const bot = obj(obj(me.json).result);
      if (me.status !== 200 || obj(me.json).ok !== true) return { ok: false, code: "refused", detail: `HTTP ${me.status}: ${providerText(obj(me.json).description ?? "")}` };
      const res = await callProvider(
        conn,
        apiUrl(conn.settings, token, "setWebhook"),
        {
          method: "POST",
          json: {
            url: conn.webhookUrl,
            secret_token: conn.secrets.webhookSecret,
            allowed_updates: ["message", "callback_query"],
            drop_pending_updates: false,
            // One call at a time: a chat's messages arrive in the order they were written.
            max_connections: 1,
          },
        },
        signal,
      );
      if (res.status !== 200 || obj(res.json).ok !== true) return { ok: false, code: "refused", detail: `HTTP ${res.status}: ${providerText(obj(res.json).description ?? "")}` };
      return { ok: true, code: null, detail: str(bot.username) ? `@${str(bot.username)}` : null, settings: { botUsername: str(bot.username) || null, botId: str(bot.id) || null } };
    } catch (err) {
      const f = networkFailure(err, conn.allowPrivate);
      return { ok: false, code: "unreachable", detail: f.ok ? null : f.error };
    }
  },
  // The bot: the token's first part. A new token of the same bot (BotFather's /revoke) is the same account.
  account: (conn) => str(conn.secrets.botToken).split(":")[0] || null,
  unregister: async (conn, signal) => {
    const token = conn.secrets.botToken;
    if (!token) return { ok: false, code: "missing_fields", detail: "botToken" };
    try {
      // Only this channel's address: the same bot may have been set to another server since (or never to this one).
      const info = await callProvider(conn, apiUrl(conn.settings, token, "getWebhookInfo"), { method: "GET" }, signal);
      const url = str(obj(obj(info.json).result).url);
      if (info.status !== 200 || obj(info.json).ok !== true) return { ok: false, code: "refused", detail: `HTTP ${info.status}: ${providerText(obj(info.json).description ?? "")}` };
      if (url !== conn.webhookUrl) return { ok: true, code: null, detail: "the bot's address is not this channel's: left as it is" };
      // Pending updates go too: nobody reads them any more.
      const res = await callProvider(conn, apiUrl(conn.settings, token, "deleteWebhook"), { method: "POST", json: { drop_pending_updates: true } }, signal);
      if (res.status === 200 && obj(res.json).ok === true) return { ok: true, code: null, detail: null };
      return { ok: false, code: "refused", detail: `HTTP ${res.status}: ${providerText(obj(res.json).description ?? "")}` };
    } catch (err) {
      const f = networkFailure(err, conn.allowPrivate);
      return { ok: false, code: "unreachable", detail: f.ok ? null : f.error };
    }
  },
  check: async (conn, signal) => {
    const token = conn.secrets.botToken;
    if (!token) return { ok: false, code: "missing_fields", detail: "botToken" };
    try {
      const me = await callProvider(conn, apiUrl(conn.settings, token, "getMe"), { method: "GET" }, signal);
      if (me.status === 200 && obj(me.json).ok === true) return { ok: true, code: null, detail: `@${str(obj(obj(me.json).result).username)}` };
      return { ok: false, code: "refused", detail: `HTTP ${me.status}: ${providerText(obj(me.json).description ?? "")}` };
    } catch (err) {
      const f = networkFailure(err, conn.allowPrivate);
      return { ok: false, code: "unreachable", detail: f.ok ? null : f.error };
    }
  },
};

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", quot: '"', amp: "&" };
const unescapeHtml = (text: string) => text.replace(/&(lt|gt|quot|amp);/g, (_, name: string) => ENTITIES[name]!);

/**
 * Telegram's HTML subset as plain text, read token by token: the words kept with their entities read back, the tags
 * left out, a link as "label (address)". The result goes without parse_mode, so nothing in it is read as markup.
 */
export function htmlToPlain(html: string): string {
  const out: string[] = [];
  let link: { href: string; at: number } | null = null;
  for (const m of html.matchAll(/<a\s+href="([^"]*)"\s*>|(<\/a\s*>)|<\/?[a-z][^>]*>|[^<]+|</gi)) {
    if (m[1] !== undefined) {
      link = { href: unescapeHtml(m[1]), at: out.length };
    } else if (m[2] !== undefined) {
      if (!link) continue;
      const label = out.splice(link.at).join("");
      out.push(label === link.href ? label : `${label} (${link.href})`);
      link = null;
    } else if (m[0] === "<" || !m[0].startsWith("<")) {
      out.push(unescapeHtml(m[0]));
    }
  }
  return out.join("");
}

/** The language of the person's Telegram app (an IETF tag such as "it" or "pt-br"), when Telegram says it. */
function localeOf(from: Obj): string | null {
  const code = str(from.language_code);
  return /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(code) ? code : null;
}

/** A photo (its largest size) or a document, to fetch for the person of the team handling the chat. */
function mediaOf(m: Obj): { media?: { ref: string; mime: string | null; name: string | null } } {
  if (Array.isArray(m.photo) && m.photo.length) {
    const largest = obj(m.photo[m.photo.length - 1]);
    return str(largest.file_id) ? { media: { ref: str(largest.file_id), mime: "image/jpeg", name: null } } : {};
  }
  const doc = obj(m.document);
  return str(doc.file_id) ? { media: { ref: str(doc.file_id), mime: str(doc.mime_type) || null, name: str(doc.file_name) || null } } : {};
}

function personName(from: Obj): string | null {
  const name = [str(from.first_name), str(from.last_name)].filter(Boolean).join(" ").trim();
  return name || (str(from.username) ? `@${str(from.username)}` : null);
}
