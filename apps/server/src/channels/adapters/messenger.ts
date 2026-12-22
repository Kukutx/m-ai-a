/**
 * Messenger through the Messenger Platform: a Facebook Page's conversations, with the Page's access token. The Page's
 * id, the token and the Meta app's secret are the connection; the callback address and the verify token are set in the
 * Meta app's dashboard (Messenger → Webhooks, the `messages` and `messaging_postbacks` fields).
 *
 * Formats (Meta's documentation; what Messenger and Instagram share is in meta.ts):
 * - sending, `POST /{PAGE-ID}/messages` with recipient.id, messaging_type RESPONSE and message.text:
 *   https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages
 * - quick replies (at most 13, a title of 20 characters, a payload back in the webhook):
 *   https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages/quick-replies
 * - the typing sign (`sender_action: typing_on`, alone with the recipient):
 *   https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages/sender-actions
 * - incoming messages and their attachments:
 *   https://developers.facebook.com/documentation/business-messaging/messenger-platform/webhooks/webhook-events/messages
 * - error codes: https://developers.facebook.com/documentation/business-messaging/messenger-platform/error-codes
 * - the 24-hour window (replies after it need a message tag, not used here): the send-messages page above.
 *
 * Text: at most 2,000 characters [U: the older Send API reference's limit; the current pages say «keep it short»], with
 * no markup (Messenger shows the characters as they are [U]).
 */
import type { ChannelAdapter } from "../adapter.js";
import { callProvider, networkFailure, providerText, str } from "./http.js";
import { bearer, fetchMessagingMedia, graphSend, graphUrl, MESSAGING_ERRORS, messagingBody, messagingIdOf, messagingTyping, metaHandshake, metaSignatureValid, parseMessaging } from "./meta.js";

const GRAPH = "https://graph.facebook.com";
/** Quick replies: at most 13 in one message, a title of 20 characters. */
const QUICK_REPLIES = 13;
const QUICK_REPLY_TITLE = 20;

const pageOf = (settings: Record<string, string | number | boolean | null>) => str(settings.pageId).trim();

