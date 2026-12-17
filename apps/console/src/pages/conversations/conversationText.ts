/**
 * Conversations in words, as the classic console says them (views/conversations.js, views/answers.js): how a request
 * for a person ended and how long the visitor waited, an answer's state, whether an answer only handed over or offered
 * a person, what "Correct this answer" starts from, and a visitor's file name as it is shown and saved.
 */
import type { AdminConversation, Attachment, Insights, Message, RunTrace } from "@m-ai-a/protocol";
import { msg, type I18n } from "@m-ai-a/ui/i18n";
import type { Formats } from "../../format";
import { withoutCitations } from "../../knowledge/answers";
import { elapsed, isOne, maskedText } from "../../words";

type Words = Pick<I18n, "t" | "lang">;

/** Visitor kinds as the API names them. */
export const SUBJECT_KINDS: Record<string, string> = { user: msg("signed in"), anonymous: msg("anonymous") };

const MESSAGE_STATUS: Record<string, string> = { streaming: msg("in progress"), failed: msg("error"), cancelled: msg("stopped") };

/** An answer's (or a run's) state; one stopped by a pause of the widget (its run's code) says so, apart from one the visitor stopped. */
export function answerState(t: I18n["t"], status: string, trace: RunTrace | undefined): string {
  if (status === "cancelled" && trace?.error?.code === "widget_paused") return t("stopped by the pause");
  return MESSAGE_STATUS[status] ? t(MESSAGE_STATUS[status]) : status;
}

/** How the latest request for a person ended without one (1.0.47), in words; null otherwise. */
export function endedText(t: I18n["t"], c: Pick<AdminConversation, "handoffEnded">): string | null {
  return c.handoffEnded === "expired" ? t("Nobody joined in time") : c.handoffEnded === "cancelled" ? t("Cancelled by the visitor") : null;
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

/** The wait of the latest request in words: how long so far and when it ends, else how it ended and how long it took. */
export function waitState(w: Words, c: AdminConversation, now = Date.now()): string {
  const since = waitedSince(c);
  if (c.waitingSince && c.mode !== "human" && since) {
    const ends = c.handoffExpiresAt
      ? w.t("ends at {0} if nobody joins", new Date(c.handoffExpiresAt).toLocaleTimeString(w.lang, { hour: "2-digit", minute: "2-digit" }))
      : null;
    return [w.t("waiting for {0}", elapsed(w.lang, now - Date.parse(since))), ends].filter(Boolean).join(" · ");
  }
  return [endedText(w.t, c), waitedText(w, c)].filter(Boolean).join(" · ");
}

/** An answer without text whose run handed the conversation to a person: the visitor saw only the handoff message. */
export const handedOver = (m: Message, trace: RunTrace | undefined): boolean =>
  m.role === "assistant" && !m.author && m.status === "complete" && !m.content.trim() && Boolean(trace?.handoff);

/** The assistant offered the visitor a person (the card with Yes and No, 1.0.47): not an answer. */
export const offeredPerson = (m: Message): boolean => m.role === "assistant" && !m.author && Boolean(m.handoffProposed);

/**
 * The facts of a reply "Correct this answer" goes by, the same for a transcript's message and for a reply rated in
 * Insights (its facts from the server): `own`: the assistant wrote it (not a person of the team); `complete`: it was
 * written to the end; `empty`: it has no text; `handoff`: its run handed the conversation to a person;
 * `handoffProposed`: it offered the visitor a person; `cited`: it cites the knowledge.
 */
export interface ReplyFacts {
  own: boolean;
  complete: boolean;
  empty: boolean;
  handoff: boolean;
  handoffProposed: boolean;
  cited: boolean;
}

/**
 * The rules of the classic console's correctButton (views/answers.js): only an assistant's own reply that completed,
 * neither a handoff alone (no text, its run handed over) nor an offer of a person.
 */
export const correctable = (f: ReplyFacts): boolean => f.own && f.complete && !(f.empty && f.handoff) && !f.handoffProposed;

/** What "Correct this answer" starts from: the dialog's question, answer, assistant and the conversation behind them. */
export interface Correction {
  question: string;
  answer: string;
  assistantId: string | null;
  conversationId: string;
}

/**
 * What "Correct this answer" starts from on the message at `i` of a conversation of `assistantId`, for Conversations
 * and the Inbox; null where a message has no such button (correctable). The question is the visitor's message nearest
 * before it, in readable words ("" when there is none: the button still shows); the reply is a starting point only
 * when it cites the knowledge, without its citation marks. The caller checks knowledge:write, and saves the question as
 * a visitor's words (fromVisitor) from this conversation, so the server masks what the visitor wrote about themselves.
 */
export function correction(t: I18n["t"], messages: readonly Message[], i: number, trace: RunTrace | undefined, assistantId: string | null = null): Correction | null {
  const m = messages[i];
  if (!m || m.role !== "assistant") return null;
  const facts = { own: !m.author, complete: m.status === "complete", empty: !m.content.trim(), handoff: Boolean(trace?.handoff), handoffProposed: Boolean(m.handoffProposed), cited: m.citations.length > 0 };
  if (!correctable(facts)) return null;
  const asked = messages.slice(0, i).findLast((x) => x.role === "user")?.content ?? "";
  return { question: maskedText(t, asked), answer: facts.cited ? withoutCitations(m.content) : "", assistantId, conversationId: m.conversationId };
}

/**
 * The same for a reply rated not helpful in Insights, with the facts the server gives for it; null without a button,
 * and when the question before it was not found.
 */
export function ratedCorrection(t: I18n["t"], d: Insights["downvoted"][number]): Correction | null {
  const facts = { own: !d.byPerson, complete: d.complete, empty: !d.answer.trim(), handoff: d.handoff, handoffProposed: d.handoffProposed, cited: d.cited };
  if (!d.question || !correctable(facts)) return null;
  return { question: maskedText(t, d.question), answer: d.cited ? withoutCitations(d.answer) : "", assistantId: d.assistantId, conversationId: d.conversationId };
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

/** Guardrails by kind, as the classic Insights names them. */
export const GUARDRAIL_LABELS: Record<string, string> = {
  term: msg("Blocked term in the question"),
  topic: msg("Blocked topic"),
  harmful: msg("Harmful request (moderation)"),
  injection: msg("Prompt injection attempt"),
  answer_term: msg("Answer contained a blocked term (replaced)"),
};

/** How many of the conversations loaded the activity filter shows: the noun in the number the total takes. */
export const loadedText = ({ t, lang }: Words, f: Formats, shown: number, loaded: number): string =>
  isOne(lang, loaded) ? t("{0} of 1 loaded conversation.", f.num(shown)) : t("{0} of {1} loaded conversations.", f.num(shown), f.num(loaded));
