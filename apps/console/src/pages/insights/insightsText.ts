/** Insights' words and figures that need no page: the query, the bars, a topic's name and problems, the report's line. */
import type { Insights, QuestionTopic, TopicReport } from "@m-ai-a/protocol";
import { msg, type I18n, type Lang } from "@m-ai-a/ui/i18n";
import type { Formats } from "../../format";
import { isOne } from "../../words";
import { withAnswerText } from "../overview/figures";

/** The report's address: the period, and one site or assistant when chosen. */
export function insightsQuery(days: number, f: { site: string; assistant: string }): string {
  const p = new URLSearchParams({ days: String(days) });
  if (f.site) p.set("widgetId", f.site);
  if (f.assistant) p.set("assistantId", f.assistant);
  return p.toString();
}

/** A question's bar against the most asked one, in percent: never so thin it cannot be seen. */
export const barShare = (count: number, most: number): number => (most > 0 ? Math.max(2, Math.round((count / most) * 100)) : 0);

/** How a topic went, by its share of questions with a problem (the classic console's bad, warn and ok). */
export const problemTone = (rate: number): "attention" | "warning" | "success" => (rate >= 0.5 ? "attention" : rate > 0 ? "warning" : "success");

/** A topic's name; a group without one (its name would quote a visitor, for roles that cannot read conversations) by its place. */
export const topicName = (t: I18n["t"], topic: Pick<QuestionTopic, "name">, i: number): string => topic.name || t("Group {0}", i + 1);

/** What went wrong in a topic's questions, each kind with its count, in the language's singular or plural. */
export function topicProblems(t: I18n["t"], lang: Lang, f: Formats, topic: Pick<QuestionTopic, "unanswered" | "downvoted" | "handoffs">): string {
  return [
    topic.unanswered && t("{0} without an answer", f.num(topic.unanswered)),
    topic.downvoted && (isOne(lang, topic.downvoted) ? t("1 rated down") : t("{0} rated down", f.num(topic.downvoted))),
    topic.handoffs && (isOne(lang, topic.handoffs) ? t("1 to a person") : t("{0} to a person", f.num(topic.handoffs))),
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * How the conversations with an answer ended, in one sentence of counted parts: each language orders the parts its
 * own way and says each count in its number.
 */
export function resolutionText(t: I18n["t"], lang: Lang, f: Formats, r: NonNullable<Insights["resolution"]>): string {
  return t(
    "Resolved: {0}. Not resolved: {1}, {2}, {3} (a conversation can count in several).",
    withAnswerText({ t, lang }, f, r.resolved, r.engaged),
    isOne(lang, r.handedOff) ? t("1 handed to a person") : t("{0} handed to a person", f.num(r.handedOff)),
    t("{0} with an answer rated not helpful", f.num(r.downvoted)),
    t("{0} whose last question went without an answer", f.num(r.noKnowledge)),
  );
}

const METHODS = { model: msg("by the AI model"), keywords: msg("by shared words") } as const;

/** The analysis in one line: its period, how many distinct questions, how they were grouped, and when it was the weekly one. */
export function reportLine(t: I18n["t"], lang: Lang, f: Formats, day: (iso: string) => string, r: Pick<TopicReport, "from" | "to" | "questionCount" | "method" | "trigger">): string {
  const how = t(r.method === "model" ? METHODS.model : METHODS.keywords);
  const weekly = r.trigger === "schedule" ? t(" · weekly digest") : "";
  return isOne(lang, r.questionCount)
    ? t("{0} – {1} · 1 distinct question · grouped {2}{3}", day(r.from), day(r.to), how, weekly)
    : t("{0} – {1} · {2} distinct questions · grouped {3}{4}", day(r.from), day(r.to), f.num(r.questionCount), how, weekly);
}

/** A suggested question as the server takes it: from a visitor while the text is the visitor's, in the main list unless a version is chosen. */
export function suggestionBody(text: string, asked: string, language: string): { text: string; language?: string; fromVisitor: boolean } {
  const sent = text.trim();
  return { text: sent, ...(language ? { language } : {}), fromVisitor: sent === asked.trim() };
}

/** "Must include": one phrase per line, blank lines left out. */
export const phrases = (text: string): string[] =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
