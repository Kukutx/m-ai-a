/**
 * The channel adapter interface. An adapter is the only part of the server that knows a messaging provider: it
 * checks that a call comes from the provider (verify), turns the call into incoming messages (parse), sends one text
 * (send) and says what the channel can carry (capabilities). The core (core.ts) knows none of them by name: a new
 * provider is one more file in adapters/ and a line in adapters/index.ts. Settings every channel has whatever its
 * provider (CHANNEL_FIELDS) are added to each adapter's own there.
 */
import type { ChannelCapabilities, ChannelEvidence, ChannelField } from "@m-ai-a/protocol";

/** A call from the provider, as received: the body is the raw bytes, which signatures are computed over. */
export interface InboundRequest {
  method: "GET" | "POST";
  url: URL;
  headers: Headers;
  body: Uint8Array;
}

/** A connection with its secrets read: what an adapter needs to verify, parse and send. */
export interface Connection {
  widgetId: string;
  tenantId: string;
  /** Non-secret fields with their defaults applied. */
  settings: Record<string, string | number | boolean | null>;
  /** Secret and generated fields, decrypted; a missing one is absent. */
  secrets: Record<string, string>;
  /** The address the provider calls for this widget. */
  webhookUrl: string;
  /** Whether the server may call addresses on private networks (OUTBOUND_ALLOW_PRIVATE_NETWORKS: tests, self-hosted gateways). */
  allowPrivate: boolean;
  /**
   * The hosts calls to the provider may reach, https:// only (in production: the provider's own and CHANNEL_PROVIDER_HOSTS);
   * null or absent: any (development, or private networks allowed).
   */
  hosts?: readonly string[] | null;
}

/**
 * Kinds of message that are not words. Each gets one polite line per conversation, except a photo or a document sent
 * to the person of the team handling the chat where the widget lets files reach a person (1.0.55).
 */
export const UNREAD_KINDS = ["image", "audio", "video", "file", "location", "contact", "sticker", "other"] as const;
export type UnreadKind = (typeof UNREAD_KINDS)[number];

/**
 * `text`: words to answer. `start`: the person opened the chat without a question (a bot's start button): the
 * greeting is the answer. `choice`: the person picked an option the server sent; `text` is its opaque id. `reopen`
 * (1.0.55): the person pressed the button of the provider's message that asked them to write again (`reopen()`): what
 * was kept for them goes out, and nothing is asked. A kind not read (a photo, a file…) may carry the person's words with
 * it (`text`: a caption): they are answered, and the attachment itself is said not to be read.
 */
/** `moved`: the person moved to another number (WhatsApp `user_changed_number`): the old address's thread ends (1.0.55). */
export type InboundKind = "text" | "start" | "choice" | "reopen" | "moved" | UnreadKind;

export interface InboundMessage {
  /** The provider's id of the message: a call repeated by the provider carries the same one. */
  id: string;
  /** Where replies go (a phone number, a chat id): the thread's address. */
  address: string;
  /** The sender's display name, if the provider gives one. */
  name: string | null;
  kind: InboundKind;
  text: string | null;
  /** When the person sent it, by the provider's clock; when it arrived for a press the provider gives no time (`pressesUntimed`). */
  sentAt: Date;
  /** The language of the person's app, when the provider says it (Telegram's language_code): as a browser's language. */
  locale?: string | null | undefined;
  /** A photo or document: how the provider names it, to fetch it later (fetchMedia); `text` is its caption, if any (1.0.55). */
  media?: InboundMedia | undefined;
}

/** A file the person sent, as the provider names it: an id, or an address of the provider's. */
export interface InboundMedia {
  ref: string;
  /** The type the provider says (image/jpeg, application/pdf…); checked again on the bytes. */
  mime: string | null;
  /** The file's name, for a document. */
  name: string | null;
}

/** A file fetched from the provider. */
export interface FetchedMedia {
  data: Uint8Array;
  /** The type the provider's answer says; the bytes decide. */
  mime: string | null;
}

