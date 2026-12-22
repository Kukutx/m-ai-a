/**
 * What Meta's Graph-based channels share (WhatsApp's Cloud API format, Messenger, Instagram): the signature of each
 * call, the first handshake, the Graph API's errors as send results, and the `messaging` webhooks and Send API of
 * Messenger and Instagram, which have the same shape.
 *
 * Formats (Meta's documentation):
 * - the signature (X-Hub-Signature-256, HMAC-SHA256 of the raw body with the app secret) and the handshake
 *   (hub.mode, hub.verify_token, hub.challenge): https://developers.facebook.com/docs/graph-api/webhooks/getting-started
 * - Messenger's `messages` webhook (entry[].messaging[]: sender, recipient, timestamp, message.mid, text,
 *   quick_reply.payload, attachments[].type and payload.url, is_echo):
 *   https://developers.facebook.com/documentation/business-messaging/messenger-platform/webhooks/webhook-events/messages
 * - Instagram's (the same shape, `object: "instagram"`, entry[].id the professional account's id, is_deleted,
 *   is_unsupported, postback): https://developers.facebook.com/documentation/instagram-platform/webhooks/examples
 * - sending (recipient.id, message.text, quick_replies: at most 13, a title of 20 characters) and sender actions
 *   (typing_on, alone with the recipient): https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages
 *   and https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages/sender-actions
 * - error codes: https://developers.facebook.com/documentation/business-messaging/messenger-platform/error-codes
 */
import type { Connection, FetchedMedia, InboundKind, InboundMedia, InboundMessage, InboundRequest, SendResult } from "../adapter.js";
import { retryableStatus } from "../adapter.js";
import { callProvider, downloadFromProvider, hmacSha256Hex, networkFailure, providerText, retryAfterMs, sameSecret, str, type ProviderAnswer } from "./http.js";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? (v as Obj[]) : []);

export const META_SIGNATURE_HEADER = "x-hub-signature-256";

/** True only when the call carries Meta's signature of its raw body made with `appSecret`, compared in constant time. */
export function metaSignatureValid(req: InboundRequest, appSecret: string | undefined): boolean {
  if (!appSecret) return false;
  return sameSecret(req.headers.get(META_SIGNATURE_HEADER), `sha256=${hmacSha256Hex(appSecret, req.body)}`);
}

/**
 * Meta's first handshake (a GET with hub.mode=subscribe, hub.verify_token and hub.challenge): the challenge echoed
 * back for the right token, 403 otherwise; null when the call is not a handshake.
 */
export function metaHandshake(req: InboundRequest, verifyToken: string | undefined): { status: number; body: string } | null {
  const q = req.url.searchParams;
  if (q.get("hub.mode") === null && q.get("hub.verify_token") === null) return null;
  if (q.get("hub.mode") === "subscribe" && sameSecret(q.get("hub.verify_token"), verifyToken)) return { status: 200, body: q.get("hub.challenge") ?? "" };
  return { status: 403, body: "forbidden" };
}

/** `Authorization: Bearer <token>`, the Graph API's way to carry a token outside the address (none without a token). */
export const bearer = (token: string | undefined): Record<string, string> => (token ? { Authorization: `Bearer ${token}` } : {});

/**
 * Which Graph API errors mean what, by `code` (any subcode) or `"code/subcode"`. Anything else is a permanent failure,
 * except a 408, 425, 429 or 5xx answer and an error Meta marks `is_transient`, which wait and try again.
 */
export interface GraphErrorCodes {
  /** Wait and try again: limits, a temporary failure. */
  retry: ReadonlySet<number | string>;
  /** The reply window closed: the text is kept until the person writes again. */
  windowClosed: ReadonlySet<number | string>;
  /** The person blocked the business or cannot receive its messages: nothing more is sent until they write. */
  optedOut: ReadonlySet<number | string>;
}

const listed = (set: ReadonlySet<number | string>, code: number, sub: number | null) => set.has(code) || (sub !== null && set.has(`${code}/${sub}`));

