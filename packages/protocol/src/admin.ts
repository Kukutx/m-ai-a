/**
 * Admin API (`/v1/admin/*`). Authenticated with a tenant admin API key:
 * `Authorization: Bearer ga_admin_...`. Never called from host pages.
 */
import { z } from "zod";
import { ToolName, ToolParameters } from "./tools.js";
import { because, isStorableText, OneLine, STORABLE_TEXT_HINT, VisibleLine } from "./text.js";
import { ChannelConnection, ChannelMark, WidgetKind } from "./channels.js";
import { TenantLifecycleFields, TenantLifecyclePatch } from "./lifecycle.js";

const Id = z.string().min(1).max(64);
const Timestamp = z.string();

export const AccessTag = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/);

/**
 * How many times an editable admin resource was saved (1.0.52): it goes up by 1 with every save of what its edit
 * route writes. Send it back with an edit as it was read: when someone saved meanwhile, the edit is refused with 409
 * `conflict`, `details.reason: changed` and the current `details.revision`, and nothing is saved. Without it an edit
 * saves as before (API keys, scripts, older clients). Absent from older servers, which check nothing: read as 0. See
 * docs/api.md, Concurrent edits.
 */
export const Revision = z.number().int().min(0).max(2_147_483_647);
/** The field an edit sends its `revision` in. */
const EditRevision = {
  /** The resource's `revision` as it was read: refused with 409 `changed` when it was saved since. Omitted: no check. */
  revision: Revision.optional(),
};

/**
 * True on what the installation made by itself to try the product (the first setup, the example sites) while nobody
 * changed it; left out of the first steps, of what is left to do and of the counts. Absent otherwise.
 */
const ExampleMark = { example: z.literal(true).optional() };

/** Absolute http(s) URL. Other schemes (javascript:, data:, file:) are rejected everywhere. */
export const HttpUrl = z
  .string()
  .max(2048)
  .regex(/^https?:\/\/[^\s]+$/i, "must be an http(s) URL");

export const DEFAULT_HANDOFF_MESSAGE =
  "I've passed your request to a member of staff. We'll get back to you as soon as possible.";

/** Validation message for a time zone (see isTimeZone). */
export const TIME_ZONE_HINT = "must be an IANA time zone such as Europe/Rome, or UTC (not an offset such as +02:00)";

/** See AnswerStyle.quotesMinRelevance. */
const QuotesFloor = z.number().min(0).max(1).nullable();

/**
 * How the assistant addresses the visitor (1.0.47): `default` = the usual form of each language; `formal` = the polite
 * "you" where the language has one (Lei, Sie, vous, usted, 您); `informal` = the familiar one (tu, du, tú, 你).
 * Separate from `tone`.
 */
export const AddressForm = z.enum(["default", "formal", "informal"]);
export type AddressForm = z.infer<typeof AddressForm>;

/** "Talk to a person". The handoff itself is delivered through the `handoff.requested` webhook. */
/** How answers sound. Applied as rules in the system prompt, on top of the instructions. */
export const AnswerStyle = z.object({
  tone: z.enum(["neutral", "friendly", "formal"]).default("neutral"),
  /** short: a few sentences; medium: complete but compact; detailed: thorough, with steps and examples. */
  length: z.enum(["short", "medium", "detailed"]).default("medium"),
  /**
   * IANA time zone the assistant uses for "today" and "now" (e.g. Europe/Rome).
   * null = the visitor's own time zone (UTC when unknown).
   */
  timeZone: z
    .string()
    .max(64)
    .refine((tz) => isTimeZone(tz), because(TIME_ZONE_HINT, "time_zone"))
    .nullable()
    .default(null),
  /**
   * Answers that only quote passages (no language model): how well a passage must fit the question to be
   * quoted, 0 to 1 (the share of the question's words found in it that its title or heading also has);
   * below it for every passage, the answer says nothing was found. 0 = quote the best matches whatever
   * they are; null = the server's QUOTES_MIN_RELEVANCE.
   */
  quotesMinRelevance: QuotesFloor.default(null),
  /** Form of address (1.0.47, see AddressForm); absent = `default` (responses leave out `default`). */
  address: AddressForm.optional(),
});
export type AnswerStyle = z.infer<typeof AnswerStyle>;
export const DEFAULT_STYLE: AnswerStyle = { tone: "neutral", length: "medium", timeZone: null, quotesMinRelevance: null };
/**
 * `style` on update (PATCH, preview drafts). `quotesMinRelevance` and `address` omitted, as by clients written before
 * them, are unchanged; null is the server's.
 */
export const AnswerStyleUpdate = AnswerStyle.extend({ quotesMinRelevance: QuotesFloor.optional() });
export type AnswerStyleUpdate = z.infer<typeof AnswerStyleUpdate>;

/**
 * True for a time zone name the runtime knows (IANA, e.g. Europe/Rome, or UTC). UTC offsets such as
 * "+02:00" are refused: the database reads them with the opposite sign, so days would not match.
 */
