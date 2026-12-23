/**
 * Channels beyond the widget (1.0.52): a widget of kind `channel` answers on a messaging service (a chat app such as
 * Telegram or WhatsApp) through an adapter. These are the admin API's shapes; nothing here names a provider: each
 * adapter describes its own connection fields (ChannelField), so a console draws one form for every adapter. A channel
 * is switched on and off with the widget's pause (POST /v1/admin/widgets/{id}/resume and …/pause): a new channel
 * widget starts paused.
 */
import { z } from "zod";
import { because, isStorableText, STORABLE_TEXT_HINT } from "./text.js";

const Id = z.string().min(1).max(64);
const Timestamp = z.string();

/** What a widget is: a chat on a website (the default), or a channel on a messaging service. */
export const WidgetKind = z.enum(["website", "channel"]);
export type WidgetKind = z.infer<typeof WidgetKind>;

/**
 * One connection field an adapter asks for. `secret`: write-only (never returned, only whether it is set).
 * `generated`: made by the server when the connection is created; shown to copy at the provider when `shown`, else
 * only used by the server. `readonly`: filled by the server (by registering, say).
 */
export const ChannelFieldKind = z.enum(["text", "secret", "url", "number", "boolean", "choice", "generated", "readonly"]);
export const ChannelField = z.object({
  name: z.string(),
  kind: ChannelFieldKind,
  /** A short label, English (the console translates it). */
  label: z.string(),
  required: z.boolean(),
  default: z.union([z.string(), z.number(), z.boolean()]).nullable(),
  /** For `choice`. */
  options: z.array(z.string()).optional(),
  /** For `generated`: whether the value is shown to copy at the provider. */
  shown: z.boolean().optional(),
  /** One line on what to enter, English. */
  help: z.string().nullable(),
  /** The provider's page that says where to find the value. */
  helpUrl: z.string().nullable().optional(),
  /** Rarely changed (a gateway's address, an API version): a console may fold it under advanced settings. */
  advanced: z.boolean().optional(),
  /**
   * For `secret` and `generated`: the `url` fields whose address the value is sent to. Moving one of them to another
   * origin clears the saved value unless it is sent again in the same change (a generated one is made again). Absent:
   * every `url` field of the adapter; empty: never sent (it checks the provider's calls).
   */
  sentTo: z.array(z.string()).optional(),
  /** For `generated`: the secrets it goes with. A change of one makes it again (a bot's webhook secret, with its token). */
  renewWith: z.array(z.string()).optional(),
  /**
   * For `url`: the provider's own hosts. In production (NODE_ENV=production) another host needs CHANNEL_PROVIDER_HOSTS,
   * and the address must be https:// on port 443, or on a port listed there as `host:port`.
   */
  hosts: z.array(z.string()).optional(),
  /** Used only while the `choice` field `field` holds `value` (1.0.52): a console shows it only then. */
  onlyWith: z.object({ field: z.string(), value: z.string() }).optional(),
  /**
   * Required while the field `field` holds `value`, or holds anything when `value` is absent (1.0.57), its default
   * counting when it is empty: the server lists it as missing then, and a console says so while the form is typed.
   */
  neededWith: z.object({ field: z.string(), value: z.string().optional() }).optional(),
});
export type ChannelField = z.infer<typeof ChannelField>;