export interface ParseResult {
  messages: InboundMessage[];
  /** What to answer the provider instead of a plain 200 (some providers take an action in the answer). */
  response?: { status?: number; body: string; contentType: string } | undefined;
}

/** One option sent with a text: the id is opaque (never the person's words); the label is what they see. */
export interface Choice {
  id: string;
  label: string;
}

export type SendResult =
  | { ok: true; id: string | null }
  | {
      ok: false;
      /** Worth trying again later (a network error, the provider busy or limiting). */
      retry: boolean;
      /** How long the provider asked to wait. */
      retryAfterMs?: number | undefined;
      /** The reply window closed: keep the text until the person writes again. */
      windowClosed?: boolean | undefined;
      /** The person blocked the channel or asked for nothing more. */
      optedOut?: boolean | undefined;
      /** No answer came (a network failure, a timeout): the provider may have taken the message (1.0.55). */
      unanswered?: boolean | undefined;
      /** What went wrong, without secrets, for the console. */
      error: string;
    };

/** What registering, checking or testing at the provider found. */
export interface ActionResult {
  ok: boolean;
  code: string | null;
  detail: string | null;
  /** Read-only settings learned (a bot's user name, say), saved with the connection. */
  settings?: Record<string, string | number | boolean | null> | undefined;
}

export interface ChannelAdapter {
  /** Stable id, stored with the connection. */
  readonly id: string;
  readonly title: string;
  readonly docsUrl: string;
  /** No outside service calls the server (the simulator): its address need not be https://. */
  readonly local?: boolean;
  readonly fields: readonly ChannelField[];
  capabilities(conn: Pick<Connection, "settings">): ChannelCapabilities;
  /** A first handshake the provider makes with GET (a verify token echoed back); null = not this adapter's. */
  handshake?(req: InboundRequest, conn: Connection): { status: number; body: string } | null;
  /** True only when the call really comes from the provider. Runs before anything is stored. */
  verify(req: InboundRequest, conn: Connection): boolean;
  parse(req: InboundRequest, conn: Connection): ParseResult;
  /**
   * Sends one text. `choices` (only when they fit `capabilities().buttons` and `buttonLabelMax`) go as the provider's
   * buttons; `menu`, in the person's language, labels the button that opens them where the provider needs one (a
   * WhatsApp list).
   */
  send(conn: Connection, msg: { address: string; text: string; choices?: Choice[] | undefined; menu?: string | undefined }, signal: AbortSignal): Promise<SendResult>;
  /** Set this server's address at the provider, when the provider allows it from here. */
  register?(conn: Connection, signal: AbortSignal): Promise<ActionResult>;
  /** Whether the provider can be reached with these settings. */
  check?(conn: Connection, signal: AbortSignal): Promise<ActionResult>;
  /** Remove this server's address at the provider (the channel is deleted); best effort. */
  unregister?(conn: Connection, signal: AbortSignal): Promise<ActionResult>;
  /** Who the secrets act as at the provider (a Telegram bot's id): another one is another account, whose address comes off. */
  account?(conn: Pick<Connection, "secrets" | "settings">): string | null;
  /**
   * Show the person that an answer is being written (where `capabilities().typing`); failures are ignored. `replyTo`:
   * the provider's id of the person's latest message (WhatsApp shows the sign on it).
   */
  typing?(conn: Connection, address: string, signal: AbortSignal, replyTo?: string | null): Promise<void>;
  /** How often the sign is shown again while the answer is written (ms; default 4,500: Telegram shows it for 5 s). */
  readonly typingRepeatMs?: number;
  /** The provider gives a pressed option no time of its own (Telegram): its `sentAt` is when it arrived (1.0.56). */
  readonly pressesUntimed?: boolean;
  /** Take the buttons off a message once the person pressed one, so old options cannot be pressed again (1.0.55). */
  clearChoices?(conn: Connection, address: string, messageId: string, signal: AbortSignal): Promise<void>;
  /**
   * Reopen the chat after the reply window closed (where `capabilities().reopen`): a message the provider lets a
   * business send then (WhatsApp: an approved template, billed). The kept replies go once the person answers (1.0.55).
   */
  reopen?(conn: Connection, address: string, signal: AbortSignal): Promise<SendResult>;
  /**
   * Whether an address is a chat other people read too (a Telegram group): a person's copy of their data, or its
   * erasure, is not done there (1.0.55). Absent: every chat is private.
   */
  shared?(address: string): boolean;
  /** Fetch a photo or document the person sent (where `capabilities().media`), at most `maxBytes`; null when the provider has it no more. */
  fetchMedia?(conn: Connection, media: InboundMedia, maxBytes: number, signal: AbortSignal): Promise<FetchedMedia | null>;
  /** The adapter's test record: one entry for each of EVIDENCE_TOPICS (channelText.test.ts checks it). */
  readonly evidence: readonly ChannelEvidence[];
}

