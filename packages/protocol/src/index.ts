/**
 * m-ai-a wire protocol, version 1.
 *
 * This module is the single source of truth for everything that crosses the
 * network between a host page, the widget and the server. The server validates
 * against these schemas, the widget imports the inferred types (type-only, so
 * zod never ships to browsers), and the OpenAPI document is generated from them.
 *
 * Compatibility rule for /v1: fields may be ADDED, never removed or retyped.
 * Clients must ignore unknown fields and unknown event types.
 */
import { z } from "zod";
import { ToolName, ToolParameters } from "./tools.js";
import { AnswerWritten, DEFAULT_ACCENT_COLOR, PauseMode, WidgetAccess, WidgetIcon, WidgetStorage, WidgetThemeFields } from "./admin.js";
import { Accepts, Form } from "./form.js";
import { Text } from "./text.js";

export const PROTOCOL_VERSION = "1";

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

/** Server-generated identifiers are prefixed ULIDs, e.g. `conv_01J...`. */
export const Id = z.string().min(1).max(64);
export const Timestamp = z.string().describe("RFC 3339 timestamp");

export const ErrorBody = z.object({
  error: z.object({
    code: z.string().describe("Stable machine-readable code, e.g. `rate_limited`"),
    message: z.string(),
    requestId: z.string().optional(),
    details: z.unknown().optional(),
  }),
});
export type ErrorBody = z.infer<typeof ErrorBody>;

