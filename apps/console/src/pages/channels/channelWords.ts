/**
 * Channels in words (views/channels.js): the service's name, each adapter's fields and choices, why a provider said
 * no, and a channel's state as one plain line: connected, what it needs and which, or off. The adapters give their
 * fields in English; the known ones are worded here, any other adapter's show as the server gives them.
 */
import type { ChannelActionResult, ChannelAdapterInfo, ChannelConnection, ChannelField, Widget } from "@m-ai-a/protocol";
import { msg, type I18n } from "@m-ai-a/ui/i18n";
import { channelOffText, dateTime, listOf, sentences } from "../../words";

type T = I18n["t"];
type Words = Pick<I18n, "t" | "plural" | "lang">;

/** The service people know; the simulator in the console's language. */
const PROVIDERS: Record<string, string> = { whatsapp: "WhatsApp", telegram: "Telegram", simulator: msg("Simulator") };
export function providerName(t: T, provider: string): string {
  const name = PROVIDERS[provider];
  return name ? t(name) : provider;
}

/** The adapter's title (its service and the format it speaks), for the connection's «Format» line. */
const ADAPTER_TITLES: Record<string, string> = {
  telegram: msg("Telegram (Bot API)"),
  whatsapp: msg("WhatsApp (Meta Cloud API format)"),
  simulator: msg("Simulator (no outside account)"),
};
export function adapterTitle(t: T, a: Pick<ChannelAdapterInfo, "id" | "title">): string {
  const title = ADAPTER_TITLES[a.id];
  return title ? t(title) : a.title;
}

/**
 * The adapter's name, short enough for a phone (GOV.UK's select guidance: short options, the explanation in the
 * hint), and what it is, said under the list (views/channels.js adapterName, adapterNote).
 */
export function adapterName(t: T, a: Pick<ChannelAdapterInfo, "id" | "title">): string {
  const name = PROVIDERS[a.id];
  return name ? t(name) : a.title;
}
const ADAPTER_NOTES: Record<string, string> = {
  telegram: msg("A Telegram bot, through the Bot API."),
  whatsapp: msg("The Meta Cloud API format: Meta's own, or a partner's that uses it."),
  simulator: msg("Try the channel here, with no outside account."),
};
export function adapterNote(t: T, a: Pick<ChannelAdapterInfo, "id"> | null | undefined): string | null {
  const note = a ? ADAPTER_NOTES[a.id] : undefined;
  return note ? t(note) : null;
}

/** The example in a test message's recipient: a number in international format where the service uses numbers. */
export const recipientExample = (t: T, provider: string): string => (provider === "whatsapp" ? t("e.g. {0}", "+39…") : "");

/** The example under a new channel's name, after the service chosen; none for the simulator or an unknown service. */
export function nameExample(t: T, provider: string): string {
  const brand = provider === "simulator" ? undefined : PROVIDERS[provider];
  return brand ? t("e.g. {0} help desk", brand) : "";
}

/** Labels and help of the known adapters' fields, by field name. */
const FIELD_TEXT: Record<string, readonly [string, string]> = {
  phoneNumberId: [msg("Phone number ID"), msg("The number's ID in WhatsApp Manager (not the phone number itself).")],
  accessToken: [msg("Access token"), msg("A system user's permanent token with whatsapp_business_messaging, or the partner's API key.")],
  appSecret: [msg("App secret"), msg("The Meta app's secret: it signs each call (X-Hub-Signature-256). Needed with the signature check.")],
  verifyToken: [msg("Verify token"), msg("Paste it with the callback address in the app's WhatsApp webhook settings.")],
  verification: [msg("How calls are checked"), msg("Meta signs its calls with the app secret (X-Hub-Signature-256); a gateway may send the verify token in a header instead.")],
  verifyHeader: [msg("Header with the verify token"), msg("Only with the header check.")],
  apiBaseUrl: [msg("Provider address"), msg("The provider's API address; change it only for a partner gateway or your own API server.")],
  apiVersion: [msg("API version"), msg("Meta retires versions: use one listed as current in the Graph API changelog.")],
  messagesPath: [msg("Send path"), msg("Path of the send call after the provider address; a gateway may use another (e.g. messages).")],
  authHeader: [msg("Token header"), msg("Authorization sends Bearer <token>; another name sends the token as it is.")],
  botToken: [msg("Bot token"), msg("From @BotFather (/newbot). Paste it here only, never in chat or mail.")],
  groups: [msg("Answer in groups"), msg("Off: private chats only. On: in groups the bot answers only when mentioned or replied to (keep its privacy mode on).")],
  typing: [msg("Show \"typing…\""), msg("While an answer is written the person sees \"typing…\".")],
  botUsername: [msg("Bot user name"), msg("Read from Telegram when the channel is switched on.")],
  botId: [msg("Bot id"), msg("Read from Telegram when the channel is switched on.")],
  secret: [msg("Signing secret"), msg("Signs the calls that play incoming messages (X-Simulator-Signature).")],
  markup: [msg("Markup"), msg("How bold, italic and links are written: *bold* and _italic_ for WhatsApp, HTML for Telegram.")],
  maxText: [msg("Longest text"), msg("Characters in one message; longer texts are split between paragraphs.")],
  replyWindowHours: [msg("Reply window (hours)"), msg("Replies after this many hours of the person's silence wait for them to write again; 0 = no window.")],
  buttons: [msg("Buttons"), msg("Buttons one message can carry; 0 = options as a numbered list.")],
};