/** A Graph API error answer as a failed send: the provider's words, without secrets, and what to do next. */
export function graphFailure(res: ProviderAnswer, codes: GraphErrorCodes): Extract<SendResult, { ok: false }> {
  const e = obj(obj(res.json).error);
  const code = Number(e.code);
  const rawSub = Number(e.error_subcode);
  const sub = Number.isFinite(rawSub) && rawSub > 0 ? rawSub : null;
  const detail = providerText(e.message ?? obj(e.error_data).details ?? `HTTP ${res.status}`);
  const error = `HTTP ${res.status}${Number.isFinite(code) ? ` (${code}${sub !== null ? `/${sub}` : ""})` : ""}: ${detail}`;
  if (Number.isFinite(code)) {
    if (listed(codes.windowClosed, code, sub)) return { ok: false, retry: false, windowClosed: true, error };
    if (listed(codes.optedOut, code, sub)) return { ok: false, retry: false, optedOut: true, error };
    if (listed(codes.retry, code, sub)) return { ok: false, retry: true, retryAfterMs: retryAfterMs(res.headers), error };
  }
  if (e.is_transient === true || retryableStatus(res.status)) return { ok: false, retry: true, retryAfterMs: retryAfterMs(res.headers), error };
  return { ok: false, retry: false, error };
}

/**
 * One POST to a Graph send endpoint: the provider's id of what was sent (`idOf` reads it from the answer), or the
 * failure as `codes` say. A network failure is tried again later.
 */
export async function graphSend(
  conn: Pick<Connection, "allowPrivate" | "hosts">,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  codes: GraphErrorCodes,
  idOf: (json: unknown) => string | null,
  signal?: AbortSignal,
): Promise<SendResult> {
  let res: ProviderAnswer;
  try {
    res = await callProvider(conn, url, { method: "POST", headers, json: body }, signal);
  } catch (err) {
    return networkFailure(err, conn.allowPrivate);
  }
  if (res.status >= 200 && res.status < 300) return { ok: true, id: idOf(res.json) };
  return graphFailure(res, codes);
}

// ------------------------------------------------------------------ Messenger and Instagram (the `messaging` shape)

/** Error codes of the Messenger Platform's Send API, Instagram's included (Meta's common error codes). */
export const MESSAGING_ERRORS: GraphErrorCodes = {
  // Unknown or temporary errors, application and page limits, «too many actions», sending too fast.
  retry: new Set<number | string>([1, 2, 4, 17, 32, 613, "9/2018352"]),
  // «This message is sent outside of allowed window» (Messenger; Instagram's 2534022).
  windowClosed: new Set<number | string>(["10/2018278", "10/2018065", "10/2534022"]),
  // The person blocked the page, cannot receive its messages now, or turned off messages from businesses.
  optedOut: new Set<number | string>([551, "200/1545041", "10/2018108", "200/2534041"]),
};

/** The message id of a Send API answer (`{ recipient_id, message_id }`). */
export const messagingIdOf = (json: unknown): string | null => str(obj(json).message_id) || null;

/** Where an attachment of each type goes: a photo or a document can reach a person of the team (media). */
const ATTACHMENT_KIND: Record<string, { kind: InboundKind; media: boolean }> = {
  image: { kind: "image", media: true },
  file: { kind: "file", media: true },
  video: { kind: "video", media: false },
  audio: { kind: "audio", media: false },
  sticker: { kind: "sticker", media: false },
  like_heart: { kind: "sticker", media: false },
  location: { kind: "location", media: false },
};

/**
 * The messages of a `messaging` webhook (Messenger: `object: "page"`; Instagram: `object: "instagram"`) for the account
 * `accountId` (the page's, or the Instagram professional account's id): words, an option picked (a quick reply's or a
 * postback's payload), and one message per attachment (a photo or a document with its address at Meta, to fetch). The
 * business's own messages (echoes), deletions, reads, deliveries and reactions are left out; a message Meta cannot show
 * the business is an unread kind. Never throws on a body it cannot read.
 */
