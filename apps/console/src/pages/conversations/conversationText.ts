/**
 * Conversations in words, as the classic console says them (views/conversations.js, views/answers.js): how a request
 * for a person ended and how long the visitor waited, an answer's state, whether an answer only handed over or offered
 * a person, what "Correct this answer" starts from, and a visitor's file name as it is shown and saved.
 */
import type { AdminConversation, Attachment, ConversationNote, Message, RunTrace } from "@m-ai-a/protocol";
import { msg, type I18n } from "@m-ai-a/ui/i18n";
import type { Formats } from "../../format";
import { withoutCitations } from "../../knowledge/answers";
import { dateTime, elapsed, isOne, maskedText, sentences } from "../../words";

type Words = Pick<I18n, "t" | "lang">;

/** Visitor kinds as the API names them. */
const SUBJECT_KINDS: Record<string, string> = { user: msg("signed in"), anonymous: msg("anonymous") };

/** A visitor's kind in words, before their id; none when the id says it itself («anon:…», the id Settings erases by). */
export function visitorKind(t: I18n["t"], c: Pick<AdminConversation, "subjectKind" | "subjectId">): string | null {
  if (c.subjectKind === "anonymous" && c.subjectId.startsWith("anon:")) return null;
  return SUBJECT_KINDS[c.subjectKind] ? t(SUBJECT_KINDS[c.subjectKind]!) : c.subjectKind;
}

const MESSAGE_STATUS: Record<string, string> = { streaming: msg("in progress"), failed: msg("error"), cancelled: msg("stopped") };

/** An answer's (or a run's) state; one stopped by a pause of the widget (its run's code) says so, apart from one the visitor stopped. */
export function answerState(t: I18n["t"], status: string, trace: RunTrace | undefined): string {
  if (status === "cancelled" && trace?.error?.code === "widget_paused") return t("stopped by the pause");
  return MESSAGE_STATUS[status] ? t(MESSAGE_STATUS[status]) : status;
}

/**
 * How the latest request for a person ended, in words: closed by the team, with when and by whom (1.0.55), else that
 * nobody joined or the visitor cancelled it (1.0.47); null while it is open (also handed back: it waits again).
 */
export function endedText({ t, lang }: Words, c: Pick<AdminConversation, "handoffEnded" | "handoffResolvedAt" | "handoffResolvedBy">): string | null {
  if (c.handoffEnded === "resolved") {
    if (!c.handoffResolvedAt) return t("Resolved request");
    const at = dateTime(lang, c.handoffResolvedAt);
    return c.handoffResolvedBy ? t("Resolved by {0}: {1}", c.handoffResolvedBy, at) : t("Resolved: {0}", at);
  }
  return c.handoffEnded === "expired" ? t("Nobody joined in time") : c.handoffEnded === "cancelled" ? t("Cancelled by the visitor") : null;
}

/**
 * A request for a person in the list, short (when and by whom are in the conversation): how it ended, else who handles
 * it, else that it waits for a person, in the warning colour only when nobody came. Null without a request.
 */
export function requestState(
  t: I18n["t"],
  c: Pick<AdminConversation, "handoffRequestedAt" | "handoffEnded" | "mode" | "assignee">,
): { text: string; tone: "success" | "neutral" | "warning" } | null {
  if (!c.handoffRequestedAt) return null;
  if (c.handoffEnded === "resolved") return { text: t("Resolved request"), tone: "success" };
  if (c.handoffEnded === "cancelled") return { text: t("Cancelled by the visitor"), tone: "neutral" };
  if (c.handoffEnded === "expired") return { text: t("Nobody joined in time"), tone: "warning" };
  if (c.mode === "human") return { text: c.assignee?.name ? t("Handled by {0}", c.assignee.name) : t("Handled by someone on the team"), tone: "neutral" };
  return { text: t("Handoff requested"), tone: "warning" };
}

/** A request's number as colleagues say it to each other (1.0.58): «#128». It is a name: no thousands separator. */
export const numberText = (t: I18n["t"], c: Pick<AdminConversation, "requestNumber">): string | null => (c.requestNumber ? t("#{0}", String(c.requestNumber)) : null);