/** What a channel can carry: the console and the core read them. */
export const ChannelCapabilities = z.object({
  /** Longest text of one outgoing message, in UTF-16 units. */
  maxText: z.number().int(),
  /** How bold, italic and links are written: `plain` (none), `stars` (*bold* _italic_), `html` (a small HTML subset). */
  markup: z.enum(["plain", "stars", "html"]),
  /** Hours after the person's last message during which replies may be sent; null = no window. */
  replyWindowHours: z.number().nullable(),
  /** Buttons one message may carry (0 = choices become numbered lines). */
  buttons: z.number().int(),
  /**
   * The longest label a button takes (WhatsApp's reply buttons: 20 characters); null or absent: any. Options that do not
   * all fit, or are more than `buttons`, come as numbered lines (1.0.55).
   */
  buttonLabelMax: z.number().int().nullable().optional(),
  /**
   * The longest text in UTF-8 bytes, where the provider counts bytes and not characters (Instagram: 1,000); texts are
   * split to fit both this and `maxText` (1.0.55). Null or absent: `maxText` only.
   */
  maxTextBytes: z.number().int().nullable().optional(),
  /** Outgoing messages per second for the whole connection, and per chat. */
  perSecond: z.number(),
  perChatPerSecond: z.number().nullable(),
  /** Whether the server can set its own address at the provider (`POST …/channel/register`). */
  register: z.boolean(),
  /** Whether messages can be played as if the provider sent them (`POST …/channel/simulate`): the simulator. */
  simulate: z.boolean(),
  /** Whether the person sees that an answer is being written (Telegram's "typing…"), with the settings as saved. */
  typing: z.boolean(),
  /**
   * Whether a reply written after the reply window closed sends a message that reopens the chat (WhatsApp: an approved
   * template, billed by the provider), with the settings as saved (1.0.55). Absent: false.
   */
  reopen: z.boolean().optional(),
  /** Whether a photo or document the person sends can reach the person of the team handling the chat (1.0.55). Absent: false. */
  media: z.boolean().optional(),
});
export type ChannelCapabilities = z.infer<typeof ChannelCapabilities>;

/**
 * How a capability of an adapter was tried: `real_account` (with a real account of the provider), `simulator` (the
 * simulator adapter through the whole core), `unit_test` (automated tests against the provider's documented formats
 * and a local stand-in of its API), `blocked` (not tried, and why). Release notes list what has a real-account test.
 */
export const ChannelEvidenceKind = z.enum(["real_account", "simulator", "unit_test", "blocked"]);
export const ChannelEvidence = z.object({
  capability: z.string(),
  kind: ChannelEvidenceKind,
  note: z.string(),
});
export type ChannelEvidence = z.infer<typeof ChannelEvidence>;

export const ChannelAdapterInfo = z.object({
  id: z.string(),
  title: z.string(),
  /** The provider's documentation of the format the adapter speaks. */
  docsUrl: z.string(),
  fields: z.array(ChannelField),
  capabilities: ChannelCapabilities,
  /** The adapter's test record: how each capability was tried. */
  evidence: z.array(ChannelEvidence),
});
export type ChannelAdapterInfo = z.infer<typeof ChannelAdapterInfo>;
export const ChannelAdapterList = z.object({ items: z.array(ChannelAdapterInfo) });

const SettingValue = z.union([z.string().max(2048), z.number(), z.boolean(), z.null()]);
const ChannelText = z.string().trim().max(2048).refine(isStorableText, because(STORABLE_TEXT_HINT, "text_unstorable"));

/** Create or change a widget's connection (`PUT /v1/admin/widgets/{id}/channel`). */
export const ChannelConnectionInput = z.object({
  /** An adapter id from `GET /v1/admin/channels/adapters`. Changing it starts the connection again (new generated values). */
  provider: z.string().min(1).max(40),
  /** The adapter's non-secret fields; one left out keeps its saved value (or its default). */
  settings: z.record(z.string().max(64), SettingValue).default({}),
  /** Secret fields: a value replaces the saved one, `null` clears it, one left out is kept. Never returned. */
  secrets: z.record(z.string().max(64), ChannelText.nullable()).default({}),
});
export type ChannelConnectionInput = z.infer<typeof ChannelConnectionInput>;

export const ChannelStatus = z.object({
  /** The provider's last call with a message; null: none yet («waiting for the first message»). */
  lastInAt: Timestamp.nullable(),
  lastOutAt: Timestamp.nullable(),
  /** The last error of a send or a check, without secrets. */
  lastError: z.string().nullable(),
  lastErrorAt: Timestamp.nullable(),
  /**
   * What the last error was about: `register` (the provider did not take this server's address; kept until a register
   * works), `check` (a «Test connection» of the saved values), `send` (one text to one person, or a test message).
   */
  lastErrorAbout: z.enum(["register", "check", "send"]).nullable(),
  /** Messages sent since the first day of this month (UTC): the provider may bill past a free number. */
  sentThisMonth: z.number().int(),
  /** Outgoing texts kept until the person writes again (the reply window had closed), and texts that failed. */
  kept: z.number().int(),
  failed: z.number().int(),
});
export type ChannelStatus = z.infer<typeof ChannelStatus>;

