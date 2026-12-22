/**
 * The simulator: a channel with no outside account. It records what would be sent (in this process) and takes
 * incoming calls signed with its own secret, so tests play a provider and a console shows the channel working.
 *
 * Incoming call: POST the webhook with `X-Simulator-Signature: sha256=<hex HMAC-SHA256 of the body with the secret>`
 * and a body `{"messages":[{"id","from","name"?,"text"?,"kind"?,"sentAt"?,"media"?}]}`; `media` (`{"ref","mime"?,"name"?}`)
 * names a file put with simulatorLog.putMedia (tests), and `text` is then its caption. An address with ":" is a group.
 */
import { randomUUID } from "node:crypto";
import type { ChannelAdapter, Choice, InboundKind, InboundMessage, SendResult } from "../adapter.js";
import { UNREAD_KINDS } from "../adapter.js";
import { hmacSha256Hex, num, sameSecret, str } from "./http.js";

export const SIMULATOR_SIGNATURE = "x-simulator-signature";

export interface SimulatedSend {
  widgetId: string;
  address: string;
  text: string;
  choices: Choice[];
  /** The label of the button that opens the choices, as the core gave it. */
  menu: string | null;
  at: Date;
}

/** What the simulator "sent", per widget, newest last (bounded). */
const sent = new Map<string, SimulatedSend[]>();
/** Typing signals, per widget: the addresses, newest last (bounded). */
const typed = new Map<string, string[]>();
/** Results the next sends of a widget return instead of success (tests: a retry, a closed window, a blocked person). */
const scripted = new Map<string, SendResult[]>();
/** Files a simulated person can send, by reference (tests). */
const files = new Map<string, { data: Uint8Array; mime: string | null }>();
/** Chats reopened, per widget: the addresses, newest last (bounded). */
const reopened = new Map<string, string[]>();
/** Messages whose buttons were taken off, per widget (bounded). */
const cleared = new Map<string, string[]>();

const remember = (map: Map<string, string[]>, widgetId: string, value: string) => {
  const list = map.get(widgetId) ?? [];
  list.push(value);
  if (list.length > 500) list.shift();
  map.set(widgetId, list);
};

export const simulatorLog = {
  sent: (widgetId: string): SimulatedSend[] => [...(sent.get(widgetId) ?? [])],
  /** The addresses that were shown "typing…", in order. */
  typing: (widgetId: string): string[] => [...(typed.get(widgetId) ?? [])],
  clear: (widgetId?: string) => (widgetId ? sent.delete(widgetId) : sent.clear()),
  /** The next sends of the widget fail like this, in order. */
  failNext: (widgetId: string, ...results: SendResult[]) => scripted.set(widgetId, [...(scripted.get(widgetId) ?? []), ...results]),
  /** A file a simulated person can send by `ref`. */
  putMedia: (ref: string, data: Uint8Array, mime: string | null = null) => files.set(ref, { data, mime }),
  /** The addresses whose chat was reopened, in order. */
  reopened: (widgetId: string): string[] => [...(reopened.get(widgetId) ?? [])],
  /** The provider ids of the messages whose buttons were taken off, in order. */
  cleared: (widgetId: string): string[] => [...(cleared.get(widgetId) ?? [])],
};

const KINDS = new Set<string>(["text", "start", "choice", "reopen", "moved", ...UNREAD_KINDS]);

