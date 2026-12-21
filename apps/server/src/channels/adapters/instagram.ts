/**
 * Instagram direct messages of a professional account, through the Instagram API with Instagram Login (Meta's way
 * for a new app: graph.instagram.com, an Instagram user access token). The provider's address is a setting, so the
 * older Messenger API for Instagram through a Facebook Page (graph.facebook.com, the Page's token) works the same:
 * both send to `me/messages` and call with the same webhooks. The callback address and the verify token are set in the
 * Meta app's dashboard (Instagram → Webhooks, the `messages` and `messaging_postbacks` fields).
 *
 * Formats (Meta's documentation; what Messenger and Instagram share is in meta.ts):
 * - sending (`POST /me/messages` with recipient.id and message.text; text in UTF-8 of at most 1,000 bytes; a Bearer
 *   token): https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api
 * - quick replies (at most 13, a title of 20 characters, no messaging_type):
 *   https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api/quick-replies
 * - the typing sign (typing_on): https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api/sender-actions
 * - incoming messages (entry[].id the professional account's id; is_echo, is_deleted, is_unsupported):
 *   https://developers.facebook.com/documentation/instagram-platform/webhooks/examples
 * - error codes (Instagram's 2534xxx among them): https://developers.facebook.com/documentation/business-messaging/messenger-platform/error-codes
 */
import type { ChannelAdapter, SendResult } from "../adapter.js";
import { callProvider, networkFailure, providerText, str } from "./http.js";
import { bearer, fetchMessagingMedia, graphSend, graphUrl, MESSAGING_ERRORS, messagingBody, messagingIdOf, messagingTyping, metaHandshake, metaSignatureValid, parseMessaging } from "./meta.js";

const GRAPH = "https://graph.instagram.com";
/** Text in UTF-8 of at most 1,000 bytes. */
export const INSTAGRAM_TEXT_BYTES = 1000;
const QUICK_REPLIES = 13;
const QUICK_REPLY_TITLE = 20;

const accountOf = (settings: Record<string, string | number | boolean | null>) => str(settings.accountId).trim();
const messagesUrl = (settings: Record<string, string | number | boolean | null>) => graphUrl(settings, GRAPH, str(settings.messagesPath, "me/messages").trim() || "me/messages");

/**
 * A text cut into pieces of at most `maxBytes` UTF-8 bytes, at a line break or a space where one is near, never inside
 * a character. The core splits at 500 characters (1,000 bytes for any text of two bytes a character or less); only
 * scripts of three bytes a character (Chinese, Japanese) are cut again here.
 */
export function byBytes(text: string, maxBytes: number): string[] {
  const out: string[] = [];
  let rest = text;
  while (Buffer.byteLength(rest, "utf8") > maxBytes) {
    const chars = [...rest];
    let bytes = 0;
    let n = 0;
    while (n < chars.length && bytes + Buffer.byteLength(chars[n]!, "utf8") <= maxBytes) bytes += Buffer.byteLength(chars[n++]!, "utf8");
    if (n === 0) break;
    const head = chars.slice(0, n).join("");
    const cut = Math.max(head.lastIndexOf("\n"), head.lastIndexOf(" "));
    const at = cut > head.length / 2 ? cut + 1 : head.length;
    out.push(head.slice(0, at).trimEnd());
    rest = rest.slice(at).trimStart();
  }
  if (rest) out.push(rest);
  return out;
}