/** The result of registering, checking or testing a connection at the provider. */
export const ChannelActionResult = z.object({
  ok: z.boolean(),
  /** A stable code when it failed (`unreachable`, `refused`, `not_supported`, `not_https`, `window_closed`, `opted_out`, `missing_fields`…). */
  code: z.string().nullable(),
  /** What the provider said, without secrets. */
  detail: z.string().nullable(),
});
export type ChannelActionResult = z.infer<typeof ChannelActionResult>;

export const ChannelConnection = z.object({
  widgetId: Id,
  provider: z.string(),
  /** On: the widget is not paused (the switch is the widget's pause and resume). */
  enabled: z.boolean(),
  settings: z.record(z.string(), SettingValue),
  /** Each secret field: whether a value is saved. */
  secrets: z.record(z.string(), z.boolean()),
  /** Secret fields saved under another SECRET_KEY: enter them again. */
  secretsUnreadable: z.boolean(),
  /** The address the provider calls (this server's PUBLIC_BASE_URL). */
  webhookUrl: z.string(),
  /** Missing required fields, by name: the channel cannot be switched on before they are filled in. */
  missing: z.array(z.string()),
  status: ChannelStatus,
  createdAt: Timestamp,
  updatedAt: Timestamp,
  /**
   * Only in the answer to a save (PUT): a channel that is on was given this server's address at the provider again,
   * because what the provider calls with changed (1.0.52); null when that was not needed.
   */
  register: ChannelActionResult.nullable().optional(),
});
export type ChannelConnection = z.infer<typeof ChannelConnection>;

/**
 * The values the server made that are copied into the provider's console (fields of kind `generated` that are `shown`:
 * WhatsApp's verify token, the simulator's signing secret), by field name (1.0.52). Only from
 * POST /v1/admin/widgets/{id}/channel/reveal, which asks again on a console session in the browser's cookie: a verify
 * token can alone let a gateway's calls in, and the signing secret plays incoming messages.
 */
export const ChannelGenerated = z.object({ generated: z.record(z.string(), z.string()) });
export type ChannelGenerated = z.infer<typeof ChannelGenerated>;


/**
 * Values typed in the form and not saved (1.0.52): tried in place of the saved ones, with the save's rules (a saved
 * secret is not sent to an address moved to another site), and stored nowhere. Left out: the saved connection.
 */
export const ChannelUnsaved = z.object({
  settings: z.record(z.string().max(64), SettingValue).optional(),
  secrets: z.record(z.string().max(64), ChannelText.nullable()).optional(),
});
export type ChannelUnsaved = z.infer<typeof ChannelUnsaved>;

export const ChannelTestRequest = ChannelUnsaved.extend({
  /** The address to send to, as the provider names it (a phone number in international format, a chat id). */
  to: z.string().trim().min(1).max(64),
  text: ChannelText.pipe(z.string().min(1)).optional(),
});

/** A message played as if the provider had sent it (simulator connections only): for demos and tests. */
export const ChannelSimulateRequest = z.object({
  from: z.string().trim().min(1).max(64),
  name: z.string().trim().max(100).nullable().default(null),
  /** The words, or with `kind: "choice"` the id of a button the person pressed. */
  text: z.string().max(4096).refine(isStorableText, because(STORABLE_TEXT_HINT, "text_unstorable")).nullable().default(null),
  /** `choice` (a button), `start` (opened the chat), or a kind the first version does not read (`image`, `audio`…); absent = text. */
  kind: z.string().max(20).optional(),
});