export function parseMessaging(req: InboundRequest, object: string, accountId: string): InboundMessage[] {
  let body: Obj;
  try {
    body = obj(JSON.parse(new TextDecoder().decode(req.body)));
  } catch {
    return [];
  }
  if (str(body.object) !== object || !accountId) return [];
  const out: InboundMessage[] = [];
  for (const entry of arr(body.entry)) {
    // An app can serve several accounts: only this channel's is read here.
    if (str(entry.id) !== accountId) continue;
    for (const ev of arr(entry.messaging)) {
      const from = str(obj(ev.sender).id);
      // The person writes to the account: a call the account sent itself (or to someone else) is not a question.
      if (!from || from === accountId || str(obj(ev.recipient).id) !== accountId) continue;
      const ms = Number(ev.timestamp);
      const sentAt = Number.isFinite(ms) && ms > 0 ? new Date(ms) : new Date();
      const base = { address: from, name: null, sentAt };
      if (ev.postback) {
        const p = obj(ev.postback);
        const payload = str(p.payload);
        if (!payload) continue;
        out.push({ ...base, id: str(p.mid) || `${from}:${str(ev.timestamp)}:postback`, kind: "choice", text: payload });
        continue;
      }
      if (!ev.message) continue;
      const m = obj(ev.message);
      const id = str(m.mid);
      if (!id || m.is_echo === true || m.is_deleted === true) continue;
      const reply = str(obj(m.quick_reply).payload);
      if (reply) {
        out.push({ ...base, id, kind: "choice", text: reply });
        continue;
      }
      const text = typeof m.text === "string" ? m.text : null;
      const attachments = arr(m.attachments);
      if (!attachments.length) {
        if (m.is_unsupported === true) out.push({ ...base, id, kind: "other", text: null });
        else if (text !== null) out.push({ ...base, id, kind: "text", text });
        continue;
      }
      // Each attachment is a message of its own (a person may send several photos at once); the first keeps the id.
      attachments.forEach((a, i) => {
        const type = ATTACHMENT_KIND[str(a.type)] ?? { kind: "other" as const, media: false };
        const url = str(obj(a.payload).url);
        out.push({
          ...base,
          id: i === 0 ? id : `${id}#${i + 1}`,
          kind: type.kind,
          text: i === 0 ? text : null,
          ...(type.media && /^https?:\/\//i.test(url) ? { media: { ref: url, mime: null, name: str(obj(a.payload).title) || null } } : {}),
        });
      });
    }
  }
  return out;
}

/** The Send API's body: the text, with the options as quick replies (a title cut to `labelMax` characters). */
export function messagingBody(
  msg: { address: string; text: string; choices?: { id: string; label: string }[] | undefined },
  opts: { labelMax: number; maxReplies: number; messagingType: boolean },
): Record<string, unknown> {
  const replies = (msg.choices ?? []).slice(0, opts.maxReplies).map((c) => ({ content_type: "text", title: [...c.label].slice(0, opts.labelMax).join(""), payload: c.id }));
  return {
    recipient: { id: msg.address },
    ...(opts.messagingType ? { messaging_type: "RESPONSE" } : {}),
    message: { text: msg.text, ...(replies.length ? { quick_replies: replies } : {}) },
  };
}

/** Show the person that an answer is being written: `typing_on`, alone with the recipient (a failure is ignored by the core). */
export async function messagingTyping(conn: Connection, url: string, token: string | undefined, address: string, signal: AbortSignal): Promise<void> {
  if (!token) return;
  await callProvider(conn, url, { method: "POST", headers: bearer(token), json: { recipient: { id: address }, sender_action: "typing_on" } }, signal);
}

/**
 * The hosts Meta serves the files people send from (its CDNs). Asked without the token: the address Meta gives in the
 * webhook is signed and expires [U: how long].
 */
export const META_MEDIA_HOSTS: readonly string[] = ["*.fbcdn.net", "*.fbsbx.com", "*.cdninstagram.com"];

/** A photo or document a person sent, fetched from the address the webhook gave; null when Meta has it no more. */
export async function fetchMessagingMedia(conn: Connection, media: InboundMedia, maxBytes: number, signal: AbortSignal): Promise<FetchedMedia | null> {
  if (!/^https?:\/\//i.test(media.ref)) return null;
  return downloadFromProvider(conn, media.ref, { maxBytes, hosts: META_MEDIA_HOSTS }, signal);
}

/** The Graph API's address of a path under its version: `{base}/{version}/{path}`. */
export function graphUrl(settings: Connection["settings"], fallbackBase: string, path: string): string {
  const base = str(settings.apiBaseUrl, fallbackBase).replace(/\/+$/, "");
  const version = str(settings.apiVersion).trim();
  return `${base}/${version ? `${encodeURIComponent(version)}/` : ""}${path.replace(/^\/+/, "")}`;
}
