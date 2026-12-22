/**
 * WhatsApp through Meta's Cloud API format: an organization's own Meta app, a partner gateway that speaks the same
 * format, or a Tech Provider's app. The provider's address, the API version, the path of the send call, the header the
 * token travels in and the way a call is verified are settings, so one adapter covers all three.
 *
 * Formats (Meta's documentation; what Meta's channels share is in meta.ts):
 * - incoming calls: https://developers.facebook.com/docs/whatsapp/cloud-api/webhooks/payload-examples
 * - their signature and the first handshake: https://developers.facebook.com/docs/graph-api/webhooks/getting-started
 * - sending a text, reply buttons (`interactive`, type `button`: at most 3, a title of 20 characters, a body of 1,024),
 *   a list (type `list`: at most 10 rows with a title of 24, the button that opens it 20) and a template:
 *   https://developers.facebook.com/docs/whatsapp/cloud-api/reference/messages,
 *   https://developers.facebook.com/docs/whatsapp/cloud-api/messages/interactive-reply-buttons-messages and
 *   https://developers.facebook.com/docs/whatsapp/cloud-api/messages/interactive-list-messages
 * - a template's quick-reply button pressed (incoming type `button`):
 *   https://developers.facebook.com/docs/whatsapp/cloud-api/webhooks/payload-examples#quick-reply-button
 * - the typing indicator (it also marks the person's message read):
 *   https://developers.facebook.com/docs/whatsapp/cloud-api/typing-indicators
 * - a file the person sent (GET the media id for its address, then the address with the token):
 *   https://developers.facebook.com/docs/whatsapp/cloud-api/reference/media
 * - error codes: https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes
 */
import type { ChannelAdapter, Choice, InboundKind, InboundMessage, SendResult } from "../adapter.js";
import { hostAllowed } from "../hosts.js";
import { callProvider, downloadFromProvider, networkFailure, ProviderAddressRefused, providerText, sameSecret, str } from "./http.js";
import { graphSend, META_MEDIA_HOSTS, metaHandshake, metaSignatureValid, type GraphErrorCodes } from "./meta.js";

const ERRORS: GraphErrorCodes = {
  // Limits and temporary failures: wait and try again.
  retry: new Set<number | string>([1, 2, 4, 17, 341, 613, 80007, 130429, 131000, 131016, 131056, 133004]),
  // Re-engagement: more than 24 hours since the person last wrote. The text is kept for their next message.
  windowClosed: new Set<number | string>([131047]),
  // The person stopped receiving the business's messages (the service told us).
  optedOut: new Set<number | string>([131050]),
};

/** Reply buttons: at most 3 in a message, a title of 20 characters, a body of 1,024. */
export const WHATSAPP_BUTTONS = 3;
export const WHATSAPP_BUTTON_TITLE = 20;
export const WHATSAPP_BUTTON_BODY = 1024;
/** A list: at most 10 rows with a title of 24 characters; the button that opens it 20, the section's title 24. */
export const WHATSAPP_LIST = { rows: 10, title: 24, button: 20, section: 24 } as const;

const cut = (text: string, max: number) => [...text].slice(0, max).join("");

/** Options as reply buttons where they fit (3, titles of 20, a body of 1,024), else as a list opened by `menu`. */
function interactive(text: string, choices: Choice[], menu: string | undefined) {
  if (choices.length <= WHATSAPP_BUTTONS && [...text].length <= WHATSAPP_BUTTON_BODY && choices.every((c) => [...c.label].length <= WHATSAPP_BUTTON_TITLE)) {
    return { type: "button", body: { text }, action: { buttons: choices.map((c) => ({ type: "reply", reply: { id: c.id, title: c.label } })) } };
  }
  const label = cut((menu ?? "").trim(), WHATSAPP_LIST.button) || "Options";
  const rows = choices.slice(0, WHATSAPP_LIST.rows).map((c) => ({ id: c.id, title: cut(c.label, WHATSAPP_LIST.title) }));
  return { type: "list", body: { text }, action: { button: label, sections: [{ title: cut(label, WHATSAPP_LIST.section), rows }] } };
}

const KIND_OF: Record<string, InboundKind> = {
  image: "image",
  sticker: "sticker",
  audio: "audio",
  video: "video",
  document: "file",
  location: "location",
  contacts: "contact",
};
/** The kinds whose file can reach the person of the team handling the chat. */
const MEDIA_TYPES = new Set(["image", "document"]);

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? (v as Obj[]) : []);
type Settings = Record<string, string | number | boolean | null>;

/** Whether `url` is on the same origin (scheme, host, port) as `base`. */
const sameOrigin = (url: string, base: URL) => {
  try {
    return new URL(url).origin === base.origin;
  } catch {
    return false;
  }
};
const baseOf = (settings: Settings) => str(settings.apiBaseUrl, "https://graph.facebook.com").replace(/\/+$/, "");