export const instagram: ChannelAdapter = {
  id: "instagram",
  title: "Instagram (direct messages)",
  docsUrl: "https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api",
  fields: [
    { name: "accountId", kind: "text", label: "Instagram account ID", required: true, default: null, help: "The professional account's Instagram ID (the Meta app's Instagram settings list it with its token).", helpUrl: "https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login" },
    { name: "accessToken", kind: "secret", label: "Access token", required: true, default: null, sentTo: ["apiBaseUrl"], help: "The account's access token with instagram_business_manage_messages (or, through a Facebook Page, the Page's token).", helpUrl: "https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/get-started" },
    { name: "appSecret", kind: "secret", label: "App secret", required: true, default: null, sentTo: [], help: "The Meta app's secret (Instagram app secret with Instagram Login): it signs each call (X-Hub-Signature-256).", helpUrl: "https://developers.facebook.com/docs/graph-api/webhooks/getting-started" },
    { name: "verifyToken", kind: "generated", label: "Verify token", required: true, default: null, shown: true, sentTo: [], help: "Paste it with the callback address in the Meta app's Instagram webhook settings.", helpUrl: "https://developers.facebook.com/docs/graph-api/webhooks/getting-started" },
    { name: "typing", kind: "boolean", label: "Show \"typing…\"", required: false, default: true, help: "While an answer is written the person sees the typing sign." },
    { name: "apiBaseUrl", advanced: true, kind: "url", label: "Provider address", required: true, default: GRAPH, hosts: ["graph.instagram.com", "graph.facebook.com"], help: "graph.instagram.com (Instagram Login), or graph.facebook.com through a Facebook Page." },
    { name: "apiVersion", advanced: true, kind: "text", label: "API version", required: false, default: "v24.0", help: "Meta retires versions: use one listed as current in the Graph API changelog." },
    { name: "messagesPath", advanced: true, kind: "text", label: "Send path", required: true, default: "me/messages", help: "Path of the send call after the version: me/messages (the token's own account), or the account's id followed by /messages." },
  ],
  capabilities: (conn) => ({
    // 1,000 bytes of UTF-8: 500 characters fit for any text of up to two bytes a character; send cuts longer ones.
    maxText: 500,
    markup: "plain",
    replyWindowHours: 24,
    buttons: QUICK_REPLIES,
    buttonLabelMax: QUICK_REPLY_TITLE,
    // [U: Meta lists about 100 text calls a second per account; this stays well below.]
    perSecond: 20,
    perChatPerSecond: 1,
    register: false,
    simulate: false,
    typing: conn.settings.typing !== false,
    reopen: false,
    media: true,
  }),
  typingRepeatMs: 15_000,
  evidence: [
    { capability: "verify", kind: "unit_test", note: "X-Hub-Signature-256 over the raw body with the app secret, in constant time; the verify-token handshake" },
    { capability: "receive", kind: "unit_test", note: "message ids (mid); text, quick reply and postback as options, each attachment a message; echoes, deleted messages and other accounts dropped, unsupported ones an unread kind" },
    { capability: "send", kind: "unit_test", note: "POST me/messages with a Bearer token, against a local stand-in of the Graph API" },
    { capability: "markup", kind: "unit_test", note: "plain text: Instagram shows no markup" },
    { capability: "split", kind: "unit_test", note: "500 characters between paragraphs, then 1,000 bytes of UTF-8 for scripts of three bytes a character" },
    { capability: "choices", kind: "unit_test", note: "quick replies (up to 13, titles cut at 20 characters) with opaque payloads" },
    { capability: "retry", kind: "unit_test", note: "rate-limit and temporary codes (4, 32, 613…), is_transient and 5xx wait and try again" },
    { capability: "opt_out", kind: "unit_test", note: "551, 200/1545041 and 200/2534041 (the person cannot or will not receive messages) stop sending" },
    { capability: "reply_window", kind: "unit_test", note: "10/2534022 and 10/2018278: a reply after 24 hours is kept until the person writes again" },
    { capability: "register", kind: "blocked", note: "the callback address and verify token are set in the Meta app's dashboard, not from the server" },
    { capability: "check", kind: "unit_test", note: "GET me with the token" },
    { capability: "typing", kind: "unit_test", note: "sender_action typing_on, alone with the recipient" },
    { capability: "media", kind: "unit_test", note: "an image or file's address from the webhook, fetched from Meta's CDN hosts without the token; gone (404) is null" },
    { capability: "reopen", kind: "blocked", note: "not in this version: after 24 hours only a person's reply tagged HUMAN_AGENT (7 days) may go, which needs Meta's approval of that permission" },
  ],
  handshake: (req, conn) => metaHandshake(req, conn.secrets.verifyToken),
  verify: (req, conn) => metaSignatureValid(req, conn.secrets.appSecret),
  parse: (req, conn) => ({ messages: parseMessaging(req, "instagram", accountOf(conn.settings)) }),
  send: async (conn, msg, signal): Promise<SendResult> => {
    const token = conn.secrets.accessToken;
    if (!token) return { ok: false, retry: false, error: "no access token" };
    const pieces = byBytes(msg.text, INSTAGRAM_TEXT_BYTES);
    let first: string | null = null;
    for (const [i, text] of pieces.entries()) {
      // The options go with the last piece, under the words they answer.
      const last = i === pieces.length - 1;
      const body = messagingBody({ address: msg.address, text, choices: last ? msg.choices : undefined }, { labelMax: QUICK_REPLY_TITLE, maxReplies: QUICK_REPLIES, messagingType: false });
      const r = await graphSend(conn, messagesUrl(conn.settings), bearer(token), body, MESSAGING_ERRORS, messagingIdOf, signal);
      if (!r.ok) {
        // A later piece failed after the first reached the person: not tried again (that would repeat what they read).
        return i === 0 ? r : { ok: false, retry: false, error: `${r.error} (after ${i} of ${pieces.length} parts were delivered)` };
      }
      first ??= r.id;
    }
    return { ok: true, id: first };
  },
  typing: (conn, address, signal) => messagingTyping(conn, messagesUrl(conn.settings), conn.secrets.accessToken, address, signal),
  fetchMedia: (conn, media, maxBytes, signal) => fetchMessagingMedia(conn, media, maxBytes, signal),
  account: (conn) => accountOf(conn.settings) || null,
  check: async (conn, signal) => {
    const token = conn.secrets.accessToken;
    if (!token) return { ok: false, code: "missing_fields", detail: "accessToken" };
    try {
      const res = await callProvider(conn, graphUrl(conn.settings, GRAPH, "me?fields=id,username"), { method: "GET", headers: bearer(token) }, signal);
      const json = (res.json && typeof res.json === "object" ? res.json : {}) as Record<string, unknown>;
      if (res.status >= 200 && res.status < 300) return { ok: true, code: null, detail: str(json.username) ? `@${providerText(json.username)}` : null };
      return { ok: false, code: "refused", detail: `HTTP ${res.status}: ${providerText((json.error as Record<string, unknown> | undefined)?.message ?? "")}` };
    } catch (err) {
      const f = networkFailure(err, conn.allowPrivate);
      return { ok: false, code: "unreachable", detail: f.ok ? null : f.error };
    }
  },
};