/** One person on a channel widget (search by address: GET /v1/admin/channels/threads). */
export const ChannelThread = z.object({
  id: Id,
  widgetId: Id,
  /** The conversations' subject: `channel:<thread id>` (the address is never in it). */
  subjectId: z.string(),
  provider: z.string(),
  /** The person's address at the provider: only for those who may reply to visitors. */
  address: z.string().nullable(),
  displayName: z.string().nullable(),
  conversationId: Id.nullable(),
  lastInAt: Timestamp.nullable(),
  /** When the person asked to receive nothing more, or the provider said they blocked the channel; null otherwise. */
  optedOutAt: Timestamp.nullable(),
});
export type ChannelThread = z.infer<typeof ChannelThread>;
export const ChannelThreadList = z.object({ items: z.array(ChannelThread) });
export const ChannelThreadQuery = z.object({ address: z.string().trim().min(3).max(64) });

/**
 * `kept`: written after the reply window closed, it waits for the person to write again (until it expires: `failed`
 * with error `expired`). `cancelled`: a person of the team withdrew it while it was kept.
 */
export const ChannelOutgoingState = z.enum(["waiting", "sent", "failed", "kept", "cancelled"]);
/** One outgoing text of a conversation and how it went. */
export const ChannelOutgoing = z.object({
  id: Id,
  /**
   * What it carries: `answer`, `reply` (a person), `handoff`, `offer` (the offer of a person), `ack` (the privacy
   * notice to acknowledge), `failed`, `busy`, `unread`, `ended`, `greeting`, `paused`, `stopped`, `note`.
   */
  kind: z.string(),
  text: z.string(),
  /** The options sent with it (buttons, or numbered lines), by their labels. */
  choices: z.array(z.object({ id: z.string(), label: z.string() })).optional(),
  state: ChannelOutgoingState,
  attempts: z.number().int(),
  /** Why it was not delivered: the provider's words, or `expired` (kept too long), `opted_out`. */
  error: z.string().nullable(),
  /** The conversation's message it carries (an answer, a person's reply); null for the server's own lines. */
  messageId: z.string().nullable(),
  createdAt: Timestamp,
  sentAt: Timestamp.nullable(),
  /** A kept text: when it expires unless the person writes before; null when kept texts do not expire. */
  expiresAt: Timestamp.nullable(),
});
export type ChannelOutgoing = z.infer<typeof ChannelOutgoing>;
/**
 * The provider's reply window (WhatsApp: 24 hours after the person's last message): replies written after it closes
 * are kept until the person writes again. Null on a channel without one (Telegram).
 */
export const ChannelReplyWindow = z.object({
  hours: z.number(),
  /** The person's last message plus `hours`; null when they never wrote. */
  closesAt: Timestamp.nullable(),
  /** Whether a reply sent now is delivered (at the time of the answer). */
  open: z.boolean(),
});
export type ChannelReplyWindow = z.infer<typeof ChannelReplyWindow>;

/** GET /v1/admin/conversations/{id}/channel: the person, counts, and a page of the outgoing texts (oldest first). */
export const ConversationChannel = z.object({
  thread: ChannelThread,
  window: ChannelReplyWindow.nullable(),
  /** True when replies wait for the person to write again (the provider's reply window closed). */
  waitingForContact: z.boolean(),
  /** Outgoing texts of the conversation kept for the person's next message (`waitingForContact`), and those being sent. */
  kept: z.number().int(),
  waiting: z.number().int(),
  /** Outgoing texts of the conversation that could not be delivered (withdrawn ones not counted). */
  failed: z.number().int(),
  items: z.array(ChannelOutgoing),
  /** Pass as `cursor` for the next page; null on the last. */
  nextCursor: z.string().nullable(),
});
export const ConversationChannelQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().regex(/^\d{1,19}$/).optional(),
});
export type ConversationChannel = z.infer<typeof ConversationChannel>;

/**
 * The mark a conversation of a channel widget carries in the admin API: which channel, in place of "anonymous". The
 * person's name and address (1.0.52) only for those who may reply to visitors, as in ChannelThread; absent otherwise.
 */
export const ChannelMark = z.object({ provider: z.string(), threadId: Id, name: z.string().nullable().optional(), address: z.string().nullable().optional() });