function messagesUrl(settings: Settings): string {
  const path = str(settings.messagesPath, "{version}/{phoneNumberId}/messages")
    .replace("{version}", encodeURIComponent(str(settings.apiVersion)))
    .replace("{phoneNumberId}", encodeURIComponent(str(settings.phoneNumberId)))
    .replace(/^\/+/, "");
  return `${baseOf(settings)}/${path}`;
}

function authHeaders(settings: Settings, token: string | undefined): Record<string, string> {
  if (!token) return {};
  const name = str(settings.authHeader, "Authorization").trim() || "Authorization";
  return { [name]: name.toLowerCase() === "authorization" ? `Bearer ${token}` : token };
}

const idOf = (json: unknown): string | null => str(arr(obj(json).messages)[0]?.id) || null;
const reopenTemplate = (settings: Settings) => str(settings.reopenTemplate).trim();

export const whatsapp: ChannelAdapter = {
  id: "whatsapp",
  title: "WhatsApp (Meta Cloud API format)",
  docsUrl: "https://developers.facebook.com/docs/whatsapp/cloud-api",
  fields: [
    { name: "phoneNumberId", kind: "text", label: "Phone number ID", required: true, default: null, help: "The number's ID in WhatsApp Manager (not the phone number itself).", helpUrl: "https://developers.facebook.com/docs/whatsapp/cloud-api/get-started" },
    { name: "accessToken", kind: "secret", label: "Access token", required: true, default: null, sentTo: ["apiBaseUrl"], help: "A system user's permanent token with whatsapp_business_messaging, or the partner's API key.", helpUrl: "https://developers.facebook.com/docs/whatsapp/business-management-api/get-started" },
    { name: "appSecret", kind: "secret", label: "App secret", required: false, default: null, sentTo: [], help: "The Meta app's secret: it signs each call (X-Hub-Signature-256). Needed with the signature check.", helpUrl: "https://developers.facebook.com/docs/graph-api/webhooks/getting-started" },
    { name: "verifyToken", kind: "generated", label: "Verify token", required: true, default: null, shown: true, sentTo: [], help: "Paste it with the callback address in the app's WhatsApp webhook settings.", helpUrl: "https://developers.facebook.com/docs/whatsapp/cloud-api/guides/set-up-webhooks" },
    { name: "typing", kind: "boolean", label: "Show \"typing…\"", required: false, default: true, help: "While an answer is written the person sees the typing sign; WhatsApp then also marks their message read." },
    { name: "reopenTemplate", kind: "text", label: "Template that reopens the chat", required: false, default: null, help: "Empty: a reply written more than 24 hours after the person's last message waits until they write again. A template's name (approved in WhatsApp Manager, without variables): it is sent once to ask them to write, and Meta bills it.", helpUrl: "https://developers.facebook.com/docs/whatsapp/business-management-api/message-templates" },
    { name: "reopenLanguage", kind: "text", label: "Template language", required: false, default: null, help: "The language code of the template's approved translation (it, en_US…)." },
    { name: "verification", advanced: true, kind: "choice", label: "How calls are checked", required: true, default: "signature", options: ["signature", "header"], help: "signature: Meta's X-Hub-Signature-256. header: a gateway that sends the verify token in a header of its calls." },
    { name: "verifyHeader", advanced: true, kind: "text", label: "Header with the verify token", required: false, default: "X-Webhook-Token", help: "Only with the header check.", onlyWith: { field: "verification", value: "header" } },
    { name: "apiBaseUrl", advanced: true, kind: "url", label: "Provider address", required: true, default: "https://graph.facebook.com", hosts: ["graph.facebook.com"], help: "Meta's Graph API, or the partner gateway's address." },
    { name: "apiVersion", advanced: true, kind: "text", label: "API version", required: false, default: "v24.0", help: "Meta retires versions: use one listed as current in the Graph API changelog." },
    { name: "messagesPath", advanced: true, kind: "text", label: "Send path", required: true, default: "{version}/{phoneNumberId}/messages", help: "Path of the send call after the provider address; a gateway may use another (e.g. messages)." },
    { name: "authHeader", advanced: true, kind: "text", label: "Token header", required: true, default: "Authorization", help: "Authorization sends Bearer <token>; another name sends the token as it is." },
  ],
  capabilities: (conn) => ({
    maxText: 4096,
    markup: "stars",
    replyWindowHours: 24,
    // Up to 3 short options as reply buttons, up to 10 of 24 characters as a list; more or longer: numbered lines.
    buttons: WHATSAPP_LIST.rows,
    buttonLabelMax: WHATSAPP_LIST.title,
    // Default throughput of a Cloud API number [U: depends on the number's tier]; Meta answers 130429 above it.
    perSecond: 60,
    perChatPerSecond: 1,
    register: false,
    simulate: false,
    typing: conn.settings.typing !== false,
    reopen: !!reopenTemplate(conn.settings),
    media: true,
  }),
  // The indicator lasts 25 seconds or until a message is sent: shown again before it ends.
  typingRepeatMs: 20_000,
  // The test record: automated tests only so far (Meta's test number comes next); "real_account" once tried on it.
  evidence: [
    { capability: "verify", kind: "unit_test", note: "X-Hub-Signature-256 over the raw body with the app secret, in constant time; the verify-token handshake" },
    { capability: "receive", kind: "unit_test", note: "message ids (a repeat is dropped); text, button reply, media with caption; reactions, statuses and other numbers dropped" },
    { capability: "send", kind: "unit_test", note: "POST {phoneNumberId}/messages with a Bearer token, against a local stand-in of the Graph API" },
    { capability: "markup", kind: "unit_test", note: "WhatsApp's *bold* _italic_; links as text" },
    { capability: "split", kind: "unit_test", note: "at 4,096 characters between paragraphs" },
    { capability: "choices", kind: "unit_test", note: "up to 3 reply buttons (titles of 20 characters, a body of 1,024), else a list of up to 10 rows of 24 opened by a button in the person's language; more or longer options numbered" },
    { capability: "retry", kind: "unit_test", note: "Retry-After and Meta's rate-limit codes wait and try again" },
    { capability: "opt_out", kind: "unit_test", note: "131050 (the person stopped marketing messages) stops sending" },
    { capability: "reply_window", kind: "unit_test", note: "131047: a reply after 24 hours is kept until the person writes again" },
    { capability: "register", kind: "blocked", note: "the callback address is set in the Meta app's dashboard, not from the server" },
    { capability: "check", kind: "unit_test", note: "GET of the phone number id" },
    { capability: "typing", kind: "unit_test", note: "status read with typing_indicator on the person's latest message" },
    { capability: "media", kind: "unit_test", note: "an image or document: GET of the media id for its address, then the file with the token, only from the saved address or, with Meta's API, Meta's file hosts" },
    { capability: "reopen", kind: "unit_test", note: "the template named in the settings, in its language, once per closed window when a reply the person waits for is kept, tried again when it fails for now; its quick-reply button releases what was kept, unasked" },
  ],
  requiredFor: (settings) => [
    ...(str(settings.verification, "signature") === "signature" ? ["appSecret"] : ["verifyHeader"]),
    ...(reopenTemplate(settings) ? ["reopenLanguage"] : []),
  ],
  handshake: (req, conn) => metaHandshake(req, conn.secrets.verifyToken),
  verify: (req, conn) => {
    if (str(conn.settings.verification, "signature") === "header") {
      const name = str(conn.settings.verifyHeader, "X-Webhook-Token").trim();
      return Boolean(name) && sameSecret(req.headers.get(name), conn.secrets.verifyToken);
    }
    return metaSignatureValid(req, conn.secrets.appSecret);
  },
  parse: (req, conn) => {
    let body: Obj;
    try {
      body = obj(JSON.parse(new TextDecoder().decode(req.body)));
    } catch {
      return { messages: [] };
    }
    const out: InboundMessage[] = [];
    const number = str(conn.settings.phoneNumberId);
    for (const entry of arr(body.entry)) {
      for (const change of arr(entry.changes)) {
        if (str(change.field) !== "messages") continue;
        const value = obj(change.value);
        // Several numbers can share one Meta app: only this widget's number is read here.
        if (number && str(obj(value.metadata).phone_number_id) !== number) continue;
        const names = new Map(arr(value.contacts).map((c) => [str(c.wa_id), str(obj(c.profile).name) || null]));
        for (const m of arr(value.messages)) {
          const id = str(m.id);
          const from = str(m.from);
          if (!id || !from) continue;
          const type = str(m.type);
          // A reaction is not a question; it gets no answer.
          if (type === "reaction") continue;
          let kind: InboundKind = KIND_OF[type] ?? "other";
          let text: string | null = null;
          let media: InboundMessage["media"];
          if (type === "text") {
            kind = "text";
            text = str(obj(m.text).body);
          } else if (type === "button") {
            // A template's quick-reply button: the template this server sends asks the person to write again. Its words go
            // with it: a stop word (a button another tool's template has) stops, as the person writing it (1.0.55).
            kind = "reopen";
            text = str(obj(m.button).text) || null;
          } else if (type === "system" && str(obj(m.system).type) === "user_changed_number") {
            // The person moved to another number: the old number's thread ends (whoever gets it later starts afresh).
            kind = "moved";
          } else if (type === "interactive") {
            const i = obj(m.interactive);
            const reply = obj(i.button_reply ?? i.list_reply);
            kind = "choice";
            text = str(reply.id);
          } else if (MEDIA_TYPES.has(type)) {
            const f = obj(m[type]);
            text = str(f.caption) || null;
            if (str(f.id)) media = { ref: str(f.id), mime: str(f.mime_type) || null, name: str(f.filename) || null };
          }
          const seconds = Number(str(m.timestamp));
          out.push({
            id,
            address: from,
            name: names.get(from) ?? null,
            kind,
            text,
            sentAt: Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000) : new Date(),
            ...(media ? { media } : {}),
          });
        }
      }
    }
    return { messages: out };
  },
  send: (conn, msg, signal): Promise<SendResult> => {
    const body = msg.choices?.length
      ? { messaging_product: "whatsapp", recipient_type: "individual", to: msg.address, type: "interactive", interactive: interactive(msg.text, msg.choices, msg.menu) }
      : { messaging_product: "whatsapp", recipient_type: "individual", to: msg.address, type: "text", text: { preview_url: false, body: msg.text } };
    return graphSend(conn, messagesUrl(conn.settings), authHeaders(conn.settings, conn.secrets.accessToken), body, ERRORS, idOf, signal);
  },
  typing: async (conn, _address, signal, replyTo) => {
    if (!replyTo) return;
    await callProvider(
      conn,
      messagesUrl(conn.settings),
      { method: "POST", headers: authHeaders(conn.settings, conn.secrets.accessToken), json: { messaging_product: "whatsapp", status: "read", message_id: replyTo, typing_indicator: { type: "text" } } },
      signal,
    );
  },
  reopen: (conn, address, signal) => {
    const name = reopenTemplate(conn.settings);
    if (!name) return Promise.resolve({ ok: false, retry: false, error: "no template" });
    const body = { messaging_product: "whatsapp", recipient_type: "individual", to: address, type: "template", template: { name, language: { code: str(conn.settings.reopenLanguage).trim() } } };
    return graphSend(conn, messagesUrl(conn.settings), authHeaders(conn.settings, conn.secrets.accessToken), body, ERRORS, idOf, signal);
  },
  fetchMedia: async (conn, media, maxBytes, signal) => {
    // The media id gives a short-lived address on Meta's hosts, fetched with the same token.
    const headers = authHeaders(conn.settings, conn.secrets.accessToken);
    const info = await callProvider(conn, `${baseOf(conn.settings)}/${encodeURIComponent(str(conn.settings.apiVersion))}/${encodeURIComponent(media.ref)}`, { method: "GET", headers }, signal);
    if (info.status === 404 || info.status === 410) return null;
    if (info.status < 200 || info.status >= 300) throw new Error(`the provider answered HTTP ${info.status} for the file: ${providerText(obj(obj(info.json).error).message ?? "")}`);
    const url = str(obj(info.json).url);
    if (!url) return null;
    const size = Number(obj(info.json).file_size);
    if (Number.isFinite(size) && size > maxBytes) throw new Error(`the file is larger than ${maxBytes} bytes`);
    // The token goes to the provider's own host only, in every environment (1.0.55): the address saved (a partner
    // gateway serves the files itself), and with Meta's own API also Meta's file hosts. A file elsewhere is not fetched.
    const base = new URL(baseOf(conn.settings));
    const meta = base.hostname.toLowerCase() === "graph.facebook.com";
    if (!sameOrigin(url, base) && !(meta && hostAllowed(url, META_MEDIA_HOSTS))) throw new ProviderAddressRefused();
    const got = await downloadFromProvider(conn, url, { headers, maxBytes, hosts: meta ? META_MEDIA_HOSTS : [] }, signal);
    return got ? { data: got.data, mime: got.mime ?? (str(obj(info.json).mime_type) || null) } : null;
  },
  check: async (conn, signal) => {
    const url = `${baseOf(conn.settings)}/${encodeURIComponent(str(conn.settings.apiVersion))}/${encodeURIComponent(str(conn.settings.phoneNumberId))}?fields=display_phone_number,verified_name`;
    try {
      const res = await callProvider(conn, url, { method: "GET", headers: authHeaders(conn.settings, conn.secrets.accessToken) }, signal);
      if (res.status >= 200 && res.status < 300) return { ok: true, code: null, detail: providerText(obj(res.json).verified_name ?? null) || null };
      return { ok: false, code: "refused", detail: `HTTP ${res.status}: ${providerText(obj(obj(res.json).error).message ?? "")}` };
    } catch (err) {
      const f = networkFailure(err, conn.allowPrivate);
      return { ok: false, code: "unreachable", detail: f.ok ? null : f.error };
    }
  },
};
