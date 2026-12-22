/**
 * The widget's answer languages (1.0.47) in a run: the language an answer is written in, what the model is told, the
 * «I answer only in …» note once per conversation, and the «Official text in …» line under an answer whose cited
 * passages are in another language. A widget in visitor mode (the default) answers as before: the visitor's language.
 */
import type { AnswerLanguages, Citation } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import { answerLanguagesOf, widgetAnswerLanguages, type WidgetRow } from "../db/store.js";
import { chooseLanguage, englishName, type LanguageChoice, type LanguagePlace } from "../i18n/answerLanguages.js";
import { detectLanguage, statedLanguage, textLanguage, visitorLanguage, type VisitorLanguage } from "../i18n/messages.js";
import { answersOnlyInText, officialInText } from "../i18n/phrases.js";
import { LANGUAGE_FILES } from "../i18n/languages/index.js";
import type { SourcePassage } from "../models/types.js";
import type { AnswerIn } from "./answerIn.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

/** The languages a widget lists (list mode), else null: it answers in the visitor's. */
export const listedLanguages = (policy: AnswerLanguages | null | undefined): readonly string[] | null =>
  policy?.mode === "list" && policy.list.length ? policy.list : null;

export interface RunLanguage {
  policy: AnswerLanguages | null;
  choice: LanguageChoice;
  /** The language the model is told after the question and after a knowledge tool's result (see AnswerIn). */
  answerIn: AnswerIn | undefined;
  /** For the system prompt: the listed languages by English name, the main one first (list mode only). */
  languages: string[] | undefined;
  /** The note that opens this answer: the question is in a language the widget does not answer in, the first time. */
  note: string | null;
}

/**
 * A run's languages, from the widget's answer languages and the visitor's messages, newest first (`newestFirst[0]` is
 * the question as written). `question` is the question as the model sees it (masked): in visitor mode the model is
 * told its language, as before 1.0.47.
 */
export async function runLanguage(
  sql: Tx,
  p: { tenantId: string; widgetId: string; conversationId: string; newestFirst: readonly string[]; question: string; where: LanguagePlace },
): Promise<RunLanguage> {
  const policy = await widgetAnswerLanguages(sql, p.widgetId);
  const choice = chooseLanguage(policy, p.newestFirst, p.where);
  const listed = listedLanguages(policy);
  if (!listed) return { policy, choice, answerIn: statedLanguage(p.question, p.where.page, p.where.session), languages: undefined, note: null };
  let note: string | null = null;
  if (choice.outside) {
    const [c] = await sql<{ language_note_at: Date | null }[]>`
      SELECT language_note_at FROM conversations WHERE tenant_id = ${p.tenantId} AND id = ${p.conversationId}`;
    // In the visitor's own language when the server has texts in it, else in the answer's.
    if (c && !c.language_note_at) note = answersOnlyInText(detectLanguage(p.newestFirst[0] ?? "") ?? choice.language, listed);
  }
  return { policy, choice, answerIn: { chosen: choice.name }, languages: listed.map(englishName), note };
}

/** The note as it opens an answer: in italics, before a blank line. */
export const noteLead = (note: string): string => `_${note}_\n\n`;

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A text of every language as a pattern: `{refs}` stands for citation numbers, another placeholder for words on one line. */
const anyLanguage = (key: "answersOnlyIn" | "officialIn") =>
  Object.values(LANGUAGE_FILES)
    .map((f) => escaped(f.messages[key]).replace(/\\\{refs\\\}/g, "(?:\\[\\d+\\])+").replace(/\\\{\w+\\\}/g, "[^_\\n]+?"))
    .join("|");
const NOTE_LEAD = new RegExp(`^_(?:${anyLanguage("answersOnlyIn")})_\\n\\n`, "u");
const OFFICIAL_LINES = new RegExp(`(?:\\n\\n_(?:${anyLanguage("officialIn")})_)+$`, "u");

/**
 * An earlier answer as the model reads it again: without the lines the server added to it (the note it opened with,
 * the «Official text in …» lines under it), so the model neither writes them itself nor explains them.
 */
export const withoutServerLines = (answer: string): string => answer.replace(NOTE_LEAD, "").replace(OFFICIAL_LINES, "");

/** The note was given in this conversation: it is not given again. */
export async function languageNoteGiven(sql: Tx, tenantId: string, conversationId: string): Promise<void> {
  await sql`UPDATE conversations SET language_note_at = now() WHERE tenant_id = ${tenantId} AND id = ${conversationId} AND language_note_at IS NULL`;
}

/**
 * The «Official text in …» lines under an answer (AnswerLanguages.sourceNote): one per language of the cited passages
 * that is not the answer's, with the markers of those citations, in the language of the server's texts. Empty when the
 * setting is off, nothing is cited, or every cited passage is in the answer's language. A passage's language is read
 * from its own text, never assumed.
 */
export function officialTextLines(
  policy: AnswerLanguages | null,
  p: { citations: readonly Citation[]; passages: readonly SourcePassage[]; answerCode: string; language: string },
): string {
  if (!policy?.sourceNote || !p.citations.length) return "";
  const refs = new Map<string, string[]>();
  for (const c of p.citations) {
    const text = p.passages
      .filter((s) => s.documentId === c.documentId)
      .map((s) => s.content)
      .join("\n")
      .slice(0, 4000);
    const code = textLanguage(text || c.snippet);
    if (!code || code === p.answerCode) continue;
    refs.set(code, [...(refs.get(code) ?? []), `[${c.index}]`]);
  }
  return [...refs].map(([code, marks]) => `\n\n_${officialInText(p.language, code, marks.join(""))}_`).join("");
}

/**
 * A visitor's language for texts outside an answer (the handoff confirmation, a draft for the team), from their
 * messages, newest first, and the locales page, session, widget. A widget that lists its languages uses one of them
 * (chooseLanguage's `conversation`); otherwise as before 1.0.47 (visitorLanguage).
 */
export function spokenLanguage(policy: AnswerLanguages | null | undefined, newestFirst: string[], locales: readonly (string | null | undefined)[]): VisitorLanguage {
  if (!listedLanguages(policy)) return visitorLanguage(newestFirst, ...locales);
  const c = chooseLanguage(policy, newestFirst, { page: locales[0], session: locales[1], widget: locales[2] });
  return { language: c.conversation, found: c.found };
}

/** The answer languages of a conversation's widget (null: no widget, or it answers in the visitor's language). */
export async function conversationAnswerLanguages(sql: Tx, tenantId: string, conversationId: string): Promise<AnswerLanguages | null> {
  const [w] = await sql<Pick<WidgetRow, "id" | "answer_languages" | "source_language_note">[]>`
    SELECT w.id, w.answer_languages, w.source_language_note FROM conversations c JOIN widgets w ON w.id = c.widget_id
    WHERE c.tenant_id = ${tenantId} AND c.id = ${conversationId}`;
  return w ? answerLanguagesOf(w) : null;
}