/** A field's label and help: worded for the known adapters, else as the adapter gives them. */
export function fieldText(t: T, f: Pick<ChannelField, "name" | "label" | "help">): [string, string | null] {
  const known = FIELD_TEXT[f.name];
  return known ? [t(known[0]), t(known[1])] : [f.label, f.help];
}

/** A field's label by its name alone (the server lists missing fields by name). */
export function fieldLabel(t: T, adapter: ChannelAdapterInfo | null | undefined, name: string): string {
  const f = adapter?.fields.find((x) => x.name === name);
  if (f) return fieldText(t, f)[0];
  const known = FIELD_TEXT[name];
  return known ? t(known[0]) : name;
}

/**
 * The name of a field that may be left empty, as its label shows it: as everywhere in the console (GOV.UK), only a
 * field that may be left empty says so, a required one has no mark (views/channels.js optionalText).
 */
const OPTIONAL_TEXT: Record<string, string> = {
  appSecret: msg("App secret (optional)"),
  verifyHeader: msg("Header with the verify token (optional)"),
  apiVersion: msg("API version (optional)"),
  replyWindowHours: msg("Reply window in hours (optional)"),
  buttons: msg("Buttons (optional)"),
};
export function optionalLabel(t: T, f: Pick<ChannelField, "name" | "label" | "help">): string {
  const known = OPTIONAL_TEXT[f.name];
  return known ? t(known) : t("{0} (optional)", fieldText(t, f)[0]);
}

/**
 * The options of the known adapters' choices in words, short enough not to be cut on a phone: the field's hint says
 * the rest (the signature's header, who uses which). Another adapter's show as they are.
 */
const CHOICE_TEXT: Record<string, Record<string, string>> = {
  verification: { signature: msg("Meta's signature"), header: msg("Verify token in a header") },
  markup: { plain: msg("Plain text"), stars: msg("*Bold* and _italic_"), html: msg("HTML") },
};
export function choiceText(t: T, field: string, option: string): string {
  const text = CHOICE_TEXT[field]?.[option];
  return text ? t(text) : option;
}

/** Why a switch-on, a check or a test did not work. A refusal names only the fields the provider has (no IDs on Telegram). */
export function actionWhy(t: T, r: Pick<ChannelActionResult, "code">, adapter: ChannelAdapterInfo | null = null): string {
  if (r.code === "refused" && adapter && !adapter.fields.some((f) => f.kind !== "readonly" && /Id$/.test(f.name))) return t("The provider refused the request: check the token.");
  switch (r.code) {
    case "not_supported":
      return t("This provider is set up in its own console: paste the address above there.");
    case "not_https":
      return t("The provider calls https:// addresses only: the server's public address must be https.");
    case "unreachable":
      return t("The provider could not be reached: check the address and the server's outgoing connection.");
    case "refused":
      return t("The provider refused the request: check the token and the IDs.");
    case "window_closed":
      return t("The person has not written in the last 24 hours: the provider allows a reply only after they write.");
    case "opted_out":
      return t("The person blocked this channel.");
    case "missing_fields":
      return t("Fill in the required fields first.");
    default:
      return t("It did not work.");
  }
}