export const messenger: ChannelAdapter = {
  id: "messenger",
  title: "Messenger (Facebook Page)",
  docsUrl: "https://developers.facebook.com/documentation/business-messaging/messenger-platform",
  fields: [
    { name: "pageId", kind: "text", label: "Page ID", required: true, default: null, help: "The Facebook Page's ID (Page → About → Page transparency, or the Meta app's Messenger settings).", helpUrl: "https://developers.facebook.com/documentation/business-messaging/messenger-platform/get-started" },
    { name: "pageAccessToken", kind: "secret", label: "Page access token", required: true, default: null, sentTo: ["apiBaseUrl"], help: "A token of the Page with pages_messaging, from the Meta app's Messenger settings (a system user's token does not expire).", helpUrl: "https://developers.facebook.com/documentation/business-messaging/messenger-platform/get-started" },
    { name: "appSecret", kind: "secret", label: "App secret", required: true, default: null, sentTo: [], help: "The Meta app's secret: it signs each call (X-Hub-Signature-256).", helpUrl: "https://developers.facebook.com/docs/graph-api/webhooks/getting-started" },
    { name: "verifyToken", kind: "generated", label: "Verify token", required: true, default: null, shown: true, sentTo: [], help: "Paste it with the callback address in the Meta app's Messenger webhook settings.", helpUrl: "https://developers.facebook.com/docs/graph-api/webhooks/getting-started" },
    { name: "typing", kind: "boolean", label: "Show \"typing…\"", required: false, default: true, help: "While an answer is written the person sees the typing sign." },
    { name: "apiBaseUrl", advanced: true, kind: "url", label: "Provider address", required: true, default: GRAPH, hosts: ["graph.facebook.com"], help: "Meta's Graph API." },
    { name: "apiVersion", advanced: true, kind: "text", label: "API version", required: false, default: "v24.0", help: "Meta retires versions: use one listed as current in the Graph API changelog." },
  ],
  capabilities: (conn) => ({
    maxText: 2000,
    markup: "plain",
    replyWindowHours: 24,
    buttons: QUICK_REPLIES,
    buttonLabelMax: QUICK_REPLY_TITLE,
    // [U: Meta documents no per-second figure for a Page; this stays well below its limits.]
    perSecond: 20,
    perChatPerSecond: 1,
    register: false,
    simulate: false,
    typing: conn.settings.typing !== false,
    reopen: false,
    media: true,
  }),
  // A typing sign is shown for about 20 seconds [U]: renewed well before.
  typingRepeatMs: 15_000,
  // The test record: automated tests only so far (channelMetaAdapters.test.ts); "real_account" once tried on a Page.
  evidence: [
    { capability: "verify", kind: "unit_test", note: "X-Hub-Signature-256 over the raw body with the app secret, in constant time; the verify-token handshake" },
    { capability: "receive", kind: "unit_test", note: "message ids (mid); text, quick reply and postback as options, each attachment a message; echoes, deletions, reads and other Pages dropped" },
    { capability: "send", kind: "unit_test", note: "POST {pageId}/messages with messaging_type RESPONSE and a Bearer token, against a local stand-in of the Graph API" },
    { capability: "markup", kind: "unit_test", note: "plain text: Messenger shows no markup" },
    { capability: "split", kind: "unit_test", note: "at 2,000 characters between paragraphs (the core's split, by the capabilities)" },
    { capability: "choices", kind: "unit_test", note: "quick replies (up to 13, titles cut at 20 characters) with opaque payloads" },
    { capability: "retry", kind: "unit_test", note: "rate-limit and temporary codes (4, 32, 613…), is_transient and 5xx wait and try again" },
    { capability: "opt_out", kind: "unit_test", note: "551 and 200/1545041 (the person cannot receive the Page's messages) stop sending" },
    { capability: "reply_window", kind: "unit_test", note: "10/2018278: a reply after 24 hours is kept until the person writes again" },
    { capability: "register", kind: "blocked", note: "the callback address and verify token are set in the Meta app's dashboard, not from the server" },
    { capability: "check", kind: "unit_test", note: "GET of the Page id with the token" },
    { capability: "typing", kind: "unit_test", note: "sender_action typing_on, alone with the recipient" },
    { capability: "media", kind: "unit_test", note: "an image or file's address from the webhook, fetched from Meta's CDN hosts without the token; gone (404) is null" },
    { capability: "reopen", kind: "blocked", note: "not in this version: after 24 hours Messenger takes only tagged messages, which Meta restricts to listed uses" },
  ],
  handshake: (req, conn) => metaHandshake(req, conn.secrets.verifyToken),
  verify: (req, conn) => metaSignatureValid(req, conn.secrets.appSecret),
  parse: (req, conn) => ({ messages: parseMessaging(req, "page", pageOf(conn.settings)) }),
  send: (conn, msg, signal) => {
    const token = conn.secrets.pageAccessToken;
    if (!token) return Promise.resolve({ ok: false, retry: false, error: "no page access token" });
    const url = graphUrl(conn.settings, GRAPH, `${encodeURIComponent(pageOf(conn.settings))}/messages`);
    const body = messagingBody(msg, { labelMax: QUICK_REPLY_TITLE, maxReplies: QUICK_REPLIES, messagingType: true });
    return graphSend(conn, url, bearer(token), body, MESSAGING_ERRORS, messagingIdOf, signal);
  },
  typing: (conn, address, signal) =>
    messagingTyping(conn, graphUrl(conn.settings, GRAPH, `${encodeURIComponent(pageOf(conn.settings))}/messages`), conn.secrets.pageAccessToken, address, signal),
  fetchMedia: (conn, media, maxBytes, signal) => fetchMessagingMedia(conn, media, maxBytes, signal),
  account: (conn) => pageOf(conn.settings) || null,
  check: async (conn, signal) => {
    const token = conn.secrets.pageAccessToken;
    if (!token) return { ok: false, code: "missing_fields", detail: "pageAccessToken" };
    const url = graphUrl(conn.settings, GRAPH, `${encodeURIComponent(pageOf(conn.settings))}?fields=name`);
    try {
      const res = await callProvider(conn, url, { method: "GET", headers: bearer(token) }, signal);
      const json = (res.json && typeof res.json === "object" ? res.json : {}) as Record<string, unknown>;
      if (res.status >= 200 && res.status < 300) return { ok: true, code: null, detail: providerText(json.name ?? "") || null };
      return { ok: false, code: "refused", detail: `HTTP ${res.status}: ${providerText((json.error as Record<string, unknown> | undefined)?.message ?? "")}` };
    } catch (err) {
      const f = networkFailure(err, conn.allowPrivate);
      return { ok: false, code: "unreachable", detail: f.ok ? null : f.error };
    }
  },
};