export function isTimeZone(tz: string): boolean {
  // Also the minus sign U+2212, which the runtime reads as an offset as well.
  if (/^[+\-\u2212]/.test(tz.trim())) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * A time zone name as given, with only its letter case corrected ("europe/rome" → "Europe/Rome"). An alias stays itself
 * (Asia/Kolkata is not rewritten as Asia/Calcutta, nor US/Pacific as America/Los_Angeles). As given when the runtime
 * does not know the name or cannot tell its case.
 */
export function fixTimeZoneCase(tz: string): string {
  const lower = tz.toLowerCase();
  const sameName = (name: string | undefined) => (name?.toLowerCase() === lower ? name : undefined);
  return sameName(temporalZoneName(tz)) ?? sameName(resolvedZoneName(tz)) ?? tz;
}

/** The name Temporal gives a time zone: the one given, in its own case (runtimes with Temporal only). */
function temporalZoneName(tz: string): string | undefined {
  const temporal = (globalThis as { Temporal?: { ZonedDateTime: new (ns: bigint, tz: string) => { timeZoneId: string } } }).Temporal;
  try {
    return temporal ? new temporal.ZonedDateTime(BigInt(0), tz).timeZoneId : undefined;
  } catch {
    return undefined;
  }
}

/** The name Intl gives a time zone; for an alias it may be another zone's name. */
function resolvedZoneName(tz: string): string | undefined {
  try {
    return new Intl.DateTimeFormat("en", { timeZone: tz }).resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

const LANGUAGE_CODE = /^[a-z]{2,3}$/;
const LANGUAGE_CODE_HINT = "a language code such as it, en or zh, lowercase and without a region";

/**
 * A language alone, lowercase and without a region, as the server tells languages apart: `it`, `en`, `zh`.
 * Refused with the reason `language_code`.
 */
export const LanguageCode = z
  .string()
  .refine((v) => LANGUAGE_CODE.test(v), because(LANGUAGE_CODE_HINT, "language_code"))
  // The rule as a pattern in the OpenAPI document (a refinement alone has none).
  .meta({ pattern: LANGUAGE_CODE.source });

/** At most this many languages in a text's versions per language. */
export const MAX_TEXT_LANGUAGES = 30;

/**
 * Something per language code (`{ "it": …, "en": … }`): one rule for language keys everywhere. More than
 * MAX_TEXT_LANGUAGES is refused with the reason `languages_max`.
 */
export const ByLanguage = <T extends z.ZodType>(shape: T) =>
  z
    .record(LanguageCode, shape)
    .refine((m) => Object.keys(m).length <= MAX_TEXT_LANGUAGES, because(`at most ${MAX_TEXT_LANGUAGES} languages`, "languages_max"));

/**
 * Versions of a text an admin writes, by language code; a visitor whose language has one reads it (textInLanguage).
 * `text`: the longest a version may be, or its own rule.
 */
export const TextByLanguage = (text: number | z.ZodType<string>) => ByLanguage(typeof text === "number" ? z.string().trim().min(1).max(text) : text);

/** The language of a locale tag (`pt-BR`, `PT_br` and `pt` give `pt`), or null when it has none. */
export function baseLanguage(locale: string | null | undefined): string | null {
  const code = locale?.trim().toLowerCase().split(/[-_]/)[0];
  return code && LANGUAGE_CODE.test(code) ? code : null;
}

/** The entry of `byLanguage` for a locale's language (`pt-BR` and `pt` read `pt`), or null. Own keys only. */
export function inLanguage<T>(byLanguage: Readonly<Record<string, T>> | null | undefined, locale: string | null | undefined): T | null {
  const code = baseLanguage(locale);
  return code && byLanguage && Object.hasOwn(byLanguage, code) ? (byLanguage[code] ?? null) : null;
}

/** The version of `texts` (see TextByLanguage) for a locale's language (`pt-BR` and `pt` read `pt`), or null. Own keys only. */
export function textInLanguage(texts: Readonly<Record<string, string>> | null | undefined, locale: string | null | undefined): string | null {
  return inLanguage(texts, locale)?.trim() || null;
}

/** At most this many languages in a widget's answer languages (AnswerLanguages.list). */
export const MAX_ANSWER_LANGUAGES = 8;

/**
 * The languages a widget answers in (1.0.47). `visitor`: the visitor's language, as before. `list`: only the
 * languages of `list`, in order: a question in another language, or one too short to tell, is answered in one of
 * them, at the latest in the first. `list` is read only in `list` mode (saved only then); its first language must be
 * the widget's main language (refused with `languages_default`), and it is refused empty (`languages_empty`) or with
 * a language twice (`languages_duplicate`). Any language code is accepted. `sourceNote`: under an answer that cites
 * a passage in another language than the answer's, say which language the official text is in.
 */
export const AnswerLanguages = z
  .object({
    mode: z.enum(["visitor", "list"]).default("visitor"),
    list: z.array(LanguageCode).max(MAX_ANSWER_LANGUAGES).default([]),
    sourceNote: z.boolean().default(false),
  })
  .refine((a) => a.mode !== "list" || a.list.length > 0, { ...because("list at least one language, or answer in the visitor's language", "languages_empty"), path: ["list"] })
  .refine((a) => new Set(a.list).size === a.list.length, { ...because("each language once", "languages_duplicate"), path: ["list"] });
export type AnswerLanguages = z.infer<typeof AnswerLanguages>;
export const DEFAULT_ANSWER_LANGUAGES: AnswerLanguages = { mode: "visitor", list: [], sourceNote: false };

/** What the visitor gets when nobody joined within `waitMinutes` (1.0.47): `contacts`, the contact page, phone and e-mail of these settings. */
export const HandoffAfterWait = z.enum(["contacts"]);
export type HandoffAfterWait = z.infer<typeof HandoffAfterWait>;
/** The default limit on a wait for a person, in minutes (1.0.47). */
export const DEFAULT_HANDOFF_WAIT_MINUTES = 3;
/** At most this many groups of people who answer requests per organization (1.0.55). */
export const MAX_TEAMS = 50;

export const HandoffConfig = z.object({
  enabled: z.boolean(),
  /** Shown to the visitor after a handoff (the main text: for visitors whose language has none in `messages`). Trimmed: blank is refused. */
  message: z.string().trim().min(1).max(1000),
  /**
   * The message in other languages, by language code (`{ "zh": "…", "en": "…" }`): a visitor whose
   * language is found in what they write (else their page's language) reads that one. Omitted on update: unchanged.
   */
  messages: TextByLanguage(1000).optional(),
  /** Optional contact page, ticket form or chat link offered with the message. */
  url: HttpUrl.nullable(),
  /** Label of the handoff button in the widget (default: localized "Talk to a person"). */
  label: z.string().max(60).nullable(),
  /**
   * The name of the contact link `url` in the widget (1.0.54), e.g. "Request form"; null: the widget's own ("Contact
   * page"). Omitted on update: unchanged.
   */
  urlLabel: z.string().trim().max(60).nullable().optional(),
  /**
   * Name visitors see when the person answering has no name of their own (e.g. an API key).
   * null: a localized "Operator". Omitted on update: unchanged.
   */
  agentName: VisibleLine().min(1).max(80).nullable().optional(),
  /**
   * Ask the visitor before passing them to a person (1.0.47): the person button, a message that only asks for a person
   * and the model's handoff tool show a Yes/No card first, and nothing reaches the team before "Yes". Omitted on create:
   * true; on update: unchanged. Assistants saved before 1.0.47 read as true. Always present in responses.
   */
  confirm: z.boolean().optional(),
  /**
   * How long a request waits for a person before the server ends it (1.0.47), in minutes from 1 to 60: then the visitor
   * is told the team is busy and gets `afterWait`. Omitted on create: 3; on update: unchanged. Always present in responses.
   */
  waitMinutes: z.number().int().min(1).max(60).optional(),
  /** What the visitor gets after the limit (1.0.47). Omitted on create: `contacts`; on update: unchanged. Always present in responses. */
  afterWait: HandoffAfterWait.optional(),
  /** The phone number offered with the contacts (1.0.47); null = none. Omitted on update: unchanged. */
  phone: z.string().trim().min(3).max(40).regex(/^\+?[0-9][0-9 ()./-]*$/, "a phone number such as +1 202 555 0100").nullable().optional(),
  /** The e-mail address offered with the contacts (1.0.47); null = none. Omitted on update: unchanged. */
  email: z.string().trim().toLowerCase().pipe(z.email().max(320)).nullable().optional(),
  /**
   * The groups the assistant offers (1.0.56), by id, wherever a visitor chooses one or the model proposes one; null: every
   * group of the organization, those added later too. An empty list offers none: the card is as without groups and requests
   * go to the general queue. Visitors see them in the organization's order, not the list's. An id that is not a group of the
   * organization: 400, `details` with `path` `handoff.teamIds`, `reason` `unknown_team` and `missing`; a group deleted later
   * is taken off the list. It limits what is offered, not where a request may be: an open one stays in its group, and a
   * person may move one to any group. Omitted on create: null; on update: unchanged. Always present in responses.
   */
  teamIds: z.array(Id).max(MAX_TEAMS).nullable().optional(),
});
export type HandoffConfig = z.infer<typeof HandoffConfig>;

/** The longest message a visitor leaves with the leave-a-contact form (1.0.49). */
export const CONTACT_MESSAGE_MAX = 500;
const ContactPhone = z.string().trim().max(30).refine((v) => /^\+?[0-9][0-9 ()./-]*[0-9]$/.test(v) && v.replace(/\D/g, "").length >= 5, because("a phone number such as +1 202 555 0100", "contact_phone"));
const ContactEmail = z.string().trim().toLowerCase().max(254).refine((v) => z.email().safeParse(v).success, because("an e-mail address such as name@example.com", "contact_email"));
const ContactMessage = z.string().trim().max(CONTACT_MESSAGE_MAX).refine(isStorableText, because(STORABLE_TEXT_HINT, "text_unstorable"));

/**
 * POST /v1/conversations/{id}/handoff/contact (1.0.49): how the team can reach the visitor, with the widget's
 * `contactForm` on. An e-mail address or a phone number (at least one, else 400 `contact_needed`) and an optional short
 * message; empty strings count as absent.
 */
export const HandoffContactRequest = z
  .object({
    email: z.preprocess((v) => (typeof v === "string" && !v.trim() ? undefined : v), ContactEmail.optional()),
    phone: z.preprocess((v) => (typeof v === "string" && !v.trim() ? undefined : v), ContactPhone.optional()),
    message: z.preprocess((v) => (typeof v === "string" && !v.trim() ? undefined : v), ContactMessage.optional()),
    /**
     * The group chosen on the card whose answer offered this form (1.0.55), as on POST /handoff: the contact goes to it
     * (null: the general queue). Absent: no card with groups led here. One the card no longer offers: 409 `team_not_offered`.
     */
    teamId: Id.nullable().optional(),
  })
  .refine((c) => !!c.email || !!c.phone, { ...because("an e-mail address or a phone number", "contact_needed"), path: ["email"] });
export type HandoffContactRequest = z.infer<typeof HandoffContactRequest>;

/** A contact the visitor left (1.0.49), as the Inbox and the `handoff.requested` webhook give it: null = not given. */
export const HandoffContactLeft = z.object({
  email: z.string().nullable(),
  phone: z.string().nullable(),
  message: z.string().nullable(),
  at: z.string(),
});
export type HandoffContactLeft = z.infer<typeof HandoffContactLeft>;

// Operator hours (1.0.47): when people of the organization answer requests for a person.

const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;
const TIME_HINT = "a time such as 09:00 or 17:30 (24-hour clock); an end may be 24:00";

/** Minutes since midnight of "HH:MM" (an end may be "24:00" = 1440), or null when it is not such a time. */
export function clockMinutes(time: string, end = false): number | null {
  if (end && time === "24:00") return 1440;
  const m = CLOCK.exec(time);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/**
 * A range of local time on one day: `from` "HH:MM", `to` "HH:MM" or "24:00", end not included. A range never crosses
 * midnight: one ending at 24:00 runs on into the next day's range from 00:00. A malformed time is refused with
 * `hours_time`, an end not after the start with `hours_order`.
 */
export const TimeRange = z
  .object({
    from: z.string().refine((v) => clockMinutes(v) !== null, because(TIME_HINT, "hours_time")),
    to: z.string().refine((v) => clockMinutes(v, true) !== null, because(TIME_HINT, "hours_time")),
  })
  .refine(
    (r) => {
      const from = clockMinutes(r.from);
      const to = clockMinutes(r.to, true);
      return from === null || to === null || to > from;
    },
    { ...because("the end must come after the start, on the same day", "hours_order"), path: ["to"] },
  );
export type TimeRange = z.infer<typeof TimeRange>;

/** At most this many ranges on one day (week day or exception). */
export const MAX_DAY_RANGES = 4;
/** At most this many exceptions (holidays, special days). */
export const MAX_HOURS_EXCEPTIONS = 200;

/** The ranges of one day, at most MAX_DAY_RANGES; none = closed. Ranges that overlap are refused with `hours_overlap`. */
const DayRanges = z
  .array(TimeRange)
  .max(MAX_DAY_RANGES)
  .superRefine((ranges, ctx) => {
    const spans = ranges.map((r, i) => ({ i, from: clockMinutes(r.from), to: clockMinutes(r.to, true) }));
    for (const a of spans)
      for (const b of spans)
        if (a.i < b.i && a.from !== null && a.to !== null && b.from !== null && b.to !== null && a.from < b.to && b.from < a.to)
          ctx.addIssue({ code: "custom", ...because("ranges of the same day must not overlap", "hours_overlap"), path: [b.i] });
  });

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** True for a day of the calendar written YYYY-MM-DD; `yearly`: any year, so 29 February is always a day. */
export function isCalendarDate(date: string, yearly = false): boolean {
  const m = DATE.exec(date);
  if (!m) return false;
  const year = yearly ? 2000 : Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  return month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** The day exceptions name (`MM-DD` for a yearly one, the whole date otherwise), to find the same day twice. */
const exceptionDay = (e: { date: string; yearly: boolean }) => (e.yearly ? `yearly ${e.date.slice(5)}` : e.date);

/**
 * A day with other hours than its week day: `date` YYYY-MM-DD (refused with `hours_date` when it is not a day);
 * `yearly`: every year on that month and day (the year is ignored; a yearly 29 February applies only in leap years);
 * `ranges` empty = closed all day. On a day with both, an exact date wins over a yearly one.
 */
export const HoursException = z
  .strictObject({
    date: z.string(),
    yearly: z.boolean().default(false),
    ranges: DayRanges.default([]),
    /** For the team, e.g. "Christmas". */
    note: OneLine().max(100).nullable().default(null),
  })
  .refine((e) => isCalendarDate(e.date, e.yearly), { ...because("a day such as 2026-12-25", "hours_date"), path: ["date"] });
export type HoursException = z.infer<typeof HoursException>;

/** What a request for a person gets outside hours: `contact`, nothing is recorded and the visitor sees how to reach the team; `message`, it is recorded for when the team is back. */
export const OutsideHours = z.enum(["contact", "message"]);
export type OutsideHours = z.infer<typeof OutsideHours>;

/** True when a schedule opens at some time: a range on a week day or on an exception. */
const opensSometime = (h: { weekly: Record<string, unknown[]>; exceptions: { ranges: unknown[] }[] }) =>
  Object.values(h.weekly).some((d) => d.length > 0) || h.exceptions.some((e) => e.ranges.length > 0);

/** The week and the exceptions of a schedule, in local time of `timeZone` (operator hours, and a group's own, 1.0.55). */
const hoursShape = {
  timeZone: z
    .string()
    .max(64)
    .refine((tz) => isTimeZone(tz), because(TIME_ZONE_HINT, "time_zone"))
    .overwrite(fixTimeZoneCase),
  weekly: z.strictObject({
    mon: DayRanges.default([]),
    tue: DayRanges.default([]),
    wed: DayRanges.default([]),
    thu: DayRanges.default([]),
    fri: DayRanges.default([]),
    sat: DayRanges.default([]),
    sun: DayRanges.default([]),
  }),
  /** Days with other hours; the same day twice (two exact dates, or two yearly ones) is refused with `hours_duplicate_date`. */
  exceptions: z
    .array(HoursException)
    .max(MAX_HOURS_EXCEPTIONS)
    .default([])
    .superRefine((list, ctx) => {
      const seen = new Set<string>();
      list.forEach((e, i) => {
        const day = exceptionDay(e);
        if (seen.has(day)) ctx.addIssue({ code: "custom", ...because("each day once", "hours_duplicate_date"), path: [i, "date"] });
        seen.add(day);
      });
    }),
};

/**
 * When people of the organization answer requests for a person (1.0.47), in local time of `timeZone` (refused with
 * `time_zone` when unknown, stored as given with its letter case corrected: Europe/Rome). One schedule per organization;
 * no schedule = always open. Unknown keys are refused, here, in `weekly` (only mon..sun) and in each exception; a
 * schedule without any range (week days and exceptions) is refused with `hours_never_open`: to stop requests for a
 * person, turn the handoff off.
 */
export const OperatorHours = z
  .strictObject({
    ...hoursShape,
    outsideHours: OutsideHours.default("contact"),
    /**
     * `contact` mode: what the visitor reads instead of the handoff confirmation (main text: for visitors whose language
     * has none in `messages`); null = a built-in text with the next opening. Not used in `message` mode.
     */
    message: z.string().trim().min(1).max(1000).nullable().default(null),
    /** The message in other languages, by language code. Omitted: none. */
    messages: TextByLanguage(1000).optional(),
  })
  .refine(opensSometime, { ...because("open at least one time range, on a week day or an exception", "hours_never_open"), path: ["weekly"] });
export type OperatorHours = z.infer<typeof OperatorHours>;

/** Whether people answer now, computed by the server: `opensAt` when closed, `closesAt` when open; null = not within 400 days (a closing: 8 days), or never. */
export const OperatorHoursStatus = z.object({
  open: z.boolean(),
  opensAt: Timestamp.nullable(),
  closesAt: Timestamp.nullable(),
});
export type OperatorHoursStatus = z.infer<typeof OperatorHoursStatus>;

/**
 * GET /v1/admin/operator-hours: the schedule (null = always open) and, with one, its status now (`status`, the hours'
 * own) and what visitors are told now (`visitors`, 1.0.55): within the hours, open only while someone who answers in the
 * Inbox has the console open and is not away.
 */
export const OperatorHoursView = z.object({ hours: OperatorHours.nullable(), status: OperatorHoursStatus.nullable(), visitors: OperatorHoursStatus.nullable().optional() });
export type OperatorHoursView = z.infer<typeof OperatorHoursView>;

/** PUT /v1/admin/operator-hours: the whole schedule, or null for always open. */
export const OperatorHoursInput = z.object({ hours: OperatorHours.nullable() });
export type OperatorHoursInput = z.infer<typeof OperatorHoursInput>;

/**
 * A person's own state for visitors (1.0.55, GET and PUT /v1/admin/me/presence). `away`: they said they are away (since
 * `awaySince`): they do not count as online, as with their console closed, and still see and answer requests.
 * `answers`: the caller answers requests (a console user whose role may reply); for others there is nothing to set.
 * What visitors are told is in the widget's config and, for the general queue, GET /v1/admin/operator-hours `visitors`.
 */
export const MyPresence = z.object({ answers: z.boolean(), away: z.boolean(), awaySince: Timestamp.nullable() });
export type MyPresence = z.infer<typeof MyPresence>;

/** PUT /v1/admin/me/presence: away, or available again. */
export const MyPresenceInput = z.object({ away: z.boolean() });
export type MyPresenceInput = z.infer<typeof MyPresenceInput>;

// E-mail to the office when a person waits for the team (1.0.55).

/** At most this many office addresses per organization. */
export const HANDOFF_MAIL_MAX_ADDRESSES = 10;
/** The reminder's default delay, in minutes from when the person started waiting. */
export const DEFAULT_HANDOFF_REMINDER_MINUTES = 15;

const OfficeAddress = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .refine((v) => z.email().safeParse(v).success, because("an e-mail address such as office@example.org", "office_email"));

/**
 * The office's addresses for requests for a person (1.0.55): one short e-mail when someone starts waiting and nobody who
 * answers in the Inbox has the console open, or when someone leaves a contact; one reminder when nobody has taken the
 * request after `reminderMinutes`. The e-mail names the site, the time and a link to the request, never what the person
 * wrote. No address: nothing is sent (the default).
 */
export const HandoffMail = z.object({
  /** Lower case, each once, in the order given; empty: off. */
  addresses: z.array(z.string()),
  /** Minutes from the start of the wait to the one reminder; null: no reminder. */
  reminderMinutes: z.number().int().nullable(),
  /** Whether this server can send e-mail (`SMTP_URL`). Without it the addresses are kept and nothing is sent. */
  mailConfigured: z.boolean(),
});
export type HandoffMail = z.infer<typeof HandoffMail>;

/** PUT /v1/admin/handoff-mail: the whole list (empty: off) and the reminder (omitted: unchanged, 15 for a first save). */
export const HandoffMailInput = z.object({
  addresses: z
    .array(OfficeAddress)
    .max(HANDOFF_MAIL_MAX_ADDRESSES)
    .transform((list) => [...new Set(list)]),
  reminderMinutes: z.number().int().min(5).max(240).nullable().optional(),
});
export type HandoffMailInput = z.infer<typeof HandoffMailInput>;

/** POST /v1/admin/handoff-mail/test: how many of the saved addresses the mail server accepted the test e-mail for. */
export const HandoffMailTest = z.object({ sent: z.number().int(), failed: z.number().int() });
export type HandoffMailTest = z.infer<typeof HandoffMailTest>;

// Groups of people who answer requests (1.0.55): the offices of a public body, the teams of a company. With no group
// every request is in the general queue, as before; the feature appears with the first group.

/** The longest note sent with a request moved to another group. */
export const TEAM_NOTE_MAX = 500;

/** The word the console uses for groups: `groups` (the default) or `offices` (set by the public-services setup). */
export const TeamLabel = z.enum(["groups", "offices"]);
export type TeamLabel = z.infer<typeof TeamLabel>;

/**
 * Who chooses a request's group (1.0.56): `visitor` (the default, and every organization's before 1.0.56), on the card that
 * lists the groups; `auto`, the server, by the topics and the sentence of each group: the request goes to the group that
 * clearly fits what the visitor wrote, they read which one and may change it while nobody has taken it. When no group fits
 * clearly, or two do, the visitor is asked as with `visitor`.
 */
export const TeamChoice = z.enum(["visitor", "auto"]);
export type TeamChoice = z.infer<typeof TeamChoice>;

/** The most topics on one group (1.0.56), and the longest. */
export const MAX_TEAM_TOPICS = 100;
export const TEAM_TOPIC_MAX = 60;

/** A group's topics: each on one line, one of each (any letter case, the first kept). */
export const TeamTopics = z
  .array(VisibleLine().min(1).max(TEAM_TOPIC_MAX))
  .max(MAX_TEAM_TOPICS)
  .transform((list) => list.filter((t, i) => list.findIndex((o) => o.toLowerCase() === t.toLowerCase()) === i));

/**
 * A group's own hours (1.0.55): its week and its exceptions, as operator hours have them (same checks). What a request
 * outside them gets (`outsideHours`, `message`) stays the organization's. Null on the group: the organization's hours.
 */
export const TeamHours = z
  .strictObject(hoursShape)
  .refine(opensSometime, { ...because("open at least one time range, on a week day or an exception", "hours_never_open"), path: ["weekly"] });
export type TeamHours = z.infer<typeof TeamHours>;

/**
 * The contacts a visitor gets when nobody of the group can answer (1.0.55), in place of the assistant's: its page, phone
 * and e-mail. The e-mail also gets the group's e-mails about waiting requests (in place of the office's addresses).
 */
export const TeamContacts = z.strictObject({
  url: HttpUrl.nullable().default(null),
  phone: z.string().trim().min(3).max(40).regex(/^\+?[0-9][0-9 ()./-]*$/, "a phone number such as +1 202 555 0100").nullable().default(null),
  email: z.string().trim().toLowerCase().pipe(z.email().max(320)).nullable().default(null),
});
export type TeamContacts = z.infer<typeof TeamContacts>;

/** Whether someone of a group can answer now: its hours (or the organization's) and its members in the console. */
export const TeamStatus = z.object({
  open: z.boolean(),
  /** When its hours open again; null while open, or not within 400 days. */
  opensAt: Timestamp.nullable(),
  /** How many of its members have the console open now. */
  online: z.number().int(),
});
export type TeamStatus = z.infer<typeof TeamStatus>;

export const Team = z.object({
  id: Id,
  name: z.string(),
  /** One sentence on what it handles: the assistant proposes a group from it, and visitors never see it. */
  description: z.string(),
  /** The topics it handles (1.0.56), as an administrator wrote them («identity card»): with `auto`, a request about one goes to it. */
  topics: z.array(z.string()),
  hours: TeamHours.nullable(),
  contacts: TeamContacts.nullable(),
  /** Console users in it (those who may reply to visitors). */
  memberIds: z.array(Id),
  position: z.number().int(),
  revision: z.number().int(),
  updatedAt: Timestamp,
  status: TeamStatus,
  /**
   * Only in the list (GET /v1/admin/teams, 1.0.56): the requests first sent to it in the list's `days`, by the visitor's
   * choice or automatically, and how many of them `stayed`: moved neither by the visitor nor by a person.
   */
  requests: z.object({ sent: z.number().int(), stayed: z.number().int() }).optional(),
});
export type Team = z.infer<typeof Team>;

/**
 * GET /v1/admin/teams: the word for groups, who chooses one (`choice`, 1.0.56) and the groups, in their order; `people`, for
 * those who may change groups, who may be a member (the people of the organization who may reply to visitors, enabled), by
 * the name the console shows; `days` (1.0.56): the days each group's `requests` are counted over (`?days=`, 30 by default).
 */
export const TeamList = z.object({
  label: TeamLabel,
  choice: TeamChoice,
  days: z.number().int(),
  teams: z.array(Team),
  people: z.array(z.object({ id: Id, name: z.string() })).optional(),
});
export type TeamList = z.infer<typeof TeamList>;

/**
 * POST /v1/admin/teams and PUT /v1/admin/teams/{id}: a group, whole. A name already used (any letter case) is refused
 * with 409 `team_name`; a member who cannot reply to visitors, or not of this organization, with 400 `team_member`; a
 * topic that names no subject («information»), so no request could be told by it, with 400 `team_topic` (1.0.56).
 */
export const TeamInput = z
  .object({
    name: VisibleLine().min(1).max(60),
    description: z.string().trim().max(200).refine(isStorableText, because(STORABLE_TEXT_HINT, "text_unstorable")).default(""),
    /** The topics it handles (1.0.56), none needed. Omitted on create: none; on update: unchanged. */
    topics: TeamTopics.optional(),
    hours: TeamHours.nullable().default(null),
    /** All three empty is the same as null: the assistant's contacts. */
    contacts: TeamContacts.nullable().default(null),
    memberIds: z.array(Id).max(500).transform((list) => [...new Set(list)]).default([]),
  })
  .extend(EditRevision);
export type TeamInput = z.infer<typeof TeamInput>;

/** PUT /v1/admin/team-settings: the word for groups and who chooses one (1.0.56); a field left out is unchanged, one is needed. */
export const TeamSettingsInput = z
  .object({ label: TeamLabel.optional(), choice: TeamChoice.optional() })
  .refine((v) => v.label !== undefined || v.choice !== undefined, "give label or choice");
export type TeamSettingsInput = z.infer<typeof TeamSettingsInput>;

/** PUT /v1/admin/teams/order: the groups' ids, first to last (others keep their place after them). */
export const TeamOrder = z.object({ ids: z.array(Id).min(1).max(MAX_TEAMS) });

/**
 * What happened to a request's group (1.0.55), oldest first: `proposed`, the assistant proposed `team` on a card;
 * `chosen`, the visitor chose `team` (null: the general queue), `proposed` saying whether it was the proposal, or (1.0.56,
 * with `from`) changed to it the group their request had gone to by itself; `assigned` (1.0.56), the request went to `team` by
 * itself (`auto`), `note` being the topic that showed it, if one did; `transferred`, a person (`actor`) moved it from `from` to
 * `team` (null: the general queue) with `note`; `passed`, a person passed it to colleague `to` with `note`, in the
 * same group; `returned`, it went back to the queue of `team` by itself, as `to`, who had it, may no longer answer.
 * Names are as they were then.
 */
export const TeamEvent = z.object({
  id: Id,
  kind: z.enum(["proposed", "chosen", "assigned", "transferred", "passed", "returned"]),
  team: z.object({ id: Id, name: z.string() }).nullable(),
  from: z.object({ id: Id, name: z.string() }).nullable(),
  /** With `chosen`: the group proposed then, if any. */
  proposedTeamId: Id.nullable(),
  actor: z.object({ id: Id.nullable(), name: z.string() }).nullable(),
  /** With `passed` and `returned`: the person it was passed to, or who had it (a person's or a key's id). */
  to: z.object({ id: Id.nullable(), name: z.string() }).nullable().optional(),
  note: z.string().nullable(),
  at: Timestamp,
});
export type TeamEvent = z.infer<typeof TeamEvent>;

/**
 * POST /v1/admin/conversations/{id}/transfer: the open request goes to group `teamId` (null: the general queue) or
 * to colleague `userId`, with a note whoever gets it reads: one of the two. To a group: taken by a person, it leaves them
 * and waits in that group's queue, and the visitor reads that it moved. To a colleague: it is theirs at once, in the group
 * it is in, and the visitor reads that they answer now. 409 `not_open` without an open request, 400 `same_team` to its own
 * group, `same_person` to who has it, `person_cannot_answer` to somebody who may not answer on its site.
 */
export const TransferInput = z.object({
  teamId: Id.nullable().optional(),
  /** A console user of the organization who may answer on the request's site (GET …/colleagues lists them). */
  userId: Id.optional(),
  note: z.string().trim().max(TEAM_NOTE_MAX).refine(isStorableText, because(STORABLE_TEXT_HINT, "text_unstorable")).optional(),
  /**
   * As on release: the console user the caller saw handling it (null: nobody). Someone else handles it now: nothing
   * changes, 409 `already_handled`. Left out: no check.
   */
  ifHandledBy: Id.nullable().optional(),
  /**
   * The group the caller saw the request in (null: the general queue). Moved meanwhile by someone else: nothing
   * changes, 409 `changed` with the group it is in now (`team`). Left out: no check.
   */
  fromTeamId: Id.nullable().optional(),
}).refine((v) => (v.teamId === undefined) !== (v.userId === undefined), "give teamId or userId");
export type TransferInput = z.infer<typeof TransferInput>;

export const DEFAULT_REFUSAL_MESSAGE = "Sorry, I can't help with that. Is there something else I can help you with?";
export const DEFAULT_SUPPORT_MESSAGE =
  "It sounds like you may be going through a hard time. You don't have to face it alone: please reach out to someone you trust, " +
  "or contact a local crisis line or emergency services if you are in danger.";

/**
 * Safety rules checked before (and while) the assistant answers. Blocked terms
 * are matched locally; topics, moderation and prompt-injection detection use a
 * classifier call on the `fast` model alias (falling back to the assistant's).
 * If the classifier is unavailable the message is allowed (fail open) and the
 * error is counted in metrics.
 */
export const GuardrailConfig = z.object({
  /** Words or phrases (case-insensitive, whole words; substrings for CJK/Thai) that block a question. */
  blockedTerms: z.array(z.string().trim().min(1).max(100)).max(500).default([]),
  /** Topics in plain language, e.g. "medical diagnosis" or "competitor products". Questions mainly about one are refused. */
  blockedTopics: z.array(z.string().trim().min(3).max(200)).max(30).default([]),
  /** Refuse harmful requests (violence, weapons, self-harm, sexual content, hate, illegal activity). */
  moderation: z.boolean().default(false),
  /** Refuse attempts to override the instructions, change the assistant's role or extract its prompt. */
  promptInjection: z.boolean().default(false),
  /** Also check answers: an answer containing a blocked term is replaced by the refusal message. */
  checkAnswers: z.boolean().default(true),
  /** Shown instead of an answer when a rule blocks the question. */
  refusalMessage: z.string().trim().min(1).max(1000).default(DEFAULT_REFUSAL_MESSAGE),
  /** Shown instead of the refusal when moderation detects self-harm. */
  supportMessage: z.string().trim().min(1).max(1000).default(DEFAULT_SUPPORT_MESSAGE),
});
export type GuardrailConfig = z.infer<typeof GuardrailConfig>;
export const DEFAULT_GUARDRAILS: GuardrailConfig = GuardrailConfig.parse({});

/** Which rule stopped an answer. */
export const GuardrailKind = z.enum(["term", "topic", "harmful", "injection", "answer_term"]);
export type GuardrailKind = z.infer<typeof GuardrailKind>;

/**
 * An assistant's visitor texts in one more language (1.0.43). Every field is optional: one left out shows the main
 * text, except `suggestions`, which a language without its own list shows none of (a suggestion is sent as typed, so
 * it would bring an answer in another language). Same limits as the main fields; `suggestions` is replaced as a whole.
 */
export const AssistantTextVersion = z
  .object({
    /** The chat header (main: `name`). */
    name: z.string().trim().min(1).max(100),
    greeting: z.string().trim().min(1).max(500),
    placeholder: z.string().trim().min(1).max(120),
    disclaimer: z.string().trim().min(1).max(300),
    suggestions: z.array(z.string().trim().min(1).max(120)).max(6),
    /** The handoff button (main: `handoff.label`). */
    handoffLabel: z.string().trim().min(1).max(60),
    /** The name of the contact link (main: `handoff.urlLabel`, 1.0.54). */
    handoffUrlLabel: z.string().trim().min(1).max(60),
    /** The team's name (main: `handoff.agentName`); the server picks it by the language the visitor writes in. */
    teamName: VisibleLine().min(1).max(80),
    /** Main: `guardrails.refusalMessage` and `.supportMessage`; the server picks them as the team's name. */
    refusalMessage: z.string().trim().min(1).max(1000),
    supportMessage: z.string().trim().min(1).max(1000),
  })
  .partial();
export type AssistantTextVersion = z.infer<typeof AssistantTextVersion>;

/**
 * Where an assistant's suggested questions come from besides the typed ones (1.0.43), after them and in this order:
 * the items of a feed (a knowledge source of type `suggestions`), then the verified answers visitors use most (the
 * first question line of each, in the team's words). Defaults: none and off.
 */
export const SuggestionSources = z.object({
  feedSourceId: Id.nullable().default(null),
  verifiedAnswers: z.boolean().default(false),
});
export type SuggestionSources = z.infer<typeof SuggestionSources>;

/**
 * A host name an assistant may search (1.0.50): lower case, without scheme, path or port; a domain covers its
 * subdomains ("interno.gov.it" covers "cartaidentita.interno.gov.it"). An address pasted whole is reduced to its host.
 */
export const OfficialDomain = z.preprocess(
  (v) =>
    typeof v === "string"
      ? v
          .trim()
          .toLowerCase()
          .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
          .replace(/[/?#].*$/, "")
          .replace(/:\d+$/, "")
          .replace(/^\*\./, "")
          .replace(/\.$/, "")
          // A name in another script as its ASCII form (città.it -> xn--citt-1ra.it), as addresses carry it.
          .replace(/^.*[^\x00-\x7f].*$/, (h) => {
            // URL as browsers and Node have it (this package names no platform library).
            const Url = (globalThis as { URL?: new (s: string) => { hostname: string } }).URL;
            try {
              return Url ? new Url(`https://${h}`).hostname : h;
            } catch {
              return h;
            }
          })
          // The site's name as people paste it ("www.inps.it"): its subdomains (servizi2.inps.it) are the same site.
          .replace(/^www\./, "")
      : v,
  z
    .string()
    .max(253)
    .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/, "a host name such as interno.gov.it"),
);

/**
 * Official public websites an assistant may search when its own sources do not answer (1.0.50): national or regional
 * rules, fees, documents and procedures that the organisation's site does not publish, or not up to date. Off by
 * default. A search goes through the web search of a language model provider the server is connected to (the
 * search words reach that provider, and each search costs money on its account), limited to these domains; this
 * server then reads the pages found like any other page and gives the model the passages that fit the question,
 * marked as official sites outside the organisation's own. Replaced as a whole when sent.
 */
export const OfficialSources = z.object({
  enabled: z.boolean().default(false),
  /** Where it may search; empty = nowhere (switched on without domains, it does not search). */
  domains: z.array(OfficialDomain).max(40).default([]),
  /** Searches in one conversation. */
  perConversation: z.number().int().min(1).max(10).default(3),
  /** Searches in one day (UTC) for this assistant, all conversations together. */
  perDay: z.number().int().min(1).max(5000).default(100),
});
export type OfficialSources = z.infer<typeof OfficialSources>;
export const DEFAULT_OFFICIAL_SOURCES: OfficialSources = { enabled: false, domains: [], perConversation: 3, perDay: 100 };

/**
 * A starting list for public administrations in Italy (1.0.50): what citizens ask a Comune about that national
 * bodies decide (laws, identity documents, residence and registry, taxes, benefits, vehicles and licences, health,
 * school, citizens abroad). The console offers it in one click; the region's own site is added by hand.
 */
export const PUBLIC_ADMINISTRATION_DOMAINS: readonly string[] = [
  "normattiva.it",
  "gazzettaufficiale.it",
  "governo.it",
  "interno.gov.it",
  "anagrafenazionale.interno.it",
  "agenziaentrate.gov.it",
  "inps.it",
  "inail.it",
  "salute.gov.it",
  "mit.gov.it",
  "ilportaledellautomobilista.it",
  "esteri.it",
  "poliziadistato.it",
  "lavoro.gov.it",
  "mim.gov.it",
  "agid.gov.it",
  "garanteprivacy.it",
];

/**
 * An article of a national law chosen for a common question (1.0.54): the model reads it first when a visitor's
 * question fits its topic. `ref` is the provider's identifier of the article: for `normattiva` its URN
 * (`urn:nir:stato:legge:1990-08-07;241~art22`, with `:1` before `~art` for an annex).
 */
export const LawArticleRef = z.object({
  /** What visitors ask that it answers, in the site's language. */
  topic: z.string().trim().min(2).max(200),
  ref: z
    .string()
    .trim()
    .max(200)
    .regex(/^urn:nir:[a-z.]+:[a-z.]+:\d{4}-\d{2}-\d{2};[0-9a-z]+(?::\d+)?~art\d+[a-z]*$/i, "an article URN such as urn:nir:stato:legge:1990-08-07;241~art22"),
});
export type LawArticleRef = z.infer<typeof LawArticleRef>;

/**
 * National law texts read at answer time (1.0.54): when the organisation's sources do not answer a question that a
 * national law governs, the model reads the article's text in force from the country's database of laws (the
 * provider: `normattiva` for Italy) and answers from it with the article's own link; the server then takes out of the
 * answer any law the run did not read. Off by default. Only the act's kind, number, year and the article are sent to
 * the provider, never words of the visitor. Replaced as a whole when sent.
 */
export const LawSources = z.object({
  enabled: z.boolean().default(false),
  provider: z.enum(["normattiva"]).default("normattiva"),
  /** Articles read in one conversation. */
  perConversation: z.number().int().min(1).max(20).default(6),
  /** Articles read in one day (UTC) for this assistant, all conversations together. */
  perDay: z.number().int().min(1).max(5000).default(300),
  /** Articles chosen for common questions, read first when a question fits. */
  articles: z.array(LawArticleRef).max(100).default([]),
});
export type LawSources = z.infer<typeof LawSources>;
export const DEFAULT_LAW_SOURCES: LawSources = { enabled: false, provider: "normattiva", perConversation: 6, perDay: 300, articles: [] };

/** A starting list of articles for a Comune in Italy (1.0.54): what residents ask that a national law answers. Sent as `articles` through the admin API; never applied unless sent. */
export const MUNICIPAL_LAW_ARTICLES: readonly LawArticleRef[] = [
  { topic: "Autocertificazione al posto dei certificati", ref: "urn:nir:presidente.repubblica:decreto:2000-12-28;445~art46" },
  { topic: "Dichiarazione sostitutiva dell'atto di notorietà", ref: "urn:nir:presidente.repubblica:decreto:2000-12-28;445~art47" },
  { topic: "Accesso ai documenti amministrativi: chi ne ha diritto", ref: "urn:nir:stato:legge:1990-08-07;241~art22" },
  { topic: "Accesso ai documenti amministrativi: come si chiede, tempi e ricorsi", ref: "urn:nir:stato:legge:1990-08-07;241~art25" },
  { topic: "Silenzio assenso: quando una domanda si intende accolta se il Comune non risponde", ref: "urn:nir:stato:legge:1990-08-07;241~art20" },
  // Environmental information has its own law, wider than the general right of access: listed first, so that it is read first.
  { topic: "Informazione ambientale (aria, acqua, rifiuti, inquinamento): chiunque può chiederla, senza dichiarare un interesse", ref: "urn:nir:stato:decreto.legislativo:2005-08-19;195~art3" },
  { topic: "Accesso civico e accesso civico generalizzato (FOIA) a dati e documenti non ambientali", ref: "urn:nir:stato:decreto.legislativo:2013-03-14;33~art5" },
  { topic: "Multe: pagamento ridotto entro 5 giorni", ref: "urn:nir:stato:decreto.legislativo:1992-04-30;285~art202" },
  { topic: "Ricorso al prefetto contro una multa", ref: "urn:nir:stato:decreto.legislativo:1992-04-30;285~art203" },
  { topic: "Ricorso al giudice di pace contro una multa", ref: "urn:nir:stato:decreto.legislativo:1992-04-30;285~art204bis" },
  { topic: "Cambio di residenza: entro quando dichiararlo", ref: "urn:nir:presidente.repubblica:decreto:1989-05-30;223:1~art13" },
  { topic: "Cambio di residenza: in quanti giorni il Comune lo registra", ref: "urn:nir:stato:decreto.legge:2012-02-09;5~art5" },
  { topic: "SPID e accesso ai servizi online", ref: "urn:nir:stato:decreto.legislativo:2005-03-07;82~art64" },
  { topic: "Permesso di soggiorno", ref: "urn:nir:stato:decreto.legislativo:1998-07-25;286~art5" },
  { topic: "Poteri e ordinanze del sindaco", ref: "urn:nir:stato:decreto.legislativo:2000-08-18;267~art50" },
  { topic: "Opposizione al verbale davanti al giudice di pace: termini", ref: "urn:nir:stato:decreto.legislativo:2011-09-01;150~art7" },
];

export const Assistant = z.object({
  id: Id,
  ...ExampleMark,
  name: z.string(),
  instructions: z.string(),
  modelAlias: z.string(),
  greeting: z.string(),
  suggestions: z.array(z.string()),
  placeholder: z.string().nullable(),
  disclaimer: z.string().nullable(),
  /** Knowledge sources this assistant may search. Empty = none (pure chat). */
  sourceIds: z.array(Id),
  /** Answer only from retrieved sources; say so when nothing relevant is found. */
  groundedOnly: z.boolean(),
  /** HTTP actions (tools) this assistant may call. */
  actionIds: z.array(Id),
  /** Remote MCP servers whose tools this assistant may call. */
  mcpServerIds: z.array(Id),
  handoff: HandoffConfig,
  /** Offer follow-up question suggestions after each answer. */
  followUps: z.boolean(),
  /** Rewrite follow-up questions into standalone search queries (uses the `fast` model alias). */
  queryRewrite: z.boolean(),
  /** Let the model run extra knowledge searches with its own queries. */
  agenticSearch: z.boolean(),
  /** Accept tools registered by the host page (`MAiA.registerTool`). */
  clientTools: z.boolean(),
  /** Mask e-mail addresses, phone numbers, card numbers and IBANs before storing or sending to a model. */
  redactPii: z.boolean(),
  guardrails: GuardrailConfig,
  /**
   * Remember facts that signed-in users share (preferences, the product they use) across
   * conversations. Users see and erase them in the widget; never applies to anonymous visitors.
   */
  memory: z.boolean(),
  /** Playbooks (step-by-step procedures) the assistant follows when a request matches one. */
  playbookIds: z.array(Id),
  style: AnswerStyle,
  /** The visitor texts in other languages, by language code (1.0.43); `{}` when there are none. Absent before 1.0.43 (= `{}`). */
  texts: z.record(z.string(), AssistantTextVersion).default({}),
  /**
   * The language the main texts are written in (1.0.43). null: the language of the widget showing them, as before;
   * an assistant serving widgets in several languages names it, so each widget shows the right version. Absent before
   * 1.0.43 (= null).
   */
  mainLanguage: LanguageCode.nullable().default(null),
  /** Absent before 1.0.43 (= no feed, no verified answers). */
  suggestionSources: SuggestionSources.default({ feedSourceId: null, verifiedAnswers: false }),
  /** Official websites it may search (1.0.50); absent before (= off). */
  officialSources: OfficialSources.default(DEFAULT_OFFICIAL_SOURCES),
  /** National law texts it may read (1.0.54); absent before (= off). */
  lawSources: LawSources.default(DEFAULT_LAW_SOURCES),
  /**
   * The template it was created from (GET /v1/admin/assistant-templates), or null. The readiness check
   * reads the template's safeguards and audience tags from it. Absent before 1.0.43.
   */
  templateId: z.string().nullable().optional(),
  version: z.number().int(),
  /** The same number as `version` (1.0.52), under the name every editable resource uses: send it back with an edit. */
  revision: Revision.default(0),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type Assistant = z.infer<typeof Assistant>;

/** An assistant template's id (lowercase letters, digits and dashes). */
export const TemplateId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, "a template id such as public-services");

/** Field rules without defaults; Input adds defaults, Patch makes everything optional. */
const AssistantFields = {
  name: z.string().min(1).max(100),
  instructions: z.string().max(20000),
  modelAlias: z.string().min(1).max(64),
  greeting: z.string().max(500),
  suggestions: z.array(z.string().min(1).max(120)).max(6),
  placeholder: z.string().max(120).nullable(),
  disclaimer: z.string().max(300).nullable(),
  sourceIds: z.array(Id).max(100),
  groundedOnly: z.boolean(),
  actionIds: z.array(Id).max(50),
  mcpServerIds: z.array(Id).max(20),
  handoff: HandoffConfig,
  followUps: z.boolean(),
  queryRewrite: z.boolean(),
  agenticSearch: z.boolean(),
  clientTools: z.boolean(),
  redactPii: z.boolean(),
  guardrails: GuardrailConfig,
  memory: z.boolean(),
  playbookIds: z.array(Id).max(50),
  style: AnswerStyle,
  /** Replaced as a whole when sent; an empty version is dropped. */
  texts: ByLanguage(AssistantTextVersion),
  mainLanguage: LanguageCode.nullable(),
  /** Replaced as a whole when sent. */
  suggestionSources: SuggestionSources,
  /** Replaced as a whole when sent (1.0.50). */
  officialSources: OfficialSources,
  /** Replaced as a whole when sent (1.0.54). */
  lawSources: LawSources,
};

export const AssistantInput = z.object({
  name: AssistantFields.name,
  instructions: AssistantFields.instructions.default(""),
  modelAlias: AssistantFields.modelAlias.default("standard"),
  greeting: AssistantFields.greeting.default("Hi! How can I help you today?"),
  suggestions: AssistantFields.suggestions.default([]),
  placeholder: AssistantFields.placeholder.default(null),
  disclaimer: AssistantFields.disclaimer.default(null),
  sourceIds: AssistantFields.sourceIds.default([]),
  groundedOnly: AssistantFields.groundedOnly.default(true),
  actionIds: AssistantFields.actionIds.default([]),
  mcpServerIds: AssistantFields.mcpServerIds.default([]),
  handoff: HandoffConfig.default({ enabled: false, message: DEFAULT_HANDOFF_MESSAGE, url: null, label: null }),
  followUps: AssistantFields.followUps.default(true),
  queryRewrite: AssistantFields.queryRewrite.default(true),
  agenticSearch: AssistantFields.agenticSearch.default(true),
  clientTools: AssistantFields.clientTools.default(true),
  redactPii: AssistantFields.redactPii.default(false),
  guardrails: GuardrailConfig.default(DEFAULT_GUARDRAILS),
  memory: AssistantFields.memory.default(false),
  playbookIds: AssistantFields.playbookIds.default([]),
  style: AnswerStyle.default(DEFAULT_STYLE),
  texts: AssistantFields.texts.default({}),
  mainLanguage: AssistantFields.mainLanguage.default(null),
  suggestionSources: SuggestionSources.default({ feedSourceId: null, verifiedAnswers: false }),
  officialSources: AssistantFields.officialSources.default(DEFAULT_OFFICIAL_SOURCES),
  lawSources: AssistantFields.lawSources.default(DEFAULT_LAW_SOURCES),
  /** The template the form started from; unknown ids are refused. Not part of the version history. */
  templateId: TemplateId.nullable().optional(),
  changeNote: z.string().trim().max(300).optional(),
  /**
   * The name is a suggestion, as Quick setup's (1.0.55): when another assistant of the tenant has it, the next free
   * « (n)» is added in the same transaction as the insert, and the response carries the name given. Without it, the
   * name is kept as sent, another assistant's too.
   */
  nameIsSuggestion: z.boolean().optional(),
});
export type AssistantInput = z.infer<typeof AssistantInput>;
/** Fields as an update takes them (PATCH, preview drafts). */
const UpdateFields = { ...AssistantFields, style: AnswerStyleUpdate };
/** PATCH body: only the fields present are changed (no defaults are applied). */
export const AssistantPatch = z.object(UpdateFields).partial().extend({
  /** Why it changed; kept in the version history. */
  changeNote: z.string().trim().max(300).optional(),
  /** Link it to another template, or null to unlink it (its safeguards are then no longer checked). */
  templateId: TemplateId.nullable().optional(),
  ...EditRevision,
});

/**
 * Where a suggested question comes from (1.0.43): typed in the console, copied from visitors' top questions in
 * Insights, a feed, the verified answers visitors use most.
 */
export const SuggestionOrigin = z.enum(["typed", "top-question", "feed", "answers"]);
export type SuggestionOrigin = z.infer<typeof SuggestionOrigin>;

/** One suggested question of an assistant and what the last check of its sources found (1.0.43). */
export const SuggestionStatus = z.object({
  text: z.string(),
  origin: SuggestionOrigin,
  /** The sources answer it now (answers that only quote them would quote something); null = not checked yet. */
  answered: z.boolean().nullable(),
  /** ...also with the keyword search alone, as when the embeddings provider is down; null = not checked yet. */
  quotesReady: z.boolean().nullable(),
  /** Shown to visitors while a language model answers, and while answers are only quotes. */
  shown: z.object({ model: z.boolean(), quotes: z.boolean() }),
  /** Feed and verified-answer items: the item, to hide it or show it again. */
  itemId: z.string().optional(),
  /** Hidden by a person: never shown, also when later reads bring it back. */
  hidden: z.boolean().optional(),
});
export type SuggestionStatus = z.infer<typeof SuggestionStatus>;

/** What visitors see now (1.0.43): each list of an assistant's suggested questions, by language. */
export const AssistantSuggestions = z.object({
  lists: z.array(
    z.object({
      /**
       * The language of the list; null = the main texts of an assistant that names no language, shown in its widgets'
       * language. When its widgets have different languages, the main texts come once per language, each named.
       */
      language: z.string().nullable(),
      /** The main texts' list (`suggestions`), else the version's (`texts[language].suggestions`). */
      main: z.boolean(),
      items: z.array(SuggestionStatus),
    }),
  ),
  /** When the sources were last checked; null = never. */
  checkedAt: Timestamp.nullable(),
  /** A check is waiting or running: the marks may change in a moment. */
  checking: z.boolean(),
});
export type AssistantSuggestions = z.infer<typeof AssistantSuggestions>;

/**
 * Add a question to an assistant's typed suggestions from Insights' top questions (1.0.43). Personal data in it is
 * masked. `fromVisitor`: the text is a visitor's words as Insights shows them (not rewritten): where it came from
 * is kept and shown while it stays unchanged.
 */
export const AddSuggestion = z.object({
  /** The list to add it to: a version's language, or omitted / null / the main language for the main list. */
  language: LanguageCode.nullable().optional(),
  text: z.string().trim().min(1).max(120),
  fromVisitor: z.boolean().optional(),
});
export type AddSuggestion = z.infer<typeof AddSuggestion>;

/** Hide a feed or verified-answer item from an assistant's suggested questions, or show it again (1.0.43). */
export const SuggestionItemPatch = z.object({ hidden: z.boolean() });
export type SuggestionItemPatch = z.infer<typeof SuggestionItemPatch>;

/**
 * Try a configuration before saving it: the question is answered with the saved assistant (or a new one's
 * defaults) changed by `draft`, without a conversation and without side effects.
 */
export const AssistantPreviewInput = z.object({
  /** The assistant to start from; omit it to try a new assistant. */
  assistantId: Id.optional(),
  /** Unsaved changes, as in PATCH; a new assistant needs at least its sources here. */
  draft: z.object(UpdateFields).partial().default({}),
  question: z.string().trim().min(1).max(4000),
  /** Earlier turns of this preview, oldest first. */
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().trim().min(1).max(8000) })).max(20).default([]),
  /** Access groups to answer as (besides `public`), for restricted knowledge. */
  access: z.array(AccessTag).max(20).default([]),
});
export const AssistantPreview = z.object({
  answer: z.string(),
  /** `official`: the host of an official website outside the organisation's own sources (1.0.50). */
  citations: z.array(z.object({ index: z.number().int(), documentId: z.string(), title: z.string(), url: z.string().nullable(), verified: z.boolean().optional(), official: z.string().optional() })),
  /** The guardrail that refused the question, if one did. */
  guardrail: z.object({ kind: GuardrailKind, detail: z.string() }).nullable(),
  /** The model asked for a person (a preview only reports it). */
  handoff: z.boolean(),
  refused: z.boolean(),
  usage: z.object({ inputTokens: z.number().int(), outputTokens: z.number().int() }),
  latencyMs: z.number().int(),
});

/** An assistant's configuration as stored in its version history. */
export const AssistantConfig = z.object(AssistantFields);
export type AssistantConfig = z.infer<typeof AssistantConfig>;
export const AssistantVersion = z.object({
  version: z.number().int(),
  createdAt: Timestamp,
  /** Who saved it (key or person name); null for versions from before 1.0.9. */
  createdBy: z.string().nullable(),
  note: z.string().nullable(),
  /**
   * Fields that differ from the previous version. `style.quotesMinRelevance` (answers without an AI
   * model) is listed on its own; `style` then means the tone, length or time zone.
   */
  changes: z.array(z.string()),
});
export type AssistantVersion = z.infer<typeof AssistantVersion>;
export const AssistantVersionList = z.object({ items: z.array(AssistantVersion) });
export const AssistantVersionDetail = AssistantVersion.extend({ config: AssistantConfig });
export const RestoreVersionInput = z.object({ note: z.string().trim().max(300).optional(), ...EditRevision });

/**
 * A site address as browsers send it in the Origin header: scheme and host in lower case, without
 * a default port or trailing slash (IDN hosts in punycode). Anything else is returned unchanged.
 */
export function normalizeOrigin(value: string): string {
  const v = value.trim();
  const m = /^(https?:\/\/[^/\s?#]+)\/?$/i.exec(v);
  if (!m) return v;
  try {
    const origin = new WhatwgUrl(m[1]!).origin;
    return origin && origin !== "null" ? origin : v;
  } catch {
    return v;
  }
}

/** A DNS label: letters, digits and inner hyphens, 1 to 63 characters. */
const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";

/** A normalized wildcard entry: scheme, one leading `*.`, two or more labels (the last not a number), optional port. */
const WILDCARD_ORIGIN = new RegExp(`^(https?://)\\*\\.((?:${LABEL}\\.)+(?=[a-z0-9-]*[a-z])${LABEL})(:[1-9][0-9]{0,4})?$`);

/** A port at the end of an origin, if any, is 1 to 65535 without leading zeros. */
const portOk = (v: string) => {
  const m = /:(\d+)$/.exec(v);
  return !m || (/^[1-9]\d{0,4}$/.test(m[1]!) && Number(m[1]) <= 65_535);
};

/**
 * The parts of a wildcard entry such as https://*.example.com (normalized), or null when the
 * entry is not one. It stands for every subdomain at any depth, not example.com itself. Whether
 * the suffix is a public one (co.uk, github.io) is checked by the server.
 */
export function wildcardOrigin(entry: string): { scheme: string; suffix: string; port: string } | null {
  const m = WILDCARD_ORIGIN.exec(entry);
  return m && portOk(entry) ? { scheme: m[1]!, suffix: m[2]!, port: m[3] ?? "" } : null;
}

/**
 * An allowed site: an origin (normalized on save), `*` for any site, or (1.0.42) a wildcard host
 * such as https://*.example.com for its subdomains; other uses of `*` are refused.
 */
export const Origin = z
  .string()
  .overwrite(normalizeOrigin)
  .refine((v) => v.includes("*") || (/^https?:\/\/[^/\s]+$/.test(v) && portOk(v)), because("an origin like https://example.com, or *", "origin_format"))
  .refine(
    (v) => v === "*" || !v.includes("*") || wildcardOrigin(v) !== null,
    because("a wildcard must look like https://*.example.com: the scheme, then *. and at least two labels", "origin_wildcard"),
  );

/** Built-in icons of the button and header. */
export const WidgetIcon = z.enum(["chat", "help", "support", "sparkle"]);
/**
 * The saved icon: a built-in icon, or `brand` (1.0.42) for the organization's logo from the console look, served by
 * GET /v1/widgets/{widgetId}/logo. The public config never sends `brand`: it sends that address as `iconUrl`.
 */
export const WidgetIconChoice = z.enum([...WidgetIcon.options, "brand"]);
/** The icon a widget shows when `brand` is chosen and the organization has no logo. */
export const BRAND_ICON_FALLBACK = "chat";
/**
 * Widget design: default; institutional (public administration, Bootstrap Italia look, the site's brand colour); minimal;
 * rounded; mascot (1.0.55: a character as the button's picture, a mark in the header and beside the answers, the
 * character above the greeting; the pictures are the widget's own, else the installation's `WIDGET_MASCOT_*`).
 */
export const WidgetPreset = z.enum(["default", "institutional", "minimal", "rounded", "mascot"]);
/**
 * The installation's mascot pictures (1.0.55), which the `mascot` design shows where a widget sets none of its own:
 * absolute addresses, null where the installation has none.
 */
export const MascotPictures = z.object({
  /** The still picture on the button. */
  button: z.string().nullable(),
  /** Its moving version, played once when a page opens. */
  buttonMoving: z.string().nullable(),
  /** The mark in the chat's header. */
  header: z.string().nullable(),
  /** The mark beside the assistant's answers. */
  message: z.string().nullable(),
  /** The character above the greeting. */
  welcome: z.string().nullable(),
});
export type MascotPictures = z.infer<typeof MascotPictures>;
/** Icon of a start-screen link. */
export const LinkIcon = z.enum(["link", "doc", "calendar", "user", "alert", "phone", "mail", "pin"]);
/** Where the widget keeps the visitor's conversation and session: `session` forgets them when the tab closes (shared PCs). */
export const WidgetStorage = z.enum(["local", "session"]);
/** Days a conversation the visitor chose to keep stays on their device (`features.keepDays`, 1.0.49): the default and the most. */
export const KEEP_DAYS_DEFAULT = 7;
export const KEEP_DAYS_MAX = 30;
/** `features.keepDays`: whole days from when the visitor chose to keep the conversation. */
export const KeepDays = z.number().int().min(1).max(KEEP_DAYS_MAX);
/** Who may use the assistant: every visitor, or only users the site signed in (identity token). */
export const WidgetAccess = z.enum(["everyone", "signed-in"]);
/**
 * What visitors see while a widget is paused (1.0.45): `hide`, no button (the chat is gone from the page); `notice`, the
 * button stays and the chat shows a fixed notice with the widget's notice and links instead of the input box.
 */
export const PauseMode = z.enum(["hide", "notice"]);
export type PauseMode = z.infer<typeof PauseMode>;

/** Refused web addresses (another scheme, no host name), with a stable reason for clients. */
const WEB_URL_HINT = because("an http:// or https:// URL with a host name", "web_url");

/** An http(s) link a visitor can open. */
const WebUrl = z
  .string()
  .trim()
  .max(2048)
  .refine((v) => /^https?:\/\/\S+$/.test(v) && isWebUrl(v), WEB_URL_HINT);

/** The WHATWG URL parser, global in every runtime this package targets (browsers, Node); typed here since the package uses neither lib. */
const WhatwgUrl = (globalThis as unknown as { URL: new (input: string) => { protocol: string; hostname: string; origin: string } }).URL;

function isWebUrl(value: string): boolean {
  try {
    const url = new WhatwgUrl(value);
    return (url.protocol === "http:" || url.protocol === "https:") && url.hostname !== "";
  } catch {
    return false;
  }
}
/**
 * Links in a privacy acknowledgement text: `[words]` links the widget's privacy notice, `[words](https://…)`
 * another page (terms of use, a second notice). A text without brackets is a link to the notice as a whole.
 * An address may hold parentheses in pairs (`https://example.com/privacy_(it)`), as in Markdown.
 */
const ACK_LINK = /\[([^[\]\n]+)\](?:\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\))?/gi;

/** A piece of an acknowledgement text: plain text, or a link (`url` null = the widget's privacy notice). */
export interface AckPart {
  text: string;
  link: boolean;
  url: string | null;
}

/** An acknowledgement text split into text and links (see ACK_LINK). */
export function ackParts(text: string): AckPart[] {
  const parts: AckPart[] = [];
  let at = 0;
  for (const m of text.matchAll(ACK_LINK)) {
    if (m.index > at) parts.push({ text: text.slice(at, m.index), link: false, url: null });
    parts.push({ text: m[1]!, link: true, url: m[2] ?? null });
    at = m.index + m[0].length;
  }
  if (at < text.length) parts.push({ text: text.slice(at), link: false, url: null });
  return parts.some((p) => p.link) ? parts : [{ text, link: true, url: null }];
}

/** A notice address the acknowledgement's Markdown link reads back whole (parentheses in pairs). */
const linksWhole = (url: string) => ackParts(`[x](${url})`)[0]!.url === url;
const LINKS_WHOLE = because("parentheses in the address of the privacy notice must come in pairs", "url_parentheses");

/**
 * Every link of the text opens a web page: an address is http(s) with a host name, and `[words]` is never
 * followed by `(` that is not one (`[words](javascript:…)`, `[words](mailto:…)`, an address with a space).
 */
const ackLinksOk = (t: string) =>
  ackParts(t).every((p, i, all) => (p.url ? isWebUrl(p.url) : !(p.link && all[i + 1]?.text.startsWith("("))));

const AckText = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine(isStorableText, STORABLE_TEXT_HINT)
  .refine(ackLinksOk, because("links must be http:// or https:// addresses", "web_url"));

/** What a widget may also ask the privacy acknowledgement before (PrivacyAckSettings.alsoBefore, 1.0.46). */
export const PRIVACY_ACK_ALSO_BEFORE = ["conversation", "search"] as const;
export type PrivacyAckAlsoBefore = (typeof PRIVACY_ACK_ALSO_BEFORE)[number];

/**
 * Acknowledgement of the privacy notice before the first question (1.0.43). Not a consent: the visitor
 * confirms having read the notice. Needs `privacyUrl`. Off by default.
 */
export const PrivacyAckSettings = z.object({
  enabled: z.boolean().default(false),
  /**
   * The text per language code (`it`, `en`, `pt`…: the language alone, lowercase, as every text per language), with
   * its links (see ackParts). A language without a text gets the built-in one (PRIVACY_ACK_TEXTS), else the text of
   * the widget's default language.
   */
  texts: TextByLanguage(AckText).default({}),
  /** Ask again after this many days; null = only when the notice address or a text changes. */
  reaskDays: z.number().int().min(1).max(3650).nullable().default(null),
  /**
   * What else waits for the acknowledgement (1.0.46), besides questions, requests for a person, messages to them and
   * uploads, which always do: `conversation` (starting one), `search` (POST /v1/search and the help center's search).
   * Absent or empty = neither. Not part of the version: visitors are not asked again.
   */
  alsoBefore: z
    .array(z.enum(PRIVACY_ACK_ALSO_BEFORE))
    .max(PRIVACY_ACK_ALSO_BEFORE.length)
    .refine((a) => new Set(a).size === a.length, "each at most once")
    .optional(),
});
export type PrivacyAckSettings = z.infer<typeof PrivacyAckSettings>;

/**
 * Built-in acknowledgement texts, one per language the widget speaks. The Italian one is the base text
 * proposed for approval; the others translate it. The widget keeps the same texts (checked by its tests).
 */
export const PRIVACY_ACK_TEXTS: Readonly<Record<string, string>> = {
  it: "Ho letto l'[informativa privacy]",
  en: "I have read the [privacy notice]",
  zh: "我已阅读[隐私声明]",
  es: "He leído la [política de privacidad]",
  fr: "J'ai lu la [politique de confidentialité]",
  de: "Ich habe die [Datenschutzhinweise] gelesen",
  ja: "[プライバシーポリシー]を読みました",
  pt: "Li o [aviso de privacidade]",
  sl: "Prebral/-a sem [obvestilo o varstvu osebnih podatkov]",
  ro: "Am citit [informarea privind confidențialitatea]",
  sq: "Kam lexuar [njoftimin për privatësinë]",
  ar: "لقد قرأت [سياسة الخصوصية]",
  uk: "Підтверджую ознайомлення з [політикою конфіденційності]",
};

/** Styles of the floating button (1.0.48): see `launcherStyle`. */
export const LAUNCHER_STYLES = ["icon", "pill", "avatar", "avatar-capsule"] as const;
export type LauncherStyle = (typeof LAUNCHER_STYLES)[number];
/** Sizes of the floating button in px (1.0.47); 56 is the size without the setting. */
export const LAUNCHER_SIZES = [56, 64, 72] as const;

/**
 * The chat's typeface (1.0.49): `preset` (absent) the style's own, `site` the font of the page the chat is on, `system`
 * each device's interface font, `custom` the families in `fontStack`.
 */
export const FONT_CHOICES = ["preset", "site", "system", "custom"] as const;
/** Size of the chat's text (1.0.49), on top of the visitor's own browser setting; absent = normal. */
export const TEXT_SIZES = ["small", "normal", "large", "xlarge"] as const;
/** The factor of each text size. */
export const TEXT_SIZE_FACTORS: Record<(typeof TEXT_SIZES)[number], number> = { small: 0.9, normal: 1, large: 1.125, xlarge: 1.25 };
/**
 * A CSS font list: family names, each plain (letters, digits, spaces, hyphens, underscores) or in matching quotes (also
 * dots), separated by commas. Nothing else, so the value cannot end the CSS declaration it is written into.
 *
 * A plain name ends with a letter, digit, hyphen or underscore: spaces before a comma belong to the separator only, so
 * the check takes linear time (a name that could also end in spaces made it take exponential time on a crafted value).
 */
export const FONT_STACK =
  /^\s*(?:"[\p{L}\p{N} ._-]+"|'[\p{L}\p{N} ._-]+'|[\p{L}_-](?:[\p{L}\p{N} _-]*[\p{L}\p{N}_-])?)(?:\s*,\s*(?:"[\p{L}\p{N} ._-]+"|'[\p{L}\p{N} ._-]+'|[\p{L}_-](?:[\p{L}\p{N} _-]*[\p{L}\p{N}_-])?))*\s*$/u;

/** An image the widget loads from an https:// address, or null. */
const HttpsImageUrl = () => z.string().max(2048).regex(/^https:\/\/\S+$/, "an https:// image URL").nullable().optional();

/**
 * Theme fields added in 1.0.41, written once for the theme input and both responses.
 * Absent or null = the preset's default.
 */
const ThemeExtras = {
  /** Stacking order of the button. */
  zIndex: z.number().int().min(0).max(2147483647).nullable().optional(),
  /** Stacking order of the open panel; absent = above accessibility and cookie widgets. Added in 1.0.43. */
  zIndexOpen: z.number().int().min(0).max(2147483647).nullable().optional(),
  /** Distance in px of the button and the panel from the side and the bottom of the window. */
  offsetX: z.number().int().min(0).max(400).nullable().optional(),
  offsetY: z.number().int().min(0).max(400).nullable().optional(),
  /** A line under the title in the header. */
  subtitle: OneLine().max(80).nullable().optional(),
  /** A paragraph under the greeting (a second message after it, with `welcomeStyle: bubble`). */
  intro: z.string().trim().max(300).nullable().optional(),
  /** Headings over the suggested questions and the links, instead of the built-in texts. */
  suggestionsTitle: OneLine().max(60).nullable().optional(),
  linksTitle: OneLine().max(60).nullable().optional(),
  /** Privacy notice linked in the footer (`notice` is an announcement, not this). */
  privacyUrl: WebUrl.nullable().optional(),
  /** Acknowledgement of that notice before the first question (1.0.43). Absent = off. */
  privacyAck: PrivacyAckSettings.optional(),
  /**
   * The line under the input box while a person of the team handles the conversation (1.0.55), instead of the built-in
   * one in the visitor's language («A person from the team is answering you, not the AI.»), for example to say which
   * documents to send. The privacy notice's link still follows it. Absent or null = the built-in line.
   */
  humanNotice: OneLine().max(200).nullable().optional(),
  /**
   * Where the chat shows the AI notice (the assistant's `disclaimer`, else the built-in one) (1.0.56). `start`: once, at
   * the start of the conversation, under the greeting, and nothing under the input box. `always`: under the input box at
   * every moment, the product's own notices in one short line. `off`: not shown; the AI tag stands beside the assistant's
   * name in the header instead. The privacy notice's link is in the chat's menu with each of them, and every answer keeps its
   * AI tag. A new widget gets `off`; absent (saved before 1.0.56) = `always`.
   */
  aiNotice: z.enum(["start", "always", "off"]).optional(),
  /** Answer feedback as icons or as text buttons. */
  feedbackStyle: z.enum(["icons", "text"]).optional(),
  /** Author and time over each message. */
  messageMeta: z.enum(["none", "name-time"]).optional(),
  /**
   * When the line under each message shows (1.0.50). `hover` (absent): when the pointer, the keyboard focus or a tap
   * reaches the message, laid over the space under it (screen readers always read it; a reply by a person on the team
   * and a question not sent keep theirs in view). `always`: always in view, as before 1.0.50.
   */
  messageMetaShow: z.enum(["hover", "always"]).optional(),
  /** The assistant's picture (`messageIconUrl`) beside its answers (1.0.50): `show` (absent) or `hide`. */
  messageAvatar: z.enum(["show", "hide"]).optional(),
  /**
   * When the visitor opens the chat again after closing it, with a conversation on this device (1.0.50). `new` (absent,
   * since 1.0.54): a new conversation, the last one in History; never while a person on the team handles it or a request
   * for one waits (then it shows). `ask` (the default from 1.0.50 to 1.0.53): a question first, nothing of the
   * conversation shown until they choose to continue it (a shared computer). `continue`: it shows, as before 1.0.50. The
   * chat staying open while the visitor moves to another page is not a reopening.
   */
  resumeConversation: z.enum(["ask", "continue", "new"]).optional(),
  /** Minutes without activity after which the next opening starts a new conversation without asking (1.0.50); absent = 30, 0 = never. */
  resumeAfterMinutes: z.number().int().min(0).max(1440).optional(),
  /**
   * The texts of the question at the first close (`features.keepAsk`, 1.0.55), instead of the built-in ones in the
   * visitor's language: the question (`{n}` stands for the days kept), the line under it, the two buttons, and the line
   * added when keeping it replaces the conversation kept before on the device (also after Keep in the menu). The line on
   * the server's own keeping and the privacy notice's link always follow. Absent or null = the built-in text.
   */
  keepAskQuestion: OneLine().max(140).nullable().optional(),
  keepAskText: OneLine().max(300).nullable().optional(),
  keepAskYes: OneLine().max(40).nullable().optional(),
  keepAskNo: OneLine().max(40).nullable().optional(),
  keepAskReplaces: OneLine().max(140).nullable().optional(),
  /** Headings on the start screen. */
  sections: z.boolean().optional(),
  /** Floating button shape; absent = the preset's (round in every built-in preset). */
  launcherShape: z.enum(["circle", "square"]).optional(),
  /**
   * Floating button (1.0.47). `icon`: round, the label only names it. `pill`: icon and label (without a label, the
   * button's built-in name). `avatar`: the image fills a round button with a ring in the accent colour, no label.
   * `avatar-capsule`: the avatar with a capsule beside it holding the label, where the hint shows. Absent = as before
   * 1.0.48: round, a pill when `launcherLabel` is set.
   */
  launcherStyle: z.enum(LAUNCHER_STYLES).optional(),
  /** Floating button text visibility (1.0.49): `always` (absent) or `hover` (only on hover/focus, for pill/avatar-capsule). */
  launcherLabelMode: z.enum(["always", "hover"]).optional(),
  /** Floating button size in px (1.0.47); absent = 56. */
  launcherSize: z.literal(LAUNCHER_SIZES).optional(),
  /**
   * The hint next to the button (1.0.48). `once` (absent): `teaser`, once per browser tab. `rotate`: `teaser`, then the
   * suggested questions in the visitor's language, 4 seconds each, then 8 seconds without, at most 3 rounds a page,
   * until the visitor closes it, opens the chat or comes onto the button or the hint; a click on a question asks it.
   */
  teaserMode: z.enum(["once", "rotate"]).optional(),
  /**
   * The hint also while the pointer is over the button or the button has the keyboard focus (1.0.48); absent = on for
   * `avatar` and `avatar-capsule` (1.0.52), off for the other styles.
   */
  teaserOnHover: z.boolean().optional(),
  /**
   * Where the hint appears (1.0.49): `above` (absent, above the button) or `beside` (beside the button, replacing any
   * side label in the capsule while shown so two boxes never stack).
   */
  teaserPlacement: z.enum(["above", "beside"]).optional(),
  /** Whether the hint includes a visible × close button (1.0.49); absent = true. Esc always dismisses. */
  teaserClosable: z.boolean().optional(),
  /**
   * A moving version of the button's image (https, 1.0.47): shown for 5 seconds after the first page of a tab loads
   * (1.0.49: not again with the hint or on hover), never under reduced motion; `iconUrl` (or the logo) stays the image at rest.
   */
  iconUrlAnimated: z
    .string()
    .max(2048)
    .regex(/^https:\/\/\S+$/, "an https:// image URL")
    .nullable()
    .optional(),
  /** The chat header's image (https, 1.0.49), instead of `iconUrl` or the built-in icon there; absent = as before. */
  headerIconUrl: HttpsImageUrl(),
  /** A small round image beside each answer of the assistant (https, 1.0.49), not beside a person's replies; absent = none. */
  messageIconUrl: HttpsImageUrl(),
  /** A picture above the greeting on the start screen (https, 1.0.49), decorative, with `welcomeStyle: hero`; absent = none. */
  welcomeImageUrl: HttpsImageUrl(),
  /**
   * How an empty chat starts (1.0.50). `bubble`: as a conversation, the greeting as the assistant's first message,
   * `intro` as a second one, the suggested questions as quick replies under them. `hero`: the start screen of 1.0.49,
   * `welcomeImageUrl` above the greeting as a heading, the suggested questions and links under headings. Not saved
   * (widgets saved before 1.0.50): `hero` with a `welcomeImageUrl`, else `bubble`; the admin API and the public config
   * return that value.
   */
  welcomeStyle: z.enum(["bubble", "hero"]).optional(),
  /** The chat's typeface (1.0.49): FONT_CHOICES; absent = `preset`. */
  font: z.enum(FONT_CHOICES).optional(),
  /**
   * The font families for `font: "custom"` (1.0.49), e.g. `"Titillium Web", Arial`: the page must load a web font itself;
   * the device's interface font follows as the fallback. Ignored with another `font`.
   */
  fontStack: z.string().max(200).regex(FONT_STACK, "font family names separated by commas").nullable().optional(),
  /** Size of the chat's text (1.0.49): TEXT_SIZES, multiplied with the visitor's own browser text size; absent = normal. */
  textSize: z.enum(TEXT_SIZES).optional(),
};

/** The accent colour of a widget saved without one: the product's teal (DEFAULT_ACCENT in packages/tokens). */
export const DEFAULT_ACCENT_COLOR = "#0b7f86";

/**
 * The saved theme as the API returns it: the admin Widget and the public config (WidgetTheme in index.ts,
 * which adds defaults for widgets saved by older versions). Validation on input: ThemeInput.
 */
export const WidgetThemeFields = {
  accentColor: z.string(),
  mode: z.enum(["light", "dark", "auto"]),
  position: z.enum(["bottom-right", "bottom-left"]),
  radius: z.number().int(),
  /** Absent on widgets saved before 1.0.41 (= default). */
  preset: WidgetPreset.optional(),
  /** Icon of the button and header: built-in, or `brand` for the organization's logo. Absent before 1.0.22 (= chat). */
  icon: WidgetIconChoice.optional(),
  /** The site's own icon or logo (https), used instead of the built-in icon. */
  iconUrl: z.string().nullable().optional(),
  /** Text shown next to the icon on the floating button. */
  launcherLabel: z.string().nullable().optional(),
  /** Short message shown next to the button after `teaserDelay` seconds. Absent before 1.0.24. */
  teaser: z.string().nullable().optional(),
  teaserDelay: z.number().int().optional(),
  /** Announcement at the top of the start screen. Absent before 1.0.27. */
  notice: z.string().nullable().optional(),
  noticeUrl: z.string().nullable().optional(),
  /** Links on the start screen. Absent before 1.0.27. */
  links: z
    .array(z.object({ label: z.string(), url: z.string(), description: z.string().nullable(), icon: LinkIcon.nullable().optional() }))
    .optional(),
  ...ThemeExtras,
};

export const QuickLink = z.object({
  label: OneLine().min(1).max(60),
  url: WebUrl,
  description: OneLine().max(140).nullable().default(null),
  /** Absent or null = the generic link icon. */
  icon: LinkIcon.nullable().optional(),
});
export type QuickLink = z.infer<typeof QuickLink>;

/**
 * A widget's visitor texts in one more language (1.0.43): the theme's texts (1.0.55: also those of the question at the
 * first close) and the sign-in message. Every field is
 * optional (one left out shows the main text); same limits as the main fields; `links` is replaced as a whole.
 */
export const WidgetTextVersion = z
  .object({
    subtitle: OneLine().min(1).max(80),
    intro: z.string().trim().min(1).max(300),
    notice: OneLine().min(1).max(200),
    noticeUrl: WebUrl,
    links: z.array(QuickLink).max(6),
    suggestionsTitle: OneLine().min(1).max(60),
    linksTitle: OneLine().min(1).max(60),
    launcherLabel: OneLine().min(1).max(40),
    teaser: OneLine().min(1).max(140),
    // Checked always: a version is saved apart from the acknowledgement's switch, and the 428 links it.
    privacyUrl: WebUrl.refine(linksWhole, LINKS_WHOLE),
    signInMessage: VisibleLine().min(1).max(200),
    signInUrl: WebUrl,
    // The line while a person answers (1.0.55).
    humanNotice: OneLine().min(1).max(200),
    // The question at the first close (1.0.55).
    keepAskQuestion: OneLine().min(1).max(140),
    keepAskText: OneLine().min(1).max(300),
    keepAskYes: OneLine().min(1).max(40),
    keepAskNo: OneLine().min(1).max(40),
    keepAskReplaces: OneLine().min(1).max(140),
  })
  .partial();
export type WidgetTextVersion = z.infer<typeof WidgetTextVersion>;

export const Widget = z.object({
  id: Id,
  ...ExampleMark,
  assistantId: Id,
  name: z.string(),
  /**
   * `website` (the chat on a site) or `channel` (a messaging service, connected in `/widgets/{id}/channel`; 1.0.52).
   * Absent before 1.0.52 (= website).
   */
  kind: WidgetKind.default("website"),
  allowedOrigins: z.array(z.string()),
  theme: z.object(WidgetThemeFields),
  defaultLocale: z.string().nullable(),
  features: z.object({
    feedback: z.boolean(),
    sources: z.boolean(),
    history: z.boolean(),
    /** Microphone button (the browser's speech recognition; some browsers send audio to their vendor's service). */
    voice: z.boolean(),
    /**
     * Visitors can attach images (screenshots; needs a model that can see images) and files
     * (PDF, Word, text; read as text, so any language model works).
     */
    attachments: z.boolean(),
    /** Home, Messages and Help tabs at the bottom of the panel, with the knowledge browsable as articles. */
    helpCenter: z.boolean(),
    /**
     * The leave-a-contact form (1.0.49): where the visitor would only get the contacts (after the wait limit,
     * or outside operator hours when a request is not passed on), they may leave an e-mail or phone and a short message
     * for the team. Off by default: turn it on once the privacy notice covers it.
     */
    contactForm: z.boolean(),
    /**
     * Files to a person of the team (1.0.50): while someone from the team handles the conversation, visitors can send
     * them images and documents, whatever the assistant's model can read. They are kept with the conversation. Off by
     * default: turn it on once the privacy notice covers it.
     */
    attachmentsToPerson: z.boolean(),
    /** Absent = local. */
    storage: WidgetStorage.optional(),
    /**
     * With `storage: "session"` (1.0.49): the chat's menu lets visitors keep the conversation on their device for
     * `keepDays`, so it reopens after the browser is closed; only the conversation they chose, one at a time, each under
     * an anonymous id of its own. Absent = false.
     */
    keep: z.boolean().optional(),
    /** Absent = KEEP_DAYS_DEFAULT (7). */
    keepDays: KeepDays.optional(),
    /**
     * With `keep` (1.0.55): the first time the visitor closes the chat or starts a new conversation after a question and
     * its answer, a card asks whether to keep the conversation on this device (Yes: as `keep`; No: as "Delete
     * conversation", this device only). Absent = false.
     */
    keepAsk: z.boolean().optional(),
    /**
     * Larger text (1.0.55): the chat's menu offers visitors a larger text size, kept on their device. Absent = on with the
     * institutional design in use (the embed's `data-preset`, else `theme.preset`), off with the others.
     */
    largerText: z.boolean().optional(),
    /**
     * Answers read aloud (1.0.55): a speaker button under each answer reads it with a voice installed on the visitor's
     * device (the browser's speech synthesis), so the text is not sent anywhere. Absent = as `largerText`.
     */
    readAloud: z.boolean().optional(),
  }),
  /** Daily cap of model tokens for this widget; null = tenant default. */
  dailyTokenBudget: z.number().int().positive().nullable(),
  /** `signed-in`: anonymous sessions are refused; visitors see a sign-in message instead of the chat. */
  access: WidgetAccess,
  /** The site's sign-in page, linked from that message. */
  signInUrl: z.string().nullable(),
  /** Text of that message; null = the widget's own, in the visitor's language. */
  signInMessage: z.string().nullable(),
  /** The visitor texts in other languages, by language code (1.0.43); `{}` when there are none. Absent before 1.0.43 (= `{}`). */
  texts: z.record(z.string(), WidgetTextVersion).default({}),
  /** The languages it answers in (1.0.47); absent before (= the visitor's). */
  answerLanguages: AnswerLanguages.default(DEFAULT_ANSWER_LANGUAGES),
  /** Saved under another SECRET_KEY, so it cannot be read: rotate it. Left out before 1.0.43. */
  identitySecretUnreadable: z.boolean().optional(),
  /**
   * Paused since `at` by `by` (the name the console shows), with what visitors see; null while it runs (1.0.45, absent
   * before = running). Changed only by POST …/pause and …/resume, never by a save of the widget, and a pause or a
   * resume does not change `updatedAt`.
   */
  paused: z.object({ at: Timestamp, by: z.string().nullable(), mode: PauseMode }).nullable().default(null),
  /** See Revision (1.0.52). A pause, a resume and a new identity secret do not change it: a form open meanwhile cannot undo them. */
  revision: Revision.default(0),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
/** GET /v1/admin/widgets: `kind` lists one kind only (absent: every widget). */
export const WidgetListQuery = z.object({ kind: WidgetKind.optional() });
export type Widget = z.infer<typeof Widget>;
/** GET /v1/admin/channels: every channel widget with its connection (null: not connected yet). */
export const ChannelList = z.object({ items: z.array(z.object({ widget: Widget, connection: ChannelConnection.nullable() })) });
export type ChannelList = z.infer<typeof ChannelList>;

/** POST /v1/admin/widgets/{id}/pause: what visitors see while it is paused (the console proposes `hide`). */
export const PauseWidgetInput = z.object({
  mode: PauseMode,
  /**
   * Change only a pause that still holds (1.0.45): when the widget is not paused (someone resumed it meanwhile), 409
   * `not_paused` and nothing changes, instead of pausing it again. For a form that changes what visitors see.
   */
  whilePaused: z.boolean().optional(),
});
export type PauseWidgetInput = z.infer<typeof PauseWidgetInput>;


const ThemeInput = z.object({
  /** Design preset; the settings below (accent colour, radius…) apply on top of it. */
  preset: WidgetPreset.default("default"),
  accentColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default(DEFAULT_ACCENT_COLOR),
  mode: z.enum(["light", "dark", "auto"]).default("auto"),
  position: z.enum(["bottom-right", "bottom-left"]).default("bottom-right"),
  radius: z.number().int().min(0).max(24).default(16),
  /** Icon of the floating button and the chat header: built-in, or `brand` for the organization's logo (console look). */
  icon: WidgetIconChoice.default("chat"),
  /** Your own square icon or logo (https URL) instead of the built-in icon. */
  iconUrl: z
    .string()
    .max(2048)
    .regex(/^https:\/\/\S+$/, "an https:// image URL")
    .nullable()
    .default(null),
  /** Short text next to the icon on the floating button (e.g. "Ask us"); null = icon only. */
  launcherLabel: OneLine().max(40).nullable().default(null),
  /** A short message next to the button after a few seconds (e.g. "Questions about your order? Ask me."), once per visit; null = none. */
  teaser: OneLine().max(140).nullable().default(null),
  /** Seconds before the teaser appears. */
  teaserDelay: z.number().int().min(0).max(120).default(8),
  /** An announcement at the top of the start screen (service status, holiday hours…); null = none. */
  notice: OneLine().max(200).nullable().default(null),
  /** Where the notice leads, if it has a page of its own. */
  noticeUrl: WebUrl.nullable().default(null),
  /** Links on the start screen (help center, status page, contact form…), up to 6. */
  links: z.array(QuickLink).max(6).default([]),
  ...ThemeExtras,
})
  // Marked on the address, the value to add.
  .refine((t) => !t.privacyAck?.enabled || !!t.privacyUrl, {
    ...because("the acknowledgement needs the address of the privacy notice (privacyUrl)", "privacy_url_needed"),
    path: ["privacyUrl"],
  })
  // The acknowledgement's Markdown links the notice (a 428's `markdown`): its address must read back whole.
  .refine((t) => !t.privacyAck?.enabled || !t.privacyUrl || linksWhole(t.privacyUrl), { ...LINKS_WHOLE, path: ["privacyUrl"] })
  .refine((t) => t.font !== "custom" || !!t.fontStack?.trim(), {
    ...because("a custom font needs its font families (fontStack)", "font_stack_needed"),
    path: ["fontStack"],
  });
const FeaturesInput = z.object({
  feedback: z.boolean().default(true),
  sources: z.boolean().default(true),
  history: z.boolean().default(true),
  voice: z.boolean().default(false),
  attachments: z.boolean().default(false),
  helpCenter: z.boolean().default(false),
  /** The leave-a-contact form (1.0.49); off by default. */
  contactForm: z.boolean().default(false),
  /** Files to a person of the team (1.0.50); off by default. */
  attachmentsToPerson: z.boolean().default(false),
  /** Absent = local. */
  storage: WidgetStorage.optional(),
  /** Visitors may keep a conversation on their device (with `storage: "session"`, 1.0.49). Absent = false. */
  keep: z.boolean().optional(),
  /** Absent = KEEP_DAYS_DEFAULT (7). */
  keepDays: KeepDays.optional(),
  /** With `keep`: ask at the first close whether to keep the conversation on this device (1.0.55). Absent = false. */
  keepAsk: z.boolean().optional(),
  /** Larger text in the chat's menu (1.0.55). Absent = on with the institutional design, off with the others. */
  largerText: z.boolean().optional(),
  /** Answers read aloud by a voice on the visitor's device (1.0.55). Absent = as `largerText`. */
  readAloud: z.boolean().optional(),
});

const WidgetFields = {
  assistantId: Id,
  name: z.string().min(1).max(100),
  allowedOrigins: z.array(Origin).max(50),
  theme: ThemeInput,
  /** The language of the widget's interface and main texts; a regional tag is saved as its language (`pt-BR` as `pt`). */
  defaultLocale: z
    .string()
    .max(35)
    .overwrite((v) => baseLanguage(v) ?? v)
    .nullable(),
  features: FeaturesInput,
  dailyTokenBudget: z.number().int().positive().nullable(),
  /** Who may use the assistant. `signed-in` refuses anonymous sessions (see docs/identity.md). */
  access: WidgetAccess,
  /** The site's sign-in page, offered to visitors who are not signed in. */
  signInUrl: WebUrl.nullable(),
  /** What those visitors read instead of the chat; null = the widget's own text. */
  signInMessage: VisibleLine().max(200).nullable(),
  /** Replaced as a whole when sent; an empty version is dropped, and one in the widget's own language is not used. */
  texts: ByLanguage(WidgetTextVersion),
  /** Replaced as a whole when sent (1.0.47). In `list` mode the widget's main language must be listed (`languages_default`). */
  answerLanguages: AnswerLanguages,
};

export const WidgetInput = z.object({
  /**
   * Set once, at creation (1.0.52): a channel widget answers on a messaging service and has no page of its own (no
   * public config or sessions); it starts paused (off) and is switched on with POST /v1/admin/widgets/{id}/resume.
   */
  kind: WidgetKind.default("website"),
  assistantId: WidgetFields.assistantId,
  name: WidgetFields.name,
  allowedOrigins: WidgetFields.allowedOrigins.default([]),
  theme: ThemeInput.default({ preset: "default", accentColor: DEFAULT_ACCENT_COLOR, mode: "auto", position: "bottom-right", radius: 16, icon: "chat", iconUrl: null, launcherLabel: null, teaser: null, teaserDelay: 8, notice: null, noticeUrl: null, links: [] }),
  defaultLocale: WidgetFields.defaultLocale.default(null),
  features: FeaturesInput.default({ feedback: true, sources: true, history: true, voice: false, attachments: false, attachmentsToPerson: false, helpCenter: false, contactForm: false }),
  dailyTokenBudget: WidgetFields.dailyTokenBudget.default(null),
  access: WidgetFields.access.default("everyone"),
  signInUrl: WidgetFields.signInUrl.default(null),
  signInMessage: WidgetFields.signInMessage.default(null),
  texts: WidgetFields.texts.default({}),
  answerLanguages: WidgetFields.answerLanguages.default(DEFAULT_ANSWER_LANGUAGES),
});
export type WidgetInput = z.infer<typeof WidgetInput>;
/** PATCH body. `theme` and `features` are replaced as a whole (missing keys take their defaults). */
export const WidgetPatch = z.object(WidgetFields).partial().extend(EditRevision);

/** Returned once on widget creation / secret rotation. Store it in the HOST backend only. */
export const WidgetSecret = z.object({ widgetId: Id, identitySecret: z.string() });

/**
 * `url`: one page. `sitemap`: every page of a sitemap.xml (or an llms.txt index).
 * `website`: start from a page and follow links on the same site, under the same folder.
 * `manual`: documents uploaded or pushed through the API.
 * `answers`: verified answers, written by the team (see VerifiedAnswer); assistants follow them over other sources.
 * `api`: a JSON REST API read on a schedule; each item becomes a document (see ApiSourceConfig).
 * `suggestions`: a JSON list of suggested questions read on a schedule (1.0.43, see SuggestionFeedConfig); never
 * indexed: assistants show its items through `suggestionSources.feedSourceId`, never through `sourceIds`.
 */
export const SourceType = z.enum(["url", "sitemap", "website", "manual", "answers", "api", "suggestions"]);
export const IngestStatus = z.enum(["idle", "queued", "running", "succeeded", "failed"]);

/** Dotted path into a JSON value: `title`, `author.name`, `tags.0`. Empty = the value itself. */
const JsonPath = z.string().trim().max(200).regex(/^[^\s{}]*$/, "a dotted path such as data.items");
const RequestHeaders = z
  .record(z.string().regex(/^[A-Za-z0-9-]{1,64}$/), z.string().max(4096))
  .refine((h) => Object.keys(h).length <= 20, "at most 20 headers");

/** How an `api` source asks for the next page. */
export const ApiPagination = z
  .object({
    /**
     * `none`: one request. `page`: page number in `param` (default `page`, from 1).
     * `offset`: item offset in `param` (default `offset`, from 0). `cursor`: the value at `cursorPath`
     * in the response goes in `param` (default `cursor`). `nextUrl`: the response gives the next page's URL at `nextPath`.
     */
    type: z.enum(["none", "page", "offset", "cursor", "nextUrl"]).default("none"),
    param: z.string().trim().min(1).max(64).optional(),
    /** Query parameter for the page size, sent with `size`. */
    sizeParam: z.string().trim().min(1).max(64).optional(),
    size: z.number().int().min(1).max(1000).optional(),
    cursorPath: JsonPath.optional(),
    nextPath: JsonPath.optional(),
  })
  .refine((p) => p.type !== "cursor" || !!p.cursorPath, { message: "cursor pagination needs cursorPath", path: ["cursorPath"] })
  .refine((p) => p.type !== "nextUrl" || !!p.nextPath, { message: "nextUrl pagination needs nextPath", path: ["nextPath"] });
export type ApiPagination = z.infer<typeof ApiPagination>;

/** Which item fields make the document. Values are dotted paths into each item. */
export const ApiFieldMap = z.object({
  /** Stable key of the item. Without it, a hash of title and date is used. */
  id: JsonPath.min(1).optional(),
  title: JsonPath.min(1),
  url: JsonPath.min(1).optional(),
  /** One field, or several joined in order (empty ones are skipped). */
  body: z.union([JsonPath.min(1), z.array(JsonPath.min(1)).min(1).max(20)]),
  published: JsonPath.min(1).optional(),
  modified: JsonPath.min(1).optional(),
  /**
   * When the item is an event (1.0.49): the field with its date, or its first and last day (`2026-12-19`,
   * `Sab, Dic 19 2026 - Dom, Dic 20 2026`, `20 dicembre 2026`). Search can then list and count the events of a period.
   */
  eventDate: JsonPath.min(1).optional(),
  /** The event's last day, when the API gives it in a field of its own (1.0.49). */
  eventEnd: JsonPath.min(1).optional(),
});
export type ApiFieldMap = z.infer<typeof ApiFieldMap>;

/** Day or month first, for dates written with the year last. */
export const ApiDateOrder = z.enum(["dmy", "mdy"]);
export type ApiDateOrder = z.infer<typeof ApiDateOrder>;

const ApiSourceFields = {
  method: z.literal("GET").default("GET"),
  /** Where the items are in the response: "" = the response is the array; else a dotted path (`data.items`). */
  itemsPath: JsonPath.default(""),
  fields: ApiFieldMap,
  /** How body fields are written: plain text, Markdown, or HTML (converted to text). */
  bodyFormat: z.enum(["text", "markdown", "html"]).default("text"),
  /** Document text with `{{dotted.path}}` placeholders (no logic). Empty = title, then the body fields. */
  template: z.string().max(20_000).optional(),
  /** Document URL when items have none, e.g. `https://example.com/news/{{id}}`. */
  urlTemplate: z.string().max(2048).optional(),
  pagination: ApiPagination.default({ type: "none" }),
  /** How a date with the year last is read (`01/02/2026`): `dmy` day first (when left out), `mdy` month first. */
  dateOrder: ApiDateOrder.optional(),
  /**
   * The site's page that lists all its events (1.0.49), with `fields.eventDate`: given to visitors when a period has more
   * events than an answer lists.
   */
  eventsUrl: HttpUrl.optional(),
};

/**
 * Settings of an `api` source. `headers` (e.g. `{ "Authorization": "Bearer ..." }`) are write-only:
 * stored encrypted and never returned; reads show `headerNames`.
 */
export const ApiSourceConfig = z.object({
  ...ApiSourceFields,
  headers: RequestHeaders.optional(),
});
export type ApiSourceConfig = z.infer<typeof ApiSourceConfig>;

/** An `api` source's settings as the API returns them (header values left out). */
export const ApiSourceSettings = z.object({
  method: z.literal("GET"),
  itemsPath: z.string(),
  fields: ApiFieldMap,
  bodyFormat: z.enum(["text", "markdown", "html"]),
  template: z.string().optional(),
  urlTemplate: z.string().optional(),
  pagination: ApiPagination,
  /** Left out: `dmy`. */
  dateOrder: ApiDateOrder.optional(),
  /** Left out: none (1.0.49). */
  eventsUrl: z.string().optional(),
  headerNames: z.array(z.string()),
  /** Saved under another SECRET_KEY, so they cannot be read: enter them again. Left out before 1.0.43. */
  headersUnreadable: z.boolean().optional(),
});
export type ApiSourceSettings = z.infer<typeof ApiSourceSettings>;

/** Which item fields make a suggested question. Values are dotted paths into each item; defaults follow `content_feed`. */
export const SuggestionFeedFields = z.object({
  /** The phrase shown. */
  text: JsonPath.min(1).default("title"),
  /** The item's language; missing or empty: the source's `language`. */
  language: JsonPath.default("lang"),
  /** Its place in the list (lower first); missing or empty: the order of the list. */
  rank: JsonPath.default("data.rank"),
  /** The page people chose for it, used by the check of the sources; optional. */
  url: JsonPath.default("data.target.url"),
  /** A stable key of the item; missing: its language and text. */
  id: JsonPath.default("id"),
});
export type SuggestionFeedFields = z.infer<typeof SuggestionFeedFields>;

const SuggestionFeedFieldsShape = {
  /** Where the items are in the response (see ApiSourceConfig.itemsPath). */
  itemsPath: JsonPath.default("items"),
  fields: SuggestionFeedFields.default(SuggestionFeedFields.parse({})),
  /** The language of items that name none; omitted: the installation's (DEFAULT_LANGUAGE). */
  language: LanguageCode.optional(),
  pagination: ApiPagination.default({ type: "nextUrl", nextPath: "next" }),
};

/**
 * Settings of a `suggestions` source (1.0.43), generic for any JSON list; the defaults read a `content_feed` feed.
 * At most 100 items are read (`maxPages`, capped). `headers` are write-only, as for `api` sources.
 */
export const SuggestionFeedConfig = z.object({
  ...SuggestionFeedFieldsShape,
  headers: RequestHeaders.optional(),
});
export type SuggestionFeedConfig = z.infer<typeof SuggestionFeedConfig>;

/** A `suggestions` source's settings as the API returns them (header values left out). */
export const SuggestionFeedSettings = z.object({
  itemsPath: z.string(),
  fields: SuggestionFeedFields,
  language: LanguageCode.optional(),
  pagination: ApiPagination,
  headerNames: z.array(z.string()),
  /** Saved under another SECRET_KEY, so they cannot be read: enter them again. */
  headersUnreadable: z.boolean().optional(),
});
export type SuggestionFeedSettings = z.infer<typeof SuggestionFeedSettings>;

/** Longest description of a knowledge source. */
export const SOURCE_DESCRIPTION_MAX = 500;
/**
 * What a source holds, in a few words ("Offices: opening hours, addresses, phone numbers and e-mails").
 * Search compares descriptions with the question to tell which source it is about; it takes effect
 * once two or more of an assistant's sources have one. Empty = none.
 */
const SourceDescription = z.string().trim().max(SOURCE_DESCRIPTION_MAX);

/** The highest page limit of a crawl, and item limit of an api source (`maxPages`). */
export const SOURCE_MAX_PAGES = 5000;

/**
 * List sources (`api`, and `sitemap` for a sitemap.xml or llms.txt, 1.0.45): the last sync refused the list, so it
 * removed nothing. The list held less than half of the items (pages) of the last complete sync, or of the documents
 * the source holds when they are more, or none (a partial list answered with `200` looks the same). When the list
 * really is shorter now, accept it once with `POST /v1/admin/sources/{id}/sync` and
 * `{ "acceptShorterList": { "id": <id> } }`. Null once a sync refuses nothing, and after a change of the source's
 * address, settings or item (page) limit.
 */
export const ShorterList = z.object({
  /**
   * This list, as shown: the id an acceptance names. Another list (another source's, other documents to remove,
   * other counts, other settings) has another id; the same list refused again by a later sync keeps it.
   */
  id: z.string(),
  /** Different items the API listed (one listed twice counts once); for a sitemap or llms.txt, the pages it listed. */
  items: z.number().int(),
  /**
   * What the list was measured against: the items of the last complete sync under these settings, or, when
   * `held`, the documents the source holds (more than that sync listed, or there is none under these settings).
   */
  lastComplete: z.number().int(),
  /** `lastComplete` counts the documents the source holds, not the items of its last complete sync. */
  held: z.boolean(),
  /** Documents the list no longer holds: accepting it removes exactly these, or nothing. */
  toRemove: z.number().int(),
  /** Titles of a few of them (at most 5, numbers in them in order: "n. 4" before "n. 10"). */
  titles: z.array(z.string()),
  /** `website`: how many of them are outside the start address, which a person changed; left out when none is (1.0.59). */
  outside: z.number().int().optional(),
  /** With `outside`: the address they were read under. */
  oldUrl: z.string().optional(),
  /**
   * What lists them: an API (`api`), a sitemap (`sitemap`), an llms.txt index (`llms_txt`) or, from 1.0.59, a website's own
   * pages (`website`); clients word the list with it.
   */
  listedBy: z.enum(["api", "sitemap", "llms_txt", "website"]),
});
export type ShorterList = z.infer<typeof ShorterList>;

/** Body of `POST /v1/admin/sources/{id}/sync`; optional (no body, or one not sent as JSON: an ordinary sync). */
export const SourceSyncInput = z.object({
  /**
   * `api` and `sitemap` sources: accept the shorter list the last sync refused, for one sync, by its `id` (the
   * source's `shorterList.id` as it was read; when the source refuses another list by then, 409 `changed`). That
   * sync removes the documents the list no longer holds, also below half or with an empty list, but only the
   * `toRemove` documents of that list, under the settings it was read with, after a complete read (`api`: every
   * page, within the item limit, no item failed; `sitemap`: every sitemap file, within the page limit, few enough
   * pages failed to remove what is gone) that lists at least its `items` items; otherwise it removes nothing, and a
   * list that changed meanwhile is offered again. An accepted empty list removes every document of the source.
   */
  acceptShorterList: z.object({ id: z.string().min(1).max(64) }).optional(),
});
export type SourceSyncInput = z.infer<typeof SourceSyncInput>;

/**
 * Why the last sync of a crawled source read it only in part, so that it removed nothing but the documents of the
 * pages it found gone (1.0.45): a code with its figures, for clients to word in their own language (`lastError` holds
 * the server's own words). `page_limit`: it stopped at the source's page (`api`: item) limit, `maxPages`, with more
 * found (`website`) or listed (`sitemap`, `api`); `sitemap_files`: a sitemap index lists more sitemap files than a
 * sync reads (`limit`: 50); `sitemap_unread`: a sitemap the site lists in its robots.txt could not be read
 * (`website`; `url`: its address); `pages_unread`: pages of a website crawl could not be read, so the pages only they
 * link to are unknown (`count`: those that failed, and those read before that now ask for a sign-in); `start_unread`:
 * a website's start page could not be read (`url`: its address); `pages_cut` (1.0.47): pages larger than a sync reads
 * whole (8,388,608 characters of HTML, scripts, styles, comments and noscript aside, 100,000 elements or 200,000 texts
 * between tags) were read only up to there (`count`; `url`, when there: the address of the first, 1.0.47); `linked` of
 * them, when there, are pages of a `website` whose links are followed, so the pages linked only from the rest are
 * unknown and nothing was removed (`url` is then one of those); without it the read removed what was gone as usual.
 * `robots_closed` (1.0.59): the site's robots.txt (`url`) closes to this crawler every page the start page and the
 * site's sitemaps lead to (`count` of them), so only the start page was read; `reader`: the name to allow there.
 * `gone_removed`, first when there: the read in part removed the documents of pages it found gone (`count`), and
 * nothing else.
 */
export const SourceSyncNote = z.discriminatedUnion("code", [
  z.object({ code: z.literal("page_limit"), params: z.object({ limit: z.number().int() }) }),
  z.object({ code: z.literal("sitemap_files"), params: z.object({ limit: z.number().int() }) }),
  z.object({ code: z.literal("sitemap_unread"), params: z.object({ url: z.string() }) }),
  z.object({ code: z.literal("pages_unread"), params: z.object({ count: z.number().int() }) }),
  z.object({ code: z.literal("start_unread"), params: z.object({ url: z.string() }) }),
  z.object({ code: z.literal("pages_cut"), params: z.object({ count: z.number().int(), linked: z.number().int().optional(), url: z.string().optional() }) }),
  z.object({ code: z.literal("robots_closed"), params: z.object({ count: z.number().int(), url: z.string(), reader: z.string().optional() }) }),
  z.object({ code: z.literal("gone_removed"), params: z.object({ count: z.number().int() }) }),
]);
export type SourceSyncNote = z.infer<typeof SourceSyncNote>;

/**
 * Why the site, the API or the feed gave no answer (SourceSyncError `site_unreachable`): no answer in time, the
 * connection refused, the name not found or not looked up for now (a passing DNS fault), the connection closed, no
 * route to it, its TLS certificate or secure connection, or another cause.
 */
export const SourceNoAnswerReason = z.enum(["timeout", "refused", "not_found", "lookup_failed", "closed", "no_route", "tls", "other"]);
export type SourceNoAnswerReason = z.infer<typeof SourceNoAnswerReason>;

/**
 * Why the last sync of a source failed (1.0.52, C08): a code with its figures, for clients to word in their own
 * language with what to do; `lastError` keeps the server's own words, for "Technical details". Null when the last
 * sync did not fail, and when the server could not tell why (clients then say only that it failed). Addresses are
 * shown as `url` is to the caller (only the origin for roles that may not see the whole of it).
 * - `site_unreachable`: the site, the API or the feed gave no answer at `url` (its origin for a website), `reason` why;
 * - `private_network`: `url` is on a private network, which the server does not call unless
 *   INGEST_ALLOW_PRIVATE_NETWORKS=true; `reserved_address`: `url` is reserved (a cloud metadata service), never called;
 * - `address_not_allowed`: the source's address, or one the site redirected to, has a user name and password in it
 *   (`reason` `credentials`) or is not http or https (`protocol`), so it was not called;
 * - `http_status`: `url` (the sitemap, llms.txt, the single page, the API or the feed) answered HTTP `status`;
 * - `robots_unreachable`: the website's robots.txt at `url` answered HTTP `status` (a server error or 429), so its
 *   rules are unknown and no page was read;
 * - `robots_closed` (1.0.59): the website's robots.txt at `url` closes to this crawler every page the start page leads
 *   to, and the start page has no text of its own, so nothing was read; `reader`: the name to allow there;
 * - `needs_javascript` (1.0.59): the page at `url` shows its content only with JavaScript (a `<noscript>` asks for it,
 *   or the element its scripts fill is empty), which a sync does not run, and no page gave text;
 * - `noindex` (1.0.59): `pages` of the pages read ask not to be indexed, and no other gave text;
 * - `throttled`: the API or the feed kept asking to wait (HTTP `status`, 429 or 503) after the sync waited and tried again;
 * - `no_pages`: no page gave a document: `failed` pages failed, for different reasons (when all failed alike, that
 *   cause is the code: `site_unreachable`, `http_status`, `private_network`); 0: the pages read have no text to keep
 *   (too short, or not a document; before 1.0.59 also marked noindex);
 * - `not_json`: the API or the feed did not answer JSON; `items_not_found`: no list of items at `path` (empty: the
 *   response itself was to be the list);
 * - `no_text`: `items` of `total` items read have no text in the content fields (a renamed field?): nothing was changed;
 * - `list_empty`: the list (`listedBy`: an API, a sitemap or llms.txt) is empty, so nothing was removed (see
 *   `shorterList` to accept it); `list_incomplete`: a page of the list could not be read and the pages read listed nothing;
 * - `feed_empty`: the feed answered no items, so its last items were kept; `feed_no_text`: none of its `items` items
 *   has a usable text at `field`, so its last items were kept;
 * - `settings_missing`: the source has no address or settings to read it with;
 * - `headers_unreadable`: its saved headers were saved under another SECRET_KEY: enter them again;
 * - `headers_need_https`: headers are set and the address is plain http, so they would go in clear text: nothing was sent;
 * - `stopped`: the sync stopped without finishing (its worker stopped, or it ran longer than JOB_MAX_RUN_MS).
 */
export const SourceSyncError = z.discriminatedUnion("code", [
  z.object({ code: z.literal("site_unreachable"), params: z.object({ url: z.string(), reason: SourceNoAnswerReason }) }),
  z.object({ code: z.literal("private_network"), params: z.object({ url: z.string() }) }),
  z.object({ code: z.literal("reserved_address"), params: z.object({ url: z.string() }) }),
  z.object({ code: z.literal("address_not_allowed"), params: z.object({ reason: z.enum(["credentials", "protocol"]) }) }),
  z.object({ code: z.literal("http_status"), params: z.object({ status: z.number().int(), url: z.string() }) }),
  z.object({ code: z.literal("robots_unreachable"), params: z.object({ status: z.number().int(), url: z.string() }) }),
  z.object({ code: z.literal("robots_closed"), params: z.object({ url: z.string(), reader: z.string().optional() }) }),
  z.object({ code: z.literal("needs_javascript"), params: z.object({ url: z.string() }) }),
  z.object({ code: z.literal("noindex"), params: z.object({ pages: z.number().int() }) }),
  z.object({ code: z.literal("throttled"), params: z.object({ status: z.number().int() }) }),
  z.object({ code: z.literal("no_pages"), params: z.object({ failed: z.number().int() }) }),
  z.object({ code: z.literal("not_json"), params: z.object({}) }),
  z.object({ code: z.literal("items_not_found"), params: z.object({ path: z.string() }) }),
  z.object({ code: z.literal("no_text"), params: z.object({ items: z.number().int(), total: z.number().int() }) }),
  z.object({ code: z.literal("list_empty"), params: z.object({ listedBy: z.enum(["api", "sitemap", "llms_txt"]) }) }),
  z.object({ code: z.literal("list_incomplete"), params: z.object({}) }),
  z.object({ code: z.literal("feed_empty"), params: z.object({}) }),
  z.object({ code: z.literal("feed_no_text"), params: z.object({ items: z.number().int(), field: z.string() }) }),
  z.object({ code: z.literal("settings_missing"), params: z.object({}) }),
  z.object({ code: z.literal("headers_unreadable"), params: z.object({}) }),
  z.object({ code: z.literal("headers_need_https"), params: z.object({}) }),
  z.object({ code: z.literal("stopped"), params: z.object({}) }),
]);
export type SourceSyncError = z.infer<typeof SourceSyncError>;

/**
 * Body of `POST /v1/admin/sources/check-address` (1.0.59): the address of a website, single page or sitemap (or
 * llms.txt) source, looked at before the source is saved.
 */
export const SourceAddressCheckInput = z.object({
  type: z.enum(["website", "url", "sitemap"]),
  url: HttpUrl,
});
export type SourceAddressCheckInput = z.infer<typeof SourceAddressCheckInput>;

/** What a sync of the address would meet (1.0.59). */
export const SourceAddressCheck = z.object({
  /**
   * What stands in the way, as the codes of a failed sync (SourceSyncError): nothing would be read or, with
   * `robots_closed`, at most the start page. Empty when the address can be read.
   */
  problems: z.array(SourceSyncError),
  /** `website`: the address to use instead, when the one given leads to another site or folder; what follows is about it. */
  landed: z.string().nullable(),
  /** Pages found that a sync may read (listed by a sitemap, or linked from the pages looked at), and whether there may be more. */
  pages: z.number().int(),
  more: z.boolean(),
  /** Pages found that the site's robots.txt closes to this crawler. */
  closed: z.number().int(),
  /** The pages looked at: how many, and those with text to keep, with content only with JavaScript, asking not to be indexed. */
  looked: z.object({ pages: z.number().int(), text: z.number().int(), javascript: z.number().int(), noindex: z.number().int() }),
  /** The largest folders of the pages found, each of which `leftOutFolders` can leave out; none for a single page. */
  sections: z.array(z.object({ folder: z.string(), pages: z.number().int() })),
});
export type SourceAddressCheck = z.infer<typeof SourceAddressCheck>;

export const KnowledgeSource = z.object({
  id: Id,
  ...ExampleMark,
  name: z.string(),
  type: SourceType,
  /** What the source holds, in the admin's words; null when not set. */
  description: z.string().nullable(),
  url: z.string().nullable(),
  access: z.array(AccessTag),
  status: IngestStatus,
  /** What the last sync had to say, in the server's own words: why it failed, or what it read only in part. */
  lastError: z.string().nullable(),
  /** Why the last sync failed, as a code with its figures (1.0.52, see SourceSyncError); null otherwise. Left out before 1.0.52. */
  syncError: SourceSyncError.nullable().optional(),
  documentCount: z.number().int(),
  /** Pages fetched at most per crawl (sitemap, llms.txt and website sources). */
  maxPages: z.number().int(),
  /** Re-crawl automatically every N hours; null = only on demand. */
  syncIntervalHours: z.number().int().nullable(),
  /** `api` sources: how the API is read; null for other types. */
  config: ApiSourceSettings.nullable().optional(),
  /** `suggestions` sources (1.0.43): how the feed is read; null for other types. `documentCount` counts its items that can show. */
  feed: SuggestionFeedSettings.nullable().optional(),
  /** `api`, `sitemap` and `website` (1.0.59) sources: the list the last sync refused, which can be accepted; null otherwise. Left out before 1.0.45. */
  shorterList: ShorterList.nullable().optional(),
  /** The documents the last sync removed after somebody accepted its shorter list; null when nobody did, or when the list could not be applied (1.0.59). */
  acceptedRemoved: z.number().int().nullable().optional(),
  /**
   * Crawled sources: why their last sync read them only in part (nothing was removed); empty when it read them in
   * full, while a sync is queued or running, after a failed sync, and once the address or page limit changes. Left
   * out before 1.0.45.
   */
  syncNotes: z.array(SourceSyncNote).optional(),
  /** `website` and `sitemap` sources: folders of the site syncs do not read (see LeaveOutInput). Left out before 1.0.59. */
  leftOutFolders: z.array(z.string()).optional(),
  /** Documents of `documentCount` that no answer uses: left out one by one, or with their folder. Left out before 1.0.59. */
  leftOutPages: z.number().int().optional(),
  /**
   * Whether an assistant uses the source: to answer, or for a feed's suggested questions. A source nobody uses changes no
   * answer. With the list of sources and one source; left out before 1.0.59.
   */
  inUse: z.boolean().optional(),
  lastIngestedAt: Timestamp.nullable(),
  /** See Revision (1.0.52). Reads (syncs) and their results do not change it. */
  revision: Revision.default(0),
  createdAt: Timestamp,
});
export type KnowledgeSource = z.infer<typeof KnowledgeSource>;

/** A folder of a site as a person writes or pastes it: `/archive/`, `archive`, or its whole address (1.0.59). */
export const LeftOutFolder = z.string().min(1).max(2000);

export const KnowledgeSourceInput = z
  .object({
    name: z.string().min(1).max(200),
    type: SourceType,
    /** What the source holds, in a few words (see SourceDescription). */
    description: SourceDescription.nullable().optional(),
    url: HttpUrl.nullable().default(null),
    /** Who may see answers from this source: `public`, `users`, or a custom group. */
    access: z.array(AccessTag).min(1).max(20).default(["public"]),
    /** sitemap, llms.txt and website: maximum pages to fetch. api: maximum items to read. */
    maxPages: z.number().int().min(1).max(SOURCE_MAX_PAGES).default(200),
    /** Crawled sources: re-crawl every N hours (null = only on demand). Omitted: only on demand, a suggestions feed daily. */
    syncIntervalHours: z.number().int().min(1).max(720).nullable().optional(),
    /** api sources only (required there): how to read the API at `url`. */
    config: ApiSourceConfig.optional(),
    /** suggestions sources only: how to read the feed at `url` (omitted: the defaults). */
    feed: SuggestionFeedConfig.optional(),
    /** website and sitemap sources only: folders of the site not to read, from the first sync on (1.0.59, see LeaveOutInput). */
    leftOutFolders: z.array(LeftOutFolder).max(100).optional(),
  })
  .refine((v) => v.type === "manual" || v.type === "answers" || v.url !== null, {
    message: "url is required for url, sitemap, website, api and suggestions sources",
    path: ["url"],
  })
  .refine((v) => v.type !== "api" || v.config !== undefined, {
    message: "config is required for api sources",
    path: ["config"],
  });
export type KnowledgeSourceInput = z.infer<typeof KnowledgeSourceInput>;

/** PATCH body for a source. Changing access re-tags every stored passage immediately. Fields left out stay as they are. */
export const KnowledgeSourcePatch = z
  .object({
    name: z.string().min(1).max(200),
    /** null or "" removes it. */
    description: SourceDescription.nullable(),
    url: HttpUrl,
    access: z.array(AccessTag).min(1).max(20),
    maxPages: z.number().int().min(1).max(SOURCE_MAX_PAGES),
    syncIntervalHours: z.number().int().min(1).max(720).nullable(),
    /** api sources: replaces the settings. Without `headers`, the stored headers are kept; `{}` removes them. */
    config: ApiSourceConfig,
    /** suggestions sources: replaces the settings, headers as for `config`. */
    feed: SuggestionFeedConfig,
  })
  .partial()
  .extend(EditRevision);
export type KnowledgeSourcePatch = z.infer<typeof KnowledgeSourcePatch>;

/**
 * A source as saved by a patch (1.0.59). `reread`: the address or a setting a read uses changed, so the source is read
 * again: `queued`, at once; `after_current`, when the read running now ends (it began with the old settings). Null when
 * nothing a read uses changed. `outside`: documents of a website outside its new address; they stay until they are
 * found again, or somebody accepts the list the next read offers (`shorterList`).
 */
export const KnowledgeSourceSaved = KnowledgeSource.extend({ reread: z.enum(["queued", "after_current"]).nullable(), outside: z.number().int() });
export type KnowledgeSourceSaved = z.infer<typeof KnowledgeSourceSaved>;

/**
 * Read an API with these settings without saving anything (to check the mapping). Without
 * `config.headers`, the headers stored for `sourceId` are used.
 */
export const ApiSourceTestInput = z.object({
  url: HttpUrl,
  config: ApiSourceConfig,
  sourceId: Id.optional(),
});
export type ApiSourceTestInput = z.infer<typeof ApiSourceTestInput>;

export const ApiSourceTestResult = z.object({
  /** Items in the first page of the response. */
  itemCount: z.number().int(),
  /** The first documents, as they would be stored (content cut for preview). */
  documents: z.array(
    z.object({
      externalId: z.string(),
      title: z.string(),
      url: z.string().nullable(),
      published: z.string().nullable(),
      modified: z.string().nullable(),
      /** The event's first and last day (YYYY-MM-DD), with `fields.eventDate` (1.0.49); end null for one day. */
      eventStart: z.string().nullable().optional(),
      eventEnd: z.string().nullable().optional(),
      content: z.string(),
    }),
  ),
});
export type ApiSourceTestResult = z.infer<typeof ApiSourceTestResult>;

/** Read a feed of suggested questions with these settings without saving anything (1.0.43). Headers as for test-api. */
export const SuggestionFeedTestInput = z.object({
  url: HttpUrl,
  feed: SuggestionFeedConfig,
  sourceId: Id.optional(),
});
export type SuggestionFeedTestInput = z.infer<typeof SuggestionFeedTestInput>;

/** Why an item of a feed is not used: no text, shorter than 3 or longer than 120 characters, personal data, a repeat. */
export const SuggestionFeedSkip = z.enum(["no_text", "too_short", "too_long", "personal_data", "duplicate"]);

export const SuggestionFeedTestResult = z.object({
  /** Items read (100 at most). */
  itemCount: z.number().int(),
  /** The first ten, by rank, each with why it would be skipped (null: used); personal data in their texts is masked. */
  items: z.array(
    z.object({
      text: z.string(),
      language: z.string(),
      rank: z.number(),
      url: z.string().nullable(),
      externalId: z.string(),
      skipped: SuggestionFeedSkip.nullable(),
    }),
  ),
});
export type SuggestionFeedTestResult = z.infer<typeof SuggestionFeedTestResult>;

/** Largest file uploaded to a knowledge source; how many files one upload carries, and how large they are together. */
export const KNOWLEDGE_FILE_MAX_BYTES = 20 * 1024 * 1024;
export const KNOWLEDGE_UPLOAD_MAX_FILES = 25;
export const KNOWLEDGE_UPLOAD_MAX_BYTES = 100 * 1024 * 1024;

/** Why a file was not added (1.0.42): stable codes for clients. `busy` (1.0.58): the server, not the file; try again. */
export const FileUploadCode = z.enum(["file_type", "file_empty", "file_unreadable", "file_too_large", "busy"]);
export type FileUploadCode = z.infer<typeof FileUploadCode>;

/** Result of uploading files to a source (one entry per file). */
export const FileUploadResult = z.object({
  results: z.array(
    z.object({
      name: z.string(),
      documentId: z.string().nullable(),
      title: z.string().nullable(),
      changed: z.boolean(),
      /** The file was read, but no answer uses it: it was left out earlier, by its name (see LeaveOutInput). Null, or left out, when answers use it (1.0.59). */
      leftOut: z.enum(["page", "folder"]).nullable().optional(),
      /** A message for people, when the file was not added. */
      error: z.string().nullable(),
      /** Why the file was not added; null when it was. */
      code: FileUploadCode.nullable().optional(),
      /** For `file_too_large`: the largest size accepted, in bytes. */
      limit: z.number().int().optional(),
      /**
       * For `file_too_large`, an HTML or Word file within the size but too large to read whole (1.0.47): the most
       * characters of HTML (scripts, styles, comments and noscript aside), elements and texts between tags that are
       * read.
       */
      pageLimits: z.object({ chars: z.number().int(), elements: z.number().int(), texts: z.number().int() }).optional(),
    }),
  ),
});
export type FileUploadResult = z.infer<typeof FileUploadResult>;

const IsoDate = z
  .string()
  .max(40)
  .regex(/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/, "an ISO 8601 date, e.g. 2026-11-20 or 2026-11-20T09:30:00+01:00");

export const DocumentInput = z.object({
  title: z.string().min(1).max(500),
  content: z.string().min(1).max(2_000_000),
  url: HttpUrl.nullable().default(null),
  /** Stable key for upserts (defaults to url, then title). */
  externalId: z.string().max(512).optional(),
  /** When the content was published / last changed (ISO 8601 date or date-time). The assistant uses them to tell current information from old. */
  publishedAt: IsoDate.nullable().optional(),
  modifiedAt: IsoDate.nullable().optional(),
  /**
   * When the document is an event (1.0.49): its first and last day (ISO 8601; a time is ignored). Search can then list
   * and count the events of a period. Without `eventStart`, `eventEnd` is ignored.
   */
  eventStart: IsoDate.nullable().optional(),
  eventEnd: IsoDate.nullable().optional(),
});
export type DocumentInput = z.infer<typeof DocumentInput>;

/**
 * A verified answer: a question (first line; further lines are other ways people ask it) and the answer
 * the team checked. Search marks it as verified, and assistants follow it over other sources.
 */
export const VerifiedAnswer = z.object({
  id: Id,
  sourceId: Id,
  question: z.string(),
  answer: z.string(),
  /** The indexed document search reads. */
  documentId: Id.nullable(),
  /**
   * The first question line is still a visitor's words, as copied from Insights or a conversation (1.0.43): it is
   * not offered as a suggested question until a person rewrites it. Cleared when the first line is edited. Absent
   * from older servers: false.
   */
  questionFromVisitor: z.boolean().default(false),
  updatedBy: z.string().nullable(),
  /** See Revision (1.0.52): a save that changes nothing (the same question and answer) keeps it, as it keeps `updatedAt`. */
  revision: Revision.default(0),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type VerifiedAnswer = z.infer<typeof VerifiedAnswer>;

export const VERIFIED_QUESTION_MAX = 2000;
export const VERIFIED_ANSWER_MAX = 20_000;
/** Rows saved at most by one import, in one transaction: a JSON request's `items`; a file's valid rows are saved in such batches (1.0.52). */
export const VERIFIED_IMPORT_ROWS_MAX = 1000;
/**
 * Valid rows one file of verified answers may hold (1.0.52): 2000, so that an import ends within the minute a proxy in
 * front of the server commonly allows: with embeddings requests of 1 s (one per 64 new or changed rows) and the writes,
 * 2000 new rows of one passage each (an answer up to about 1000 characters) take about 50 s; longer answers take more.
 */
export const ANSWERS_FILE_ROWS_MAX = 2000;
/** Largest file of verified answers the server reads (1.0.52): 5 MB. */
export const ANSWERS_FILE_MAX_BYTES = 5 * 1024 * 1024;
/** Longest column name of an export of verified answers (1.0.52). */
export const ANSWERS_EXPORT_HEADER_MAX = 60;

export const VerifiedAnswerInput = z.object({
  /** Omit to add a new answer; set to replace an existing one. */
  id: Id.optional(),
  question: z.string().trim().min(1).max(VERIFIED_QUESTION_MAX),
  answer: z.string().trim().min(1).max(VERIFIED_ANSWER_MAX),
  /**
   * The question was copied from what a visitor wrote (Insights, a conversation): personal data in it
   * (e-mail addresses, tax codes, IBAN, VAT, card and phone numbers) is masked before saving.
   */
  fromVisitor: z.boolean().optional(),
  /**
   * Whether the first question line is a visitor's words (1.0.43; see VerifiedAnswer.questionFromVisitor). Omitted:
   * kept while the first line is unchanged, else set by `fromVisitor`.
   */
  questionFromVisitor: z.boolean().optional(),
  /** With `id`: the answer's `revision` as it was read (see Revision). Not read for a new answer. */
  ...EditRevision,
  /**
   * What the answer is written for (1.0.55), so Insights and the conversation can say it was done: `messageId`, the
   * assistant reply it corrects (and so the question before it); `gapKey`, the `gapKey` of a knowledge gap of Insights.
   * Kept as a link to the answer; an id of another organisation or an unknown key links nothing. Not part of the answer.
   */
  origin: z.object({ messageId: Id.optional(), gapKey: z.string().regex(/^[0-9a-f]{1,64}$/).optional() }).optional(),
});
export type VerifiedAnswerInput = z.infer<typeof VerifiedAnswerInput>;

/**
 * A verified answer as a save returns it. `origin` (1.0.55), with an `origin` sent: `linked`, whether the answer was
 * linked to it (false: the answer is saved, the link is not; saving it again with the same `origin` tries again);
 * `corrected`, for a `messageId`, whether that reply counts as corrected now, as the conversation will say (its
 * assistant reads the answer's source).
 */
export const VerifiedAnswerSaved = VerifiedAnswer.extend({ origin: z.object({ linked: z.boolean(), corrected: z.boolean().optional() }).optional() });
export type VerifiedAnswerSaved = z.infer<typeof VerifiedAnswerSaved>;

/**
 * A verified answer written for a question or a reply (1.0.55): the source and answer to open, and when it took
 * effect (saved, or linked when saved again unchanged). Verified answers are used from the moment they are saved.
 */
export const AnswerWritten = z.object({ sourceId: Id, answerId: Id, at: Timestamp });
export type AnswerWritten = z.infer<typeof AnswerWritten>;

/**
 * Bulk import (e.g. from a spreadsheet), saved whole or not at all. A row whose first question line
 * matches an existing answer (or an earlier row) replaces it. Rows that cannot be saved (no question,
 * no answer, too long) are left out and listed in `errors`; text with NUL or other control
 * characters (a binary file) refuses the whole request with 400 `file_binary`.
 */
export const VerifiedAnswerImport = z.object({
  items: z
    .array(
      z.object({
        question: z.string(),
        answer: z.string(),
        /** The row's line in the imported file, given back in `errors` (1.0.42). */
        line: z.number().int().min(1).optional(),
      }),
    )
    .min(1)
    .max(VERIFIED_IMPORT_ROWS_MAX),
  /** The file line of items[0] when each row is one line (1.0.42): a row without `line` is then at firstLine + its index. */
  firstLine: z.number().int().min(1).optional(),
});
export type VerifiedAnswerImport = z.infer<typeof VerifiedAnswerImport>;

/** A row left out of an import: its index in `items`, its line in the file (when known), a stable code and a message. */
export const VerifiedAnswerImportError = z.object({
  index: z.number().int(),
  line: z.number().int().nullable(),
  code: z.enum(["question_missing", "answer_missing", "question_too_long", "answer_too_long"]),
  message: z.string(),
});
export type VerifiedAnswerImportError = z.infer<typeof VerifiedAnswerImportError>;

export const VerifiedAnswerImportResult = z.object({
  created: z.number().int(),
  updated: z.number().int(),
  unchanged: z.number().int(),
  /** Rows left out (1.0.42), each listed in `errors`. */
  skipped: z.number().int().optional(),
  errors: z.array(VerifiedAnswerImportError).optional(),
});
export type VerifiedAnswerImportResult = z.infer<typeof VerifiedAnswerImportResult>;

/**
 * Export of a source's verified answers as a CSV file (1.0.52): `separator` (`semicolon` for spreadsheets that expect
 * `;`, as Excel in languages with a decimal comma) and the column names of the first row, in the person's language
 * (default `question` and `answer`).
 */
export const AnswersExportQuery = z.object({
  separator: z.enum(["comma", "semicolon"]).default("comma"),
  question: z.string().trim().max(ANSWERS_EXPORT_HEADER_MAX).optional(),
  answer: z.string().trim().max(ANSWERS_EXPORT_HEADER_MAX).optional(),
});
export type AnswersExportQuery = z.infer<typeof AnswersExportQuery>;

/**
 * Why a row of an imported file was left out (1.0.52): `unclosed_quote` (a quotation mark is not closed, so the rest
 * of the file was read as one cell), `question_missing`, `answer_missing`, `question_too_long` and `answer_too_long`
 * (with `params.length` and `params.max`, in characters), `not_text` (control characters a text has not),
 * `extra_columns` (more than two cells in a file whose first row does not name the question and answer columns; with
 * `params.columns`, a cell past the columns its first row names),
 * `duplicate_question` (a later row, `params.row`, has the same first question line and was imported instead).
 */
export const VerifiedAnswerFileSkipCode = z.enum([
  "unclosed_quote",
  "question_missing",
  "answer_missing",
  "question_too_long",
  "answer_too_long",
  "not_text",
  "extra_columns",
  "duplicate_question",
]);
export type VerifiedAnswerFileSkipCode = z.infer<typeof VerifiedAnswerFileSkipCode>;

/**
 * A row of an imported file left out: `row` as a spreadsheet numbers it (the first row is 1, a header row too) and
 * `line`, the file line it starts on (later than `row` when cells above hold line breaks); null when not known.
 */
export const VerifiedAnswerFileSkip = z.object({
  row: z.number().int().nullable(),
  line: z.number().int().nullable(),
  code: VerifiedAnswerFileSkipCode,
  params: z
    .union([z.object({ length: z.number().int(), max: z.number().int() }), z.object({ row: z.number().int() }), z.object({ columns: z.number().int() })])
    .optional(),
});
export type VerifiedAnswerFileSkip = z.infer<typeof VerifiedAnswerFileSkip>;

/**
 * An imported file of verified answers (1.0.52): its valid rows were saved in batches of VERIFIED_IMPORT_ROWS_MAX, each
 * in its own transaction (`created`, `updated`, `unchanged`); `skippedCount` rows were left out, of which `skipped`
 * lists the first 1000 in the file's order. An import stopped midway keeps the batches saved and answers
 * `import_incomplete` with their counts: importing the same file again completes it (its rows replace the answers
 * with the same first question line).
 */
export const VerifiedAnswerFileImportResult = z.object({
  created: z.number().int(),
  updated: z.number().int(),
  unchanged: z.number().int(),
  skipped: z.array(VerifiedAnswerFileSkip),
  skippedCount: z.number().int(),
});
export type VerifiedAnswerFileImportResult = z.infer<typeof VerifiedAnswerFileImportResult>;

export const KnowledgeDocument = z.object({
  id: Id,
  sourceId: Id,
  /** Your own id for the document (DocumentInput.externalId; defaults to its url or title; `file:<name>` for uploads). */
  externalId: z.string(),
  title: z.string(),
  url: z.string().nullable(),
  chunkCount: z.number().int(),
  updatedAt: Timestamp,
  /** Why no answer uses it: left out itself (`page`), or its `folder` is; null when answers use it. Left out before 1.0.59. */
  leftOut: z.enum(["page", "folder"]).nullable().optional(),
});
export type KnowledgeDocument = z.infer<typeof KnowledgeDocument>;

/** A document pushed to a source: its id, whether its content changed, and why no answer uses it (1.0.59, as KnowledgeDocument.leftOut). */
export const KnowledgeDocumentSaved = z.object({ id: Id, changed: z.boolean(), leftOut: z.enum(["page", "folder"]).nullable() });
export type KnowledgeDocumentSaved = z.infer<typeof KnowledgeDocumentSaved>;

/**
 * What the assistant has read of one page (1.0.59): its text as stored, in the order of the page, one entry per section.
 * Plain text: links keep their words without the address, and nothing of the page's HTML is there.
 */
export const KnowledgeDocumentText = KnowledgeDocument.extend({
  /** The sections, each with the path of its headings (`Fees › Payment`); null before the first heading. */
  sections: z.array(z.object({ heading: z.string().nullable(), text: z.string() })),
  /** The page is longer than this route gives (200,000 characters): only its beginning is here. */
  cut: z.boolean(),
  /** The dates the page declares, when it does. */
  publishedAt: z.string().nullable(),
  modifiedAt: z.string().nullable(),
  /** The folder that leaves it out, with `leftOut` `folder`. */
  folder: z.string().nullable(),
  /** The address it was left out under, when it moved to this one since. */
  movedFrom: z.string().nullable(),
  /** Left out by itself when it was stored: the page at its address was left out already. */
  byAddress: z.boolean(),
  /** Verified answers whose text links to this page: they stay in use when the page is left out. */
  verifiedAnswers: z.number().int(),
  /** The caller may leave it out and put it back. */
  canChange: z.boolean(),
});
export type KnowledgeDocumentText = z.infer<typeof KnowledgeDocumentText>;

const ONE_OF = { message: "give one of documentId, externalId and folder", path: ["documentId"] };
const oneOf = (v: { documentId?: unknown; externalId?: unknown; folder?: unknown }) => [v.documentId, v.externalId, v.folder].filter((x) => x !== undefined).length === 1;

/**
 * Leaves one page (`documentId` or `externalId`) or a `folder` of the site out of the answers, for good (1.0.59).
 * A page left out is still read by the syncs, so that it is current when it is put back. A folder (its address, or its
 * path such as `/archive/`) is no longer read: its pages are out at once and are removed by the next sync.
 */
export const LeaveOutInput = z
  .object({ documentId: Id.optional(), externalId: z.string().min(1).max(2000).optional(), folder: LeftOutFolder.optional() })
  .refine(oneOf, ONE_OF);
export type LeaveOutInput = z.infer<typeof LeaveOutInput>;

/** What became of a page or a folder left out or put back (1.0.59). */
export const LeftOutResult = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("page"),
    externalId: z.string(),
    title: z.string(),
    /** Why no answer uses the page now; null when answers use it. A page put back stays out while its `folder` is left out. */
    leftOut: z.enum(["page", "folder"]).nullable(),
    folder: z.string().nullable(),
    /** Other sources with the same page, among those the caller may change: it was left out, or put back, there too. */
    alsoIn: z.array(z.object({ id: Id, name: z.string() })),
    /** The other documents of this source (their `externalId`) that are the same page, its address written in another way: changed with it. */
    alsoHere: z.array(z.string()),
  }),
  z.object({
    kind: z.literal("folder"),
    /** As stored: its path between slashes. */
    folder: z.string(),
    /** Pages the source holds in the folder. */
    pages: z.number().int(),
    /** Pages of the folder also left out one by one: they stay out when the folder is put back. */
    oneByOne: z.number().int(),
  }),
]);
export type LeftOutResult = z.infer<typeof LeftOutResult>;

/** Which pages of a source to list: all, those answers use, or those left out. */
export const SourcePageFilter = z.enum(["all", "used", "left_out", "cited", "never_cited"]);
export type SourcePageFilter = z.infer<typeof SourcePageFilter>;

/** A page of a source as the list of its pages shows it (1.0.59). */
export const SourcePage = z.object({
  /** Null for a page left out that the source no longer holds: its mark stays, and holds when the page comes back. */
  id: Id.nullable(),
  externalId: z.string(),
  title: z.string(),
  url: z.string().nullable(),
  /** When it was last read or received; null when the source no longer holds it. */
  updatedAt: Timestamp.nullable(),
  /** When it was first read or received; null as `updatedAt`. */
  addedAt: Timestamp.nullable(),
  leftOut: z.enum(["page", "folder"]).nullable(),
  /** The folder that leaves it out. */
  folder: z.string().nullable(),
  /** The address it was left out under, when it moved to this one since. */
  movedFrom: z.string().nullable(),
  /** Left out by itself when it was stored: the page at its address was left out already. */
  byAddress: z.boolean(),
  /** Answers of the period (the list's `cited`) that cite it. Null when none was asked, or the source no longer holds it. */
  citedBy: z.number().int().nullable(),
  lastCitedAt: Timestamp.nullable(),
});
export type SourcePage = z.infer<typeof SourcePage>;

/** The pages of a source (1.0.59). */
export const SourcePageList = z.object({
  items: z.array(SourcePage),
  /** Pages that match the filter and the search. */
  total: z.number().int(),
  /** Pages of the source, and those of them left out, whatever the filter. */
  pages: z.number().int(),
  leftOut: z.number().int(),
  /** Folders of the site can be left out (`website` and `sitemap` sources). */
  hasFolders: z.boolean(),
  /** The caller may leave pages and folders out and put them back. */
  canChange: z.boolean(),
  /** What `citedBy` counts; null when no period was asked. */
  cited: z
    .object({
      /** The days asked, and the time really counted: from later when conversations are kept for less, or there are none before. */
      days: z.number().int(),
      from: Timestamp,
      to: Timestamp,
      /** The assistants' finished answers in it, and those of them that cite the source. */
      answers: z.number().int(),
      citing: z.number().int(),
      /** Only the answers given on the sites the caller is limited to. */
      yourSites: z.boolean(),
      /** The days conversations are kept, when that is what shortens the period. */
      keptDays: z.number().int().nullable(),
    })
    .nullable(),
});
export type SourcePageList = z.infer<typeof SourcePageList>;

/** The folders of a source's site (1.0.59): those left out, and those its pages are in, to choose from. */
export const SourceFolders = z.object({
  /** Folders left out: the pages the source still holds there (none after the next sync), and those left out one by one. */
  leftOut: z.array(z.object({ folder: z.string(), pages: z.number().int(), oneByOne: z.number().int() })),
  /** The largest folders of the pages the source holds and uses. */
  sections: z.array(z.object({ folder: z.string(), pages: z.number().int() })),
});
export type SourceFolders = z.infer<typeof SourceFolders>;

/** Where a model sends the data: `network` = a server on the operator's own network (or no model at all), `external` = an outside service. */
export const DataLocation = z.enum(["network", "external"]);
export type DataLocation = z.infer<typeof DataLocation>;

/**
 * Where a model or search provider processes the data (1.0.45): `eu` in a member state of the European Union,
 * `non_eu` outside it or possibly outside it (a global endpoint), `unknown` when its address does not say.
 * A default comes from the address (docs/configuration.md); the operator can correct it. Nothing is enforced by it yet.
 */
export const Region = z.enum(["eu", "non_eu", "unknown"]);
export type Region = z.infer<typeof Region>;

/** Member states of the European Union, as ISO 3166-1 alpha-2 codes (Greece is GR). */
export const EU_COUNTRIES: readonly string[] = ["AT", "BE", "BG", "CY", "CZ", "DE", "DK", "EE", "ES", "FI", "FR", "GR", "HR", "HU", "IE", "IT", "LT", "LU", "LV", "MT", "NL", "PL", "PT", "RO", "SE", "SI", "SK"];
/** True for the code of an EU member state (any case). */
export const isEuCountry = (code: string | null | undefined): boolean => !!code && EU_COUNTRIES.includes(code.toUpperCase());

/** ISO 3166-1 alpha-2 country codes (officially assigned). */
export const COUNTRY_CODES: readonly string[] = (
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN " +
  "CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM " +
  "HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK " +
  "ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW " +
  "SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI " +
  "VN VU WF WS YE YT ZA ZM ZW"
).split(" ");

export const ModelDeploymentInfo = z.object({
  id: z.string(),
  provider: z.string(),
  model: z.string(),
  available: z.boolean(),
  vision: z.boolean().optional(),
  /** Connected in the console (a model connection id); otherwise from the server's configuration. */
  connected: z.boolean().optional(),
  /** Judged from its address (a strict allowlist, docs/configuration.md), unless the operator says otherwise. */
  location: DataLocation.optional(),
  /** An outside service the operator trusts with the data of `private` assistants (a setting, not the address). */
  trustedPrivate: z.boolean().optional(),
  /** Where it processes the data: the operator's setting, else the default for its address (1.0.45). */
  region: Region.optional(),
});
export type ModelDeploymentInfo = z.infer<typeof ModelDeploymentInfo>;

/**
 * Something about an alias the console shows. `private_alias_missing`: no model of `private` can
 * answer (none is defined, or only the quotes-only mode), so its assistants answer with quotes only.
 * `private_model_dropped`: an outside model not trusted for private data is listed for `private` and
 * not used (`deployment`). `model_order_ignored`: the saved order leaves no model that can answer now,
 * so the usual order is used. `private_outside_only`: only trusted outside models answer `private` now.
 * `private_outside_first`: the saved order puts a trusted outside model before those on this network.
 * `alias_missing`: assistants use an alias nobody defines, or none of whose models can be called, so
 * the `standard` models answer them. `model_unreachable`: a console connection whose address this
 * server refuses (`deployment`), so it never answers; `fix` says what helps.
 */
export const ModelAliasProblem = z.object({
  code: z.enum(["private_alias_missing", "private_model_dropped", "model_order_ignored", "private_outside_only", "alias_missing", "private_outside_first", "model_unreachable"]),
  deployment: z.string().optional(),
  /** `model_unreachable` only. `outbound`: an address OUTBOUND_ALLOW_PRIVATE_NETWORKS=true would allow; `address`: one never called (a cloud metadata service), to change. */
  fix: z.enum(["outbound", "address"]).optional(),
});
export type ModelAliasProblem = z.infer<typeof ModelAliasProblem>;

/** A search model (embeddings or reranker) as one alias uses it. */
export const SearchModelInfo = z.object({
  id: z.string(),
  model: z.string(),
  location: DataLocation,
  trustedPrivate: z.boolean().optional(),
  /** False when it would send the text further than the alias's models do: search goes without it (keywords only, or no reranking). */
  used: z.boolean(),
  /** Where it processes the text: the server's setting (`EMBEDDINGS_REGION`, `RERANK_REGION`, `region`), else the default for its address (1.0.45). */
  region: Region.optional(),
});
export type SearchModelInfo = z.infer<typeof SearchModelInfo>;

export const ModelAliasInfo = z.object({
  alias: z.string(),
  /** In the order they are tried. */
  deployments: z.array(ModelDeploymentInfo),
  /** The server's deployments this tenant left out of the alias (model order). */
  unused: z.array(ModelDeploymentInfo).optional(),
  /** True when this tenant saved an order for the alias. */
  ordered: z.boolean().optional(),
  /** Models listed for `private` that are not used: outside this network and not trusted for private data. */
  dropped: z.array(ModelDeploymentInfo).optional(),
  problems: z.array(ModelAliasProblem).optional(),
  /** The search models of this server and whether this alias uses them. */
  search: z.object({ embeddings: SearchModelInfo.nullable(), reranker: SearchModelInfo.nullable() }).optional(),
  /**
   * Stands for the model that answers the alias first (the quotes-only mode when no language model can): it
   * changes when another model comes first, or the same connection calls another provider, address or model.
   * Quality-test runs record it, and the readiness check asks for a new run when it differs. Compare it before
   * and after a change; it means nothing else. null when nothing answers. Absent before 1.0.43.
   */
  firstModelKey: z.string().nullable().optional(),
});
export type ModelAliasInfo = z.infer<typeof ModelAliasInfo>;

/**
 * Which model answers an alias first, for one tenant. `order`: deployment ids to try first, in
 * this order; the others follow in their usual order, and the quotes-only mode stays last.
 * `unused`: server deployments left out of the alias (models connected in the console choose
 * their aliases themselves). Unknown ids are ignored.
 */
export const ModelOrderInput = z.object({
  order: z.array(z.string().min(1).max(200)).max(100),
  unused: z.array(z.string().min(1).max(200)).max(100).default([]),
});
export type ModelOrderInput = z.infer<typeof ModelOrderInput>;

export const ModelOrder = z.object({
  alias: z.string(),
  order: z.array(z.string()),
  unused: z.array(z.string()),
  updatedAt: Timestamp,
});
export type ModelOrder = z.infer<typeof ModelOrder>;

// ---------------------------------------------------------------------------
// Model connections: AI models a tenant's admins connect in the console
// ---------------------------------------------------------------------------

export const ModelProvider = z.enum(["anthropic", "openai-compatible"]);
export type ModelProvider = z.infer<typeof ModelProvider>;
export const ModelAliasName = z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/, "lowercase letters, digits, - and _, starting with a letter (max 32)");

/** Whether a model connection is near the end date an admin gave it (see ModelConnection.availableUntil). */
export const ModelAvailability = z.enum(["ok", "expiring", "expired"]);
export type ModelAvailability = z.infer<typeof ModelAvailability>;

/**
 * How a model's answers are marked as AI-generated in a machine-readable way (AI Act art. 50(2)), as the
 * admin or operator states it; the server checks nothing about any provider. The one list of methods: a new
 * one is one entry here (the console words known ids and shows others as they are). `marks: false` = not marked.
 */
export const OUTPUT_MARKINGS = [
  /** The model maker marks the output itself (for example Claude on Anthropic's API or Bedrock). */
  { id: "upstream", marks: true },
  /** vLLM's own watermark (`--watermark-config`, gumbel sampling), with a key kept by whoever runs the server. */
  { id: "vllm-gumbel", marks: true },
  /** Known not to be marked. */
  { id: "none", marks: false },
] as const satisfies readonly { id: string; marks: boolean }[];
export const OutputMarking = z.enum(OUTPUT_MARKINGS.map((m) => m.id) as [OutputMarkingId, ...OutputMarkingId[]]);
export type OutputMarkingId = (typeof OUTPUT_MARKINGS)[number]["id"];
/** True when a stated method marks the answers; false for `none`, not stated (null) and ids this version does not know. */
export const marksOutput = (id: string | null | undefined): boolean => OUTPUT_MARKINGS.some((m) => m.id === id && m.marks);
export const OutputMarkingList = z.object({ items: z.array(z.object({ id: z.string(), marks: z.boolean() })) });

/** A calendar day, YYYY-MM-DD. */
export const CalendarDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "a date such as 2027-06-30")
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, "not a calendar date");

export const ModelConnection = z.object({
  id: Id,
  name: z.string(),
  /** `anthropic` (Claude) or `openai-compatible` (OpenAI, Ollama, vLLM, LM Studio, gateways…). */
  provider: ModelProvider,
  /** API base URL; null = the provider's default (Anthropic only). */
  baseUrl: z.string().nullable(),
  model: z.string(),
  /** An API key is stored (write-only, encrypted at rest). */
  hasApiKey: z.boolean(),
  /** Last four characters of the stored key, to tell keys apart. */
  apiKeyHint: z.string().nullable(),
  /** Saved under another SECRET_KEY, so it cannot be read: enter it again (the model is left out meanwhile). Left out before 1.0.43. */
  apiKeyUnreadable: z.boolean().optional(),
  /**
   * Saved before AWS Bedrock's address rules, which refuse it now (the reason a save gets): it answers no calls until its
   * address or key is changed (1.0.55). Absent when they allow it.
   */
  addressRefused: z.enum(["bedrock_address_required", "bedrock_address_path", "bedrock_address_https"]).optional(),
  /** The server could not load it, so it answers no calls until it is changed or connected again (1.0.59). Absent when it could. */
  loadFailed: z.boolean().optional(),
  /**
   * The stored key's version: the random IV of its encryption (nothing of the key), drawn anew whenever a key is saved;
   * null without one. Sent back as `expectedApiKeyVersion` with a change (1.0.55).
   */
  apiKeyVersion: z.string().nullable().optional(),
  /** Aliases this model serves, before the server's own models for them. */
  aliases: z.array(z.string()),
  vision: z.boolean(),
  contextTokens: z.number().int().nullable(),
  enabled: z.boolean(),
  /**
   * An outside service trusted with the data of `private` assistants: a contracted provider that
   * may receive them. Without it, a model outside this network cannot serve `private`. It holds for
   * the provider and origin it was given for: a change of either drops it, unless the change sets it again (1.0.55); and for
   * the key saved then: a change that sends another key (a new one, or `null` to remove it) drops it too, unless it sets it again; the
   * key stored sent again changes nothing (1.0.55).
   */
  trustedPrivate: z.boolean(),
  /**
   * Where it sends the data: by its address (docs/configuration.md); always `external` for Claude,
   * and for every connection while this server may not call private addresses.
   */
  location: DataLocation.optional(),
  /** Price per million input tokens, to estimate costs (any currency); null = not set. */
  inputPricePerMillion: z.number().nullable().optional(),
  /** Price per million output tokens, to estimate costs; null = not set. */
  outputPricePerMillion: z.number().nullable().optional(),
  /**
   * Last day the model or its key may be used (a model the provider retires, a key that expires); null = not set.
   * Absent before 1.0.43.
   */
  availableUntil: z.string().nullable().optional(),
  /**
   * `expiring`: `availableUntil` is within MODEL_EXPIRY_WARNING_DAYS; `expired`: it has passed; `ok` otherwise or
   * without a date. Only a warning: the model keeps being used. Absent before 1.0.43.
   */
  availability: ModelAvailability.optional(),
  /** Whole days from today (in the `tz` asked for, UTC by default) to `availableUntil`, negative once passed; null without a date. */
  daysLeft: z.number().int().nullable().optional(),
  /** How its answers are marked as AI-generated (an id of OUTPUT_MARKINGS); null = not stated. Absent before 1.0.43. */
  outputMarking: z.string().nullable().optional(),
  /** Where it processes the data: the admin's setting, else the default for its address (`regionAuto`). Absent before 1.0.45. */
  region: Region.optional(),
  /** True when `region` is the default for its address (no setting saved). Absent before 1.0.45. */
  regionAuto: z.boolean().optional(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type ModelConnection = z.infer<typeof ModelConnection>;

const PricePerMillion = z.number().min(0).max(1_000_000).nullable();

const ModelConnectionFields = {
  name: z.string().min(1).max(100),
  provider: ModelProvider,
  baseUrl: HttpUrl.nullable(),
  model: z.string().trim().min(1).max(200),
  /** Write-only. On update: omit to keep the stored key, null to remove it. */
  apiKey: z.string().min(1).max(4096).nullable(),
  aliases: z.array(ModelAliasName).min(1).max(10),
  vision: z.boolean(),
  /** Context window in tokens, for small (local) models: long files are cut to fit. */
  contextTokens: z.number().int().min(1024).max(10_000_000).nullable(),
  enabled: z.boolean(),
  /** Trusted with private data although outside this network (see ModelConnection). */
  trustedPrivate: z.boolean(),
  /** Optional; used only to estimate costs. */
  inputPricePerMillion: PricePerMillion,
  outputPricePerMillion: PricePerMillion,
  /** Optional last day of use (the model retires, the key expires): warnings start MODEL_EXPIRY_WARNING_DAYS before it. */
  availableUntil: CalendarDay.nullable(),
  /** How its answers are marked as AI-generated (an id of OUTPUT_MARKINGS); null = not stated. */
  outputMarking: OutputMarking.nullable(),
  /** Where it processes the data, when the default for its address is wrong; null = the default (1.0.45). A change of address or model sets it back to null, unless it sets another value too. */
  region: Region.nullable(),
};
export const ModelConnectionInput = z.object({
  name: ModelConnectionFields.name,
  provider: ModelConnectionFields.provider,
  baseUrl: ModelConnectionFields.baseUrl.default(null),
  model: ModelConnectionFields.model,
  apiKey: ModelConnectionFields.apiKey.default(null),
  aliases: ModelConnectionFields.aliases.default(["standard"]),
  vision: ModelConnectionFields.vision.default(false),
  contextTokens: ModelConnectionFields.contextTokens.default(null),
  enabled: ModelConnectionFields.enabled.default(true),
  trustedPrivate: ModelConnectionFields.trustedPrivate.default(false),
  inputPricePerMillion: ModelConnectionFields.inputPricePerMillion.default(null),
  outputPricePerMillion: ModelConnectionFields.outputPricePerMillion.default(null),
  availableUntil: ModelConnectionFields.availableUntil.default(null),
  outputMarking: ModelConnectionFields.outputMarking.default(null),
  region: ModelConnectionFields.region.default(null),
});
export type ModelConnectionInput = z.infer<typeof ModelConnectionInput>;
/**
 * The connection as it was read, sent back with a change (1.0.55), each checked under the lock the save takes; left
 * out, no check, as before. Otherwise 409 `conflict` and nothing is saved:
 * - `expectedProvider` and `expectedBaseUrl` (as read; null for the provider's own API): where its calls go. Another
 *   one gives `details: { reason: "destination_changed", provider, baseUrl }`, the current ones; so a new `apiKey`
 *   never lands on a server it was not given for. A change of `apiKey` that leaves them out is held to where the calls
 *   went when the request arrived (1.0.56).
 * - `expectedApiKeyVersion` (`apiKeyVersion` as read, null for none): its key. Another key, or none, gives
 *   `details: { reason: "key_changed" }`.
 * - `expectedTrustedPrivate` (`trustedPrivate` as read): with `trustedPrivate: true`, the approval it was read with.
 *   Another one gives `details: { reason: "approval_changed" }`; so an approval taken back meanwhile is not given again
 *   by someone who did not see that.
 * A change that gives the approval (`trustedPrivate: true` where the connection would not keep it otherwise) must send
 * `expectedApiKeyVersion` and `expectedTrustedPrivate`: without them, a 400 with `reason: "key_version_required"` or
 * `"approval_read_required"` at the missing field.
 */
const AsRead = {
  expectedProvider: ModelProvider.optional(),
  expectedBaseUrl: z.string().max(2048).nullable().optional(),
  expectedApiKeyVersion: z.string().max(64).nullable().optional(),
  expectedTrustedPrivate: z.boolean().optional(),
};
export const ModelConnectionPatch = z.object(ModelConnectionFields).partial().extend(AsRead);
export type ModelConnectionPatch = z.infer<typeof ModelConnectionPatch>;

/** Connection details to try before saving; `connectionId` reuses a saved connection's key when `apiKey` is left out. */
export const ModelConnectionProbe = z.object({
  provider: ModelProvider,
  baseUrl: HttpUrl.nullable().default(null),
  model: z.string().trim().min(1).max(200).optional(),
  apiKey: z.string().min(1).max(4096).nullable().optional(),
  connectionId: Id.optional(),
});
export type ModelConnectionProbe = z.infer<typeof ModelConnectionProbe>;

/** Where a connection with these details would send the data, by the server's own rule (for forms). */
export const ModelLocationQuery = z.object({
  provider: ModelProvider,
  /** Any text: an address that is not a valid http(s) URL is outside. */
  baseUrl: z.string().max(2048).optional(),
  /** The model's name, for addresses where it decides the region (an AWS Bedrock inference profile such as `eu.` or `global.`). */
  model: z.string().max(200).optional(),
});
export type ModelLocationQuery = z.infer<typeof ModelLocationQuery>;

/**
 * The viewer's time zone (an IANA name such as Europe/Rome), in which the days to a model's end date are counted,
 * as the overview counts its days. Absent, or a zone the server does not know: UTC.
 */
const ViewerTimeZone = z.string().max(64).optional();
export const ModelConnectionListQuery = z.object({ tz: ViewerTimeZone });
export const ModelLocation = z.object({
  location: DataLocation,
  /** The default region for these details (what `regionAuto` gives once saved). Absent before 1.0.45. */
  region: Region.optional(),
});
export type ModelLocation = z.infer<typeof ModelLocation>;
export const ModelConnectionTestResult = z.object({
  ok: z.boolean(),
  /** The start of the model's reply to a one-line test prompt. */
  reply: z.string(),
  /** A short message for people (never the model server's own answer, which goes to the server logs). */
  error: z.string().nullable(),
  /** Why it failed (1.0.42): a stable code for clients; null when it worked. */
  code: z.enum(["auth_failed", "no_credit", "model_not_found", "rate_limited", "unreachable", "timeout", "bad_response", "upstream_error", "secret_unreadable", "too_large"]).nullable().optional(),
  /** The model server's HTTP status, when it answered with an error. */
  status: z.number().int().nullable().optional(),
  durationMs: z.number().int(),
});
export const ModelList = z.object({ models: z.array(z.string()) });

export const AdminConversation = z.object({
  id: Id,
  assistantId: Id,
  widgetId: Id,
  subjectId: z.string(),
  subjectKind: z.enum(["anonymous", "user"]),
  title: z.string().nullable(),
  messageCount: z.number().int(),
  handoffRequestedAt: Timestamp.nullable().optional(),
  handoffReason: z.string().nullable().optional(),
  handoffResolvedAt: Timestamp.nullable().optional(),
  /**
   * Who closed the request (1.0.55): the name in the console of the person on the team, or the name of the key, that
   * closed it. Null when nobody did (nobody joined in time, the person cancelled, an idle channel), while it is open
   * again, and for requests closed before 1.0.55.
   */
  handoffResolvedBy: z.string().nullable().optional(),
  /** When a person last handed the conversation back to the assistant without closing it (1.0.42); a new request or a take-over clears it. */
  handoffReleasedAt: Timestamp.nullable().optional(),
  /** Since when the request has been waiting for a person (1.0.42): the last hand-back after it, else the request; null when not waiting. */
  waitingSince: Timestamp.nullable().optional(),
  /** The open request was recorded outside the operator hours (1.0.47): nobody could answer it then. Absent otherwise. */
  handoffOutsideHours: z.boolean().optional(),
  /**
   * What the visitor left with the leave-a-contact form (1.0.49) for the latest request; absent: none, or (1.0.54) the
   * caller may not reply to visitors (as the channel's name and address).
   */
  handoffContact: HandoffContactLeft.optional(),
  /** How the latest request ended, as the visitor's Conversation says it (1.0.47: also `expired` and `cancelled`); null while waiting, handled or none. */
  handoffEnded: z.enum(["resolved", "released", "expired", "cancelled"]).nullable().optional(),
  /** When the server ends the wait if nobody joins (1.0.47); null: not waiting, or no limit (outside hours, or asked before the upgrade). */
  handoffExpiresAt: Timestamp.nullable().optional(),
  /**
   * How long the visitor waited for the latest request that ended (1.0.47): until a person joined, or it ended at the
   * limit, was cancelled, closed or handed back; the webhooks' `waitedSeconds`. null while waiting, without a request,
   * and for a wait that ended before 1.0.47.
   */
  handoffWaitedSeconds: z.number().int().nullable().optional(),
  /**
   * When the visitor's latest wait for a person started (1.0.47), as the visitor's Conversation says it: the request,
   * or asking again after a hand-back, while `waitingSince` keeps the hand-back time for the queue. The wait's limit
   * counts from it. Kept after the wait ends (the visitor waits while `waitingSince` is set and `handoffEnded` is null);
   * null when nobody asked for a person.
   */
  handoffAskedAt: Timestamp.nullable().optional(),
  /**
   * When the team was last told of the request (1.0.56): it came, the visitor asked again after ten minutes or left a
   * contact, or it was moved to a group; null when nobody asked for a person.
   */
  handoffNotifiedAt: Timestamp.nullable().optional(),
  mode: z.enum(["assistant", "human"]).optional(),
  /**
   * The person handling the conversation in `human` mode: `name` is the one visitors see, `fullName` the one of their
   * account, only where a colleague goes by the same `name`.
   */
  assignee: z.object({ id: Id.nullable(), name: z.string(), fullName: z.string().optional() }).nullable().optional(),
  /**
   * How the request is handled, as read now (1.0.55): an opaque token that every take-over (forced, by a key, or by the
   * same person again), hand-back, close and new request changes. Send it back as the release's `ifAssignment`.
   */
  assignment: z.string().optional(),
  /** When the visitor acknowledged the widget's privacy notice here (1.0.43); null = not asked or not given. */
  privacyAcknowledgedAt: Timestamp.nullable().optional(),
  /** The channel the conversation came from (1.0.52); null for a website widget. Its details: GET /v1/admin/conversations/{id}/channel. */
  channel: ChannelMark.nullable().optional(),
  /** The request's group (1.0.55); null: the general queue. */
  team: z.object({ id: Id, name: z.string() }).nullable().optional(),
  /**
   * 1.0.55, only in the list of waiting requests (`handoff=waiting`) read by a console user: whether the server's alert
   * about this request goes to the caller (the push alerts' rule: the group's members who may answer it, else everyone
   * who may). The console's own sound and notification follow it; the count of waiting requests does not.
   */
  alertMe: z.boolean().optional(),
  /**
   * 1.0.55: true when the request has a group history (GET …/teams): proposed, chosen or moved, kept also after its group,
   * or every group, was deleted. Absent: none.
   */
  hasTeamHistory: z.boolean().optional(),
  /**
   * The request's number in the organization, for colleagues to say which one they mean: from 1, given the first
   * time a person is asked for or joins, the same for the conversation's life, never given twice. null: no request yet.
   * Visitors are not told it.
   */
  requestNumber: z.number().int().positive().nullable().optional(),
  /**
   * While a person handles it: since when the visitor has waited for an answer, from the request until the team answers
   * it, then from their oldest message nobody has answered. A move, a pass or a return to the queue does not start it
   * again; moved or returned while nothing waited, it waits from then. The greeting a take-over sends by itself is no
   * answer; what was asked before the request was last closed no longer waits, nor what the assistant answered after a
   * hand-back or a wait that ran out (whoever joins then starts afresh). null: nothing waits. Null in other states.
   */
  unansweredSince: Timestamp.nullable().optional(),
  /**
   * The person handling it got it from a colleague: when, from whom (null: a key without a name), and whether
   * they have opened it or answered since. Absent: they took it themselves.
   */
  passed: z.object({ at: Timestamp, by: z.string().nullable(), opened: z.boolean() }).optional(),
  /** A note names the caller, and their console has not shown it to them yet (console users). Absent: none. */
  mentioned: z.literal(true).optional(),
  /**
   * The caller handles it and the visitor wrote something their console has not shown them yet (console users;
   * POST /v1/admin/me/reads). It says what the caller has not seen, `unansweredSince` that the visitor waits. Absent:
   * nothing, or a colleague's request.
   */
  unread: z.literal(true).optional(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type AdminConversation = z.infer<typeof AdminConversation>;

/** A colleague who may answer a request, for passing it to them or naming them in a note. */
export const Colleague = z.object({
  id: Id,
  /** Their name in the console (with the e-mail address where two have the same), else their e-mail address. */
  name: z.string(),
  /** `available`: their console is open and they are not away; `away`: they said so; `offline`: no console open. */
  state: z.enum(["available", "away", "offline"]),
  /** How many requests they are handling now. */
  handling: z.number().int(),
});
export type Colleague = z.infer<typeof Colleague>;

/** The longest note among colleagues. */
export const NOTE_MAX = 2000;
/** People one note names at most. */
export const NOTE_MENTIONS_MAX = 20;
/**
 * A note colleagues read beside a conversation: never sent to the visitor, to a model, to a webhook or into an
 * export. Deleted with the conversation.
 */
export const ConversationNote = z.object({
  id: Id,
  author: z.object({ id: Id, name: z.string() }),
  content: z.string(),
  /** The colleagues it names who are still in the team. */
  mentions: z.array(z.object({ id: Id, name: z.string() })),
  /** Whether the caller may delete it: their own, or any of them for who changes the settings. */
  deletable: z.boolean(),
  createdAt: Timestamp,
});
export type ConversationNote = z.infer<typeof ConversationNote>;
export const ConversationNoteInput = z.object({
  content: z.string().trim().min(1).max(NOTE_MAX).refine(isStorableText, because(STORABLE_TEXT_HINT, "text_unstorable")),
  /** The colleagues it names (their ids; GET …/colleagues lists them), told of it by an alert that never holds the text. */
  mentionIds: z.array(Id).max(NOTE_MENTIONS_MAX).transform((list) => [...new Set(list)]).default([]),
});
export type ConversationNoteInput = z.infer<typeof ConversationNoteInput>;

/** Inbox filter: `waiting` = handoff requested, nobody has joined; `active` = a person is handling it; `resolved`. */
export const HandoffState = z.enum(["waiting", "active", "resolved", "any"]);
/** Conversation list order (1.0.42): `recent` = most recently active first; `waiting_oldest` = longest waiting first (with `handoff=waiting` only). */
export const ConversationSort = z.enum(["recent", "waiting_oldest"]);
/** With `handoff=waiting` (1.0.51): `only` the requests waiting longer than the organization's `inboxStaleHours`, or `exclude` them. */
export const StaleFilter = z.enum(["only", "exclude"]);

/** How many handoff requests each inbox view holds (1.0.51), with the same site, assistant and search filters as the list. */
export const InboxCounts = z.object({
  /** Waiting for a person, the unanswered ones included. */
  waiting: z.number().int(),
  /** Waiting longer than `staleHours`. */
  unanswered: z.number().int(),
  /** A person is handling them. */
  active: z.number().int(),
  /** Handled by the caller. */
  mine: z.number().int(),
  /** Closed in the last 30 days. */
  resolved: z.number().int(),
  /** Waiting requests per site (widget id), for the sites with any. */
  waitingBySite: z.record(z.string(), z.number().int()),
  /** The organization's `inboxStaleHours`. */
  staleHours: z.number().int(),
});
export type InboxCounts = z.infer<typeof InboxCounts>;
export const AssignRequest = z.object({
  /**
   * Name shown to the visitor. Default: a console user's name for visitors (`Me.visitorName`: the one set in My account,
   * else their first name, 1.0.51), else the assistant's `handoff.agentName`, else a localized "Operator". An API
   * key's label is never shown.
   */
  displayName: VisibleLine().min(1).max(80).optional(),
  /** Take over from another person. */
  force: z.boolean().default(false),
});
/** A reply the AI drafted for a person on the team to edit and send (nothing is sent or stored). */
export const AgentDraft = z.object({
  draft: z.string(),
  /** The documents the draft was written from. */
  sources: z.array(z.object({ title: z.string(), url: z.string().nullable() })),
  /** Parts in square brackets the person still has to fill in or remove: "[check: …]" notes, masked data such as "[email]". */
  toFill: z.array(z.string()),
  /**
   * Sentences left out because they spoke as the AI assistant or about the search (1.0.51), for the person to check
   * nothing needed went with them; absent when none.
   */
  removed: z.number().int().positive().optional(),
});
export type AgentDraft = z.infer<typeof AgentDraft>;
export const DraftQuery = z.object({
  /** `true`: draft even though the team wrote last (a follow-up); otherwise that is a 409 `no_new_visitor_message`. */
  followUp: z.enum(["true", "false"]).optional(),
});

export const AgentReplyRequest = z.object({
  content: z.string().trim().min(1).max(8000).refine(isStorableText, because(STORABLE_TEXT_HINT, "text_unstorable")),
  /** As in AssignRequest; in a conversation an API key took over, the name it took over with. */
  displayName: VisibleLine().min(1).max(80).optional(),
});
/**
 * A reply by e-mail to the address a visitor left with the leave-a-contact form (1.0.55): the text, as in a reply. It is
 * sent in the organization's name and also kept in the conversation.
 */
export const MailReplyRequest = z.object({
  content: z.string().trim().min(1).max(8000).refine(isStorableText, because(STORABLE_TEXT_HINT, "text_unstorable")),
  /** The address the caller showed (`MailReplyState.to`): when the person left another one meanwhile, nothing is sent (409 `contact_changed`). */
  to: z.string().trim().min(1).max(320),
  /** One key per reply being written (the console's dialog): a repeat with the same key returns the first e-mail's message instead of sending again. */
  key: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).optional(),
});
/** Whether a reply by e-mail can be sent in a conversation, and if not, why (the 409 reasons of the reply). */
export const MailReplyState = z.object({
  available: z.boolean(),
  /**
   * `mail_reply_off`: the organization does not reply by e-mail (settings, `mailReply`); `mail_not_configured`: this server
   * sends no e-mail; `no_contact_email`: the person left no e-mail address.
   */
  reason: z.enum(["mail_reply_off", "mail_not_configured", "no_contact_email"]).nullable(),
  /** The sender's name the e-mail carries: the organization's. */
  from: z.string(),
  /** The address it goes to, for those who reply to visitors (null for others, and when none was left). Left by the person, not verified. */
  to: z.string().nullable(),
  /**
   * Where the person's answer goes: the office's public address (the group's contact e-mail, else the assistant's handoff
   * e-mail). null: none is set, and the e-mail says that answers to it are not read.
   */
  replyTo: z.string().nullable(),
});
export type MailReplyState = z.infer<typeof MailReplyState>;
export const ReleaseRequest = z.object({
  /** Mark the handoff as resolved (default) or put it back in the waiting queue. */
  resolve: z.boolean().default(true),
  /**
   * Only if it is still handled as the caller saw it (1.0.55): the conversation's `assignment` as read. Otherwise nothing
   * changes and the answer is 409: `already_handled`, with who handles it now, when someone else does; `request_changed`
   * when it was handed back, closed or asked for again meanwhile. A close does not close a request a colleague took
   * meanwhile, a key's included. Left out: no check with an admin key (as before 1.0.55); 409 `refresh` from a console session.
   */
  ifAssignment: z.string().max(64).optional(),
});

/** A browser's push subscription, as PushSubscription.toJSON() gives it (1.0.55). */
export const PushSubscriptionInput = z.object({
  endpoint: z.string().url().max(2048),
  keys: z.object({
    /** The browser's P-256 public key, base64url (65 bytes). */
    p256dh: z.string().regex(/^[A-Za-z0-9_-]{86,88}={0,2}$/),
    /** The browser's auth secret, base64url (16 bytes). */
    auth: z.string().regex(/^[A-Za-z0-9_-]{22,24}={0,2}$/),
  }),
  expirationTime: z.number().nullable().optional(),
});
export type PushSubscriptionInput = z.infer<typeof PushSubscriptionInput>;

/** Alerts on this device for the signed-in person (1.0.55). */
export const MyAlerts = z.object({
  /** Whether the server sends alerts while the console is closed (Web Push); false: only while a console tab is open. */
  push: z.boolean(),
  /** The server's public key, for PushManager.subscribe; null without push. */
  publicKey: z.string().nullable(),
  /** Whether this sign-in has a device registered (this browser, as far as the server knows). */
  device: z.boolean(),
  /** When the push service last accepted an alert for that device; null: none yet, or none registered. */
  lastSentAt: Timestamp.nullable(),
  /** Alerts in a row its push service did not accept (unreachable from the server, or refused); 0 after one it accepts. */
  failures: z.number().int(),
  /** Whether this person may answer requests (alerts are only for them). */
  answers: z.boolean(),
});
export type MyAlerts = z.infer<typeof MyAlerts>;

export const MyAlertsDevice = z.object({
  subscription: PushSubscriptionInput,
  /** The language of the alerts' words (the console's language); others fall back to English. */
  language: z.string().min(2).max(10).optional(),
});

/** The signed-in person's e-mail reminder for requests they have not opened (1.0.55). */
export const MyReminders = z.object({
  /** Whether this server sends reminders (mail set up, OPERATOR_REMINDER_MINUTES not 0). */
  available: z.boolean(),
  /**
   * Why not, when not: `mail_off`, the server sends no e-mail (SMTP_URL unset; the console shows the switch off and
   * disabled, and says so); `reminders_off`, an administrator turned reminders off (OPERATOR_REMINDER_MINUTES=0; the
   * console does not show them). null when available.
   */
  reason: z.enum(["mail_off", "reminders_off"]).nullable(),
  /** Whether this person turned the reminder on (off unless they did). */
  on: z.boolean(),
  /** After how many minutes of waiting a request they have not opened is e-mailed to them. */
  minutes: z.number().int(),
  /** Whether this person may answer requests (reminders are only for them). */
  answers: z.boolean(),
});
export type MyReminders = z.infer<typeof MyReminders>;

export const MyRemindersInput = z.object({
  on: z.boolean(),
  /** The language of the e-mails (the console's language); others fall back to English. */
  language: z.string().min(2).max(10).optional(),
});

/** What the console showed the signed-in person of a conversation, up to the time of the newest thing in it (1.0.55). */
export const ReadMark = z.object({
  conversationId: z.string().min(1).max(100),
  at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/i, "a moment with its offset, RFC 3339").refine((v) => !Number.isNaN(Date.parse(v)), "a moment with its offset, RFC 3339"),
});

export const UsageSummary = z.object({
  /** Midnight UTC: the period is whole UTC days, today the last (1.0.45). */
  from: Timestamp,
  to: Timestamp,
  /** Answers and tokens from the usage ledger: answers whose conversation was deleted since still count. */
  runs: z.number().int(),
  /** Failures, feedback and first-token times: of the answers still stored. */
  failedRuns: z.number().int(),
  inputTokens: z.number().int(),
  outputTokens: z.number().int(),
  feedbackUp: z.number().int(),
  feedbackDown: z.number().int(),
  p50FirstTokenMs: z.number().nullable(),
  p95FirstTokenMs: z.number().nullable(),
});
export type UsageSummary = z.infer<typeof UsageSummary>;

/** The time each row of a usage export covers, in the export's time zone. */
export const UsageBucket = z.enum(["hour", "day", "month"]);
export type UsageBucket = z.infer<typeof UsageBucket>;
/** What the rows of a usage export are split by: the whole organisation, or each assistant, widget or model connection. */
export const UsageGroup = z.enum(["organisation", "assistant", "widget", "connection"]);
export type UsageGroup = z.infer<typeof UsageGroup>;
/** The longest range one usage export covers, in days of its time zone, by bucket. */
export const USAGE_EXPORT_MAX_DAYS: Readonly<Record<UsageBucket, number>> = { hour: 31, day: 366, month: 366 };

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/i;
/** A calendar day (its start in the export's time zone) or a moment with its offset, RFC 3339. */
const UsageTime = z
  .string()
  .max(40)
  .refine(
    (v) => (DAY_PATTERN.test(v) ? CalendarDay.safeParse(v).success : INSTANT_PATTERN.test(v) && !Number.isNaN(Date.parse(v))),
    because("a day such as 2026-11-01, or a moment with its offset such as 2026-11-01T00:00:00+01:00", "time"),
  );
/** True for a calendar day (YYYY-MM-DD), which a usage export reads in its time zone. */
export const isCalendarDay = (v: string): boolean => DAY_PATTERN.test(v);

export const UsageExportQuery = z.object({
  /** Start, included: a day (its midnight in `tz`) or a moment with its offset. */
  from: UsageTime,
  /** End, left out: a day (its midnight in `tz`, so `to=2026-12-01` ends with 30 November) or a moment. Default: now. */
  to: UsageTime.optional(),
  bucket: UsageBucket.default("day"),
  by: UsageGroup.default("organisation"),
  /** IANA time zone of the buckets and of `from` and `to` given as days, as for the overview; default UTC. */
  tz: z.string().max(64).refine(isTimeZone, because(TIME_ZONE_HINT, "time_zone")).default("UTC"),
  format: z.enum(["json", "csv"]).default("json"),
  /** CSV only: `semicolon` also writes decimals with a comma, as spreadsheets in Italian and many other languages expect. */
  separator: z.enum(["comma", "semicolon"]).default("comma"),
});
export type UsageExportQuery = z.infer<typeof UsageExportQuery>;

export const UsageExportRow = z.object({
  /** The bucket's start as a local label: `2026-10-25 02:00` (hour), `2026-10-25` (day), `2026-10` (month). */
  bucket: z.string(),
  /** Start and end of the bucket with the time zone's offset (an hour repeated when clocks go back has two rows). */
  bucketStart: Timestamp,
  bucketEnd: Timestamp,
  /** The tenant, assistant, widget or deployment id; null for runs no model answered (`by=connection`). */
  groupId: z.string().nullable(),
  groupName: z.string().nullable(),
  /** Conversations started in the bucket, those handed to a person, and those resolved by the assistant (as on the overview); null with `by=connection`. */
  conversations: z.number().int().nullable(),
  handoffs: z.number().int().nullable(),
  resolved: z.number().int().nullable(),
  /** Questions (runs) started in the bucket, and those that failed: stopped runs (a cancel, a paused widget) are not failures. */
  runs: z.number().int(),
  failedRuns: z.number().int(),
  inputTokens: z.number().int(),
  outputTokens: z.number().int(),
  /** At the prices of the connected models (any currency); null when no connected model has a price. */
  estimatedCost: z.number().nullable(),
  /** Some tokens of the row ran on an outside model without a price, so the cost is too low. */
  costPartial: z.boolean(),
});
export type UsageExportRow = z.infer<typeof UsageExportRow>;

export const UsageExport = z.object({
  from: Timestamp,
  to: Timestamp,
  timeZone: z.string(),
  bucket: UsageBucket,
  by: UsageGroup,
  /** True when a connected model has a price, so `estimatedCost` is filled. */
  costEstimated: z.boolean(),
  /** Buckets and groups without activity are left out; oldest bucket first. */
  items: z.array(UsageExportRow),
});
export type UsageExport = z.infer<typeof UsageExport>;

// ---------------------------------------------------------------------------
// Actions: HTTP endpoints the assistant can call as tools
// ---------------------------------------------------------------------------

export const ActionMethod = z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]);

export const Action = z.object({
  id: Id,
  /** Tool name the model sees, e.g. `get_order_status`. */
  name: ToolName,
  /** Human-readable label shown in the widget while it runs. */
  title: z.string(),
  /** When to use it, for the model. Be specific. */
  description: z.string(),
  /** JSON Schema (type object) of the arguments. */
  parameters: z.record(z.string(), z.unknown()),
  method: ActionMethod,
  /** `{name}` placeholders are filled from arguments (URL-encoded); other arguments go to the query (GET/DELETE) or JSON body. */
  url: z.string(),
  /** Header names configured (values are write-only and stored encrypted). */
  headerNames: z.array(z.string()),
  /** Saved under another SECRET_KEY, so they cannot be read: enter them again. Left out before 1.0.43. */
  headersUnreadable: z.boolean().optional(),
  /** Ask the visitor to approve each call (use for anything that changes data). */
  confirm: z.boolean(),
  /** Only offer this action to signed-in users, and forward their identity in `GA-User-*` headers. */
  requireUser: z.boolean(),
  timeoutMs: z.number().int(),
  enabled: z.boolean(),
  /** See Revision (1.0.52). */
  revision: Revision.default(0),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type Action = z.infer<typeof Action>;

const ActionFields = {
  name: ToolName,
  title: z.string().min(1).max(100),
  description: z.string().min(1).max(2000),
  parameters: ToolParameters,
  method: ActionMethod,
  url: HttpUrl,
  /** Extra request headers, e.g. `{ "Authorization": "Bearer ..." }`. Replaces all headers when present. */
  headers: z.record(z.string().regex(/^[A-Za-z0-9-]{1,64}$/), z.string().max(4096)).refine((h) => Object.keys(h).length <= 20, "at most 20 headers"),
  confirm: z.boolean(),
  requireUser: z.boolean(),
  timeoutMs: z.number().int().min(1000).max(30_000),
  enabled: z.boolean(),
};
export const ActionInput = z.object({
  name: ActionFields.name,
  title: ActionFields.title,
  description: ActionFields.description,
  parameters: ActionFields.parameters.default({ type: "object", properties: {} }),
  method: ActionFields.method.default("POST"),
  url: ActionFields.url,
  headers: ActionFields.headers.default({}),
  /**
   * Ask the visitor before each call. Left out, it follows the method (1.0.57): an action that writes (POST, PUT, PATCH,
   * DELETE) asks, a GET does not. An administrator may still turn it off, such as for a POST that only reads.
   */
  confirm: ActionFields.confirm.optional(),
  requireUser: ActionFields.requireUser.default(false),
  timeoutMs: ActionFields.timeoutMs.default(10_000),
  enabled: ActionFields.enabled.default(true),
});
export type ActionInput = z.infer<typeof ActionInput>;
export const ActionPatch = z.object(ActionFields).partial().extend(EditRevision);

export const ActionTestRequest = z.object({ arguments: z.record(z.string(), z.unknown()).default({}) });
export const ActionTestResult = z.object({
  status: z.number().int(),
  isError: z.boolean(),
  output: z.string(),
  durationMs: z.number().int(),
  /**
   * Why it was not called: `secret_unreadable` (1.0.43), its saved headers cannot be read; `placeholder_in_host`
   * (1.0.45), its address takes its scheme, host or port from the arguments (saved before that was refused);
   * `secret_origin_changed` (1.0.45), the arguments would take its saved headers to another site; `invalid_arguments`
   * (1.0.55), the arguments do not match its parameters, as an assistant's run checks them.
   */
  code: z.enum(["secret_unreadable", "placeholder_in_host", "secret_origin_changed", "invalid_arguments"]).optional(),
  /**
   * With `invalid_arguments` (1.0.55): each argument at fault, as a 400's `details` name fields (`path`, `message`, the
   * zod issue `code` and its limits), and for names the parameters do not have (`unrecognized_keys`) those names, `keys`.
   */
  details: z.array(z.looseObject({ path: z.string(), message: z.string(), code: z.string(), keys: z.array(z.string()).optional() })).optional(),
});

// ---------------------------------------------------------------------------
// MCP servers: remote Model Context Protocol servers whose tools assistants can use
// ---------------------------------------------------------------------------

/**
 * The hints of an MCP tool's `annotations` that are kept (1.0.45); other keys are dropped. They come from the
 * server and are not trusted: shown to people, never acted on.
 */
export const McpToolAnnotations = z.object({
  title: z.string().optional(),
  readOnlyHint: z.boolean().optional(),
  destructiveHint: z.boolean().optional(),
  idempotentHint: z.boolean().optional(),
  openWorldHint: z.boolean().optional(),
});
export type McpToolAnnotations = z.infer<typeof McpToolAnnotations>;

/** Whether a person approved a tool as the server lists it now (1.0.45). */
export const McpToolApprovalState = z.enum(["approved", "new", "changed"]);

/** A tool advertised by a remote MCP server (cached at the last refresh). */
export const McpRemoteTool = z.object({
  name: z.string(),
  title: z.string().nullable(),
  description: z.string(),
  inputSchema: z.record(z.string(), z.unknown()),
  /** The server marks it read-only (`readOnlyHint`). Not trusted (1.0.45): the tool still asks the visitor unless a person approved it to run without asking. */
  readOnly: z.boolean(),
  /** The server's hints (1.0.45). Left out in a list cached before 1.0.45. */
  annotations: McpToolAnnotations.optional(),
  /**
   * `sha256:<hex>` of the tool's definition: name, title, description, input schema and annotations (1.0.45;
   * the format is in docs/mcp.md, "Tool digests"). Send it to approve the tool as shown.
   */
  digest: z.string().optional(),
  /**
   * In answers (1.0.45): `approved` as a person approved it; `new` never approved, and `changed` since its approval:
   * both are off (the model does not see them) until a person approves them as listed now.
   */
  approval: McpToolApprovalState.optional(),
  /**
   * In answers, only for a tool in use (approved as listed now, allowed, the server enabled): whether each call asks
   * the visitor first, that is both the server's `confirm` and the approval's (1.0.45).
   */
  confirm: z.boolean().optional(),
  /**
   * What the refresh noticed in the server's listing (1.0.45), left out when nothing: `hidden_characters`, invisible
   * characters (Unicode category Cf, and since 1.0.46 the other default-ignorable code points such as variation
   * selectors) were removed from its texts, or (1.0.46) line and paragraph separators made line feeds; `duplicate_name`,
   * the server listed other tools with this name and only the first is kept; `schema_unchecked`, its input schema uses
   * JSON Schema features this server cannot check, so arguments reach the server unchecked, or could not be read in time.
   */
  warnings: z.array(z.enum(["hidden_characters", "duplicate_name", "schema_unchecked"])).optional(),
});
export type McpRemoteTool = z.infer<typeof McpRemoteTool>;

/** A tool as a person approved it: what the model sees (1.0.45). */
export const McpApprovedTool = z.object({
  name: z.string(),
  title: z.string().nullable(),
  description: z.string(),
  inputSchema: z.record(z.string(), z.unknown()),
  annotations: McpToolAnnotations,
  /**
   * The digest approved. null for a tool recorded at the upgrade to 1.0.45, or approved from a list cached before it:
   * that one is compared by title, description, input schema and read-only hint.
   */
  digest: z.string().nullable(),
  /** Ask the visitor before each call (when the server asks at all, `confirm`). Off only where a person chose so, such as a tool that only reads. */
  confirm: z.boolean(),
  approvedAt: Timestamp,
  /** Who approved it; null when recorded at the upgrade to 1.0.45. */
  approvedBy: z.string().nullable(),
});
export type McpApprovedTool = z.infer<typeof McpApprovedTool>;

/** One tool of a server, as listed now and as approved (1.0.45). */
export const McpToolStatus = z.object({
  name: z.string(),
  /** `removed`: approved, but the server no longer lists it (the model does not see it). */
  state: z.enum(["approved", "new", "changed", "removed"]),
  /** As the server listed it at the last refresh; null when it no longer lists it. */
  current: McpRemoteTool.nullable(),
  /** As approved; null until a person approves it. */
  approved: McpApprovedTool.nullable(),
  /** What differs between the two (for `changed`). */
  changes: z.array(z.enum(["title", "description", "inputSchema", "annotations"])),
  /** In the server's `allowedTools`, or the server has no such list. */
  allowed: z.boolean(),
  /** The model can use it now: approved as listed now (not changed), allowed, and the server enabled. */
  inUse: z.boolean(),
});
export type McpToolStatus = z.infer<typeof McpToolStatus>;

export const McpToolReview = z.object({
  /** The caller may approve: a person signed in to the console with `config:write` (Owner, Admin). */
  canApprove: z.boolean(),
  /** Why not: `person_only` for an API key, `permission` for the role. null when the caller may. */
  approveBlocked: z.enum(["person_only", "permission"]).nullable(),
  /** The most tools one approval may name: approve more in several requests. */
  maxPerApproval: z.number().int(),
  tools: z.array(McpToolStatus),
});
export type McpToolReview = z.infer<typeof McpToolReview>;

/** The most tools one approval may name. */
export const MCP_APPROVE_MAX = 200;

export const McpToolApprovalInput = z.object({
  tools: z
    .array(
      z.object({
        /** Exact tool name: an approval never covers another tool, one added later included. */
        name: z.string().min(1).max(128),
        /** The tool's `digest` as shown: when it changed since, nothing is approved (409, `reason: changed`). */
        digest: z.string().min(1).max(100),
        /** Ask the visitor before each call. Default on; off only for a tool a person judged safe to run unasked, such as one that only reads. */
        confirm: z.boolean().default(true),
      }),
    )
    .min(1)
    .max(MCP_APPROVE_MAX)
    .refine((t) => new Set(t.map((x) => x.name)).size === t.length, because("each tool once", "tools_repeated")),
});
export type McpToolApprovalInput = z.infer<typeof McpToolApprovalInput>;

/** Why an MCP server does not connect: `secret_unreadable`, its stored headers cannot be read; the others as for any call out. */
export const McpServerErrorCode = z.enum(["unreachable", "timeout", "http_error", "tls", "blocked_address", "bad_response", "secret_unreadable"]);
export type McpServerErrorCode = z.infer<typeof McpServerErrorCode>;

export const McpServer = z.object({
  id: Id,
  /** Short slug; the model sees tools as `<name>__<tool>`. */
  name: z.string(),
  title: z.string(),
  /** Streamable HTTP endpoint. */
  url: z.string(),
  /** Header names configured (values are write-only and stored encrypted). */
  headerNames: z.array(z.string()),
  /** Saved under another SECRET_KEY, so they cannot be read: enter them again. Left out before 1.0.43. */
  headersUnreadable: z.boolean().optional(),
  /** Ask the visitor before calls. Since 1.0.45 each approved tool has its own setting too (`McpApprovedTool.confirm`), and a call asks when both do. */
  confirm: z.boolean(),
  /** Only offer these tools to signed-in users. */
  requireUser: z.boolean(),
  /** Tool names to expose; null = all. Since 1.0.45 a tool is exposed only once a person approves it, too. */
  allowedTools: z.array(z.string()).nullable(),
  enabled: z.boolean(),
  tools: z.array(McpRemoteTool),
  /** Tools listed now and allowed that wait for a person's approval, new or changed (1.0.45). */
  pendingTools: z.number().int().optional(),
  protocolVersion: z.string().nullable(),
  serverName: z.string().nullable(),
  lastError: z.string().nullable(),
  /** Why the last connection failed (1.0.42), with `lastError`; null when it worked. */
  lastErrorCode: McpServerErrorCode.nullable().optional(),
  refreshedAt: Timestamp.nullable(),
  /** See Revision (1.0.52). Refreshing the tool list and approving tools do not change it. */
  revision: Revision.default(0),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type McpServer = z.infer<typeof McpServer>;

const McpServerFields = {
  name: z.string().regex(/^[a-z][a-z0-9_]{0,23}$/, "lowercase letters, digits and _, starting with a letter (max 24)"),
  title: z.string().min(1).max(100),
  url: HttpUrl,
  headers: z.record(z.string().regex(/^[A-Za-z0-9-]{1,64}$/), z.string().max(4096)).refine((h) => Object.keys(h).length <= 20, "at most 20 headers"),
  confirm: z.boolean(),
  requireUser: z.boolean(),
  allowedTools: z.array(z.string().min(1).max(128)).max(200).nullable(),
  enabled: z.boolean(),
};
export const McpServerInput = z.object({
  name: McpServerFields.name,
  title: McpServerFields.title,
  url: McpServerFields.url,
  headers: McpServerFields.headers.default({}),
  confirm: McpServerFields.confirm.default(true),
  requireUser: McpServerFields.requireUser.default(false),
  allowedTools: McpServerFields.allowedTools.default(null),
  enabled: McpServerFields.enabled.default(true),
});
export type McpServerInput = z.infer<typeof McpServerInput>;
export const McpServerPatch = z.object(McpServerFields).partial().extend(EditRevision);

// ---------------------------------------------------------------------------
// Webhooks (Standard Webhooks signatures: webhook-id / webhook-timestamp / webhook-signature)
// ---------------------------------------------------------------------------

export const WebhookEventType = z.enum([
  "conversation.created",
  "message.completed",
  "feedback.submitted",
  "handoff.requested",
  /** A request for a person waited `waitMinutes` without anyone joining: the server ended it (1.0.47). */
  "handoff.expired",
  /** The visitor cancelled a waiting request for a person (1.0.47). */
  "handoff.cancelled",
  "source.synced",
  /** Every audit log entry, for streaming to a SIEM. */
  "audit.recorded",
  /** The visitor wrote while a person handles the conversation (bridge to your helpdesk). */
  "message.received",
  /** A guardrail refused a question or replaced an answer. */
  "guardrail.triggered",
  /** The weekly insights digest (topics, resolution, suggested docs) is ready. */
  "insights.digest",
  /** A visitor's, user's or channel person's data was erased, by an admin or by the person (1.0.55): delete your copies. */
  "subject.erased",
]);
export type WebhookEventType = z.infer<typeof WebhookEventType>;

export const Webhook = z.object({
  id: Id,
  url: z.string(),
  description: z.string(),
  events: z.array(WebhookEventType),
  enabled: z.boolean(),
  /** Saved under another SECRET_KEY, so it cannot be read: rotate it. Left out before 1.0.43. */
  secretUnreadable: z.boolean().optional(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type Webhook = z.infer<typeof Webhook>;

const WebhookFields = {
  url: HttpUrl,
  description: z.string().max(300),
  events: z.array(WebhookEventType).min(1),
  enabled: z.boolean(),
};
export const WebhookInput = z.object({
  url: WebhookFields.url,
  description: WebhookFields.description.default(""),
  events: WebhookFields.events,
  enabled: WebhookFields.enabled.default(true),
});
export type WebhookInput = z.infer<typeof WebhookInput>;
export const WebhookPatch = z.object(WebhookFields).partial();
/** Returned once on creation / rotation: verify deliveries with it. */
export const CreatedWebhook = z.object({ webhook: Webhook, secret: z.string() });

export const WebhookDelivery = z.object({
  id: Id,
  event: z.string(),
  status: z.enum(["queued", "running", "succeeded", "failed"]),
  attempts: z.number().int(),
  lastError: z.string().nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});

// ---------------------------------------------------------------------------
// API keys
// ---------------------------------------------------------------------------

/** `admin`: full admin API. `mcp`: the MCP endpoint only (read knowledge, ask). */
export const ApiKeyScope = z.enum(["admin", "mcp"]);
export const ApiKey = z.object({
  id: Id,
  name: z.string(),
  prefix: z.string(),
  scopes: z.array(ApiKeyScope),
  /** Knowledge access tags granted to `mcp` keys. */
  access: z.array(AccessTag),
  createdAt: Timestamp,
  lastUsedAt: Timestamp.nullable(),
});
export type ApiKey = z.infer<typeof ApiKey>;
export const ApiKeyInput = z.object({
  name: VisibleLine().min(1).max(100),
  scopes: z.array(ApiKeyScope).min(1).default(["admin"]),
  access: z.array(AccessTag).min(1).max(50).default(["public"]),
});
export const CreatedApiKey = z.object({ apiKey: ApiKey, key: z.string() });
/** Rename a key; its secret, scope and access stay the same. */
export const ApiKeyPatch = z.object({ name: VisibleLine().min(1).max(100) });

// ---------------------------------------------------------------------------
// Tenant settings and insights
// ---------------------------------------------------------------------------

/** Largest console logo, after decoding. */
export const BRAND_LOGO_MAX_BYTES = 200 * 1024;
/** One line of visible text (see VisibleLine). */
const BrandText = (max: number) => VisibleLine().min(1).max(max);

/** An e-mail address after `before`: one @, and a dot inside its host. Read in one pass, however long the text. */
const isMailbox = (value: string, before: RegExp, name: RegExp): boolean => {
  const [user, host, ...rest] = value.replace(before, "").split("@");
  return !rest.length && name.test(user!) && host !== undefined && /^[^\s/?#]+$/.test(host) && /.\../.test(host);
};

/**
 * A contact that looks like a link must be safe to open: https:// or mailto: (or a bare e-mail address).
 * Any other text (an office, a phone extension) is kept as plain text.
 */
export function isSafeContact(value: string): boolean {
  if (/\s/.test(value)) return true;
  if (/^mailto:/i.test(value)) return isMailbox(value, /^mailto:/i, /^[^\s/?#]+$/);
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value) && !/^(javascript|vbscript|data|file|blob):/i.test(value)) return true;
  return /^https:\/\//i.test(value) && isWebUrl(value);
}

/**
 * How the admin console looks for one organization (tenant). null = the product default.
 * The logo is a PNG, JPEG or WebP data URL (no SVG, which can carry scripts); the server also checks its bytes.
 */
export const ConsoleBrand = z.object({
  /**
   * The name in the menu and the browser tab, and on the sign-in page beside the installation's mark. null: the
   * installation's mark's name (its sign-in page's `logoName`), else the product's, "M-AI-A".
   */
  name: BrandText(60).nullable(),
  /** Line under the name. null = a localized "Admin console". */
  subtitle: BrandText(60).nullable(),
  /** Logo or icon, also used as the browser tab icon. null: the installation's mark (`page.logo`), else the product's icon. */
  logo: z
    .string()
    .max(Math.ceil(BRAND_LOGO_MAX_BYTES / 3) * 4 + 32)
    .refine((v) => /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(v), because("must be a PNG, JPEG or WebP image as a base64 data URL", "logo_type"))
    .nullable(),
  /** Accent colour of buttons, links and highlights; dark-mode and text colours are derived from it. */
  accentColor: z
    .string()
    .overwrite((v) => v.trim().toLowerCase())
    .regex(/^#[0-9a-f]{6}$/, "must be a colour like #1a5fb4")
    .nullable(),
  /** Whom to ask for help, e.g. "IT help desk, ext. 1234", an e-mail address or an https:// page. */
  supportContact: BrandText(120).refine(isSafeContact, because("a link must be an https:// address or an e-mail address", "contact_scheme")).nullable(),
});
export type ConsoleBrand = z.infer<typeof ConsoleBrand>;
/** Fields left out stay as they are; null resets one to the default. */
export const ConsoleBrandPatch = ConsoleBrand.partial();
/**
 * The address of an image on this server for the sign-in page: a path such as `/immagini/mascotte.webp`. The
 * console shows images from its own server only (no other site learns who opens it), so other addresses are refused.
 * No `..` segment, also not written as %2e, and no slash or backslash written as %2f or %5c (a browser or a proxy decodes them).
 */
export const isServerImagePath = (value: string): boolean =>
  /^\/(?![/\\])[\w\-./%~@+]*(?:\?[\w\-./%~@+=&]*)?$/.test(value) && !/(^|\/)\.\.(\/|$|\?)/.test(value) && !/%(?:2e|2f|5c)/i.test(value);
const ServerImagePath = () => OneLine().min(2).max(500).refine(isServerImagePath, because("must be an address on this server that starts with /, such as /images/logo.png", "image_path"));

/** The sign-in page's texts that are written per language (1.0.52); the names (`logoName`, `poweredByName`) are not. */
export const SIGN_IN_PAGE_TEXTS = ["title", "text", "serviceText"] as const;
/** The longest each of those texts may be. */
const SIGN_IN_TEXT_MAX = { title: 80, text: 200, serviceText: 120 } as const;

/** The sign-in page's texts in one more language (1.0.52): each one left out is the product's own in that language, or none. */
export const SignInPageVersion = z.object({
  title: VisibleLine().min(1).max(SIGN_IN_TEXT_MAX.title).optional(),
  text: VisibleLine().min(1).max(SIGN_IN_TEXT_MAX.text).optional(),
  serviceText: VisibleLine().min(1).max(SIGN_IN_TEXT_MAX.serviceText).optional(),
});
export type SignInPageVersion = z.infer<typeof SignInPageVersion>;

/**
 * The console's sign-in page, for the whole installation (1.0.51): the texts beside the form, the images and the lines
 * about who provides the service. Every field is optional; null = not shown (the texts: the product's own, in the
 * console's language). Images are addresses on this server, hosted by the installation. The texts are in `language`,
 * with versions in other languages in `texts` (1.0.52); a person whose console speaks neither gets the product's own
 * texts in theirs, never a text in another language (signInPageTexts).
 */
export const SignInPage = z.object({
  /** The heading beside the form; null = "Manage your digital assistant". */
  title: z.string().nullable(),
  /** The sentence under it; null = "Sign in to set up the assistant and follow its work." */
  text: z.string().nullable(),
  /** The logo above them (the product's or the service's mark with its name). */
  logo: z.string().nullable(),
  /** What the logo says, read out by screen readers in its place. */
  logoName: z.string().nullable(),
  /** A picture beside the form (the mascot), with a greeting; on phones a small one in the header. */
  mascot: z.string().nullable(),
  /** The page's background, on its right side (on phones behind the header). */
  background: z.string().nullable(),
  /** A line under the texts about whose service this is, such as "M-AI-A is a service of Example City". */
  serviceText: z.string().nullable(),
  /** The logo beside that line. */
  serviceLogo: z.string().nullable(),
  /** Who makes the product, after "Powered by" under the form: its name, read out in place of its logo. */
  poweredByName: z.string().nullable(),
  /** Their logo, shown in place of the name. */
  poweredByLogo: z.string().nullable(),
  /**
   * The language `title`, `text` and `serviceText` are written in (1.0.52); null = the installation's (DEFAULT_LANGUAGE,
   * `language` of GET /auth/brand), which is also the language of texts saved before 1.0.52. Absent from older servers.
   */
  language: z.string().nullable().optional(),
  /** Those texts in other languages, by language code (1.0.52); `{}` without any. Absent from older servers. */
  texts: z.record(z.string(), SignInPageVersion).optional(),
});
export type SignInPage = z.infer<typeof SignInPage>;

/**
 * The sign-in page's texts for a person whose console is in `lang`: those written in that language (the main ones when
 * they are in it, else its version), each one missing null (the console then shows its own text in `lang`, or nothing).
 * `installation`: the installation's language, the main texts' when the page names none. Never a text in another language.
 */
export function signInPageTexts(
  page: Partial<SignInPage> | null | undefined,
  installation: string | null | undefined,
  lang: string,
): Record<(typeof SIGN_IN_PAGE_TEXTS)[number], string | null> {
  const main = page?.language ?? installation ?? null;
  const own: Partial<Record<(typeof SIGN_IN_PAGE_TEXTS)[number], string | null>> = main === lang ? (page ?? {}) : (page?.texts?.[lang] ?? {});
  return { title: own.title ?? null, text: own.text ?? null, serviceText: own.serviceText ?? null };
}

/** Fields left out stay as they are; null clears one. */
export const SignInPagePatch = z
  .object({
    title: VisibleLine().min(1).max(SIGN_IN_TEXT_MAX.title).nullable(),
    text: VisibleLine().min(1).max(SIGN_IN_TEXT_MAX.text).nullable(),
    logo: ServerImagePath().nullable(),
    logoName: VisibleLine().min(1).max(60).nullable(),
    mascot: ServerImagePath().nullable(),
    background: ServerImagePath().nullable(),
    serviceText: VisibleLine().min(1).max(SIGN_IN_TEXT_MAX.serviceText).nullable(),
    serviceLogo: ServerImagePath().nullable(),
    poweredByName: VisibleLine().min(1).max(60).nullable(),
    poweredByLogo: ServerImagePath().nullable(),
    /** null: the installation's language. */
    language: LanguageCode.nullable(),
    /** Replaces every version; null or `{}` removes them. A version in `language` is kept but not used (the main texts are). */
    texts: ByLanguage(SignInPageVersion).nullable(),
  })
  .partial();
export type SignInPagePatch = z.infer<typeof SignInPagePatch>;

export const SignInPageView = z.object({
  page: SignInPage,
  /** False when this caller cannot change it here: the operator does (PATCH /v1/platform/sign-in-page), with the platform API on or more than one tenant. */
  editable: z.boolean(),
  updatedAt: Timestamp.nullable(),
  /** Who saved it last, as the console names people (or "platform operator"); null when a person of another tenant did. */
  updatedBy: z.string().nullable(),
});
export type SignInPageView = z.infer<typeof SignInPageView>;

/**
 * The look of both consoles for the whole installation (1.0.51): one of the themes the product ships (`themes`), by
 * name. The default theme is "m-ai-a"; an organization's accent colour still applies on top of any theme.
 */
export const ConsoleThemePatch = z
  .object({
    /** null = the default theme. */
    name: z.string().trim().min(1).max(40).regex(/^[a-z0-9-]+$/, because("must be the name of one of the themes, such as institutional", "theme_unknown")).nullable(),
  })
  .partial();
export type ConsoleThemePatch = z.infer<typeof ConsoleThemePatch>;

export const ConsoleThemeView = z.object({
  /** The theme in use. */
  name: z.string(),
  /** The themes to choose from, the default first. */
  themes: z.array(z.string()),
  /** False when this caller cannot change it here: the operator does (PATCH /v1/platform/console-theme), with the platform API on or more than one tenant. */
  editable: z.boolean(),
  updatedAt: Timestamp.nullable(),
  /** Who saved it last, as the console names people (or "platform operator"); null when a person of another tenant did. */
  updatedBy: z.string().nullable(),
});
export type ConsoleThemeView = z.infer<typeof ConsoleThemeView>;

/** Largest background picture of the consoles' frame, after decoding (one for the light theme, one for the dark). */
export const FRAME_PICTURE_MAX_BYTES = 512 * 1024;
/** Largest logo of the consoles' frame, after decoding. */
export const FRAME_LOGO_MAX_BYTES = 100 * 1024;
/** The least contrast of the frame's band text (white) on the band's colour: WCAG AA for normal text. */
export const FRAME_BAND_MIN_CONTRAST = 4.5;
/** The frame's images, each served at GET /auth/frame/{slot} (`slot` as here, kebab-case in the address). */
export const FRAME_IMAGE_SLOTS = ["background", "backgroundDark", "bandLogo", "bandLogo2", "footerLogo"] as const;
export type FrameImageSlot = (typeof FRAME_IMAGE_SLOTS)[number];

/** An uploaded picture: a PNG, JPEG or WebP data URL of at most `maxBytes` once decoded (the server also checks its bytes). */
const ImageDataUrl = (maxBytes: number) =>
  z
    .string()
    // refine, not max(): zod keeps a reason (`params`) only on custom checks.
    .refine((v) => v.length <= Math.ceil(maxBytes / 3) * 4 + 32, { ...because(`must be at most ${maxBytes / 1024} KB`, "image_size"), abort: true })
    .refine((v) => /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(v), because("must be a PNG, JPEG or WebP image as a base64 data URL", "image_type"));

/**
 * A frame around both consoles for the whole installation (1.0.55), separate from the theme: a band on top with the
 * organization's mark and up to two logos, the content in a box on a background picture, a footer with a text and a
 * logo. Off by default: with `enabled` false nothing of it shows and the consoles look as without it. The sign-in page
 * never shows it. On phones only the band shows, as the bar at the top, and the footer after the content. Colours stay
 * with the theme: the band's colour is the theme's unless `bandColor` is set.
 */
export const ConsoleFramePatch = z
  .object({
    enabled: z.boolean(),
    /** `#rrggbb` of the band and the footer; null: the theme's. White text on it needs FRAME_BAND_MIN_CONTRAST (`band_contrast`). */
    bandColor: z
      .string()
      .overwrite((v) => v.trim().toLowerCase())
      .refine((v) => /^#[0-9a-f]{6}$/.test(v), because("must be a colour like #0a6a71", "color"))
      .nullable(),
    /** The background picture around the box, repeated (decoration: behind no text). */
    background: ImageDataUrl(FRAME_PICTURE_MAX_BYTES).nullable(),
    /** The picture in the dark theme; null: no picture there. */
    backgroundDark: ImageDataUrl(FRAME_PICTURE_MAX_BYTES).nullable(),
    /** Width of one repetition of the picture in CSS pixels; null: the picture's own width. */
    backgroundWidth: z.number().int().min(40).max(4000).nullable(),
    /** Logos at the right of the band, each with the name read out in its place. */
    bandLogo: ImageDataUrl(FRAME_LOGO_MAX_BYTES).nullable(),
    bandLogoName: VisibleLine().min(1).max(60).nullable(),
    bandLogo2: ImageDataUrl(FRAME_LOGO_MAX_BYTES).nullable(),
    bandLogo2Name: VisibleLine().min(1).max(60).nullable(),
    /** The footer's first line, such as "A project of", before its logo. */
    footerText: VisibleLine().min(1).max(120).nullable(),
    footerLogo: ImageDataUrl(FRAME_LOGO_MAX_BYTES).nullable(),
    footerLogoName: VisibleLine().min(1).max(60).nullable(),
  })
  .partial();
export type ConsoleFramePatch = z.infer<typeof ConsoleFramePatch>;

/** The frame as the consoles read it: the images as addresses on this server (GET /auth/frame/{slot}?v=…), null without one. */
export const ConsoleFrame = z.object({
  enabled: z.boolean(),
  bandColor: z.string().nullable(),
  background: z.string().nullable(),
  backgroundDark: z.string().nullable(),
  backgroundWidth: z.number().nullable(),
  bandLogo: z.string().nullable(),
  bandLogoName: z.string().nullable(),
  bandLogo2: z.string().nullable(),
  bandLogo2Name: z.string().nullable(),
  footerText: z.string().nullable(),
  footerLogo: z.string().nullable(),
  footerLogoName: z.string().nullable(),
});
export type ConsoleFrame = z.infer<typeof ConsoleFrame>;

export const ConsoleFrameView = z.object({
  frame: ConsoleFrame,
  /** False when this caller cannot change it here: the operator does (PATCH /v1/platform/console-frame), with the platform API on or more than one tenant. */
  editable: z.boolean(),
  updatedAt: Timestamp.nullable(),
  /** Who saved it last, as the console names people (or "platform operator"); null when a person of another tenant did. */
  updatedBy: z.string().nullable(),
  /** The largest picture and logo, in bytes. */
  limits: z.object({ picture: z.number(), logo: z.number() }),
});
export type ConsoleFrameView = z.infer<typeof ConsoleFrameView>;

/** The frame in GET /v1/admin/me when it is on: with the installation's legal name for the footer's second line. */
export const ConsoleFrameShown = ConsoleFrame.extend({
  /** The vendor's legal name (Vendor details), after "©"; null: not shown. */
  legalName: z.string().nullable(),
});
export type ConsoleFrameShown = z.infer<typeof ConsoleFrameShown>;

/**
 * The sign-in page's brand (GET /auth/brand): `logoUrl` is the logo's address (GET /auth/brand/logo, with a
 * version that changes with the image), null without a logo. `logo` repeats the image inline for consoles
 * that do not read `logoUrl` yet; it will be removed.
 */
export const SignInBrand = ConsoleBrand.extend({
  logoUrl: z.string().nullable(),
  /** The installation's language (DEFAULT_LANGUAGE, 1.0.43): the console's language when neither a saved choice nor the browser gives one it has. */
  language: z.string().optional(),
  /** The installation's sign-in page (texts, images, who provides the service), 1.0.51; absent from older servers. */
  page: SignInPage.optional(),
  /** The installation's console theme (1.0.51); absent from older servers, which have only the default. */
  theme: z.string().optional(),
});
export type SignInBrand = z.infer<typeof SignInBrand>;

/** What a new widget or assistant starts with on this installation (GET /v1/admin/defaults, 1.0.43). */
export const AdminDefaults = z.object({
  /** The installation's language (DEFAULT_LANGUAGE): new widgets speak it, and new assistants' main texts are in it. */
  language: z.string(),
  /** The languages the widget has an interface for, each by its own name ("Italiano"): the choices for a widget and for versions. */
  languages: z.array(z.object({ code: z.string(), name: z.string() })),
  /** The texts a new assistant starts with, in `language`. */
  assistant: z.object({ greeting: z.string(), disclaimer: z.string() }),
  /**
   * Refusal and handoff messages that reach each visitor in their language by themselves (the built-in ones in any
   * language and earlier wording, and the templates'): an assistant whose message is one of them needs no version of it.
   */
  selfTranslating: z.object({ refusal: z.array(z.string()), handoff: z.array(z.string()) }),
  /**
   * For each form of address, the languages whose built-in visitor texts change when an assistant uses it (1.0.47):
   * those with their own version of the texts in that form. Answers follow the form in every language.
   */
  address: z.object({ formal: z.array(z.string()), informal: z.array(z.string()) }),
  /** The languages a question is recognised in (1.0.55), codes: the choices for a search glossary group's language. */
  detectable: z.array(z.string()).optional(),
});
export type AdminDefaults = z.infer<typeof AdminDefaults>;

/**
 * Whom the organization serves, for the built-in wording (1.0.55): `general` (the default of a new organization) uses
 * neutral words; `public` keeps the wording written for a public administration (its offices, the competent office), as
 * every organization had before 1.0.55. Only built-in texts change, never what an organization wrote itself.
 */
export const OrganizationSector = z.enum(["general", "public"]);
export type OrganizationSector = z.infer<typeof OrganizationSector>;

/** Search glossary (1.0.55): the most groups, terms in a group, and characters in a term. */
export const MAX_GLOSSARY_GROUPS = 200;
export const MAX_GLOSSARY_TERMS = 10;
export const MAX_GLOSSARY_TERM = 80;
/**
 * Words or phrases that mean the same for the search, in both directions: a question with one of them also finds the
 * passages that use another ("waste collection" also finds "refuse collection"). A term matches whole words, in any
 * case; a phrase matches its words in that order. In a question, accents do not matter; in pages, a term is found as
 * written and without its accents (write it as the pages spell it). A term made only of common words or single letters
 * ("IT") is recognised in questions only as written, capitals included ("IT", not "it" in "is it open"), and is not
 * searched for in pages. `language`: the questions it applies to (null: every
 * language; a question whose language is unclear gets every group).
 */
export const GlossaryGroup = z.object({
  terms: z.array(z.string().trim().min(1).max(MAX_GLOSSARY_TERM)).min(2).max(MAX_GLOSSARY_TERMS),
  language: LanguageCode.nullable().default(null),
});
export type GlossaryGroup = z.infer<typeof GlossaryGroup>;
/**
 * The organization's search glossary, for every assistant (1.0.55), and its `revision`, which a save sends back: a save
 * after someone else's is refused with 409 and the reason `changed` (`details.revision`: the one saved now). Saving
 * replaces every group. Refused with 400 and a reason (`details.group`: the group's place, from 0): `glossary_term_empty`
 * (a term with no letter or digit), `glossary_term_words` (more than 8 words), `glossary_group_short` (fewer than two
 * different terms once repeats are left out; the same term in another case counts once), `glossary_group_unsearchable`
 * (only common words or single letters), `glossary_language_unknown` (a language questions are never recognised in).
 */
export const SearchGlossary = z.object({ groups: z.array(GlossaryGroup).max(MAX_GLOSSARY_GROUPS), revision: z.number().int().min(0) });
export type SearchGlossary = z.infer<typeof SearchGlossary>;
/**
 * A saved glossary (1.0.55) and its `crowded` terms: a question holding one of them would get more other terms (across
 * every group that has it) than one search looks for (32 terms, 64 words), so some are left out, the same ones each time.
 * `alternatives`: how many it would get. Empty when none.
 */
export const SavedSearchGlossary = SearchGlossary.extend({
  crowded: z.array(z.object({ term: z.string(), alternatives: z.number().int() })),
});
export type SavedSearchGlossary = z.infer<typeof SavedSearchGlossary>;

export const TenantSettings = z.object({
  /**
   * Conversations untouched for this many days are deleted permanently. null = the server default
   * (`serverDefaults.retentionDays`; kept forever when that is null too).
   * Only owners change it: a PATCH by another role that sends a different value is refused (`owner_only`).
   */
  retentionDays: z.number().int().min(1).max(3650).nullable(),
  /** Daily model-token budget of each widget without its own budget (each widget counts separately). null = server default. */
  dailyTokenBudget: z.number().int().positive().nullable(),
  /** Analyse the last 7 days every week and send the `insights.digest` webhook. */
  weeklyDigest: z.boolean(),
  /** Read-only: the server's defaults, used when the values above are null. null = none (keep forever, no daily limit). */
  serverDefaults: z
    .object({
      retentionDays: z.number().int().nullable(),
      dailyTokenBudget: z.number().int().nullable(),
      /** The installation's mascot pictures for the `mascot` design (1.0.55); absent from older servers. */
      mascot: MascotPictures.optional(),
      /**
       * The floor of answers that only quote passages (QUOTES_MIN_RELEVANCE), used by assistants that set none (1.0.56);
       * absent from older servers.
       */
      quotesMinRelevance: z.number().min(0).max(1).optional(),
    })
    .optional(),
  /** How the admin console looks: name, logo, accent colour, support contact. */
  brand: ConsoleBrand,
  /**
   * People of this organization may sign in with a password of the console's own (1.0.44). Only owners change it
   * (`owner_only`, action `settings.local-passwords`); turning it off needs single sign-on enabled with an owner linked to it.
   */
  localPasswords: z.boolean().optional(),
  /**
   * A handoff request nobody took within this many hours is shown as unanswered (1.0.51): its own view and count in the
   * inbox, longest first. Nothing is closed by itself: the request may hold a contact to call back. Default 24.
   */
  inboxStaleHours: z.number().int().min(1).max(720).optional(),
  /**
   * Those who reply to visitors may reply by e-mail from the inbox to an address a person left (1.0.55), when this server
   * sends e-mail (`SMTP_URL`). On by default; owners and admins change it.
   */
  mailReply: z.boolean().optional(),
  /** Whom the organization serves, for the built-in wording (1.0.55; see OrganizationSector). Absent on older servers. */
  sector: OrganizationSector.optional(),
});
export type TenantSettings = z.infer<typeof TenantSettings>;
export const TenantSettingsPatch = TenantSettings.omit({ serverDefaults: true })
  .extend({
    brand: ConsoleBrandPatch,
    localPasswords: z.boolean(),
    /** With `localPasswords: true`: keep the passwords people had before; without it they are cleared and people get a new link. */
    keepPasswords: z.boolean(),
  })
  .partial();

// ---------------------------------------------------------------------------
// Vendor settings: who supplies and runs this installation (one set per installation)
// ---------------------------------------------------------------------------

/** A security contact for security.txt (RFC 9116): an e-mail address (optionally `mailto:`) or an https:// page. */
export const isSecurityContact = (value: string): boolean =>
  isMailbox(value, /^mailto:/i, /^[^\s/?#:]+$/) || (/^https:\/\/\S+$/i.test(value) && isWebUrl(value));

/**
 * The vendor's identity and commitments, for the documents a data-protection officer or a tender asks for
 * (1.0.45). Empty by default: documents show what is missing. null = not set.
 */
export const VendorSettings = z.object({
  /** The company's legal name. */
  legalName: z.string().nullable(),
  /** Its registered address, on one line. */
  address: z.string().nullable(),
  /** The data-protection officer's or privacy contact: a name, an e-mail address or a page. */
  privacyContact: z.string().nullable(),
  /** Where to report a vulnerability (security.txt `Contact`): an e-mail address or an https:// page. */
  securityContact: z.string().nullable(),
  /** How long each version receives security updates after its release, in months. */
  supportPeriodMonths: z.number().int().nullable(),
  /** Who hosts the installation (a cloud provider, a data centre, the customer itself). */
  hostingProvider: z.string().nullable(),
  /** The country the installation runs in (ISO 3166-1 alpha-2): models on its network count as `eu` only in an EU member state. */
  hostingCountry: z.string().nullable(),
});
export type VendorSettings = z.infer<typeof VendorSettings>;

/** Fields left out stay as they are; null clears one. */
export const VendorSettingsPatch = z
  .object({
    legalName: VisibleLine().min(1).max(200).nullable(),
    address: VisibleLine().min(1).max(500).nullable(),
    privacyContact: VisibleLine().min(1).max(300).refine(isSafeContact, because("a link must be an https:// address or an e-mail address", "contact_scheme")).nullable(),
    securityContact: VisibleLine().min(1).max(300).refine(isSecurityContact, because("must be an e-mail address or an https:// address", "contact_scheme")).nullable(),
    supportPeriodMonths: z.number().int().min(1).max(600).nullable(),
    hostingProvider: VisibleLine().min(1).max(200).nullable(),
    hostingCountry: z
      .string()
      .trim()
      .toUpperCase()
      .refine((v) => COUNTRY_CODES.includes(v), because("must be an ISO 3166-1 country code such as IT", "country"))
      .nullable(),
  })
  .partial();
export type VendorSettingsPatch = z.infer<typeof VendorSettingsPatch>;

export const VendorSettingsView = z.object({
  vendor: VendorSettings,
  /** False when this caller cannot change them here: the operator manages them (PATCH /v1/platform/vendor), with the platform API on or more than one tenant. */
  editable: z.boolean(),
  /** The hosting country is an EU member state; null without a country. */
  hostingInEu: z.boolean().nullable(),
  updatedAt: Timestamp.nullable(),
  /** Who saved them last, as the console names people (or "platform operator"); null when a person of another tenant did. */
  updatedBy: z.string().nullable(),
  /** The country codes the server accepts, with whether each is in the EU, for a form to offer. */
  countries: z.array(z.object({ code: z.string(), eu: z.boolean() })),
});
export type VendorSettingsView = z.infer<typeof VendorSettingsView>;

// ---------------------------------------------------------------------------
// Installation: its language and the organization's name, asked at the first run (1.0.55)
// ---------------------------------------------------------------------------

/**
 * A new installation's first run (1.0.55): the console asks its language and the organization's name once. `language`
 * is the installation's (the stored choice, else `DEFAULT_LANGUAGE`): the last fallback of every text, the language of
 * new assistants and widgets, of the console's e-mails and of the console when neither a saved choice nor the browser
 * gives one it has.
 */
export const InstallationView = z.object({
  /** True on a new installation until its language and name are set; false once set, and on one that ran before 1.0.55. */
  firstRun: z.boolean(),
  language: z.string(),
  /** The languages to choose from (the server's), each by its own name. */
  languages: z.array(z.object({ code: z.string(), name: z.string() })),
  /** The organization's name, as e-mails, the sign-in page and authenticator apps show it. */
  organization: z.string(),
  /** False when this caller cannot set them: the platform API is on, or the installation has more than one organization. */
  editable: z.boolean(),
});
export type InstallationView = z.infer<typeof InstallationView>;

/**
 * Sets the installation's language and the organization's name; ends the first run. Texts the first setup (`seed`)
 * wrote in the language before and nobody changed since (the first assistant's, the demo widget's and the demo
 * source's names, that source's pages) are written again in the new one.
 */
export const InstallationInput = z.strictObject({
  language: LanguageCode,
  organization: z.string().trim().min(1).max(120),
});
export type InstallationInput = z.infer<typeof InstallationInput>;

/** The first steps of an organization, in the order they are shown. */
export const SETUP_STEPS = ["account", "model", "knowledge", "assistant", "website", "privacy", "team", "questions"] as const;
export type SetupStepId = (typeof SETUP_STEPS)[number];

const ExampleItem = z.object({ kind: z.enum(["source", "assistant", "widget", "suite"]), id: Id, name: z.string() });

/** The installation's examples as they would be removed now, for who may remove them. */
export const SetupExamples = z.object({
  /** What is below, as one mark: DELETE /v1/admin/examples refuses it when anything of it changed since. */
  revision: z.string(),
  /** What goes. */
  remove: z.array(ExampleItem),
  /** The conversations held on the widgets that go: they go with them. */
  conversations: z.number().int(),
  /** When the first of them began; null: there is none. */
  since: Timestamp.nullable(),
  /** The past runs of the test sets that go: they go with them. */
  testRuns: z.number().int(),
  /**
   * Examples that stay, being in use: `person`, a widget a person is limited to; `confirmed`, one with a confirmed
   * readiness item; `used`, tied to something that stays, `by` its name: for an assistant or a source what uses it, for a
   * widget or a test set the assistant it uses.
   */
  stay: z.array(ExampleItem.extend({ reason: z.enum(["person", "confirmed", "used"]), by: z.string().optional() })),
  /** False once the organization chose to keep them (POST /v1/admin/examples/keep). */
  offered: z.boolean(),
});
export type SetupExamples = z.infer<typeof SetupExamples>;

/** How far an organization's setup is, read from what is there; the installation's examples never count. */
export const SetupState = z.object({
  steps: z.array(
    z.object({
      id: z.enum(SETUP_STEPS),
      done: z.boolean(),
      /** The widget the step is about, when it is one: the first site without a privacy notice, or the first with `left`. */
      widgetId: Id.optional(),
      /** `website` and `privacy`: visitors write on a channel (Messaging) and there is no site; `widgetId` is then a channel's. */
      channel: z.literal(true).optional(),
      /** `team`, done although nobody was invited and nobody is told: no assistant of the organization's offers a person. */
      notNeeded: z.literal(true).optional(),
      /** `website`, done: how many blocking items its readiness check has open, before the code goes into the pages. */
      left: z.number().int().optional(),
    }),
  ),
  /**
   * Visitors already write on a site or a channel of the organization's: the consoles no longer show the steps, and what
   * is left of them is among what the Overview says to check.
   */
  inUse: z.boolean(),
  /** Whether Quick setup is still worth offering: no assistant of the organization's own is on a site yet. */
  quickSetup: z.boolean(),
  /** null: none that could go, or this caller may not remove them (owners only). */
  examples: SetupExamples.nullable(),
});
export type SetupState = z.infer<typeof SetupState>;

export const RemoveExamplesQuery = z.object({
  /** `examples.revision` as it was read (GET /v1/admin/setup): what the person was shown. */
  revision: z.string().min(1).max(64),
});
export type RemoveExamplesQuery = z.infer<typeof RemoveExamplesQuery>;
export const RemovedExamples = z.object({ removed: z.array(ExampleItem) });
export type RemovedExamples = z.infer<typeof RemovedExamples>;

const CountedQuestion = z.object({ question: z.string(), count: z.number().int(), lastAskedAt: Timestamp });
/**
 * A knowledge gap (1.0.55): `gapKey` names its question (send it as a verified answer's `origin.gapKey`); `assistantIds`,
 * the assistants it was asked in; `answer`, a verified answer saved for it after it was last asked, read by all of
 * them, linked or the only one with the same question. Asked again without an answer after that: open again, without
 * `answer`.
 */
const GapQuestion = CountedQuestion.extend({ gapKey: z.string().optional(), assistantIds: z.array(Id).optional(), answer: AnswerWritten.optional() });

export const Insights = z.object({
  from: Timestamp,
  to: Timestamp,
  conversations: z.number().int(),
  questions: z.number().int(),
  /**
   * Questions without an answer: retrieval found nothing, or (from 1.0.46) an answer only from the sources searched again and cites none,
   * or (from 1.0.59) an answer opens by saying that the sources lack what was asked, also when it cites a page beside that.
   */
  unanswered: z.number().int(),
  handoffs: z.number().int(),
  feedbackUp: z.number().int(),
  feedbackDown: z.number().int(),
  /** Share of rated answers that were rated up (0..1), null without ratings. */
  satisfaction: z.number().nullable(),
  topQuestions: z.array(CountedQuestion),
  /**
   * Questions without an answer (as `unanswered`), most frequent first: write or fix these docs first. From 1.0.55 the
   * 20 most asked open ones and the 20 most asked answered ones (with `answer`), among the 500 most asked.
   */
  knowledgeGaps: z.array(GapQuestion),
  /**
   * Knowledge gaps of the period still open (1.0.55): all of them, less those of the 500 most asked a verified answer was
   * saved for since (as the overview counts them). More than the open ones in `knowledgeGaps` when not all are listed.
   */
  knowledgeGapsOpen: z.number().int().optional(),
  /**
   * Answers rated down, most recent first; `assistantId` (1.0.55), the assistant that answered; `corrected` (1.0.55): a
   * verified answer saved for it since, read by that assistant (see AdminMessageList).
   */
  downvoted: z.array(z.object({ conversationId: Id, messageId: Id, assistantId: Id.optional(), question: z.string(), answer: z.string(), comment: z.string().nullable(), createdAt: Timestamp, corrected: AnswerWritten.optional() })),
  tools: z.array(z.object({ name: z.string(), calls: z.number().int(), errors: z.number().int() })),
  /** Questions refused or answers replaced by guardrails, by rule. */
  guardrails: z.array(z.object({ kind: GuardrailKind, count: z.number().int() })),
  /**
   * Conversations the assistant resolved on its own: it answered, nobody asked for a person,
   * no answer was rated down and the last question got an answer (see `unanswered`). Absent before 1.0.12.
   */
  resolution: z
    .object({
      /** Conversations with at least one completed answer. */
      engaged: z.number().int(),
      resolved: z.number().int(),
      /** resolved / engaged (0..1), null without conversations. */
      rate: z.number().nullable(),
      handedOff: z.number().int(),
      downvoted: z.number().int(),
      /** The last question went without an answer (as `unanswered`). */
      noKnowledge: z.number().int(),
    })
    .optional(),
  /** Searches through POST /v1/search (no AI answer). Absent before 1.0.12. */
  searches: z
    .object({
      count: z.number().int(),
      withoutResults: z.number().int(),
      /** Search queries that found nothing, most frequent first. */
      gaps: z.array(CountedQuestion),
    })
    .optional(),
  /**
   * The caller may not read conversations: the lists that quote visitors (`topQuestions`, `knowledgeGaps`,
   * `downvoted`, `searches.gaps`) are empty. Counts are complete. Absent otherwise and before 1.0.43.
   */
  quotesWithheld: z.literal(true).optional(),
});
export type Insights = z.infer<typeof Insights>;

/** Outcome counts for one period of the overview. */
export const OverviewPeriod = z.object({
  from: Timestamp,
  to: Timestamp,
  conversations: z.number().int(),
  /** Conversations with at least one completed answer. */
  engaged: z.number().int(),
  /** Engaged conversations the assistant resolved on its own (same rule as Insights). */
  resolved: z.number().int(),
  questions: z.number().int(),
  /**
   * Questions without an answer: retrieval found nothing, or (from 1.0.46) an answer only from the sources searched again and cites none,
   * or (from 1.0.59) an answer opens by saying that the sources lack what was asked, also when it cites a page beside that.
   */
  unanswered: z.number().int(),
  handoffs: z.number().int(),
  feedbackUp: z.number().int(),
  feedbackDown: z.number().int(),
});
export type OverviewPeriod = z.infer<typeof OverviewPeriod>;

/** A model connection near or past the end date an admin gave it. */
export const ExpiringModel = z.object({
  id: Id,
  name: z.string(),
  model: z.string(),
  availableUntil: z.string(),
  daysLeft: z.number().int(),
  availability: ModelAvailability,
});
export type ExpiringModel = z.infer<typeof ExpiringModel>;

/** How the assistants are doing for the business: this period against the one before, and what needs a person. */
export const Overview = z.object({
  current: OverviewPeriod,
  /** The period of the same length just before `current`. */
  previous: OverviewPeriod,
  /** One entry per calendar day of `current` (in the requested time zone), oldest first. */
  daily: z.array(z.object({ date: z.string(), conversations: z.number().int(), resolved: z.number().int(), handoffs: z.number().int() })),
  /** Things a person should look at. Counts are for `current` unless they describe a state. */
  attention: z.object({
    /** Visitors waiting for a person now (handed off, nobody took over yet). */
    waitingHandoffs: z.number().int(),
    /** Distinct questions without an answer (as Insights' `unanswered`). */
    knowledgeGaps: z.number().int(),
    /** Answers rated not helpful. */
    downvoted: z.number().int(),
    /** Answers that failed with an error. */
    failedAnswers: z.number().int(),
    /** Knowledge sources whose last sync failed. */
    failedSources: z.array(z.object({ id: Id, name: z.string(), error: z.string().nullable() })),
    /**
     * Enabled MCP servers whose last connection failed. `code` (1.0.59): why, as the server's own `lastErrorCode`; null when it
     * is not known, absent before.
     */
    failedMcpServers: z.array(z.object({ id: Id, name: z.string(), error: z.string().nullable(), code: McpServerErrorCode.nullable().optional() })),
    /**
     * Enabled model connections whose `availableUntil` is within MODEL_EXPIRY_WARNING_DAYS or has passed,
     * soonest first. Absent before 1.0.43.
     */
    expiringModels: z.array(ExpiringModel).optional(),
    /**
     * Widgets paused now, longest paused first: since when, by whom, and what visitors see. Absent before 1.0.45.
     * `kind`: a `channel` is paused while it is switched off (1.0.53; absent before: read it as `website`).
     */
    pausedWidgets: z.array(z.object({ id: Id, name: z.string(), kind: WidgetKind.optional(), pausedAt: Timestamp, pausedBy: z.string().nullable(), mode: PauseMode })).optional(),
    /**
     * A request for a person made now, within the operator hours, would be heard by nobody with the console closed
     * (1.0.56): no alert on a device, no webhook, no e-mail. Always false outside the hours and while requests are off.
     * Only for those who manage people, never through support access; absent for others and when the server sends no alerts.
     */
    nobodyAlerted: z.boolean().optional(),
  }),
});
export type Overview = z.infer<typeof Overview>;

// ---------------------------------------------------------------------------
// Capacity and forecast: whether the service is healthy, and what needs attention soon
// ---------------------------------------------------------------------------

/** Who wrote an answer: a cloud model, a model server on a private network, the built-in quotes-only mode, or a deployment no longer configured. */
export const ModelKind = z.enum(["cloud", "local", "extractive", "other"]);
export type ModelKind = z.infer<typeof ModelKind>;

/** Stable alert codes; the console turns code and params into plain words. Parameters per code: docs/operations.md. */
export const CapacityAlertCode = z.enum([
  "ceiling_used_up",
  "ceiling_runs_out_today",
  "model_fallbacks",
  "failed_answers",
  "slow_first_token",
  "budget_used_up",
  "budget_runs_out_today",
  "budget_average_high",
  "budget_trend",
  "storage_high",
  "source_sync_failed",
  "source_sync_partial",
  "source_list_refused",
  "search_keyword_only",
  "vector_index_invalid",
  "private_alias_missing",
  "private_model_dropped",
  "model_order_ignored",
  "origin_public_suffix",
  "alias_missing",
  "private_outside_only",
  "private_outside_first",
  "model_unreachable",
  "secret_unreadable",
]);
export type CapacityAlertCode = z.infer<typeof CapacityAlertCode>;

export const CapacityAlert = z.object({
  code: CapacityAlertCode,
  /** `critical`: visitors are affected now; `warning`: it will need attention soon. */
  severity: z.enum(["critical", "warning"]),
  /** Values for the message (numbers, names, ISO times); which ones depends on the code. */
  params: z.record(z.string(), z.union([z.string(), z.number(), z.null()])),
  /** What the alert is about, when it is one thing. */
  target: z.object({ type: z.enum(["widget", "source", "deployment", "alias"]), id: z.string(), name: z.string() }).nullable(),
});
export type CapacityAlert = z.infer<typeof CapacityAlert>;

const Count = z.number().int();

export const CapacityPeriod = z.object({
  from: Timestamp,
  to: Timestamp,
  /** Questions the assistant answered or tried to. */
  answers: Count,
  failed: Count,
  inputTokens: Count,
  outputTokens: Count,
  /** Answers where a model failed before its first word and the next one took over. */
  failovers: Count,
  /**
   * Failovers of helper calls (search query rewrite, safety check, follow-up suggestions, handoff summary):
   * the answer itself was not affected. Not counted in `failovers`.
   */
  helperFailovers: Count,
  /** Answers in the quotes-only mode because no language model could answer. */
  extractiveNoModel: Count,
  /** Answers in the quotes-only mode because the daily token budget was used up. */
  extractiveBudget: Count,
  /** Answers by the kind of model that wrote them. */
  byKind: z.object({ cloud: Count, local: Count, extractive: Count, other: Count }),
  p50FirstTokenMs: z.number().nullable(),
  p95FirstTokenMs: z.number().nullable(),
  /** Estimated model cost; null when no connected model has a price. */
  cost: z.number().nullable(),
});
export type CapacityPeriod = z.infer<typeof CapacityPeriod>;

export const CapacityDeployment = z.object({
  /** A console connection's id or a deployment id from the server's configuration. */
  id: z.string(),
  /** The connection's name, else the deployment id. */
  name: z.string(),
  model: z.string().nullable(),
  kind: ModelKind,
  /** Connected in the console (else from the server's configuration). */
  connected: z.boolean(),
  answers: Count,
  failed: Count,
  /** Times it failed before its first word of an answer and another deployment took over. */
  failedOver: Count,
  /** The same for helper calls (see CapacityPeriod.helperFailovers). */
  helperFailedOver: Count,
  /** Tokens of the answers it wrote and of the helper calls it served. */
  inputTokens: Count,
  outputTokens: Count,
  p95FirstTokenMs: z.number().nullable(),
  cost: z.number().nullable(),
});
export type CapacityDeployment = z.infer<typeof CapacityDeployment>;

/** One widget's daily token budget (counted per UTC day) and where it is heading. */
export const CapacityBudget = z.object({
  widgetId: Id,
  widgetName: z.string(),
  /** Tokens per UTC day; null = unlimited. */
  budget: Count.nullable(),
  budgetFrom: z.enum(["widget", "tenant", "server"]),
  usedToday: Count,
  usedUp: z.boolean(),
  /** Next midnight UTC, when the budget starts again. */
  resetsAt: Timestamp,
  /** At today's pace, when the budget runs out; null when it lasts until `resetsAt`, is used up or is unlimited. */
  runsOutAt: Timestamp.nullable(),
  /** Average tokens per day over the 7 complete UTC days before today. */
  averageDaily: z.number(),
  /** `averageDaily` / `budget`; null when unlimited. */
  averageShare: z.number().nullable(),
  /** When daily use is growing: in how many days, on that trend, one day's use reaches the budget; null otherwise. */
  daysToBudget: Count.nullable(),
});
export type CapacityBudget = z.infer<typeof CapacityBudget>;

/** The provider's daily token ceiling for the whole organization, every site together (1.0.59). */
export const CapacityCeiling = z.object({
  /** Tokens per UTC day, and today's; null for a person limited to some sites: both count every site. */
  limit: Count.nullable(),
  usedToday: Count.nullable(),
  /** Until `resetsAt` the answers of every site are quotes from the knowledge. */
  usedUp: z.boolean(),
  /** Next midnight UTC, when the count starts again. */
  resetsAt: Timestamp,
  /** At today's pace, when it is reached; null when it lasts until `resetsAt` or is used up. */
  runsOutAt: Timestamp.nullable(),
  /** Average tokens per day over the 7 complete UTC days before today; null as `limit`. */
  averageDaily: z.number().nullable(),
});
export type CapacityCeiling = z.infer<typeof CapacityCeiling>;

/** Health and forecast for the console's overview: what answered, how fast, budgets, storage, cost and alerts. */
export const CapacityReport = z.object({
  current: CapacityPeriod,
  /** The period of the same length just before `current`. */
  previous: CapacityPeriod,
  /** One entry per calendar day of `current` (in the requested time zone), oldest first. */
  daily: z.array(
    z.object({
      date: z.string(),
      answers: Count,
      failed: Count,
      inputTokens: Count,
      outputTokens: Count,
      failovers: Count,
      /** Answers in the quotes-only mode, for any reason. */
      extractive: Count,
      cost: z.number().nullable(),
    }),
  ),
  /** Deployments that answered, failed over or served helper calls in `current`, most answers first. */
  deployments: z.array(CapacityDeployment),
  budgets: z.array(CapacityBudget),
  /** Null when the provider set none, and, for a person limited to some sites, until it is used up. */
  ceiling: CapacityCeiling.nullable(),
  storage: z.object({
    attachmentBytes: Count,
    /** UPLOAD_STORAGE_PER_TENANT; null when there is no cap. */
    attachmentCap: Count.nullable(),
    sources: Count,
    documents: Count,
    chunks: Count,
  }),
  /** Estimate from the prices of connected models; null when none has a price. */
  cost: z
    .object({
      period: z.number(),
      previousPeriod: z.number(),
      /** Average per day over `current`. */
      dailyAverage: z.number(),
      /** `dailyAverage` × 30. */
      next30Days: z.number(),
      /** Some answers came from cloud models without a price, so the estimate is too low. */
      partial: z.boolean(),
    })
    .nullable(),
  /** Most urgent first. */
  alerts: z.array(CapacityAlert),
});
export type CapacityReport = z.infer<typeof CapacityReport>;

/** A group of similar visitor questions, with how well the assistant handled them. */
export const QuestionTopic = z.object({
  name: z.string(),
  /** Questions asked (repeats included). */
  questions: z.number().int(),
  conversations: z.number().int(),
  /** Questions without an answer (as Insights' `unanswered`). */
  unanswered: z.number().int(),
  /** Answers rated not helpful. */
  downvoted: z.number().int(),
  /** Questions after which the visitor asked for a person. */
  handoffs: z.number().int(),
  /** Share of questions with any of the problems above (0..1). */
  problemRate: z.number(),
  /** The most frequent questions of the topic. */
  examples: z.array(z.string()),
  /** Existing documents closest to the topic. */
  relatedDocuments: z.array(z.object({ title: z.string(), url: z.string().nullable() })),
  /** For topics with problems, when a language model is available: the article to write or fix. */
  suggestion: z
    .object({
      action: z.enum(["write", "update"]),
      title: z.string(),
      outline: z.array(z.string()),
      /**
       * Written also from sources that only some visitors may read, or that only assistants on `private` read (1.0.59):
       * the digest webhook leaves it out and says so (`suggestionWithheld`).
       */
      reserved: z.literal(true).optional(),
    })
    .nullable(),
  /** Has questions asked under `private`: the digest webhook gives only its counts (no name, examples or suggestion). */
  private: z.literal(true).optional(),
  /**
   * How the name was made: by a language model, or as the group's most frequent question (grouped by
   * shared words). Absent in analyses made before 1.0.43.
   */
  namedBy: z.enum(["model", "question"]).optional(),
});
export type QuestionTopic = z.infer<typeof QuestionTopic>;

export const TopicReport = z.object({
  id: Id,
  /** Only this assistant's conversations; null = all. */
  assistantId: Id.nullable(),
  days: z.number().int(),
  from: Timestamp,
  to: Timestamp,
  status: z.enum(["queued", "running", "completed", "failed"]),
  trigger: z.enum(["manual", "schedule"]),
  /** `model`: grouped by a language model; `keywords`: by shared words (no model available). */
  method: z.enum(["model", "keywords"]).nullable(),
  /** Distinct questions analysed (the most frequent, up to 300, are grouped by the model). */
  questionCount: z.number().int(),
  /** Most problems first. */
  topics: z.array(QuestionTopic),
  summary: z
    .object({
      conversations: z.number().int(),
      questions: z.number().int(),
      resolutionRate: z.number().nullable(),
      satisfaction: z.number().nullable(),
      handoffs: z.number().int(),
      /**
       * Distinct questions no model may see (from `private` assistants, beyond every model that could
       * group them): grouped by shared words here, with no suggestion. Absent = none.
       */
      leftOutQuestions: z.number().int().optional(),
    })
    .nullable(),
  error: z.string().nullable(),
  createdAt: Timestamp,
  completedAt: Timestamp.nullable(),
  /**
   * The caller may not read conversations: each topic's `examples` (visitors' questions) is empty; a topic
   * not named by a model (`namedBy` other than `model`, or absent) has an empty `name` and no `suggestion`;
   * `error` is null. Absent otherwise.
   */
  quotesWithheld: z.literal(true).optional(),
});
export type TopicReport = z.infer<typeof TopicReport>;
/** The longest period an Insights report reads, in days. */
export const TOPIC_REPORT_MAX_DAYS = 90;
export const TopicReportRequest = z.object({
  days: z.number().int().min(1).max(TOPIC_REPORT_MAX_DAYS).default(30),
  assistantId: Id.optional(),
});

/** One entry of the tenant's audit log: a change made through the admin API (or a sensitive read such as an export). */
export const AuditEvent = z.object({
  id: Id,
  at: Timestamp,
  /** Who made the change: a key, a person, the installation (`system`), the provider's staff (`operator`, 1.0.55) or support access (`support`, with `grantId`). */
  actor: z.object({ type: z.enum(["api_key", "user", "system", "operator", "support"]), id: z.string().nullable(), name: z.string().nullable(), grantId: z.string().nullable().optional() }),
  /** Dotted action name, e.g. `widgets.update`, `keys.create`, `sources.sync`. */
  action: z.string(),
  method: z.string(),
  /** Route template, e.g. `/v1/admin/widgets/{id}`. */
  route: z.string(),
  target: z.object({ type: z.string(), id: z.string().nullable() }),
  status: z.number().int(),
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
  requestId: z.string().nullable(),
  traceId: z.string().nullable(),
  /** Request body with secret values redacted and long text shortened; null for file uploads and empty bodies. */
  changes: z.unknown().nullable(),
});
export type AuditEvent = z.infer<typeof AuditEvent>;
export const AuditEventList = z.object({ items: z.array(AuditEvent), nextCursor: z.string().nullable() });
export type AuditEventList = z.infer<typeof AuditEventList>;

// ---------------------------------------------------------------------------
// Console users, roles and single sign-on
// ---------------------------------------------------------------------------

/**
 * Roles, from most to least privileged:
 * - `owner`: everything, including managing other owners and the owner-only actions
 *   (changing the retention period, deleting an assistant or a widget, changing or removing the
 *   single sign-on provider).
 * - `admin`: everything except managing owners and the owner-only actions.
 * - `editor`: maintain knowledge; read configuration, conversations and analytics.
 * - `analyst`: read configuration, conversations (and export them) and analytics.
 * - `agent`: read conversations and take over handed-off chats.
 * - `viewer`: statistics only: read configuration and analytics, without the lists that quote visitors.
 */
export const Role = z.enum(["owner", "admin", "editor", "analyst", "agent", "viewer"]);
export type Role = z.infer<typeof Role>;

export const Permission = z.enum([
  "config:read",
  "config:write",
  "knowledge:write",
  "conversations:read",
  "conversations:export",
  "conversations:reply",
  "conversations:delete",
  "analytics:read",
  "security:manage",
]);
export type Permission = z.infer<typeof Permission>;

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  owner: Permission.options,
  admin: Permission.options,
  editor: ["config:read", "knowledge:write", "conversations:read", "analytics:read"],
  analyst: ["config:read", "conversations:read", "conversations:export", "analytics:read"],
  agent: ["config:read", "conversations:read", "conversations:reply"],
  viewer: ["config:read", "analytics:read"],
};

/**
 * Actions only owners may take, named like audit actions. A refusal is `403 forbidden` with
 * `details: { role, reason: "owner_only", action }`.
 */
export const OwnerAction = z.enum([
  "settings.retention",
  "assistants.delete",
  "widgets.delete",
  "keys.admin",
  "sso.issuer",
  "sso.disable",
  "sso.settings",
  "settings.local-passwords",
  "users.sign-in-reset",
]);
export type OwnerAction = z.infer<typeof OwnerAction>;

const Email = z.string().trim().toLowerCase().pipe(z.email().max(320));

/** The platform roles, from most to least privileged (platform.ts says what each may do). */
export const PLATFORM_ROLES = ["platform_owner", "operations", "support", "billing", "viewer"] as const;
export const ConsoleUser = z.object({
  id: Id,
  email: z.string(),
  name: z.string().nullable(),
  role: Role,
  disabled: z.boolean(),
  /** Has signed in at least once (otherwise the invitation is pending). */
  lastLoginAt: Timestamp.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  /** Has a password of the console's own (1.0.44; left out before). */
  password: z.boolean().optional(),
  /** Linked to the organization's single sign-on (has signed in with it). */
  sso: z.boolean().optional(),
  /** Second factors for password sign-ins; recovery codes are not listed (they are a way back in). */
  secondFactors: z.array(z.enum(["totp", "passkey"])).optional(),
  /**
   * An owner or admin without a second factor must set one up at the next password sign-in from then on
   * (promoted less than 7 days ago); null: at once, or not needed.
   */
  secondFactorDueAt: Timestamp.nullable().optional(),
  /** Password sign-in attempts are held off from some address, or slowed for everyone (Unlock clears it). */
  signInHeld: z.boolean().optional(),
  /**
   * The sites (widgets) this person works on (1.0.51): their conversations, handoff requests and visitor quotes only;
   * those of other sites are hidden, as if they did not exist. null (or absent, from older servers): every site.
   */
  widgetScope: z.array(Id).nullable().optional(),
  /**
   * In the list of people (1.0.56), for those who may answer requests and have signed in: whether alerts reach a device
   * of theirs now with the console closed (they turned them on there, their sign-in there still lasts, and what was sent
   * there arrived). Never through support access; absent when the server sends no alerts.
   */
  alertsOn: z.boolean().optional(),
  /**
   * Only for the platform organization's people (1.0.56): the platform role they hold, which `role` does not say (it is
   * always `viewer` for them). Read-only here: `PATCH /v1/platform/operators/{id}` changes it.
   */
  platformRole: z.enum(PLATFORM_ROLES).optional(),
});
export type ConsoleUser = z.infer<typeof ConsoleUser>;
/** At most this many sites in one person's scope. */
export const MAX_WIDGET_SCOPE = 500;
const WidgetScope = z.array(Id).min(1).max(MAX_WIDGET_SCOPE).nullable();
export const ConsoleUserInput = z.object({
  email: Email,
  name: z.string().trim().min(1).max(200).nullable().default(null),
  role: Role,
  /** See `ConsoleUser.widgetScope`; ids of this organization's widgets (`400 unknown_widget` otherwise). Default: every site. */
  widgetScope: WidgetScope.default(null),
});
export const ConsoleUserPatch = z.object({
  name: z.string().trim().min(1).max(200).nullable(),
  role: Role,
  disabled: z.boolean(),
  widgetScope: WidgetScope,
}).partial();

/**
 * A quick reply for the inbox (1.0.51): text a person inserts into a reply and edits before sending. `{operator}` is
 * filled in by the console when inserted (the name visitors see); any other text stays as written. Team replies are
 * shared; personal ones belong to one person.
 */
export const SavedReply = z.object({
  id: Id,
  title: z.string(),
  body: z.string(),
  /** A language code (`it`, `en`…), or null for every language. */
  language: z.string().nullable(),
  /** The caller's own reply; false: the team's. */
  personal: z.boolean(),
  position: z.number().int(),
  /** See Revision (1.0.52). Putting replies in order does not raise it. */
  revision: Revision.default(0),
  updatedAt: Timestamp,
});
export type SavedReply = z.infer<typeof SavedReply>;
export const SavedReplyInput = z.object({
  title: VisibleLine().min(1).max(120),
  body: z.string().trim().min(1).max(4000),
  language: z.string().regex(/^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/).nullable().default(null),
  /** A person's own reply (default); false: for the whole team (needs `config:write`). An API key writes team replies only. */
  personal: z.boolean().default(true),
});
export const SavedReplyPatch = z.object({
  title: VisibleLine().min(1).max(120),
  body: z.string().trim().min(1).max(4000),
  language: z.string().regex(/^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/).nullable(),
}).partial().extend(EditRevision);
/** The new order of the replies listed: their ids, first to last (others keep their place after them). */
export const SavedReplyOrder = z.object({ ids: z.array(Id).min(1).max(500) });
/** Add the ready-made replies for a public office in one language (1.0.51), as the team's (or the caller's own). */
export const SavedReplyExamples = z.object({ language: z.enum(["it", "en", "zh"]), personal: z.boolean().default(false) });

/** At most this long, a greeting sent on taking a request over. */
export const MAX_TAKEOVER_GREETING = 500;
/** A greeting's only variable: `{operator}`; any other `{…}` would reach visitors as written. */
const GREETING_VARIABLES = /\{(?!operator\})[^{}\n]*\}/;
/**
 * What a person says to the visitor by themselves on taking a request over (1.0.51), as that person: one text per
 * language (`it`, `en`…), with `{operator}` for the name visitors see (else 400 `greeting_variable`); a language
 * without one gets the built-in text (`defaults`). Off: nothing is sent.
 */
export const TakeoverGreetingInput = z.object({
  enabled: z.boolean(),
  texts: z
    .record(
      z.string().regex(/^[a-z]{2,3}$/),
      z.string().trim().min(1).max(MAX_TAKEOVER_GREETING).refine((t) => !GREETING_VARIABLES.test(t), because("no variable but {operator}", "greeting_variable")),
    )
    .default({}),
});
export const TakeoverGreeting = TakeoverGreetingInput.extend({
  /**
   * The built-in text of each language the server speaks, in the form of address (tu or Lei) of the organization's
   * assistants when they all use one, else in each language's usual form. Each take-over uses its own assistant's.
   */
  defaults: z.record(z.string(), z.string()),
});
export type TakeoverGreeting = z.infer<typeof TakeoverGreeting>;


/** `PUT /v1/admin/me/public-name` (1.0.51): the name visitors see when this person answers; null: their first name. */
export const PublicNameInput = z.object({ publicName: VisibleLine().min(1).max(80).nullable() });
export type PublicNameInput = z.infer<typeof PublicNameInput>;

/** Who is calling the admin API. */
export const Me = z.object({
  type: z.enum(["api_key", "user", "operator", "support"]),
  id: Id,
  name: z.string().nullable(),
  email: z.string().nullable(),
  role: Role,
  /** Only for an operator of the platform organization (1.0.56): their platform role; `role` is always `viewer` for them. */
  platformRole: z.enum(PLATFORM_ROLES).optional(),
  permissions: z.array(Permission),
  tenantId: Id,
  /** The organization's name (1.0.51), shown in the console so people with several organizations know where they are. */
  tenantName: z.string().optional(),
  /**
   * True while the organization has the name the installation's first setup gave it ("Default", 1.0.55): the console
   * does not show that name, also beside other organizations (1.0.57). False once it is renamed, and for every other.
   */
  tenantNameFromSetup: z.boolean().optional(),
  /** See `ConsoleUser.widgetScope` (1.0.51); null or absent: every site. Always null for an API key. */
  widgetScope: z.array(Id).nullable().optional(),
  /** The name visitors see when this person answers, as they set it in My account (1.0.51); null: none set. Null for an API key. */
  publicName: z.string().nullable().optional(),
  /**
   * The name visitors see when this person answers (1.0.51): `publicName`, else the first word of `name`; null when
   * neither gives one (and for an API key): the assistant's team name is shown then.
   */
  visitorName: z.string().nullable().optional(),
  /**
   * How the console looks for the caller's organization (every role sees it), the installation's theme (1.0.51) and its
   * sign-in page (`page`, 1.0.52, as GET /auth/brand gives it): the consoles show its logo and name (`page.logo`,
   * `page.logoName`) where the organization set none. `frame` (1.0.55): the installation's console frame while it is
   * on and it is this organization's or the installation's (saved by the platform operator, by this organization, or on
   * an installation with one organization), else null; absent from older servers.
   */
  brand: ConsoleBrand.extend({ theme: z.string().optional(), page: SignInPage.optional(), frame: ConsoleFrameShown.nullable().optional() }),
  /**
   * The organization's groups of people who answer requests (1.0.55): the word the console uses for them, how many there
   * are and how many of them the caller belongs to (`mine`, 1.0.56; none for an API key).
   */
  teams: z.object({ label: z.enum(["groups", "offices"]), count: z.number().int(), mine: z.number().int().optional() }).optional(),
  /** Whether somebody else of the organization answers visitors too, so that a request can be passed on also with no group; false for who does not answer. */
  colleagues: z.boolean().optional(),
  /**
   * The provider's console is at `/console/platform` (1.0.57): only for an operator, where the new console is served; left
   * out for everyone else. `this-sign-in`: it goes on with this sign-in, so the classic console takes the operator there
   * after the sign-in and from its menu. `own-sign-in`: this one cannot be moved there (single sign-on, a passkey as the
   * only second factor), so the menu opens it in another tab, where it asks for a sign-in of its own.
   */
  providerConsole: z.enum(["this-sign-in", "own-sign-in"]).optional(),
});
export type Me = z.infer<typeof Me>;

/** OpenID Connect single sign-on for the console (one identity provider per tenant). */
export const SsoConfig = z.object({
  enabled: z.boolean(),
  /** Issuer URL, e.g. `https://login.microsoftonline.com/<tenant>/v2.0`, `https://accounts.google.com`, `https://<org>.okta.com`. */
  issuer: z.string(),
  clientId: z.string(),
  /** A client secret is stored (it is never returned). */
  hasClientSecret: z.boolean(),
  /** Saved under another SECRET_KEY, so it cannot be read: enter it again. Left out before 1.0.43. */
  clientSecretUnreadable: z.boolean().optional(),
  /** Only these e-mail domains may sign in; empty = any domain (invited users only, unless auto-provisioning). */
  allowedDomains: z.array(z.string()),
  /** Create users on first sign-in with this role; null = invited users only. */
  autoProvisionRole: Role.nullable(),
  /** Register this redirect URI with the identity provider. */
  redirectUri: z.string(),
  updatedAt: Timestamp.nullable(),
  /**
   * When setting it up turned the organization's passwords off (once per set-up, when an enabled owner first signed in
   * with it); null: not yet. Left out before 1.0.44.
   */
  passwordsOffAt: Timestamp.nullable().optional(),
  /**
   * It is enabled and an enabled owner has signed in with it since its issuer, client, secret or e-mail domains last
   * changed (needed to turn passwords off). Left out before 1.0.44.
   */
  ownerLinked: z.boolean().optional(),
  /**
   * The provider never says whether an e-mail address is verified (it sends no `email_verified`): its addresses count
   * as verified when it says nothing, to link an invitation or create an account on first sign-in. An address it says
   * is not verified never counts. It holds for the saved issuer. Off by default. Left out before 1.0.56.
   */
  providerOmitsEmailVerified: z.boolean().optional(),
});
export type SsoConfig = z.infer<typeof SsoConfig>;
/**
 * Only owners change any of these (another role may send the saved values unchanged): a wrong client,
 * secret or e-mail domain locks everyone out of signing in with single sign-on.
 */
export const SsoConfigInput = z.object({
  /** Switching it off (`sso.disable`) locks out people who sign in only through it. */
  enabled: z.boolean().default(true),
  /** Changing it (`sso.issuer`): who controls the provider can sign in as any invited person. */
  issuer: HttpUrl,
  clientId: z.string().min(1).max(500),
  /** Omit to keep the stored secret. */
  clientSecret: z.string().min(1).max(2000).optional(),
  allowedDomains: z.array(z.string().trim().toLowerCase().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, "a domain like example.com")).max(50).default([]),
  autoProvisionRole: Role.exclude(["owner"]).nullable().default(null),
  /** As in SsoConfig (1.0.56). Omit to keep the saved value (off when first set up and with a new issuer). */
  providerOmitsEmailVerified: z.boolean().optional(),
});

export const ConsoleLogin = z.object({ token: z.string(), expiresAt: Timestamp, user: ConsoleUser });

// ---------------------------------------------------------------------------
// Console accounts (1.0.44): passwords, second factor, set-password links.
// Failures carry `details.reason`: sign_in_failed, account_disabled (1.0.46: the password is right, the account
// disabled), tenant_required, password_rule (+ `rule`), link_invalid, pending_expired, code_wrong, passwords_off,
// no_password.
// ---------------------------------------------------------------------------

/** GET /auth/methods: how people can sign in to the console on this server. */
export const AuthMethods = z.object({
  sso: z.object({ enabled: z.boolean(), tenantRequired: z.boolean() }),
  /** `enabled`: some organization allows passwords; `forgotPassword`: the server can send e-mail. */
  password: z.object({ enabled: z.boolean(), forgotPassword: z.boolean() }),
  /** No console account has a password and no single sign-on is set up (a new installation): the admin key comes first. */
  keyFirst: z.boolean(),
  /** The new console is offered to everyone (`CONSOLE_PREVIEW=true`). Left out when off, and with `platform`. */
  consolePreview: z.literal(true).optional(),
});
export type AuthMethods = z.infer<typeof AuthMethods>;

/** Passwords are compared after Unicode NFKC normalization; 15 to 128 characters (rules in `PasswordRule`). */
export const PasswordText = z.string().min(1).max(1024);
export const PasswordRule = z.enum(["too_short", "too_long", "contains_email", "contains_org", "common"]);
export type PasswordRule = z.infer<typeof PasswordRule>;

const SignInEmail = z.string().trim().toLowerCase().min(3).max(320);
const TenantChoice = z.string().trim().min(1).max(100).optional();

export const PasswordSignIn = z.object({ email: SignInEmail, password: PasswordText, tenant: TenantChoice });

export const SecondFactorMethod = z.enum(["totp", "passkey", "recovery"]);
export type SecondFactorMethod = z.infer<typeof SecondFactorMethod>;

/** How a session confirms: a code of the person's authenticator app, the person's password (only without a second factor), or the key again (a key's session). */
export const ConfirmProof = z.enum(["totp", "password", "key"]);
export type ConfirmProof = z.infer<typeof ConfirmProof>;

/** A session held in the browser's cookie, as the probe and the calls that set the cookie describe it (more on it below, at CONSOLE_HEADER). */
export const ConsoleSessionInfo = z.object({
  /** Public id: send it as CONSOLE_SESSION_HEADER. Not a credential. */
  id: z.string(),
  expiresAt: Timestamp,
  /** The session ends this many minutes after the last request from a console page (0: no such limit): send POST /v1/admin/session/keep-alive while a page is open. */
  idleMinutes: z.number().int().min(0),
  method: z.enum(["sso", "password", "key"]),
  factor: SecondFactorMethod.nullable(),
  actor: z.object({ type: z.enum(["api_key", "user"]), id: Id, name: z.string().nullable(), email: z.string().nullable(), role: Role }),
  tenantId: Id,
  /** The proofs this session can confirm with now (empty: none in this version, e.g. single sign-on). */
  confirmWith: z.array(ConfirmProof),
});
export type ConsoleSessionInfo = z.infer<typeof ConsoleSessionInfo>;

/**
 * Where a password sign-in goes next: `done` (a console session, as POST /auth/session gives), `second-factor`
 * (send a code or passkey with `pending`), or `setup` (owners and admins set up a second factor first; `postponable`
 * until `dueAt`). `pending` lasts 5 minutes and opens nothing but the next step, asked from the same console.
 *
 * Asked from a page of the new console (CONSOLE_HEADER) where it is served, the sign-in ends in the browser's cookie
 * (1.0.57): `done` then has `session`, which names it, and no `token`.
 */
export const SignInStep = z.discriminatedUnion("next", [
  ConsoleLogin.extend({
    next: z.literal("done"),
    /** The session's bearer token; left out when the session is in the browser's cookie. */
    token: z.string().optional(),
    /** The session in the browser's cookie, when the sign-in was asked from the new console. */
    session: ConsoleSessionInfo.optional(),
    /** Shown once, right after a second factor was set up. */
    recoveryCodes: z.array(z.string()).optional(),
    /** After signing in with a recovery code: how many are left. */
    recoveryCodesLeft: z.number().int().min(0).optional(),
  }),
  z.object({ next: z.literal("second-factor"), pending: z.string(), methods: z.array(SecondFactorMethod) }),
  z.object({
    next: z.literal("setup"),
    pending: z.string(),
    postponable: z.boolean(),
    dueAt: Timestamp.nullable(),
    /** An owner or admin reset the person's second factor since it was last set up. */
    afterReset: z.boolean().optional(),
  }),
]);
export type SignInStep = z.infer<typeof SignInStep>;

export const LinkToken = z.string().min(20).max(200);
export const PasswordLinkCheck = z.object({ token: LinkToken });
/** What a valid set-password link is for (the link is not used up by checking it). */
export const PasswordLinkInfo = z.object({
  email: z.string(),
  organisation: z.string(),
  purpose: z.enum(["invite", "reset"]),
  expiresAt: Timestamp,
  /** True when the installation has more than one organization (1.0.51): only then does the page name the account's one. */
  sharedInstallation: z.boolean().optional(),
});
export type PasswordLinkInfo = z.infer<typeof PasswordLinkInfo>;
export const PasswordLinkUse = z.object({ token: LinkToken, password: PasswordText });
/**
 * POST /auth/forgot-password. `console` (1.0.55): the console it was asked from; the link opens the new console only for
 * `new` where that one is served to the person (since 1.0.57 also to the provider's staff alone), else the classic one.
 */
export const ForgotPassword = z.object({ email: SignInEmail, tenant: TenantChoice, console: z.enum(["classic", "new"]).optional() });

/** POST /v1/admin/users/{id}/password-link. `send` defaults to true when the server can send e-mail. */
export const PasswordLinkInput = z.object({ purpose: z.enum(["invite", "reset"]), send: z.boolean().optional() });
/** `url` only when the link was not e-mailed (no mail set up, `send: false`, or the send failed). */
export const PasswordLinkResult = z.object({ expiresAt: Timestamp, sent: z.boolean(), url: z.string().optional() });
export type PasswordLinkResult = z.infer<typeof PasswordLinkResult>;
/** A pending sign-in's token (from `next: second-factor` or `next: setup`). */
export const SetupPending = z.object({ pending: z.string().min(20).max(200) });
/** `code`: 6 digits from the authenticator app, or a recovery code (`xxxx-xxxx-xxxx`, any case, separators ignored). */
export const SecondFactorCode = z.object({ pending: z.string().min(20).max(200), code: z.string().trim().min(6).max(40) });
/** A new authenticator: the secret in groups of four (for typing), its `otpauth://` address, its QR code (SVG data URL). */
export const TotpSetup = z.object({ secret: z.string(), uri: z.string(), qrSvg: z.string() });
export type TotpSetup = z.infer<typeof TotpSetup>;
export const TotpConfirm = z.object({ code: z.string().trim().min(6).max(12) });
/** Confirms a change to the second factor: the current password, or a current code from the authenticator app. */
export const StepUpInput = z.object({ current: PasswordText.optional(), code: z.string().trim().max(40).optional() });
/** `code`: on a session in the browser's cookie, a person with an authenticator app confirms with a current code too (1.0.52). */
export const PasswordChange = z.object({ current: PasswordText, password: PasswordText, code: z.string().trim().max(40).optional() });
/** Recovery codes, shown once. */
export const RecoveryCodes = z.object({ codes: z.array(z.string()) });

/** WebAuthn options for the browser (`PublicKeyCredential…OptionsJSON`), and the browser's answer as JSON. */
export const WebAuthnJSON = z.record(z.string(), z.unknown());
export const PasskeyName = z.string().trim().min(1).max(64);
export const PasskeySignIn = z.object({ pending: z.string().min(20).max(200), response: WebAuthnJSON });
export const PasskeySetup = PasskeySignIn.extend({ name: PasskeyName });
export const PasskeyAdd = z.object({ response: WebAuthnJSON, name: PasskeyName });
export const PasskeyRename = z.object({ name: PasskeyName });

/** GET /v1/admin/me/security: how the signed-in person signs in. */
export const MySecurity = z.object({
  password: z.boolean(),
  passwordChangedAt: Timestamp.nullable(),
  sso: z.boolean(),
  /** The organization allows passwords. */
  localPasswords: z.boolean(),
  /** An owner or admin with a password must use a second factor. */
  secondFactorRequired: z.boolean(),
  secondFactorDueAt: Timestamp.nullable(),
  totp: z.object({ confirmedAt: Timestamp.nullable() }).nullable(),
  secondFactors: z.array(z.enum(["totp", "passkey"])),
  /** Passkeys made for this address of the console. */
  passkeys: z.array(z.object({ id: Id, name: z.string(), createdAt: Timestamp, lastUsedAt: Timestamp.nullable() })),
  recoveryCodesLeft: z.number().int(),
  sessions: z.array(
    z.object({
      method: z.enum(["sso", "password"]),
      factor: SecondFactorMethod.nullable(),
      createdAt: Timestamp,
      lastSeenAt: Timestamp,
      ip: z.string().nullable(),
      userAgent: z.string().nullable(),
      /** The session making this request. */
      current: z.boolean(),
      /** The session's public id (not a credential); left out for sessions opened before 1.0.52. */
      id: z.string().optional(),
      /** Held in the browser's cookie (the new console), not sent in Authorization (1.0.52). */
      browser: z.boolean().optional(),
    }),
  ),
});
export type MySecurity = z.infer<typeof MySecurity>;

// ---------------------------------------------------------------------------
// The console's session in the browser (1.0.52, where the new console is served: CONSOLE_PREVIEW; ADR 0008). An HttpOnly
// cookie the page cannot read; every request with it carries CONSOLE_HEADER (value "1") and, to /v1/admin,
// CONSOLE_SESSION_HEADER with the session's public id. Refusals carry `details.reason`: console_header, fetch_site,
// origin (+ `expected`), session_ended, session_changed (+ `session`), cookie_ambiguous, json_required,
// credential_invalid, confirm_unavailable, confirm_required (+ `action`, `methods`), step_up (+ `methods`),
// cookie_only, support_ended (the support session the tab names is over; the operator's own is not).
// ---------------------------------------------------------------------------

/** Sent with every request of a console page (the value is "1"): a page of another site cannot send it. */
export const CONSOLE_HEADER = "x-m-ai-a-console";
/**
 * The public id of the session the tab believes it is in, with every request to /v1/admin on the cookie. An operator's
 * tab inside a customer's console names its support session instead (SupportSessionStarted.session).
 */
export const CONSOLE_SESSION_HEADER = "x-m-ai-a-session";
/**
 * With POST /v1/admin/logout (the value is "1"): the session ends and the browser's cookie stays as it is. For a sign-out
 * asked again in the background: someone else may have signed in meanwhile, and a late answer would clear their cookie.
 */
export const CONSOLE_KEEP_COOKIE_HEADER = "x-m-ai-a-keep-cookie";

/**
 * Calls that give or widen a way in: on a session in the cookie, each is refused (`403`, `reason: confirm_required`,
 * `action`) until the person confirms it with POST /v1/admin/session/confirm, which binds the proof to this exact
 * request. Sessions and keys sent in Authorization are never asked.
 */
export const ConfirmAction = z.enum([
  "keys.create",
  "sso.change",
  "sso.remove",
  "settings.local-passwords",
  "users.invite",
  "users.grant",
  "users.password-link",
  "users.second-factor-reset",
  "widgets.create",
  "widgets.identity-secret",
  "channels.reveal",
  "me.password",
  "me.totp",
  "me.passkeys",
  "me.recovery-codes",
  "platform.key",
  "platform.operator",
  "platform.tenant-delete",
  "platform.tenant-suspend",
  "platform.recovery",
  "platform.support",
  "support.approve",
  "support.policy",
]);
export type ConfirmAction = z.infer<typeof ConfirmAction>;

/** GET /auth/console-session: the cookie's session, or null. */
export const ConsoleSessionProbe = z.object({ session: ConsoleSessionInfo.nullable() });
export type ConsoleSessionProbe = z.infer<typeof ConsoleSessionProbe>;
/** The answer of a call that set the cookie (the token itself is only in Set-Cookie). */
export const ConsoleSessionStarted = z.object({ session: ConsoleSessionInfo });
export type ConsoleSessionStarted = z.infer<typeof ConsoleSessionStarted>;
/** POST /auth/console-session/key. */
export const ConsoleKeySignIn = z.object({ key: z.string().trim().min(1).max(200) });
/** POST /v1/admin/session/confirm: the request about to be repeated, exactly, and one proof. */
export const ConfirmInput = z.object({
  method: z.enum(["POST", "PUT", "PATCH", "DELETE"]),
  /** The path as it will be requested, with its query, e.g. `/v1/admin/users/usr_…`. */
  path: z.string().min(4).max(2000).regex(/^\/v1\//, "a path of the API, starting with /v1/"),
  /** The JSON body as it will be sent; left out or null when it has none. Compared by value (key order and spacing do not matter). */
  body: z.unknown().optional(),
  code: z.string().trim().max(40).optional(),
  password: PasswordText.optional(),
  key: z.string().trim().max(200).optional(),
});
export type ConfirmInput = z.infer<typeof ConfirmInput>;

// ---------------------------------------------------------------------------
// Evaluations: test suites of questions with expectations, run against an
// assistant to measure answer quality and catch regressions.
// ---------------------------------------------------------------------------

/** What the assistant should do with a question. */
export const EvalOutcome = z.enum(["answer", "refuse", "handoff"]);
export type EvalOutcome = z.infer<typeof EvalOutcome>;

const Phrase = z.string().trim().min(1).max(300);
const EvalCaseFields = {
  question: z.string().trim().min(1).max(4000),
  /** Reference answer. When set, a model judges the answer against it (correctness and completeness, 1-5). */
  expectedAnswer: z.string().trim().min(1).max(8000).nullable(),
  /** Phrases the answer must contain (case-insensitive). */
  mustInclude: z.array(Phrase).max(20),
  /** Phrases the answer must not contain. */
  mustNotInclude: z.array(Phrase).max(20),
  /** Each entry must match a cited source: its URL, document id, or part of its title. */
  expectedSources: z.array(z.string().trim().min(1).max(2048)).max(10),
  /** Expected behaviour; null = not checked. */
  expectedOutcome: EvalOutcome.nullable(),
  /** Access groups the simulated visitor has (besides `public`), for restricted knowledge. */
  access: z.array(AccessTag).max(20),
  tags: z.array(z.string().trim().min(1).max(40)).max(10),
  /** Earlier turns of the conversation, oldest first, to test follow-up questions (multi-turn cases). */
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().trim().min(1).max(8000) })).max(20),
};
export const EvalCaseInput = z.object({
  question: EvalCaseFields.question,
  expectedAnswer: EvalCaseFields.expectedAnswer.default(null),
  mustInclude: EvalCaseFields.mustInclude.default([]),
  mustNotInclude: EvalCaseFields.mustNotInclude.default([]),
  expectedSources: EvalCaseFields.expectedSources.default([]),
  expectedOutcome: EvalCaseFields.expectedOutcome.default(null),
  access: EvalCaseFields.access.default([]),
  tags: EvalCaseFields.tags.default([]),
  history: EvalCaseFields.history.default([]),
  /** The question was copied from what a visitor wrote: personal data in it is masked before saving. */
  fromVisitor: z.boolean().optional(),
});
export type EvalCaseInput = z.infer<typeof EvalCaseInput>;
export const EvalCasePatch = z.object(EvalCaseFields).partial();
/** Add one case or many (import). */
export const EvalCasesInput = z.object({ cases: z.array(EvalCaseInput).min(1).max(500) });
export const EvalCase = z.object({ id: Id, ...EvalCaseFields, createdAt: Timestamp, updatedAt: Timestamp });
export type EvalCase = z.infer<typeof EvalCase>;
export const EvalCaseList = z.object({ items: z.array(EvalCase) });

export const EvalRunStatus = z.enum(["queued", "running", "completed", "failed", "cancelled"]);
export const EvalRun = z.object({
  id: Id,
  suiteId: Id,
  assistantId: Id,
  /** Assistant configuration version the run used. */
  assistantVersion: z.number().int(),
  /** True when the run was asked for that version explicitly (otherwise it used the current configuration). */
  pinnedVersion: z.boolean(),
  status: EvalRunStatus,
  /** Questions of the run; once it is completed, those still in the suite, as `passed` and `score` (a deleted question takes its results along). */
  total: z.number().int(),
  completed: z.number().int(),
  passed: z.number().int(),
  /** Mean case score, 0..1 (null until a case finishes). */
  score: z.number().nullable(),
  /** Whether reference answers were scored by a model judge. */
  judge: z.boolean(),
  inputTokens: z.number().int(),
  outputTokens: z.number().int(),
  error: z.string().nullable(),
  createdBy: z.string().nullable(),
  createdAt: Timestamp,
  startedAt: Timestamp.nullable(),
  finishedAt: Timestamp.nullable(),
});
export type EvalRun = z.infer<typeof EvalRun>;
export const EvalRunList = z.object({ items: z.array(EvalRun) });
export const EvalRunInput = z.object({
  /** Run the suite against another assistant (e.g. a copy with new instructions) to compare. Default: the suite's assistant. */
  assistantId: Id.optional(),
  /** Run against a saved version of the assistant from its history instead of the current configuration. */
  version: z.number().int().positive().optional(),
  /** Score reference answers with a model judge (uses model tokens). */
  judge: z.boolean().default(true),
});

export const EvalCheck = z.object({
  name: z.enum(["must_include", "must_not_include", "sources", "outcome", "judge"]),
  passed: z.boolean(),
  /** 0..1 */
  score: z.number(),
  /** The result in English words (kept for older clients). */
  detail: z.string().nullable(),
  /**
   * The result as a stable code with its values (1.0.42; absent in older results), so clients can
   * word it themselves: `missing_terms` {terms}, `forbidden_terms` {terms}, `sources_not_cited`
   * {sources}, `wrong_outcome` {expected, got}, `judge_score` {score (1-5), reason?},
   * `lexical_match` {percent, judge?}: key terms compared without a model; `judge` (1.0.43) when a judge
   * model exists but gave no score, why: `failed`, `timeout` or `no_score` (its reply had none; then
   * `reply` holds the reply's first 200 characters, 1.0.43).
   * null when a check passed with nothing to add.
   */
  code: z.enum(["missing_terms", "forbidden_terms", "sources_not_cited", "wrong_outcome", "judge_score", "lexical_match"]).nullable().optional(),
  params: z.record(z.string(), z.unknown()).optional(),
});
export const EvalResult = z.object({
  caseId: Id,
  question: z.string(),
  answer: z.string(),
  citations: z.array(z.object({ index: z.number().int(), title: z.string(), url: z.string().nullable(), documentId: z.string() })),
  outcome: EvalOutcome,
  guardrail: GuardrailKind.nullable(),
  passed: z.boolean(),
  score: z.number(),
  checks: z.array(EvalCheck),
  latencyMs: z.number().int(),
  inputTokens: z.number().int(),
  outputTokens: z.number().int(),
  error: z.string().nullable(),
  /** The same case in the previous completed run of this suite, for regressions. */
  previous: z.object({ passed: z.boolean(), score: z.number() }).nullable(),
});
export type EvalResult = z.infer<typeof EvalResult>;
export const EvalRunDetail = EvalRun.extend({ previousRunId: Id.nullable(), results: z.array(EvalResult) });
export type EvalRunDetail = z.infer<typeof EvalRunDetail>;

export const EvalSuite = z.object({
  id: Id,
  ...ExampleMark,
  name: z.string(),
  description: z.string(),
  assistantId: Id,
  caseCount: z.number().int(),
  lastRun: EvalRun.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type EvalSuite = z.infer<typeof EvalSuite>;
export const EvalSuiteList = z.object({ items: z.array(EvalSuite) });
export const EvalSuiteInput = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().max(1000).default(""),
  assistantId: Id,
});
export const EvalSuitePatch = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().max(1000),
  assistantId: Id,
}).partial();

// ---------------------------------------------------------------------------
// Platform API (`/v1/platform/*`): operators of a multi-tenant installation
// create, suspend and delete tenants. Authenticated with PLATFORM_ADMIN_TOKEN.
// ---------------------------------------------------------------------------

export const TenantStatus = z.enum(["active", "suspended"]);
export const Tenant = z.object({
  id: Id,
  name: z.string(),
  /** Your own identifier for this tenant (customer or billing account id). Unique. */
  externalId: z.string().nullable(),
  status: TenantStatus,
  /** Free-form labels for your own systems (plan, region…). */
  metadata: z.record(z.string(), z.string()),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  suspendedAt: Timestamp.nullable(),
  /** Usage over the last 30 days: conversations stored; tokens of the last 30 UTC days from the usage ledger, deleted conversations included. */
  usage: z.object({ conversations: z.number().int(), inputTokens: z.number().int(), outputTokens: z.number().int() }),
  ...TenantLifecycleFields,
});
export type Tenant = z.infer<typeof Tenant>;
export const TenantList = z.object({ items: z.array(Tenant), nextCursor: z.string().nullable() });
const Metadata = z.record(z.string().regex(/^[\w.-]{1,64}$/, "letters, digits, _ . -"), z.string().max(500)).refine((m) => Object.keys(m).length <= 30, "at most 30 keys");
export const TenantInput = z.object({
  name: z.string().trim().min(1).max(200),
  externalId: z.string().trim().min(1).max(200).nullable().default(null),
  metadata: Metadata.default({}),
  /** Name of the first admin API key, returned once in the response. */
  adminKeyName: z.string().trim().min(1).max(100).default("bootstrap"),
});
export const TenantPatch = z.object({
  name: z.string().trim().min(1).max(200),
  externalId: z.string().trim().min(1).max(200).nullable(),
  metadata: Metadata,
  /** Suspended tenants' widgets, admin API, console and MCP endpoint stop working; their data is kept. */
  status: TenantStatus,
  ...TenantLifecyclePatch,
}).partial();
export const CreatedTenant = z.object({ tenant: Tenant, adminKey: z.string() });
export const PlatformKeyInput = z.object({ name: z.string().trim().min(1).max(100).default("break-glass") });

/** What happened while one answer was produced, for debugging in the console. */
export const RunTrace = z.object({
  runId: Id,
  status: z.enum(["queued", "running", "completed", "failed", "cancelled"]),
  questionMessageId: Id,
  answerMessageId: Id.nullable(),
  modelAlias: z.string(),
  deploymentId: z.string().nullable(),
  /**
   * The model of `deploymentId` in words, as read now (1.0.47): `name` as its provider calls it (`claude-haiku-5-5`;
   * `extractive` for the quotes-only mode); `provider` the known cloud service it runs on (Anthropic, OpenAI…), null
   * for any other or where it would only repeat `name`; `connection` the name of the organization's console connection,
   * shown whenever another of its connections (disabled ones too) has the same model on the same service (or on none
   * known), else only where it says more than the model and the service; null for the quotes-only mode, the server's
   * own deployments and ids no longer known. `kind` as in the usage report. One no longer known (a connection deleted
   * since) is `kind: "other"` with its id as `name`. null without a deployment.
   */
  model: z.object({ name: z.string(), provider: z.string().nullable(), connection: z.string().nullable(), kind: ModelKind }).nullable().optional(),
  assistantVersion: z.number().int(),
  createdAt: Timestamp,
  durationMs: z.number().int().nullable(),
  firstTokenMs: z.number().int().nullable(),
  /** Where the run's time went, in ms (null on runs before 1.0.41). */
  timings: z
    .object({
      queueMs: z.number().nullable(),
      rewriteMs: z.number().nullable(),
      retrievalMs: z.number().nullable(),
      rerankMs: z.number().nullable(),
      firstTokenMs: z.number().nullable(),
      totalMs: z.number().nullable(),
      /** Deployments that failed before their first token; the next one took over. */
      failovers: z.array(
        z.object({
          deployment: z.string(),
          error: z.string(),
          /** `helper`: a helper call (query rewrite, safety check, suggestions, handoff summary), not the answer. Absent before 1.0.42 = answer. */
          phase: z.enum(["answer", "helper"]).optional(),
        }),
      ),
      /** Tokens of the helper calls per deployment (1.0.42); they are included in `usage`. */
      helpers: z.array(z.object({ deployment: z.string(), inputTokens: z.number().int(), outputTokens: z.number().int() })).optional(),
      /** Why the extractive mode answered, if it did. */
      extractive: z.enum(["budget", "model", "none"]),
    })
    .nullable(),
  usage: z.object({ inputTokens: z.number().int(), outputTokens: z.number().int() }),
  retrievalQuery: z.string().nullable(),
  /**
   * Passages given to the model (after extra searches, the final set). Since 1.0.59 those of the pages the answer cites
   * come first, in its order, with `cited`; an answer that only quotes may give a text from another page than the one
   * found, and that page is listed too.
   */
  sources: z.array(z.object({
    index: z.number().int(),
    documentId: z.string(),
    title: z.string(),
    url: z.string().nullable(),
    snippet: z.string(),
    /**
     * The knowledge source whose document it is, for who may read its text there (1.0.59: `GET
     * /v1/admin/sources/{id}/documents/{docId}`); null when the document is gone since. Absent otherwise.
     */
    sourceId: z.string().nullable().optional(),
    /** The number the answer cites its page by (1.0.59). Absent when the answer does not cite it. */
    cited: z.number().int().optional(),
  })),
  tools: z.array(z.object({
    callId: z.string(),
    name: z.string(),
    title: z.string().nullable(),
    /** Asked the visitor first (confirmation) or ran in the page (client). */
    kind: z.enum(["server", "confirmation", "client"]),
    startedMs: z.number().int(),
    durationMs: z.number().int().nullable(),
    isError: z.boolean().nullable(),
    /** The step may have been done, but no clear answer came back (1.0.57); `isError` is true too. Absent otherwise. */
    outcome: z.literal("unknown").optional(),
  })),
  handoff: z.boolean(),
  /** The run offered the visitor a person (the Yes/No card, 1.0.47) instead of handing over. Absent otherwise. */
  handoffProposed: z.boolean().optional(),
  /**
   * With `handoffProposed` (1.0.54): the offer came while nobody from the team could answer, so the card told the visitor
   * so and offered to leave the request for the team instead of asking whether to talk to a person. Absent otherwise.
   */
  handoffAway: z.literal(true).optional(),
  guardrail: z.object({ kind: GuardrailKind, detail: z.string().nullable() }).nullable(),
  error: z.object({ code: z.string(), message: z.string().nullable() }).nullable(),
  /** Every event except text deltas, with its time from the start of the run. */
  timeline: z.array(z.object({ seq: z.number().int(), type: z.string(), atMs: z.number().int() })),
  deltaCount: z.number().int(),
});
export type RunTrace = z.infer<typeof RunTrace>;
export const RunTraceList = z.object({ items: z.array(RunTrace) });

// ---------------------------------------------------------------------------
// Playbooks
// ---------------------------------------------------------------------------

/**
 * A procedure written in plain language (refunds, onboarding, troubleshooting a device).
 * The model sees each playbook's name and description, and reads the steps only when a
 * request matches, so many playbooks cost little context.
 */
export const Playbook = z.object({
  id: Id,
  /** Identifier the model uses to open it, e.g. `refund_request`. */
  name: z.string(),
  title: z.string(),
  /** When to use it, for the model. Be specific. */
  description: z.string(),
  /** The steps, conditions and wording to follow. Markdown. May refer to tools by name. */
  instructions: z.string(),
  enabled: z.boolean(),
  /** See Revision (1.0.52). */
  revision: Revision.default(0),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type Playbook = z.infer<typeof Playbook>;
const PlaybookFields = {
  name: z.string().regex(/^[a-z][a-z0-9_-]{1,63}$/, "lowercase letters, digits, _ and -, starting with a letter"),
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().min(10).max(1000),
  instructions: z.string().trim().min(1).max(20000),
  enabled: z.boolean(),
};
export const PlaybookInput = z.object({ ...PlaybookFields, enabled: PlaybookFields.enabled.default(true) });
export type PlaybookInput = z.infer<typeof PlaybookInput>;
export const PlaybookPatch = z.object(PlaybookFields).partial().extend(EditRevision);

// ---------------------------------------------------------------------------
// Assistant templates: starting points for common uses (customer support, an
// online store, developer docs, an internal helpdesk…). Every field can be
// changed after creating the assistant.

export const TemplateLocale = z.enum(["en", "it", "zh"]);
export const TemplateQuery = z.object({
  /** Language of the visitor-facing texts (greeting, suggestions, hint); English when absent. */
  locale: TemplateLocale.optional(),
});
export const AssistantTemplate = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  /** Who typically uses it, e.g. "SaaS products, apps, subscription services". */
  fitsFor: z.string(),
  /** Fields for POST /v1/admin/assistants (add name, sourceIds and the rest). */
  assistant: z.object({
    instructions: z.string(),
    greeting: z.string(),
    suggestions: z.array(z.string()),
    placeholder: z.string().nullable(),
    disclaimer: z.string().nullable(),
    handoff: HandoffConfig,
    style: AnswerStyle,
    blockedTopics: z.array(z.string()),
    /** Refuse harmful requests (guardrails.moderation); absent = the form's default. Added in 1.0.43. */
    moderation: z.boolean().optional(),
    /** Refuse attempts to override the instructions (guardrails.promptInjection); absent = the form's default. */
    promptInjection: z.boolean().optional(),
    /** Mask personal data; absent = the form's default. */
    redactPii: z.boolean().optional(),
    /** The refusal message in this language; absent = the built-in one. */
    refusalMessage: z.string().optional(),
  }),
  /**
   * Who the template's sites serve, as readiness tags (for example `minors`: some visitors may be under age).
   * Checks with a tag apply only to assistants created from a template that has it. Added in 1.0.43.
   */
  tags: z.array(z.string()).optional(),
  /** Suggested widget texts. */
  /** Suggested widget settings: the hint message, the help center tabs, attachments (images and files). */
  widget: z.object({ teaser: z.string().nullable(), helpCenter: z.boolean(), attachments: z.boolean() }),
  /** 1.0.55: the word for groups that Quick setup sets while the organization has none (`offices` for public services). */
  teams: z.object({ label: TeamLabel }).optional(),
});
export type AssistantTemplate = z.infer<typeof AssistantTemplate>;

// ---------------------------------------------------------------------------
// Readiness check: what a widget still needs before visitors use it. One list of
// checks on the server (apps/server/src/readiness/checks.ts); the console words
// each by its id and reason. There is no publish step: it is advice, never a gate.
// ---------------------------------------------------------------------------

/** `blocking`: the widget should not go live without it; `advice`: worth doing. */
export const ReadinessSeverity = z.enum(["blocking", "advice"]);
export type ReadinessSeverity = z.infer<typeof ReadinessSeverity>;
/** `ok`: done; `todo`: open; `confirmed`: a person confirmed it (manual items, or an open item accepted as intended). */
export const ReadinessState = z.enum(["ok", "todo", "confirmed"]);
export type ReadinessState = z.infer<typeof ReadinessState>;

/** Who confirmed an item by hand, and when. */
export const ReadinessConfirmation = z.object({
  /** The console user's name or e-mail, or the API key's name. */
  by: z.string().nullable(),
  at: Timestamp,
  note: z.string().nullable(),
  /** `widget`: for this widget only; `tenant`: for every widget of the organization. */
  scope: z.enum(["widget", "tenant"]),
  /**
   * True when what it confirmed has changed since (the notice's text, the privacy address, the models the
   * assistant uses…, as each check lists in docs/operations.md): the item is open again until a person confirms it
   * again; one for later (`later`) stays confirmed and can be confirmed again as it is now. A confirmation from before
   * 1.0.43 does not say what it covered: true, except for one for later (1.0.57). Absent before 1.0.43.
   */
  outdated: z.boolean().optional(),
});
export type ReadinessConfirmation = z.infer<typeof ReadinessConfirmation>;

export const ReadinessItem = z.object({
  /** Stable check id (docs/operations.md lists them); new checks may appear in any release. */
  id: z.string(),
  severity: ReadinessSeverity,
  state: ReadinessState,
  /** Decided by a person, never by the server: open until an admin confirms it. */
  manual: z.boolean(),
  /** A computed result an admin may accept as intended while it is open (for example answers with quotes only). */
  confirmable: z.boolean(),
  /** The audience or sector tags that made it apply (empty: applies to every widget). */
  tags: z.array(z.string()),
  /** Why it is open or what was found, as a stable code per check; null when there is nothing to add. */
  reason: z.string().nullable(),
  /** Values for the wording: names, dates, counts. */
  params: z.record(z.string(), z.unknown()),
  /** Where it is fixed: a console page (`#/<page>`) and the item to open there, if any. */
  fix: z.object({ page: z.string(), id: z.string().nullable() }),
  /**
   * For later (1.0.57): nothing waits for it. Shown apart from the rest, never counted in `open`, and once confirmed it
   * stays `confirmed` (`confirmation.outdated` still says when what it covered has changed since). Absent: an ordinary item.
   */
  later: z.boolean().optional(),
  /** The confirmation that holds (state `confirmed`), or one that no longer does (`outdated: true`, state `todo`); null otherwise. */
  confirmation: ReadinessConfirmation.nullable(),
  /**
   * What a confirmation given now would cover, for an item a person can confirm now (manual or confirmable, and open; one
   * for later also while its confirmation is `outdated`, 1.0.57); null otherwise. Send it back with the confirmation: it
   * then covers what was shown.
   */
  fingerprint: z.string().nullable(),
  /**
   * How many times the item was confirmed or withdrawn (0: never). Send it back with a confirmation or a
   * withdrawal: once another one was recorded since, nothing is recorded (409 `changed`).
   */
  revision: z.number().int().min(0),
});
export type ReadinessItem = z.infer<typeof ReadinessItem>;

export const WidgetReadiness = z.object({
  widgetId: Id,
  ...ExampleMark,
  widgetName: z.string(),
  /** `website` or `channel`, which has a page of its own in the console (1.0.53; absent before: read it as `website`). */
  widgetKind: WidgetKind.optional(),
  assistantId: Id,
  assistantName: z.string(),
  /** No blocking item is open. */
  ready: z.boolean(),
  open: z.object({ blocking: z.number().int(), advice: z.number().int() }),
  /** Open blocking items first, then open advice, then the rest, then those for later; each group in the checks' order. */
  items: z.array(ReadinessItem),
  checkedAt: Timestamp,
});
export type WidgetReadiness = z.infer<typeof WidgetReadiness>;
export const ReadinessList = z.object({ items: z.array(WidgetReadiness) });
export const ReadinessQuery = z.object({
  /** Only the widgets of this assistant. */
  assistantId: Id.optional(),
  tz: ViewerTimeZone,
});
export const WidgetReadinessQuery = z.object({ tz: ViewerTimeZone });
const ReadinessCheckId = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/, "a readiness check id such as privacy_review");
/** The item's `revision` as it was shown. */
const ReadinessRevision = z.number().int().min(0).max(2_147_483_647);
export const ReadinessConfirmInput = z.object({
  check: ReadinessCheckId,
  /** The item's `fingerprint` as it was shown: when the item changed since, 409 `changed` and nothing is recorded. */
  fingerprint: z.string().min(1).max(128),
  /** The item's `revision` as it was shown: once a confirmation or a withdrawal was recorded since, 409 `changed` and nothing is recorded. */
  revision: ReadinessRevision,
  /** For example who decided and on which document ("DPO, opinion of 2027-01-10"). */
  note: z.string().trim().max(500).nullable().default(null),
});
export type ReadinessConfirmInput = z.infer<typeof ReadinessConfirmInput>;
export const ReadinessWithdrawInput = z.object({
  check: ReadinessCheckId,
  /** The item's `revision` as it was shown: when another confirmation was recorded since, 409 `changed` and that one is kept. */
  revision: ReadinessRevision,
});