/** What every adapter's test record covers. */
export const EVIDENCE_TOPICS = ["verify", "receive", "send", "markup", "split", "choices", "retry", "opt_out", "reply_window", "register", "check", "typing", "media", "reopen"] as const;

/**
 * Settings every channel has, whatever its provider (1.0.55), drawn in the same form after the adapter's own:
 * - `handoffWait`: how long a request for a person waits. `limit` (the default, as on the website): the assistant's
 *   wait limit, then the person is told the team is busy, with the office's contacts. `queue`: it stays in the Inbox
 *   until someone of the team answers, and the person is told the answer comes in this chat, so they may close the app:
 *   someone on a messaging app is not watching a page.
 * - `dataCommands`: the person may ask in the chat for a copy of their conversations or erase them (after a
 *   confirmation), as the website chat lets a visitor delete a conversation. Off unless switched on (also for
 *   connections saved before 1.0.55). `exportsPerDay`: copies one person may ask for in 24 hours (1).
 */
export const CHANNEL_FIELDS: readonly ChannelField[] = [
  {
    name: "handoffWait",
    kind: "choice",
    label: "Waiting for a person",
    required: true,
    default: "limit",
    options: ["limit", "queue"],
    help: "limit: after the assistant's wait limit the person is told the team is busy, with the office's contacts. queue: the request stays in the Inbox until someone answers, and the person is told the answer comes in this chat.",
  },
  {
    name: "dataCommands",
    kind: "boolean",
    label: "Copy and erasure by chat command",
    required: false,
    default: false,
    help: "The person may write «export» for a copy of their conversations in this chat (the last 30 days), or «delete my data» to erase them and their contact after a confirmation.",
  },
  {
    name: "exportsPerDay",
    kind: "number",
    label: "Copies a day per person",
    required: false,
    default: 1,
    help: "With copy and erasure by chat command: how many copies one person can ask for in 24 hours.",
  },
];

/** Retryable HTTP statuses of a provider: limited, or failing for now. */
export const retryableStatus = (status: number) => status === 408 || status === 425 || status === 429 || status >= 500;

/**
 * The fields required only with some settings: those whose `neededWith` holds (an app secret with the signature check),
 * a setting left empty counting as its default. The console reads the same fields (views/channels.js).
 */
export function requiredFor(adapter: Pick<ChannelAdapter, "fields">, settings: Connection["settings"]): string[] {
  const valueOf = (name: string) => {
    const v = settings[name];
    const value = v === null || v === undefined || (typeof v === "string" && v.trim() === "") ? (adapter.fields.find((f) => f.name === name)?.default ?? null) : v;
    return value === null || value === undefined ? "" : String(value).trim();
  };
  return adapter.fields
    .filter((f) => f.neededWith && (f.neededWith.value === undefined ? valueOf(f.neededWith.field) !== "" : valueOf(f.neededWith.field) === f.neededWith.value))
    .map((f) => f.name);
}