export const simulator: ChannelAdapter = {
  id: "simulator",
  title: "Simulator (no outside account)",
  local: true,
  // An address with ":" stands for a group chat, as Telegram's chat:person (data commands are refused there).
  shared: (address) => address.includes(":"),
  docsUrl: "https://github.com/Kukutx/m-ai-a/blob/main/docs/channels.md#the-simulator",
  fields: [
    { name: "secret", kind: "generated", label: "Signing secret", required: true, default: null, shown: true, help: "Signs the calls that play incoming messages (X-Simulator-Signature)." },
    { name: "markup", kind: "choice", label: "Markup", required: true, default: "stars", options: ["plain", "stars", "html"], help: "How bold, italic and links are written." },
    { name: "maxText", kind: "number", label: "Longest text", required: true, default: 4096, help: "Characters in one message; longer texts are split between paragraphs." },
    { name: "replyWindowHours", kind: "number", label: "Reply window (hours)", required: false, default: 24, help: "Replies after this many hours of the person's silence wait for them to write again; 0 = no window." },
    { name: "buttons", kind: "number", label: "Buttons", required: false, default: 3, help: "Buttons one message can carry; 0 = options as a numbered list." },
    { name: "buttonLabelMax", kind: "number", label: "Longest button label", required: false, default: 0, help: "Characters in one button's label; options with a longer one go as a numbered list. 0 = no limit." },
    { name: "maxTextBytes", kind: "number", label: "Longest text in bytes", required: false, default: 0, help: "UTF-8 bytes in one message, where a provider counts bytes; 0 = characters only." },
    { name: "typing", kind: "boolean", label: "Show \"typing…\"", required: false, default: true, help: "Records a typing signal while an answer is written." },
    { name: "reopen", kind: "boolean", label: "Reopen the chat", required: false, default: false, help: "Records a message that reopens the chat when a reply waits after the reply window (as a paid template would)." },
  ],
  evidence: [
    { capability: "verify", kind: "unit_test", note: "X-Simulator-Signature over the raw body; an empty secret never passes" },
    { capability: "receive", kind: "simulator", note: "the whole core: dedupe, batching, privacy acknowledgement, handoff, pause (channels.test.ts)" },
    { capability: "send", kind: "simulator", note: "recorded in this process" },
    { capability: "markup", kind: "simulator", note: "plain, stars or html, by its setting" },
    { capability: "split", kind: "simulator", note: "at its longest-text setting" },
    { capability: "choices", kind: "simulator", note: "buttons, or numbered options with 0 buttons" },
    { capability: "retry", kind: "simulator", note: "scripted failures (simulatorLog.failNext)" },
    { capability: "opt_out", kind: "simulator", note: "STOP, and a scripted block by the provider" },
    { capability: "reply_window", kind: "simulator", note: "by its setting" },
    { capability: "register", kind: "blocked", note: "nothing to register" },
    { capability: "check", kind: "simulator", note: "always reachable" },
    { capability: "typing", kind: "simulator", note: "recorded in this process (simulatorLog.typing)" },
    { capability: "media", kind: "simulator", note: "files put with simulatorLog.putMedia, through the whole core" },
    { capability: "reopen", kind: "simulator", note: "by its setting, recorded in this process (simulatorLog.reopened)" },
  ],
  capabilities: (conn) => {
    const markup = str(conn.settings.markup, "stars");
    const window = num(conn.settings.replyWindowHours, 24);
    return {
      maxText: Math.max(50, num(conn.settings.maxText, 4096)),
      markup: markup === "plain" || markup === "html" ? markup : "stars",
      replyWindowHours: window > 0 ? window : null,
      buttons: Math.max(0, Math.floor(num(conn.settings.buttons, 3))),
      buttonLabelMax: Math.floor(num(conn.settings.buttonLabelMax, 0)) > 0 ? Math.floor(num(conn.settings.buttonLabelMax, 0)) : null,
      maxTextBytes: Math.floor(num(conn.settings.maxTextBytes, 0)) > 0 ? Math.max(50, Math.floor(num(conn.settings.maxTextBytes, 0))) : null,
      perSecond: 50,
      perChatPerSecond: null,
      register: false,
      simulate: true,
      typing: conn.settings.typing !== false,
      reopen: conn.settings.reopen === true,
      media: true,
    };
  },
  verify: (req, conn) => {
    const given = req.headers.get(SIMULATOR_SIGNATURE) ?? "";
    return sameSecret(given, `sha256=${hmacSha256Hex(conn.secrets.secret ?? "", req.body)}`) && Boolean(conn.secrets.secret);
  },
  parse: (req) => {
    let body: { messages?: unknown };
    try {
      body = JSON.parse(new TextDecoder().decode(req.body)) as { messages?: unknown };
    } catch {
      return { messages: [] };
    }
    const messages: InboundMessage[] = [];
    for (const m of Array.isArray(body.messages) ? (body.messages as Record<string, unknown>[]) : []) {
      const id = str(m.id);
      const from = str(m.from);
      if (!id || !from) continue;
      const kind = (KINDS.has(str(m.kind)) ? str(m.kind) : "text") as InboundKind;
      const at = typeof m.sentAt === "string" ? new Date(m.sentAt) : new Date();
      const media = m.media && typeof m.media === "object" ? (m.media as Record<string, unknown>) : null;
      messages.push({
        id,
        address: from,
        name: typeof m.name === "string" ? m.name : null,
        kind,
        text: typeof m.text === "string" ? m.text : null,
        sentAt: Number.isNaN(at.getTime()) ? new Date() : at,
        ...(media && str(media.ref) ? { media: { ref: str(media.ref), mime: str(media.mime) || null, name: str(media.name) || null } } : {}),
      });
    }
    return { messages };
  },
  send: async (conn, msg) => {
    const next = scripted.get(conn.widgetId)?.shift();
    if (next && !next.ok) return next;
    const list = sent.get(conn.widgetId) ?? [];
    list.push({ widgetId: conn.widgetId, address: msg.address, text: msg.text, choices: msg.choices ?? [], menu: msg.menu ?? null, at: new Date() });
    if (list.length > 500) list.shift();
    sent.set(conn.widgetId, list);
    return { ok: true, id: `sim_${randomUUID()}` };
  },
  check: async () => ({ ok: true, code: null, detail: null }),
  reopen: async (conn, address) => {
    const next = scripted.get(conn.widgetId)?.shift();
    if (next && !next.ok) return next;
    remember(reopened, conn.widgetId, address);
    return { ok: true, id: `sim_${randomUUID()}` };
  },
  clearChoices: async (conn, _address, messageId) => remember(cleared, conn.widgetId, messageId),
  fetchMedia: async (_conn, media, maxBytes) => {
    const f = files.get(media.ref);
    if (!f) return null;
    if (f.data.byteLength > maxBytes) throw new Error(`the file is larger than ${maxBytes} bytes`);
    return { data: f.data, mime: f.mime };
  },
  typing: async (conn, address) => remember(typed, conn.widgetId, address),
};