export const ErrorCode = {
  BadRequest: "bad_request",
  Unauthorized: "unauthorized",
  Forbidden: "forbidden",
  NotFound: "not_found",
  Conflict: "conflict",
  RateLimited: "rate_limited",
  /** The server is at capacity (answers in progress); not the visitor's fault. Retry after Retry-After. */
  Busy: "busy",
  BudgetExceeded: "budget_exceeded",
  OriginNotAllowed: "origin_not_allowed",
  /** The widget is for signed-in users only: start the session with a user token. */
  SignInRequired: "sign_in_required",
  ModelUnavailable: "model_unavailable",
  Internal: "internal_error",
  /** Uploads (1.0.42): the file is empty. */
  FileEmpty: "file_empty",
  /** Uploads: the file could not be read (damaged, password-protected, or no text in it). */
  FileUnreadable: "file_unreadable",
  /** Uploads: a type that is not allowed, or content that does not match the name. */
  FileType: "file_type",
  /** Uploads: larger than allowed (413; `details.limit` in bytes). */
  FileTooLarge: "file_too_large",
  /** Uploads: the organization's storage for attachments is full (507, Retry-After). */
  StorageFull: "storage_full",
  /** Uploads: attachments are off for this widget, or no model can read this kind of file. */
  FilesUnavailable: "files_unavailable",
  /** Console sign-in with an API key: the key is wrong or revoked (401). */
  InvalidKey: "invalid_key",
  /** An imported file is not text (NUL or other control characters): 400. */
  FileBinary: "file_binary",
  /** An imported file is a spreadsheet (.xlsx, .ods or .xls), not CSV text: 400 (1.0.52). Save it as CSV UTF-8. */
  FileSpreadsheet: "file_spreadsheet",
  /** An imported file has more valid rows than one file may hold (ANSWERS_FILE_ROWS_MAX): 400 (1.0.52), `details: { limit, rows }`. Split it. */
  FileTooManyRows: "file_too_many_rows",
  /**
   * An import of a file stopped after some of its batches were saved (1.0.52): `details: { created, updated, unchanged,
   * cause }` count what was saved, `cause` is the code of the failure; the status is the failure's (500 for an error
   * of the server). Import the same file again to finish: its rows replace those answers, with no doubles.
   */
  ImportIncomplete: "import_incomplete",
  /**
   * 428 (1.0.43): the widget asks visitors to acknowledge its privacy notice first. `details` (PrivacyAckNotice)
   * has the text and the links; send POST /v1/conversations/{id}/privacy-ack with its `version`, then ask again.
   */
  PrivacyAckRequired: "privacy_ack_required",
  /**
   * 403 (1.0.45): the widget is paused by its administrators. New conversations, questions, searches and help-center
   * reads are refused; a conversation a person on the team handles goes on (messages, replies, its events).
   */
  WidgetPaused: "widget_paused",
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

/**
 * `code` of a run.failed event. Stable, so clients can show their own text; `message` is the
 * server's text in the answer's language. Other codes may be added.
 */
export const RunFailureCode = {
  ModelError: "model_error",
  Timeout: "timeout",
  Internal: "internal_error",
  ExecutorLost: "executor_lost",
} as const;
export type RunFailureCode = (typeof RunFailureCode)[keyof typeof RunFailureCode];

/**
 * `reason` of a run.cancelled event (1.0.45); absent when the visitor stopped the answer or a person on the team took the
 * conversation over. Other reasons may be added.
 */
export const RunCancelReason = {
  /** The widget was paused after the question was taken: no model answers it (again). Show it as for `widget_paused`. */
  WidgetPaused: "widget_paused",
} as const;
export type RunCancelReason = (typeof RunCancelReason)[keyof typeof RunCancelReason];

// ---------------------------------------------------------------------------
// Widget bootstrap
// ---------------------------------------------------------------------------

export const ThemeMode = z.enum(["light", "dark", "auto"]);
export const Position = z.enum(["bottom-right", "bottom-left"]);

/** The saved theme (fields shared with the admin Widget: admin.ts WidgetThemeFields), with defaults for older widgets. */
export const WidgetTheme = z.object({
  ...WidgetThemeFields,
  /** A built-in icon; the organization's logo (`brand` in the settings) arrives as `iconUrl`. */
  icon: WidgetIcon.optional(),
  accentColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default(DEFAULT_ACCENT_COLOR),
  mode: ThemeMode.default("auto"),
  position: Position.default("bottom-right"),
  radius: z.number().int().min(0).max(24).default(16),
});
export type WidgetTheme = z.infer<typeof WidgetTheme>;

/**
 * The visitor texts in one more language (1.0.43): the assistant's and the widget's together, only the fields that
 * have a version. A field left out shows the main text (the single fields of the config), except `suggestions`: a
 * language without its own list shows none. `links` replaces the main links as a whole.
 */
export const PublicTextVersion = z
  .object({
    name: z.string(),
    greeting: z.string(),
    placeholder: z.string(),
    disclaimer: z.string(),
    suggestions: z.array(z.string()).max(6),
    /** For each of `suggestions`, in order: as `assistant.suggestionsQuotesReady` (1.0.43). */
    suggestionsQuotesReady: z.array(z.boolean()).max(6),
    /** The handoff button's label. */
    handoffLabel: z.string(),
    /** The name of the handoff's contact link (1.0.54): its page, form or booking page; absent: the widget's own. */
    handoffUrlLabel: z.string(),
    subtitle: z.string(),
    intro: z.string(),
    notice: z.string(),
    noticeUrl: z.string(),
    links: WidgetThemeFields.links.unwrap(),
    suggestionsTitle: z.string(),
    linksTitle: z.string(),
    launcherLabel: z.string(),
    teaser: z.string(),
    privacyUrl: z.string(),
    signInMessage: z.string(),
    signInUrl: z.string(),
    /** The line under the input box while a person answers (1.0.55). */
    humanNotice: z.string(),
    keepAskQuestion: z.string(),
    keepAskText: z.string(),
    keepAskYes: z.string(),
    keepAskNo: z.string(),
    keepAskReplaces: z.string(),
  })
  .partial();
export type PublicTextVersion = z.infer<typeof PublicTextVersion>;

/** What a client shows for a language it offers (1.0.43). */
/**
 * The words of the office's contacts in one language (1.0.54), so a card is in one language throughout: the contact
 * link's text (the assistant's own in that language, else "Contact page" in it), a phone call, an e-mail, and `newTab`,
 * what screen readers hear after a link that opens a new tab.
 */
export const ContactNames = z.object({ page: z.string(), call: z.string(), mail: z.string(), newTab: z.string() });
export type ContactNames = z.infer<typeof ContactNames>;

/**
 * The words of the choice of a group on the card of a request for a person (1.0.55): the line over the choices (`pick`),
 * the mark of the group the assistant proposes (`suggested`), the line of a group nobody of which can answer now
 * (`unavailable`) and the choice of the general queue (`any`).
 */
export const TeamTexts = z.object({ pick: z.string(), suggested: z.string(), unavailable: z.string(), any: z.string() });
export type TeamTexts = z.infer<typeof TeamTexts>;

export const PublicLanguage = z.object({
  /** The language's own name ("Italiano", "English"), for a language menu. */
  name: z.string(),
  /**
   * Said on the start screen while `answerMode` is `"quotes"` (1.0.43): answers are passages of the sources, not a
   * written summary. Absent on older servers.
   */
  quotesNotice: z.string().optional(),
  /**
   * Whether someone from the team can be reached, in this language (1.0.47), for the start screen and the handoff
   * button: when closed, when they are back; when closing soon, until when. Only with operator hours and handoff on.
   */
  availability: z.string().optional(),
  /**
   * The texts of a request for a person, in this language (1.0.47), with handoff on: the confirmation card (`question`,
   * `line` on what "yes" leads to, the buttons `yes` and `no`), `cancel` for a waiting request and `busy` when the wait
   * ended at the limit. Outside operator hours the card also shows `availability`.
   *
   * While nobody from the team can answer (1.0.54, `handoff.availability.open` false): the card says so (`availability`)
   * and offers the office's contacts first, with `away` before them, `leave` to leave the request for the team and `stay`
   * to go on with the assistant, and `leaveNote` under them on what leaving it leads to, with `contacts`, the words of
   * the office's contacts in this language; `none` replaces `busy` when a wait ends at the limit while nobody is there.
   * Absent on older servers: the card as before.
   */
  handoff: z
    .object({
      question: z.string(),
      line: z.string(),
      yes: z.string(),
      no: z.string(),
      cancel: z.string(),
      busy: z.string(),
      away: z.string().optional(),
      leave: z.string().optional(),
      stay: z.string().optional(),
      none: z.string().optional(),
      leaveNote: z.string().optional(),
      contacts: ContactNames.optional(),
      /** The words of the choice of a group on the card (1.0.55), only when the organization has groups. */
      teams: TeamTexts.optional(),
    })
    .optional(),
});
export type PublicLanguage = z.infer<typeof PublicLanguage>;

/** Public, cacheable configuration a widget needs before the first message. */
/** A group a request for a person may go to (1.0.55), as visitors see it: its name, and whether someone of it can answer now. */
export const PublicTeam = z.object({ id: Id, name: z.string(), open: z.boolean() });
export type PublicTeam = z.infer<typeof PublicTeam>;

export const PublicWidgetConfig = z.object({
  widgetId: Id,
  assistant: z.object({
    name: z.string(),
    greeting: z.string(),
    /**
     * The suggested questions shown now (1.0.43): typed ones always while a language model answers, the others only
     * when the sources answer them; only those ready for quotes while `answerMode` is `"quotes"`.
     */
    suggestions: z.array(z.string()).max(6),
    /**
     * For each of `suggestions`, in order (1.0.43): whether answers that only quote the sources would quote something
     * for it, also with the keyword search alone. A client that learns from an answer given as quotes shows only the
     * flagged ones. Absent on older servers.
     */
    suggestionsQuotesReady: z.array(z.boolean()).max(6).optional(),
    placeholder: z.string().nullable(),
    disclaimer: z.string().nullable(),
    /** The assistant's form of address (1.0.47), only when not `default`: the client uses its texts in that form, where it has them. */
    address: z.enum(["formal", "informal"]).optional(),
  }),
  theme: WidgetTheme,
  /**
   * `true` when `theme` carries a button setting that changes something (`launcherStyle`, `launcherLabelMode`,
   * `launcherSize`, `teaserMode`, `teaserOnHover`, `teaserPlacement`, `teaserClosable`, `iconUrlAnimated`; one at the
   * value that changes nothing is left out of `theme`): the loader fetches the file that draws them. Absent otherwise
   * and on older servers.
   */
  launcherLook: z.literal(true).optional(),
  /** The widget's language as saved (its language alone: `pt-BR` saved before 1.0.43 reads `pt`); null = auto. */
  defaultLocale: z.string().nullable(),
  /**
   * The language of the main texts (`assistant`, `theme` and the sign-in fields): the widget's language, else the
   * installation's default (1.0.43). Absent on older servers. A client's last fallback language.
   */
  mainLocale: z.string().optional(),
  /**
   * The visitor texts in each other language the widget can offer, by language code (1.0.43); only languages the
   * widget has an interface for. Absent on older servers; `{}` without versions. A text-only client reads
   * `texts[<its language>]`, field by field, and otherwise the main texts.
   */
  texts: z.record(z.string(), PublicTextVersion).optional(),
  /** `mainLocale` and each key of `texts`, with what a client shows for it (1.0.43). Absent on older servers. */
  languages: z.record(z.string(), PublicLanguage).optional(),
  /**
   * The AI notices of this config (`assistant.disclaimer`, the versions') that the product wrote, a template's or a new
   * assistant's saved unchanged (1.0.56), each with its short line; "" = the client's own. A client may show that line,
   * the whole text on a press. Absent when there are none; any other notice is the site's, shown as written.
   */
  stockNotices: z.record(z.string(), z.string()).optional(),
  /**
   * The only languages the widget answers in, in order, the first being the main one (1.0.47); absent = the
   * visitor's language. A client offers only these, and the server answers only in them.
   */
  answerLanguages: z.array(z.string()).optional(),
  /**
   * `"public"` when the organization serves the public as a public administration (1.0.55, its `sector`): the client uses
   * its built-in texts written for that (the links title «Online services», the verified mark). Absent otherwise.
   */
  sector: z.literal("public").optional(),
  /**
   * `"quotes"` while no language model answers for this widget (1.0.43): every model of the assistant's alias is
   * failing or cannot be called, none is set up, or the widget's daily token budget is used up. Answers are then
   * passages of the sources; a client says so (`languages[L].quotesNotice`). Absent otherwise and on older servers.
   * Read when the config is: up to a minute late, and per server process.
   */
  answerMode: z.literal("quotes").optional(),
  features: z.object({
    feedback: z.boolean(),
    sources: z.boolean(),
    history: z.boolean(),
    /** Voice input. Absent on servers older than 1.0.10. */
    voice: z.boolean().optional(),
    /** Visitors can attach images (enabled on the widget and the assistant's model can see images). Absent before 1.0.12. */
    attachments: z.boolean().optional(),
    /** Visitors can attach files (PDF, Word, text), read as text by the model. Absent before 1.0.29. */
    files: z.boolean().optional(),
    /**
     * Files to a person (1.0.50, the widget's own setting): while a person of the team handles the conversation,
     * visitors can send them images and files, whatever the assistant's model can read. Absent while off: only what
     * `attachments` and `files` say, and no files while a person handles it.
     */
    attachmentsToPerson: z.boolean().optional(),
    /** Home, Messages and Help tabs; the Help tab browses the knowledge as articles. Absent before 1.0.29. */
    helpCenter: z.boolean().optional(),
    /** Where the conversation and the session are kept: absent or `local` = localStorage, `session` = sessionStorage. Absent before 1.0.41. */
    storage: WidgetStorage.optional(),
    /**
     * With `storage: "session"` (1.0.49): the visitor may keep a conversation on their device for `keepDays` days from
     * when they choose it (localStorage), so it reopens after the browser is closed. One at a time; since 1.0.56 each
     * conversation has an anonymous id of its own, which the server closes to it before it is kept. Absent before 1.0.49 = false.
     */
    keep: z.boolean().optional(),
    keepDays: z.number().int().positive().optional(),
    /**
     * With `keep` (1.0.55): ask once, at the first close of the panel or New conversation after a question and its
     * answer, whether to keep the conversation on this device. Absent while off.
     */
    keepAsk: z.boolean().optional(),
    /**
     * The leave-a-contact form (1.0.49), with handoff on: offered with the contacts after the wait limit and
     * outside operator hours; sent with POST /v1/conversations/{id}/handoff/contact. Absent or false: no form.
     */
    contactForm: z.boolean().optional(),
    /**
     * Larger text (1.0.55): the chat's menu offers a larger text size, which the widget keeps on the visitor's device.
     * As saved; absent while not saved: offered with the institutional design in use (the embed's `data-preset`, else
     * `theme.preset`), not with the others.
     */
    largerText: z.boolean().optional(),
    /**
     * Answers read aloud (1.0.55): a speaker button under each answer, read by a voice installed on the device (the
     * browser's speech synthesis; nothing is sent anywhere). As saved; absent while not saved: as `largerText`.
     */
    readAloud: z.boolean().optional(),
  }),
  /**
   * `signed-in`: only users the site signs in may use the assistant (anonymous sessions get 403
   * `sign_in_required`); the widget shows a sign-in message until the page calls identify(). Absent before 1.0.42 = everyone.
   */
  access: WidgetAccess.optional(),
  /** The site's sign-in page, linked from that message. */
  signInUrl: z.string().nullable().optional(),
  /** Text of that message; null = the widget's own. */
  signInMessage: z.string().nullable().optional(),
  /** The assistant remembers signed-in users across conversations (they can review and erase it). */
  memory: z.boolean().optional(),
  /** Human handoff ("talk to a person"). Absent on servers older than 1.0.1. */
  handoff: z
    .object({
      enabled: z.boolean(),
      /** Optional contact page shown with the handoff message. */
      url: z.string().nullable(),
      label: z.string().nullable(),
      /** The name of the contact link `url` (1.0.54), in the visitor's language when it has one; absent or null: the widget's own. */
      urlLabel: z.string().nullable().optional(),
      /**
       * Whether someone from the team answers now (1.0.47), only when the organization set operator hours: `opensAt`
       * when closed, `closesAt` when open (absent or null: not within 400 days; a closing, 8 days). Read when the config is (up to a
       * minute late): pressing the button always asks the server. `recorded` (1.0.54): whether a request made now
       * reaches the team; false outside the hours when the organization shows only the contacts then, so a client offers
       * no request (absent: as true).
       */
      availability: z
        .object({ open: z.boolean(), opensAt: Timestamp.nullable().optional(), closesAt: Timestamp.nullable().optional(), recorded: z.boolean().optional() })
        .optional(),
      /**
       * Ask before passing the visitor to a person (1.0.47): the button shows the confirmation card (texts in
       * `languages[L].handoff`) and only "yes" calls POST /v1/conversations/{id}/handoff; a typed request and the model
       * send the card as `handoff.proposed`. Absent on older servers: no card, the button asks at once.
       */
      confirm: z.boolean().optional(),
      /** The limit on a wait, in minutes (1.0.47); the server ends the wait (see Conversation.handoffExpiresAt). */
      waitMinutes: z.number().int().optional(),
      /** What the visitor gets after the limit (1.0.47): `contacts`, the contact page (`url`), `phone` and `email`. */
      afterWait: z.enum(["contacts"]).optional(),
      phone: z.string().nullable().optional(),
      email: z.string().nullable().optional(),
      /**
       * The groups a request may go to (1.0.55), in their order: the organization's, or those the assistant is limited to
       * (1.0.56); only when there is one and the card asks first (`confirm`): the card shows them as choices, and the chosen one is sent as `teamId`. `open`: whether someone
       * of it can answer now (its hours, or the organization's, and its members online), up to a minute late.
       */
      teams: z.array(PublicTeam).optional(),
      /**
       * A request goes to the group that fits it by itself (1.0.56): in a conversation the person button asks the server
       * (POST /v1/conversations/{id}/handoff with `ask`), whose card lists the groups only when none clearly fits. A client
       * that does not know this shows the groups in `teams`, and the visitor's choice holds. Absent otherwise.
       */
      auto: z.literal(true).optional(),
      /**
       * When someone is back for an open request, by where it went (1.0.56): each entry's `teams` are the groups it may go to
       * (by name; null: the general queue) nobody of which can answer now, with the same return. `at`: the opening by their own
       * hours (null: within them, or not within 400 days); `texts`: that as a line, in every language the server has texts
       * in, also those the site has none in (a client says none once `at` has passed). Only with operator hours; absent on older servers and while each can answer.
       */
      returns: z
        .array(z.object({ teams: z.array(z.string().nullable()), at: Timestamp.nullable(), texts: z.record(z.string(), z.string()) }))
        .optional(),
    })
    .optional(),
  /**
   * The privacy acknowledgement asked before the first question (1.0.43); absent or null = none. Texts are
   * as saved, per language (`[words]` link `url`, `[words](https://…)` another page); a language without
   * one uses the widget's built-in text. Keep the version acknowledged (and when it was given, for `reaskDays`) with
   * the visitor's other stored data: a new version is asked again. `url` is the main notice; a language whose `texts`
   * version has its own `privacyUrl` (1.0.43) links that one.
   *
   * Each visitor acknowledges the version of the notice they are shown (1.0.50): `version` is the main notice's (the
   * widget's main language, and every language without a text or an address of its own), `versions[L]` that of a
   * language L shown another one. A text or an address of one language changes only its own version. The refusal
   * (428 `privacy_ack_required`) always carries the version of the session's language.
   */
  privacyAck: z
    .object({
      version: z.string(),
      url: z.string(),
      texts: z.record(z.string(), z.string()),
      /** Ask again after this many days; null = only when the version changes. */
      reaskDays: z.number().int().nullable(),
      /** The version of each language whose visitors are shown another notice than the main one (1.0.50); absent = none. */
      versions: z.record(z.string(), z.string()).optional(),
      /**
       * Until 1.1 (1.0.50): the one version 1.0.49 gave these settings, and the languages whose visitors are still shown
       * the notice it covered (a visitor shown the main notice counts as one in the main language). An acknowledgement of it
       * kept by such a visitor counts as one of their current version; absent = none counts.
       */
      earlier: z.object({ version: z.string(), languages: z.array(z.string()) }).optional(),
    })
    .nullable()
    .optional(),
  /**
   * The widget is paused by its administrators (1.0.45); absent or null = it runs. `hide`: show no button and open
   * nothing by itself; `notice`: the chat shows a fixed notice (with `theme.notice` and `theme.links`) instead of
   * the input box. Either way new questions get 403 `widget_paused`; a conversation a person handles goes on.
   */
  paused: z.object({ mode: PauseMode }).nullable().optional(),
  protocolVersion: z.literal(PROTOCOL_VERSION),
});
export type PublicWidgetConfig = z.infer<typeof PublicWidgetConfig>;

// ---------------------------------------------------------------------------
// Sessions (identity)
// ---------------------------------------------------------------------------

export const CreateSessionRequest = z.object({
  widgetId: Id,
  /**
   * Optional JWT signed by the HOST's backend with the widget's identity secret
   * (HS256). Claims: `sub` (required), `name`, `email`, `groups` (string[]),
   * `exp` (required, at most 1 hour ahead). Anything sent by the browser
   * without this signature is treated as anonymous.
   */
  userToken: z.string().max(4096).optional(),
  /**
   * Random id (at least 128 bits, base64url) the widget generated for an
   * anonymous visitor and keeps per browser. It is a bearer secret: whoever
   * holds it can read that visitor's conversations on this widget.
   */
  anonymousId: z
    .string()
    .regex(/^[A-Za-z0-9_-]{22,64}$/)
    .optional(),
  locale: z.string().max(35).optional(),
  /**
   * 1.0.55: the session token of the anonymous id this tab used before `anonymousId` (each conversation under a new id,
   * `features.keep`). Only to count one visitor once; ignored unless it is a valid anonymous session of the widget.
   */
  previousSession: z.string().max(4096).optional(),
});
export type CreateSessionRequest = z.infer<typeof CreateSessionRequest>;

/**
 * 1.0.55: end anonymous visitor id `anonymousId` of a widget, the one of conversation `conversationId` (POST
 * /v1/sessions/end): sent as a plain-text body, so a page being left still sends it (no preflight, `keepalive`). While a
 * person is asked for in a conversation of the id (1.0.56, 409 `request_waiting`) it ends later, after the widget's days.
 */
export const EndIdentityRequest = z.object({
  widgetId: Id,
  anonymousId: z.string().regex(/^[A-Za-z0-9_-]{22,64}$/),
  conversationId: Id,
  /**
   * 1.0.56: the conversation goes on under this new anonymous id, never used before (the visitor keeps it on the device no
   * more, and goes on with it in the open tab). Absent: no id reaches it any more.
   */
  nextAnonymousId: z
    .string()
    .regex(/^[A-Za-z0-9_-]{22,64}$/)
    .optional(),
});
export type EndIdentityRequest = z.infer<typeof EndIdentityRequest>;

export const Subject = z.object({
  id: z.string(),
  kind: z.enum(["anonymous", "user"]),
  name: z.string().nullable(),
});
export type Subject = z.infer<typeof Subject>;

export const Session = z.object({
  token: z.string().describe("Bearer token for the /v1 chat endpoints"),
  expiresAt: Timestamp,
  subject: Subject,
  /**
   * The one conversation this anonymous visitor id is closed to (1.0.55, POST /v1/conversations/{id}/close-identity),
   * else null. Absent from servers before 1.0.55.
   */
  closedTo: z.string().nullable().optional(),
});
export type Session = z.infer<typeof Session>;

/**
 * An anonymous visitor id closed to one conversation (1.0.55): it starts no other (409 `conflict`, `details.reason`
 * `identity_closed`) and reads no other, until `until` (the widget's days kept on the device, as the server reads them).
 */
export const ClosedIdentity = z.object({
  conversationId: Id,
  until: Timestamp,
});
export type ClosedIdentity = z.infer<typeof ClosedIdentity>;

// ---------------------------------------------------------------------------
// Conversations and messages
// ---------------------------------------------------------------------------

export const Citation = z.object({
  /** 1-based index used in the answer text as `[n]`. */
  index: z.number().int().min(1),
  documentId: Id,
  title: z.string(),
  url: z.string().nullable(),
  snippet: z.string(),
  /** When the source was last updated (or published), ISO 8601, if the page says. Absent before 1.0.24. */
  date: z.string().nullable().optional(),
  /** A verified answer written by the team (1.0.34+). */
  verified: z.boolean().optional(),
  /** An official website outside the organisation's own sources (1.0.50): its host, e.g. "cartaidentita.interno.gov.it". */
  official: z.string().optional(),
  /** An article of law read in part (1.0.55): the commi read, as asked; absent when it was read from its first comma. */
  commi: z.array(z.string().max(16)).max(12).optional(),
});
export type Citation = z.infer<typeof Citation>;

export const MessageRole = z.enum(["user", "assistant"]);
export const MessageStatus = z.enum(["streaming", "complete", "failed", "cancelled"]);
export const Feedback = z.enum(["up", "down"]);

/** Accepted image types (Claude, OpenAI and most vision models accept these). */
export const ATTACHMENT_IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
/** Accepted file types: read as text on upload, so any language model can use them. */
export const ATTACHMENT_FILE_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
  "text/markdown",
  "text/csv",
] as const;

