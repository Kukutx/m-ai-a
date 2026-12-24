/**
 * Verified answers, as the classic console's views/answers.js reads and words them: the question lines as the server
 * stores them, the key two wordings match on, and why a row of an imported file was left out. Shared by the Knowledge
 * page's answers and the dialog other pages open to save an answer.
 */
import type { VerifiedAnswerFileSkip } from "@m-ai-a/protocol";
import type { I18n } from "@m-ai-a/ui/i18n";
import { msg } from "@m-ai-a/ui/i18n";

type Words = Pick<I18n, "t" | "lang">;

/** One question line as the server stores it (a leading "#" would make it a heading). */
export const questionText = (line: string): string => line.trim().replace(/^#+\s*/, "");
/** The key two wordings of a question match on: case and spacing aside. */
export const questionKey = (line: string): string => questionText(line).toLowerCase().replace(/\s+/g, " ");
/** The question shown, as the server stores it: the first line that is not blank. */
export const firstQuestion = (text: string): string => text.split("\n").map(questionText).find(Boolean) ?? "";
/** The lines of a question, as the server stores them. */
export const questionLines = (text: string): string[] => text.split("\n").map(questionText).filter(Boolean);
/** What became of `line`, a line of `text`, in `shown`: the same text with personal data masked. */
export function lineAs(text: string, shown: string, line: string): string {
  const i = questionLines(text).findIndex((l) => questionKey(l) === questionKey(line));
  return questionLines(shown)[i] ?? firstQuestion(shown);
}
/** An assistant's reply as a starting point for a verified answer: without its [n] citation marks. */
export const withoutCitations = (text: string): string => text.replace(/ ?\[\d{1,2}\]/g, "").trim();

/** The question lines of both texts, each once (case aside), in order. */
export function mergeLines(a: string, b: string): string {
  const seen = new Set<string>();
  return `${a}\n${b}`
    .split("\n")
    .map(questionText)
    .filter((l) => {
      if (!l || seen.has(questionKey(l))) return false;
      seen.add(questionKey(l));
      return true;
    })
    .join("\n");
}

/**
 * An answer of `answers` that already answers this question, in any of its wordings. `said`: how a line is shown (masked
 * personal data in words), so a question kept with the server's markers matches the one on screen.
 */
export function answerFor<A extends { question: string }>(answers: readonly A[], question: string, said: (line: string) => string = (line) => line): A | undefined {
  const keyOf = (line: string) => questionKey(said(line));
  const key = keyOf(firstQuestion(question));
  return key ? answers.find((a) => a.question.split("\n").some((l) => keyOf(l) === key)) : undefined;
}

/** Said while the first question line is still a visitor's words (VisitorWords.tsx). */
export const VISITOR_WORDS = msg("These are a visitor's words: rewrite them as your team would say them.");

/** A file that is not text (a spreadsheet saved as such, or a binary file). */
export const NOT_TEXT = msg("This is not a text file. Save the spreadsheet as \"CSV UTF-8\" and import that file.");

/** Why a row of an imported file was left out (the server's `skipped[].code`). */
export function skipReason({ t, lang }: Words, s: Pick<VerifiedAnswerFileSkip, "code" | "params">): string {
  const num = (n: number | undefined) => (n ?? 0).toLocaleString(lang);
  switch (s.code) {
    case "unclosed_quote":
      return t("a quotation mark is not closed, so the rest of the file was read as one cell");
    case "question_missing":
      return t("no question");
    case "answer_missing":
      return t("no answer");
    case "question_too_long":
      return s.params && "length" in s.params ? t("the question is too long ({0} of {1} characters)", num(s.params.length), num(s.params.max)) : t("the question is too long");
    case "answer_too_long":
      return s.params && "length" in s.params ? t("the answer is too long ({0} of {1} characters)", num(s.params.length), num(s.params.max)) : t("the answer is too long");
    case "not_text":
      return t("it holds characters that are not text");
    case "extra_columns":
      return s.params && "columns" in s.params
        ? t("a cell past the {0} columns the first row names: remove it, or name its column in the first row", num(s.params.columns))
        : t("more than two columns: add a first row that names the question and answer columns, or remove the others");
    case "duplicate_question":
      return s.params && "row" in s.params ? t("the same question is in row {0}, which was imported instead", num(s.params.row)) : t("the same question is in a later row, which was imported instead");
    default:
      return t("not valid");
  }
}

/** Where a row is: its spreadsheet row, and the line of the file when that differs. */
export function rowPlace({ t, lang }: Words, r: Pick<VerifiedAnswerFileSkip, "row" | "line">): string {
  const num = (n: number) => n.toLocaleString(lang);
  if (r.row === null) return r.line ? t("Line {0} of the file", num(r.line)) : t("A row");
  return r.row === r.line || r.line === null ? t("Row {0}", num(r.row)) : t("Row {0} (line {1} of the file)", num(r.row), num(r.line));
}