/** A channel's last error by what it was about; the provider's own words go under technical details. */
export function lastErrorText(w: Words, c: ChannelConnection, adapter: ChannelAdapterInfo | null = null): string | null {
  const { t, lang } = w;
  const s = c.status;
  if (!s.lastError) return null;
  const about =
    s.lastErrorAbout === "register"
      ? t("{0} did not take this server's address: messages may not arrive.", providerName(t, c.provider))
      : s.lastErrorAbout === "check"
        ? t("Test connection: {0}", actionWhy(t, { code: /^check: (\w+)/.exec(s.lastError)?.[1] ?? null }, adapter))
        : t("One text to one person was not delivered.");
  return `${t("Last error, {0}:", dateTime(lang, s.lastErrorAt))} ${about}`;
}

/**
 * What a channel needs before it works, by kind: not connected, its secrets cannot be read, fields to fill in, or
 * the provider did not take this server's address while it is on. Null when it needs nothing.
 */
export type Need =
  | { kind: "connect" }
  | { kind: "secrets" }
  | { kind: "fields"; fields: string[] }
  | { kind: "register" };

export function needOf(c: ChannelConnection | null): Need | null {
  if (!c) return { kind: "connect" };
  if (c.secretsUnreadable) return { kind: "secrets" };
  if (c.missing.length) return { kind: "fields", fields: c.missing };
  if (c.enabled && c.status.lastErrorAbout === "register") return { kind: "register" };
  return null;
}

export type Tone = "success" | "attention" | "neutral";

/** A channel's state in plain words: its badge, and one line that says what it is or what it needs. */
export interface ChannelState {
  tone: Tone;
  badge: string;
  line: string;
  need: Need | null;
  /** Off, set up, and nothing in the way: it can be switched on. */
  ready: boolean;
}

export function channelState(w: Words, widget: Pick<Widget, "paused">, c: ChannelConnection | null, adapter: ChannelAdapterInfo | null = null): ChannelState {
  const { t, lang } = w;
  const need = needOf(c);
  if (need) {
    const line =
      need.kind === "connect"
        ? t("Not connected: choose the channel and enter its details.")
        : need.kind === "secrets"
          ? t("Its saved secrets cannot be read (they were saved with another server key): enter them again.")
          : need.kind === "fields"
            ? t("To fill in before switching on: {0}.", listOf(lang, need.fields.map((n) => fieldLabel(t, adapter, n))))
            : t("On, but {0} did not take this server's address: messages may not arrive.", providerName(t, c!.provider));
    return { tone: "attention", badge: t("Needs action"), line, need, ready: false };
  }
  if (c!.enabled) {
    const line = c!.status.lastInAt
      ? t("Connected: last message received {0}.", dateTime(lang, c!.status.lastInAt))
      : adapter?.capabilities.simulate
        ? t("Connected: waiting for the first message. Write to it with Try it.")
        : t("Connected: waiting for the first message. Write to the channel from a phone.");
    return { tone: "success", badge: t("Connected"), line, need: null, ready: false };
  }
  const off = widget.paused ? channelOffText(w, widget.paused) : t("Off.");
  return { tone: "neutral", badge: t("Off"), line: sentences(lang, off, t("Ready to switch on.")), need: null, ready: true };
}

/** The state of one outgoing text in words (the simulator's bubbles). */
export const OUT_STATES: Record<string, string> = {
  waiting: msg("sending…"),
  sent: msg("sent"),
  failed: msg("not delivered"),
  kept: msg("waiting for the person to write again"),
  cancelled: msg("withdrawn"),
};

/**
 * Country codes of two digits (ITU-T E.164); 1 and 7 have one, every other code three. Used only to space a number
 * for reading: what is stored and searched stays as the provider gave it.
 */
const CC2 = new Set("20 27 30 31 32 33 34 36 39 40 41 43 44 45 46 47 48 49 51 52 53 54 55 56 57 58 60 61 62 63 64 65 66 81 82 84 86 90 91 92 93 94 95 98".split(" "));

/** A person's address as people read it: a phone number spaced (+39 3xx xxx xxxx); a chat id as it is. */
export function addressText(provider: string, address: string | null | undefined): string {
  const digits = /^\+?(\d{8,15})$/.exec(address ?? "")?.[1];
  if (!digits || provider === "telegram") return address ?? "";
  const cc = digits[0] === "1" || digits[0] === "7" ? digits.slice(0, 1) : CC2.has(digits.slice(0, 2)) ? digits.slice(0, 2) : digits.slice(0, 3);
  let rest = digits.slice(cc.length);
  const groups: string[] = [];
  while (rest.length > 4) {
    groups.push(rest.slice(0, 3));
    rest = rest.slice(3);
  }
  return `+${cc} ${[...groups, rest].join(" ")}`;
}

/** scheme://host:port of an address; null when it is not one. */
export function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}