/** An image (a screenshot, a photo of an error...) or a file (PDF, Word, text) attached to a question. */
export const Attachment = z.object({
  id: Id,
  mediaType: z.enum([...ATTACHMENT_IMAGE_TYPES, ...ATTACHMENT_FILE_TYPES]),
  name: z.string().nullable(),
  /** Bytes. */
  size: z.number().int().nonnegative(),
});
export type Attachment = z.infer<typeof Attachment>;
/** Every accepted attachment type. */
export const ATTACHMENT_MEDIA_TYPES = [...ATTACHMENT_IMAGE_TYPES, ...ATTACHMENT_FILE_TYPES] as const;
/** Images: 3.75 MiB raw = 5 MiB base64, the strictest common provider limit (e.g. Claude on Bedrock). */
export const ATTACHMENT_MAX_BYTES = 3 * 1024 * 1024 + 768 * 1024;
/** Files (only their text reaches the model). */
export const ATTACHMENT_FILE_MAX_BYTES = 10 * 1024 * 1024;
export const ATTACHMENTS_PER_MESSAGE = 4;

export const Message = z.object({
  id: Id,
  conversationId: Id,
  role: MessageRole,
  /** Markdown subset (paragraphs, emphasis, code, lists, links, headings). */
  content: z.string(),
  citations: z.array(Citation),
  status: MessageStatus,
  feedback: Feedback.nullable(),
  /** Suggested follow-up questions for an assistant answer (may arrive later via `message.suggestions`). */
  suggestions: z.array(z.string()).optional(),
  /** Set when a person on the team wrote this assistant-side message (absent or null = the AI assistant). */
  author: z.object({ type: z.literal("human"), name: z.string() }).nullable().optional(),
  /** Images and files the visitor attached to this question (user messages only). */
  attachments: z.array(Attachment).optional(),
  /**
   * Only on an answer made without a language model (1.0.42): quotes from the sources, or the "nothing
   * found" text when no passage fits the question (then without citations). `quotes_budget` when the
   * daily token budget is used up, `quotes_fallback` when no language model could answer. Absent: a
   * normal answer.
   */
  mode: z.enum(["quotes_budget", "quotes_fallback"]).optional(),
  /**
   * The assistant offered the visitor a person here (1.0.47, the Yes/No card): accept with POST
   * /v1/conversations/{id}/handoff and this message's id as `proposalId`. Not an answer: its text, when any, is what the
   * model wrote with it (none for a message that only asked for a person). Absent otherwise.
   */
  handoffProposed: z.literal(true).optional(),
  /** A person's reply that went by e-mail to the address the visitor left (1.0.55, POST /v1/admin/conversations/{id}/reply/email), not in the chat. Absent: in the chat. */
  via: z.literal("email").optional(),
  /** With `via`, in the console for those who reply to visitors: the address it went to. */
  viaAddress: z.string().optional(),
  /** With `via`, in the console: the mail server did not confirm it (or it is being sent), so it may not have gone out. */
  viaUncertain: z.literal(true).optional(),
  /**
   * The run that writes (or wrote) this assistant answer (1.0.42; absent on replies by a person and on
   * older answers). While `status` is `streaming`, follow it with GET /v1/runs/{runId}/events.
   */
  runId: Id.optional(),
  /**
   * The language an assistant answer is written in (1.0.55), stored with it: the language the model was asked to write
   * in, or the server's own texts' language for an answer of the server's texts (the quoting mode's "nothing found"
   * included). A client reads the answer aloud with a voice of that language and marks it so for screen readers. Absent
   * on an answer that quotes the sources (they are in the sources' language), on replies by a person, on older answers
   * and from older servers.
   */
  lang: z.string().optional(),
  createdAt: Timestamp,
});
export type Message = z.infer<typeof Message>;