/** The Inbox's view an open request is in (waiting for a person, or taken over); null for none, or one that ended. */
export function inboxTab(c: Pick<AdminConversation, "waitingSince" | "mode" | "handoffEnded">): "waiting" | "active" | null {
  if (c.mode === "human") return c.handoffEnded ? null : "active";
  return c.waitingSince ? "waiting" : null;
}

/** How long the visitor waited for the latest request that ended (1.0.47); null while waiting or when not known. */
export function waitedText(w: Words, c: Pick<AdminConversation, "handoffWaitedSeconds">): string | null {
  const s = c.handoffWaitedSeconds;
  if (typeof s !== "number") return null;
  return w.t("waited {0}", s < 60 ? w.t("less than a minute") : elapsed(w.lang, s * 1000));
}

/**
 * Since when a request has waited: while the visitor waits with a limit, since they asked (also when they asked again
 * after a hand-back); else since it is in the queue (the request, or the last hand-back).
 */
export function waitedSince(c: AdminConversation): string | null {
  return (!c.handoffEnded && c.handoffExpiresAt && c.handoffAskedAt) || c.waitingSince || null;
}

/**
 * The latest request in words: how long it has waited so far and when that ends; else who handles it, or how it ended,
 * and how long the visitor waited.
 */
export function waitState(w: Words, c: AdminConversation, now = Date.now()): string {
  const since = waitedSince(c);
  if (c.waitingSince && c.mode !== "human" && since) {
    const ends = c.handoffExpiresAt
      ? w.t("ends at {0} if nobody joins", new Date(c.handoffExpiresAt).toLocaleTimeString(w.lang, { hour: "2-digit", minute: "2-digit" }))
      : null;
    return [w.t("waiting for {0}", elapsed(w.lang, now - Date.parse(since))), ends].filter(Boolean).join(" · ");
  }
  const by = c.mode === "human" ? (c.assignee?.name ? w.t("handled by {0}", c.assignee.name) : w.t("handled by someone on the team")) : null;
  return [by, endedText(w, c), waitedText(w, c)].filter(Boolean).join(" · ");
}

/** The messages in their order with the colleagues' notes among them (1.0.58), each before the first message written after it. */
export function withNotes(messages: readonly Message[], notes: readonly ConversationNote[]): (Message | ConversationNote)[] {
  const rest = [...notes];
  const out: (Message | ConversationNote)[] = [];
  for (const m of messages) {
    while (rest[0] && rest[0].createdAt < m.createdAt) out.push(rest.shift()!);
    out.push(m);
  }
  return [...out, ...rest];
}

/** An answer without text whose run handed the conversation to a person: the visitor saw only the handoff message. */
export const handedOver = (m: Message, trace: RunTrace | undefined): boolean =>
  m.role === "assistant" && !m.author && m.status === "complete" && !m.content.trim() && Boolean(trace?.handoff);

/** The assistant offered the visitor a person (the card with Yes and No, 1.0.47): not an answer. */
export const offeredPerson = (m: Message): boolean => m.role === "assistant" && !m.author && Boolean(m.handoffProposed);

/** The visitor's question a message answers: their message nearest before it, in readable words; "" when there is none. */
export const questionBefore = (t: I18n["t"], messages: readonly Message[], i: number): string => maskedText(t, messages.slice(0, i).findLast((x) => x.role === "user")?.content ?? "");

/**
 * What "Correct this answer" starts from on the message at `i`, as the classic console's correctButton
 * (views/answers.js), for Conversations and the Inbox; null where a message has no such button. Only an assistant's own
 * reply (not a person's of the team) that a run wrote and that completed, neither a handoff alone nor an offer of a
 * person: a line no run wrote is fixed («I passed your request on…»), and answers no question. The question is
 * the visitor's message nearest before it, in readable words ("" when there is none: the button still shows); the
 * reply is a starting point only when it cites the knowledge, without its citation marks. The caller checks
 * knowledge:write, and saves the question as a visitor's words (fromVisitor), which the server masks.
 */
