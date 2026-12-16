/**
 * The channel adapter interface. An adapter is the only part of the server that knows a messaging provider: it
 * checks that a call comes from the provider (verify), turns the call into incoming messages (parse), sends one text
 * (send) and says what the channel can carry (capabilities). The core (core.ts) knows none of them by name: a new
 * provider is one more file in adapters/ and a line in adapters/index.ts.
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

/** Kinds of message the first version does not read: each gets one polite line per conversation. */
export const UNREAD_KINDS = ["image", "audio", "video", "file", "location", "contact", "sticker", "other"] as const;
export type UnreadKind = (typeof UNREAD_KINDS)[number];

/**
 * `text`: words to answer. `start`: the person opened the chat without a question (a bot's start button): the
 * greeting is the answer. `choice`: the person picked an option the server sent; `text` is its opaque id.
 */
export type InboundKind = "text" | "start" | "choice" | UnreadKind;

export interface InboundMessage {
  /** The provider's id of the message: a call repeated by the provider carries the same one. */
  id: string;
  /** Where replies go (a phone number, a chat id): the thread's address. */
  address: string;
  /** The sender's display name, if the provider gives one. */
  name: string | null;
  kind: InboundKind;
  text: string | null;
  /** When the person sent it, by the provider's clock. */
  sentAt: Date;
  /** The language of the person's app, when the provider says it (Telegram's language_code): as a browser's language. */
  locale?: string | null | undefined;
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
  /** Fields required only with some settings (an app secret with the signature check, say). */
  requiredFor?(settings: Connection["settings"]): string[];
  /** A first handshake the provider makes with GET (a verify token echoed back); null = not this adapter's. */
  handshake?(req: InboundRequest, conn: Connection): { status: number; body: string } | null;
  /** True only when the call really comes from the provider. Runs before anything is stored. */
  verify(req: InboundRequest, conn: Connection): boolean;
  parse(req: InboundRequest, conn: Connection): ParseResult;
  send(conn: Connection, msg: { address: string; text: string; choices?: Choice[] | undefined }, signal: AbortSignal): Promise<SendResult>;
  /** Set this server's address at the provider, when the provider allows it from here. */
  register?(conn: Connection, signal: AbortSignal): Promise<ActionResult>;
  /** Whether the provider can be reached with these settings. */
  check?(conn: Connection, signal: AbortSignal): Promise<ActionResult>;
  /** Remove this server's address at the provider (the channel is deleted); best effort. */
  unregister?(conn: Connection, signal: AbortSignal): Promise<ActionResult>;
  /** Who the secrets act as at the provider (a Telegram bot's id): another one is another account, whose address comes off. */
  account?(conn: Pick<Connection, "secrets" | "settings">): string | null;
  /** Show the person that an answer is being written (where `capabilities().typing`); failures are ignored. */
  typing?(conn: Connection, address: string, signal: AbortSignal): Promise<void>;
  /** The adapter's test record: one entry for each of EVIDENCE_TOPICS (channelText.test.ts checks it). */
  readonly evidence: readonly ChannelEvidence[];
}

/** What every adapter's test record covers. */
export const EVIDENCE_TOPICS = ["verify", "receive", "send", "markup", "split", "choices", "retry", "opt_out", "reply_window", "register", "check", "typing"] as const;

/** Retryable HTTP statuses of a provider: limited, or failing for now. */
export const retryableStatus = (status: number) => status === 408 || status === 425 || status === 429 || status >= 500;