export const Conversation = z.object({
  id: Id,
  title: z.string().nullable(),
  /** Set once a human handoff was requested in this conversation. */
  handoffRequestedAt: Timestamp.nullable().optional(),
  /**
   * How the latest request for a person ended, while the assistant answers: `resolved` (the team closed it),
   * `released` (handed back to the assistant; the team may still pick it up), `expired` (nobody joined within the
   * limit, 1.0.47: show the busy text and the contacts) or `cancelled` (by the visitor, 1.0.47). null: no request,
   * still waiting, or a person is answering. Absent before 1.0.42. Clients should treat an unknown value as ended.
   */
  handoffEnded: z.enum(["resolved", "released", "expired", "cancelled"]).nullable().optional(),
  /**
   * Since when the visitor has waited for a person (1.0.47): `handoffAskedAt` while they wait; null when not waiting.
   * For the minutes waited, the same in every tab.
   */
  handoffWaitingSince: Timestamp.nullable().optional(),
  /**
   * When the server ends the wait if nobody joins (1.0.47; then `handoffEnded: "expired"` and a `conversation.updated`
   * event). null: not waiting, or a wait without a limit (recorded outside operator hours, or asked before the upgrade).
   */
  handoffExpiresAt: Timestamp.nullable().optional(),
  /**
   * When the latest wait for a person started (1.0.47, the server's clock): the request, or asking again after a
   * hand-back (`handoffRequestedAt` then keeps the hand-back time). `handoffExpiresAt` counts from it. Kept after the
   * wait ends; null when nobody asked for a person.
   */
  handoffAskedAt: Timestamp.nullable().optional(),
  /**
   * When the latest request ended as `handoffEnded` says (1.0.47, the server's clock): when it was closed, ended at the
   * limit or cancelled, or handed back. null while `handoffEnded` is null.
   */
  handoffEndedAt: Timestamp.nullable().optional(),
  /**
   * The visitor left a contact with the latest request (1.0.54, the leave-a-contact form): the team gets back to them
   * there, so a client shows no wait. Never the contact itself. Absent on older servers and when none was left.
   */
  handoffContactLeft: z.boolean().optional(),
  /**
   * The group the visitor waits for (1.0.56): the name of the one they chose, or of the one the request was moved to;
   * null: the general queue. Absent while the visitor does not wait, on older servers, and on an event that does not say
   * it (nothing changed then).
   */
  handoffTeam: z.string().nullable().optional(),
  /**
   * The latest request moved to another group by a person of the team (1.0.55): when, and the group's name (null: the
   * general queue). The visitor waits for that group; a client says so once. Absent otherwise. On the event of the move
   * only, while nobody of that group can answer: `available` false, `opensAt` when someone is back (null: not within 400
   * days, or only nobody online), `url` the group's page and `contacts` its phone and e-mail (absent: the assistant's),
   * shown as for a request passed on while nobody can answer (HandoffResult); and, 1.0.56, `message`, the whole line to show
   * in place of the client's own (where the request went and, by that group's hours, when someone is back), in the
   * conversation's language `lang`.
   */
  handoffTransfer: z
    .object({
      at: Timestamp,
      team: z.string().nullable(),
      available: z.boolean().optional(),
      opensAt: Timestamp.nullable().optional(),
      url: z.string().nullable().optional(),
      contacts: z.object({ phone: z.string().nullable(), email: z.string().nullable() }).optional(),
      message: z.string().optional(),
      lang: z.string().optional(),
    })
    .optional(),
  /**
   * `assistant`: questions go to POST /runs. `human`: a person on the team is handling the
   * conversation; send messages with POST /messages and follow GET /events for replies.
   */
  mode: z.enum(["assistant", "human"]).optional(),
  /** Display name of the person handling the conversation in `human` mode. */
  agentName: z.string().nullable().optional(),
  /**
   * The answer being written now (a queued or running run), or null (1.0.42; only from
   * GET /v1/conversations/{id}). Follow it with GET /v1/runs/{id}/events: from the start, or
   * after the last event seen with `Last-Event-ID`.
   */
  activeRunId: Id.nullable().optional(),
  /** When the visitor acknowledged the widget's privacy notice in this conversation (1.0.43); null = not (yet). */
  privacyAcknowledgedAt: Timestamp.nullable().optional(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type Conversation = z.infer<typeof Conversation>;

export const CreateConversationRequest = z.object({
  title: Text().max(200).optional(),
  /**
   * The version of the widget's privacy notice the visitor acknowledged (1.0.46): recorded on the new conversation as
   * POST /v1/conversations/{id}/privacy-ack records it. Needed when the widget asks for it before a conversation starts.
   */
  privacyAckVersion: z.string().min(1).max(64).optional(),
});

export const ConversationList = z.object({
  items: z.array(Conversation),
  nextCursor: z.string().nullable(),
});
export type ConversationList = z.infer<typeof ConversationList>;

export const MessageList = z.object({
  items: z.array(Message),
  nextCursor: z.string().nullable(),
});
export type MessageList = z.infer<typeof MessageList>;

/**
 * A conversation as the console reads it (GET /v1/admin/conversations/{id}/messages): `corrections` (1.0.55) lists the
 * assistant replies of this page that a verified answer was saved for afterwards, from «Correct this answer» or with
 * the same question, so the console can say so. Absent when there are none, and from older servers.
 */
export const AdminMessageList = MessageList.extend({
  corrections: z.array(AnswerWritten.extend({ messageId: z.string().min(1).max(64) })).optional(),
});
export type AdminMessageList = z.infer<typeof AdminMessageList>;

/** Context the host page passes along (current page, product area...). */
export const PageContext = z
  .object({
    url: Text().max(2048).optional(),
    title: Text().max(300).optional(),
    locale: Text().max(35).optional(),
    /** The visitor's IANA time zone (from the browser), so "today" means the visitor's today. */
    timeZone: Text().max(64).optional(),
    /** Free-form string key/values. Never trusted for authorization. */
    attributes: z.record(Text().max(64), Text().max(500)).optional(),
  })
  .refine((v) => Object.keys(v.attributes ?? {}).length <= 20, {
    message: "at most 20 attributes",
  });
export type PageContext = z.infer<typeof PageContext>;

/**
 * A tool implemented by the HOST PAGE (registered with `MAiA.registerTool`).
 * The model may call it; the widget runs the handler in the visitor's browser and
 * posts the result to POST /v1/runs/{id}/tool-results.
 */
export const ClientToolDef = z.object({
  name: ToolName,
  description: z.string().min(1).max(1024),
  parameters: ToolParameters.default({ type: "object", properties: {} }),
});
export type ClientToolDef = z.infer<typeof ClientToolDef>;

const IdempotencyKey = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);

export const CreateRunRequest = z
  .object({
    /** Empty only with `attachmentIds` (1.0.50): files sent alone, shown without words. */
    content: Text().trim().max(4000),
    context: PageContext.optional(),
    /** Tools the host page offers for this question (ignored unless the assistant allows page tools). */
    clientTools: z.array(ClientToolDef).max(20).optional(),
    /** Images and files uploaded with POST /v1/conversations/{id}/attachments, sent with this question. */
    attachmentIds: z.array(Id).max(ATTACHMENTS_PER_MESSAGE).optional(),
    /** Client-generated key; resubmitting the same key returns the same run. */
    idempotencyKey: IdempotencyKey.optional(),
    /** What this client can draw (1.0.60). This server puts no question as a form yet: it reads this and does nothing with it. */
    accepts: Accepts.optional(),
  })
  .refine((v) => v.content.length > 0 || !!v.attachmentIds?.length, {
    path: ["content"],
    message: "a question, or files with attachmentIds",
  });
export type CreateRunRequest = z.infer<typeof CreateRunRequest>;

/** The question to stop, by the key it was sent with (1.0.58): for one whose answer (`run.id`) never reached the client. */
export const StopRunRequest = z.object({ idempotencyKey: IdempotencyKey });
export type StopRunRequest = z.infer<typeof StopRunRequest>;

/** Search the assistant's knowledge without generating an answer (e.g. a help-center search box). */
export const SearchRequest = z.object({
  query: Text().trim().min(1).max(500),
  limit: z.number().int().min(1).max(10).default(5),
  /** The version of the widget's privacy notice the visitor acknowledged (1.0.46); needed when the widget asks for it before a search. */
  privacyAckVersion: z.string().min(1).max(64).optional(),
});
export type SearchRequest = z.input<typeof SearchRequest>;

export const SearchResponse = z.object({
  /** Best passages first (`index` is the rank, from 1), only from knowledge this visitor may read. */
  results: z.array(Citation),
});
export type SearchResponse = z.infer<typeof SearchResponse>;

/** The admin's test search: as an answer gets them, a passage only the search glossary finds marked (1.0.55). */
export const AdminSearchResponse = z.object({
  results: z.array(Citation.extend({ glossary: z.boolean().optional() })),
});
export type AdminSearchResponse = z.infer<typeof AdminSearchResponse>;

// ---------------------------------------------------------------------------
// Help center (the knowledge as articles a visitor can browse)
// ---------------------------------------------------------------------------

/** One knowledge source the visitor may read, shown as a group of articles. */
export const HelpCollection = z.object({
  id: Id,
  name: z.string(),
  articleCount: z.number().int().nonnegative(),
});
export type HelpCollection = z.infer<typeof HelpCollection>;

export const HelpCollectionList = z.object({ items: z.array(HelpCollection) });
export type HelpCollectionList = z.infer<typeof HelpCollectionList>;

export const HelpArticleSummary = z.object({
  id: Id,
  collectionId: Id,
  title: z.string(),
  /** The original page, when the article came from a website. */
  url: z.string().nullable(),
  /** When the article was last updated (or published), ISO 8601, if it says. */
  date: z.string().nullable(),
  /** The start of the article, or the passage that matched a search. */
  snippet: z.string(),
});
export type HelpArticleSummary = z.infer<typeof HelpArticleSummary>;

export const HelpArticleList = z.object({
  items: z.array(HelpArticleSummary),
  /** Pass as `cursor` for the next page (browsing only; a search returns the best matches at once). */
  nextCursor: z.string().nullable(),
});
export type HelpArticleList = z.infer<typeof HelpArticleList>;

export const HelpArticle = HelpArticleSummary.extend({
  /** The article as markdown (headings, paragraphs, lists). */
  content: z.string(),
});
export type HelpArticle = z.infer<typeof HelpArticle>;

export const RunStatus = z.enum(["queued", "running", "completed", "failed", "cancelled"]);
export type RunStatus = z.infer<typeof RunStatus>;

export const Run = z.object({
  id: Id,
  conversationId: Id,
  status: RunStatus,
  createdAt: Timestamp,
});
export type Run = z.infer<typeof Run>;

export const CreateRunResponse = z.object({
  run: Run,
  userMessage: Message,
});
export type CreateRunResponse = z.infer<typeof CreateRunResponse>;

/** Answer to a `tool.input_required` event. */
export const ToolResultRequest = z.object({
  callId: Id,
  /** For `kind: "confirmation"`: whether the visitor allowed the action. */
  approved: z.boolean().optional(),
  /** For `kind: "client"`: the handler's return value (string or JSON). */
  output: z.unknown().optional(),
  /** For `kind: "client"`: true when the handler failed; `output` then describes the error. */
  isError: z.boolean().optional(),
});
export type ToolResultRequest = z.infer<typeof ToolResultRequest>;

export const HandoffRequest = z.object({
  /** Why the visitor wants a person (optional, free text). */
  reason: Text().max(1000).optional(),
  /**
   * The proposal the visitor accepts (1.0.47): the id of a message with `handoffProposed`. The request then takes the
   * proposal's reason (the visitor's words, or the model's) unless `reason` is sent. Without it: the person button.
   */
  proposalId: Id.optional(),
  /**
   * The group the visitor chose on the card (1.0.55), one of `handoff.teams`; absent or null: the general queue. A group
   * the assistant does not offer (deleted since, not one of its `teamIds`, or groups not shown for it): 409 `team_not_offered`, and nothing is
   * recorded; the widget asks again with the groups of now.
   */
  teamId: Id.nullable().optional(),
  /**
   * The visitor pressed the person button and this client shows a card when one is needed (1.0.56, with `handoff.auto` in the
   * settings; else ignored). When they must still be asked, whether they want a person (`confirm`) or which group, nothing is
   * recorded: 409 with `reason` `handoff_ask` and the `card` (HandoffCard). Without `ask`, a request no group clearly fits
   * goes to the general queue.
   */
  ask: z.boolean().optional(),
  /**
   * The visitor waits (1.0.56): a `teamId` moves only their waiting request, as chosen on its `change` card. When it waits
   * no longer (cancelled, ended, handed back), nothing is recorded: 409 `handoff_not_waiting`.
   */
  change: z.boolean().optional(),
});
export type HandoffRequest = z.infer<typeof HandoffRequest>;

/** A visitor message while a person handles the conversation (no AI answer is generated). */
export const PostMessageRequest = z
  .object({
    /** Empty only with `attachmentIds`. */
    content: Text().trim().max(4000),
    /** Images and files uploaded with POST /v1/conversations/{id}/attachments, sent to the person with this message (1.0.50). */
    attachmentIds: z.array(Id).max(ATTACHMENTS_PER_MESSAGE).optional(),
  })
  .refine((v) => v.content.length > 0 || !!v.attachmentIds?.length, {
    path: ["content"],
    message: "a message, or files with attachmentIds",
  });
export type PostMessageRequest = z.infer<typeof PostMessageRequest>;

/**
 * Conversation events (Server-Sent Events on GET /v1/conversations/{id}/events):
 * messages written outside a run (by the visitor in another tab, or by a person
 * on the team) and changes to the conversation such as a person joining.
 * Each frame has `id: <position>`, an opaque string; reconnect with Last-Event-ID to resume after it.
 */
/**
 * The event's own id: the same each time the event is sent (while the server's SECRET_KEY is unchanged), to keep each
 * event once. An opaque string from servers of 1.0.55 on, which says nothing of order; a number from older servers.
 * Resume with the frame's `id:` (preferably as Last-Event-ID), never with it.
 */
const ConversationEventId = z.union([z.string().min(1).max(64), z.number().int().positive()]);
export const ConversationEvent = z.discriminatedUnion("type", [
  z.object({ id: ConversationEventId, conversationId: Id, ts: Timestamp, type: z.literal("message.created"), data: z.object({ message: Message }) }),
  z.object({ id: ConversationEventId, conversationId: Id, ts: Timestamp, type: z.literal("conversation.updated"), data: z.object({ conversation: Conversation }) }),
]);
export type ConversationEvent = z.infer<typeof ConversationEvent>;
export type ConversationEventType = ConversationEvent["type"];

/**
 * The parts of a handoff message (1.0.46), for showing them apart: `lang`, the language of the text it ends with, when
 * known; `lead`, a line in the visitor's language before a text in another one (`message` is then the line, a line
 * break and that text).
 */
const HandoffParts = {
  lang: z.string().optional(),
  lead: z.object({ text: z.string(), lang: z.string() }).optional(),
};

/**
 * A request for a person and the operator hours (1.0.47), all absent when the organization set none. `recorded`:
 * whether the request was passed on to the team (false: outside hours, nothing recorded; the message says how to reach
 * the team). `available`: whether someone answers now. `opensAt`: when they are back, while closed (null: not within
 * 400 days).
 */
const HandoffAvailability = {
  available: z.boolean().optional(),
  recorded: z.boolean().optional(),
  opensAt: Timestamp.nullable().optional(),
};

/**
 * A group request's own contacts (1.0.55): its phone and e-mail, each null when the group has none (then the
 * assistant's). Sent with every answer for a request to a group that has some, also while someone of it can answer;
 * a client shows them only when the request is not passed on (`recorded` false) or nobody can answer now (`available`
 * false), and at the end of a wait that reached its limit. `url` is then the group's page, when it has one.
 */
export const HandoffContacts = z.object({ phone: z.string().nullable(), email: z.string().nullable() });

const CardParts = z.object({
  question: z.string(),
  line: z.string(),
  yes: z.string(),
  no: z.string(),
  lang: z.string().optional(),
  availability: z.string().optional(),
  away: z.string().optional(),
  leave: z.string().optional(),
  stay: z.string().optional(),
  leaveNote: z.string().optional(),
  contacts: ContactNames.optional(),
  /**
   * The groups the request may go to (1.0.55), as `handoff.teams` in the config, and the one the assistant proposes
   * from the visitor's words (absent: none fits clearly). The visitor chooses with a tap; "yes" without a group is the
   * general queue. Absent without groups.
   */
  teams: z.array(PublicTeam).optional(),
  proposedTeamId: Id.optional(),
  teamTexts: TeamTexts.optional(),
  /**
   * The group the request goes to by itself with "yes" (1.0.56, `handoff.auto`), which `line` names; no `teams` then: the
   * visitor is not asked which.
   */
  team: z.object({ id: Id, name: z.string() }).optional(),
});

/**
 * The card that asks the visitor about a person, in their language: what `handoff.proposed` carries besides its message
 * (see there), and as the `card` of a 409 `handoff_ask` or the `change` of a request (1.0.56). `change`, with `team` while
 * there is another group: the card with every group, which a button (`changeLabel`) shows in this one's place when the
 * visitor wants another group than `team` before they say "yes"; its answer is this card's, with the chosen `teamId`.
 */
export const HandoffCard = CardParts.extend({ change: CardParts.optional(), changeLabel: z.string().optional() });
export type HandoffCard = z.infer<typeof HandoffCard>;

/**
 * The group the request is with (1.0.56; absent: the general queue) and, where it went by itself (`handoff.auto`) and there
 * is another to choose, the card to change it (`label`: the words of the button that opens it). The choice is
 * POST /v1/conversations/{id}/handoff with its `teamId` and `change` while nobody has taken the request.
 */
const HandoffAssigned = {
  team: z.object({ id: Id, name: z.string() }).optional(),
  change: CardParts.extend({ label: z.string() }).optional(),
};

export const HandoffResult = z.object({
  /** Text to show the visitor (configured per assistant). */
  message: z.string(),
  url: z.string().nullable(),
  requestedAt: Timestamp,
  /** When the server ends the wait if nobody joins (1.0.47); null: no limit. As Conversation.handoffExpiresAt. */
  expiresAt: Timestamp.nullable().optional(),
  ...HandoffParts,
  ...HandoffAvailability,
  contacts: HandoffContacts.optional(),
  ...HandoffAssigned,
});
export type HandoffResult = z.infer<typeof HandoffResult>;

export const FeedbackRequest = z.object({
  rating: Feedback,
  comment: Text().max(2000).optional(),
});
export type FeedbackRequest = z.infer<typeof FeedbackRequest>;

// ---------------------------------------------------------------------------
// Run events (Server-Sent Events on GET /v1/runs/{id}/events)
//
// Each SSE frame: `id: <seq>`, `event: <type>`, `data: <RunEvent JSON>`.
// Reconnect with the `Last-Event-ID` header to resume after <seq>.
// The stream ends after a terminal event (run.completed/failed/cancelled).
// ---------------------------------------------------------------------------

export const Usage = z.object({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
});
export type Usage = z.infer<typeof Usage>;

const base = { seq: z.number().int().positive(), runId: Id, ts: Timestamp };

export const RunEvent = z.discriminatedUnion("type", [
  z.object({ ...base, type: z.literal("run.started"), data: z.object({ modelAlias: z.string() }) }),
  z.object({
    ...base,
    type: z.literal("retrieval.completed"),
    data: z.object({ sources: z.array(Citation) }),
  }),
  z.object({
    ...base,
    type: z.literal("message.started"),
    data: z.object({ messageId: Id }),
  }),
  z.object({
    ...base,
    type: z.literal("message.delta"),
    data: z.object({ messageId: Id, text: z.string() }),
  }),
  z.object({
    ...base,
    type: z.literal("message.completed"),
    data: z.object({
      message: Message,
      /**
       * How this answer was written (1.0.43): `quotes` (only passages of the sources, also a request for a person
       * handed over in that mode), `model`, or null when no model was asked (a guardrail refusal, a request for a person
       * handed over at once). A client's start screen follows it; null changes nothing. Absent on older servers.
       */
      answerMode: z.enum(["quotes", "model"]).nullable().optional(),
    }),
  }),
  z.object({
    ...base,
    type: z.literal("run.completed"),
    data: z.object({
      usage: Usage.nullable(),
      /**
       * As on `message.completed` (1.0.43), for a client that did not get that event. Absent on older servers and when
       * a stream ends a run that lost its final event.
       */
      answerMode: z.enum(["quotes", "model"]).nullable().optional(),
    }),
  }),
  z.object({
    ...base,
    type: z.literal("run.failed"),
    data: z.object({ code: z.string(), message: z.string() }),
  }),
  /** Stopped before it finished: not a failure. With `reason` when the server stopped it. `message` is safe to show, in the answer's language: why, and (1.0.57) the steps it had done or may have done. */
  z.object({ ...base, type: z.literal("run.cancelled"), data: z.object({ reason: z.string().optional(), message: z.string().optional() }) }),
  /** A tool started running (server-side). `title` is a human-readable label. */
  z.object({
    ...base,
    type: z.literal("tool.started"),
    data: z.object({ callId: Id, name: z.string(), title: z.string() }),
  }),
  /**
   * The run is waiting for the widget: run a page tool (`kind: "client"`) or ask
   * the visitor to approve an action (`kind: "confirmation"`). Answer with
   * POST /v1/runs/{id}/tool-results. Unanswered requests time out.
   */
  z.object({
    ...base,
    type: z.literal("tool.input_required"),
    data: z.object({
      callId: Id,
      name: z.string(),
      title: z.string(),
      kind: z.enum(["client", "confirmation"]),
      input: z.record(z.string(), z.unknown()),
      /**
       * A confirmation's argument names as the tool's own schema titles them (`properties.<name>.title`), as written
       * (1.0.55); only arguments with a title. The widget shows the others by their name.
       */
      labels: z.record(z.string(), z.string()).optional(),
      /**
       * A confirmation's sentence for the visitor to read before deciding, in the chat's language, plain text (1.0.57):
       * the same request was sent before and may already have been done. Show it with the title.
       */
      note: z.string().optional(),
      /**
       * A confirmation as a list of fields (1.0.60), only for a run whose client said `accepts: { form: 1 }`; `input` and
       * `labels` are then empty. No server sends it yet.
       */
      form: Form.optional(),
      timeoutMs: z.number().int(),
    }),
  }),
  z.object({
    ...base,
    type: z.literal("tool.completed"),
    data: z.object({
      callId: Id,
      name: z.string(),
      isError: z.boolean(),
      /**
       * The step may have been done, but no clear answer came back (1.0.57): a time-out, a dropped connection, a server
       * error, a page closed meanwhile. `isError` is true too, for a client that does not read this. Absent otherwise.
       */
      outcome: z.literal("unknown").optional(),
    }),
  }),
  /** Suggested follow-up questions for a completed answer. */
  z.object({
    ...base,
    type: z.literal("message.suggestions"),
    data: z.object({ messageId: Id, suggestions: z.array(z.string()) }),
  }),
  /**
   * The assistant offers the visitor a person instead of handing over (1.0.47, with `handoff.confirm`): show the card
   * on message `messageId` (which then has `handoffProposed`) with these texts, in the visitor's language. Nothing was
   * sent to the team: "yes" is POST /v1/conversations/{id}/handoff with `proposalId: messageId`; "no" sends nothing.
   * With operator hours (1.0.54), in the same language: `availability` while nobody from the team can answer, and the
   * card's texts for then (`away`, `leave`, `stay`, `leaveNote`, `contacts`, as `languages[L].handoff`).
   */
  z.object({
    ...base,
    type: z.literal("handoff.proposed"),
    data: HandoffCard.extend({ messageId: Id }),
  }),
  /** The assistant handed the conversation to a human. */
  z.object({
    ...base,
    type: z.literal("handoff.requested"),
    data: z.object({ message: z.string(), url: z.string().nullable(), ...HandoffParts, ...HandoffAvailability, contacts: HandoffContacts.optional(), ...HandoffAssigned }),
  }),
]);
export type RunEvent = z.infer<typeof RunEvent>;
export type RunEventType = RunEvent["type"];

export const TERMINAL_EVENTS: ReadonlySet<RunEventType> = new Set([
  "run.completed",
  "run.failed",
  "run.cancelled",
]);

export function isTerminalEvent(type: string): boolean {
  return TERMINAL_EVENTS.has(type as RunEventType);
}

// ---------------------------------------------------------------------------
// Host -> assistant identity token (documented here so every language can sign it)
// ---------------------------------------------------------------------------

export const UserTokenClaims = z.object({
  sub: z.string().min(1).max(256),
  exp: z.number().int(),
  iat: z.number().int().optional(),
  name: z.string().max(200).optional(),
  email: z.string().max(320).optional(),
  /** Knowledge access groups this user may read, in addition to `public` and `users`. */
  groups: z.array(z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/)).max(50).optional(),
});
export type UserTokenClaims = z.infer<typeof UserTokenClaims>;

/** Access tags every session gets, by kind. Documents are filtered by tag overlap. */
export const ACCESS_PUBLIC = "public";
export const ACCESS_USERS = "users";

export * from "./lifecycle.js";
export * from "./admin.js";
export * from "./channels.js";
export * from "./tools.js";
export * from "./form.js";
export * from "./text.js";
export * from "./platform.js";
export * from "./support.js";
export * from "./consoleHelp.js";
export * from "./updates.js";

// ---------------------------------------------------------------------------
// Long-term memory (signed-in users)
// ---------------------------------------------------------------------------

/** Something the assistant remembers about a signed-in user, across conversations. */
export const Memory = z.object({
  id: Id,
  content: z.string(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type Memory = z.infer<typeof Memory>;
export const MemoryList = z.object({ items: z.array(Memory) });
export type MemoryList = z.infer<typeof MemoryList>;

// ---------------------------------------------------------------------------
// Privacy acknowledgement (1.0.43)
// ---------------------------------------------------------------------------

/**
 * `details` of a 428 `privacy_ack_required`: what to show before the first question, in the session's
 * language. A text-only client shows `text` and the `links`, then acknowledges with `version`.
 */
export const PrivacyAckNotice = z.object({
  version: z.string(),
  /** The text without link markup. */
  text: z.string(),
  /** The same text with Markdown links. */
  markdown: z.string(),
  /** The pages the text links, in order (the privacy notice first when the text links it). */
  links: z.array(z.object({ label: z.string(), url: z.string() })),
  /** The privacy notice. */
  url: z.string(),
  /** Asked again after this many days; null = only when the notice or the text changes. */
  reaskDays: z.number().int().nullable(),
});
export type PrivacyAckNotice = z.infer<typeof PrivacyAckNotice>;

export const PrivacyAckRequest = z.object({
  /** The `version` the visitor saw (from the public config or the 428). */
  version: z.string().min(1).max(64),
});
export type PrivacyAckRequest = z.infer<typeof PrivacyAckRequest>;

export const PrivacyAckResult = z.object({
  /** false: the widget asks for no acknowledgement (nothing was recorded). */
  required: z.boolean(),
  version: z.string().nullable(),
  acknowledgedAt: Timestamp.nullable(),
});
export type PrivacyAckResult = z.infer<typeof PrivacyAckResult>;