export function correction(t: I18n["t"], messages: readonly Message[], i: number, trace: RunTrace | undefined): { question: string; answer: string } | null {
  const m = messages[i];
  if (!m || m.role !== "assistant" || m.author || !m.runId || m.status !== "complete" || handedOver(m, trace) || offeredPerson(m)) return null;
  return { question: questionBefore(t, messages, i), answer: m.citations.length ? withoutCitations(m.content) : "" };
}

/** The extensions each stored type may keep (attachments/names.ts); the first is the one a name gets otherwise. */
const FILE_EXTENSIONS: Record<string, string[]> = {
  "image/png": ["png"],
  "image/jpeg": ["jpg", "jpeg", "jpe", "jfif"],
  "image/gif": ["gif"],
  "image/webp": ["webp"],
  "application/pdf": ["pdf"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ["docx"],
  "text/markdown": ["md", "markdown"],
  "text/csv": ["csv"],
  "text/plain": ["txt", "text", "log", "tsv", "json", "yaml", "yml", "rst", "adoc"],
};

/**
 * A visitor's file name as shown and saved here, as the server serves it (1.0.50): no control characters or marks that
 * reverse the text ("Fattura_<U+202E>fdp.exe" would show as "Fattura_exe.pdf"), and the extension of the stored type,
 * so the copy saved opens as what the server checked.
 */
export function attachmentName(a: Pick<Attachment, "name" | "mediaType">): string {
  const n = String(a.name ?? "")
    .replace(/[\\/]+/g, "_")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f؜‎‏‪-‮⁦-⁩]/g, "")
    .trim()
    .replace(/[.\s]+$/, "");
  const allowed = FILE_EXTENSIONS[a.mediaType];
  if (!n || !allowed) return n;
  const ext = /\.([^.]*)$/.exec(n);
  if (ext && allowed.includes(ext[1]!.toLowerCase())) return n;
  const base = ext && /^[a-z0-9]{1,10}$/i.test(ext[1]!) && /[a-z]/i.test(ext[1]!) ? n.slice(0, ext.index) : n;
  return `${base || "file"}.${allowed[0]}`;
}

/** Periods of the "Last activity" filter, in days (1 = since midnight); 0 = any time. */
export const ACTIVITY_PERIODS = [
  [0, msg("Any time")],
  [1, msg("Today")],
  [7, msg("Last 7 days")],
  [30, msg("Last 30 days")],
] as const;

/** Since when a period of the filter counts: midnight today for 1, else so many days back; 0 for any time. */
export function activitySince(days: number, now = new Date()): number {
  if (!days) return 0;
  if (days === 1) return new Date(now).setHours(0, 0, 0, 0);
  return now.getTime() - days * 86_400_000;
}

/** The periods an export can cover, in days back from now: up to the most the API takes. */
export const EXPORT_PERIODS = [1, 7, 30, 90, 365] as const;

/**
 * The export's period for the list's (ACTIVITY_PERIODS): the same days; «Today», since midnight, is the last 24 hours,
 * which hold it whole; any time, which the API cannot export, starts at 30 days, its own default.
 */
export const exportDays = (listed: number): number => (EXPORT_PERIODS.some((d) => d === listed) ? listed : 30);

/** Guardrails by kind, as the classic Insights names them. */
export const GUARDRAIL_LABELS: Record<string, string> = {
  term: msg("Blocked term in the question"),
  topic: msg("Blocked topic"),
  harmful: msg("Harmful request (moderation)"),
  injection: msg("Prompt injection attempt"),
  answer_term: msg("Answer contained a blocked term (replaced)"),
};

/**
 * How many of the conversations loaded the activity filter shows («2 conversazioni su 2»), the noun in the number its
 * language gives it; with older ones not loaded (`more`), how to search those too.
 */
export function loadedText({ t, lang }: Words, f: Formats, shown: number, loaded: number, more: boolean): string {
  const one = isOne(lang, shown);
  const said =
    loaded === 1
      ? one
        ? t("1 of 1 conversation")
        : t("{0} of 1 conversation", f.num(shown))
      : one
        ? t("1 of {0} conversations", f.num(loaded))
        : t("{0} of {1} conversations", f.num(shown), f.num(loaded));
  return more ? sentences(lang, `${said}.`, t("Use Load more to search older ones.")) : said;
}
