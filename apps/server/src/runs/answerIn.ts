/**
 * The language a model is told to write an answer in. A language's English name when it is the question's own (a
 * widget that answers in the visitor's language), or `{ chosen }` when the widget answers only in its listed languages
 * and the server chose one (AnswerLanguages `list`, chooseLanguage): then it may not be the question's.
 */
export type AnswerIn = string | { chosen: string };

/** The language's English name. */
export const answerInName = (a: AnswerIn): string => (typeof a === "string" ? a : a.chosen);

/** "in Italian, the language of their question", or "in Italian" for a chosen language; without one, the question's. */
export function answerInPhrase(a: AnswerIn | undefined): string {
  if (a === undefined) return "in the language of their question";
  return typeof a === "string" ? `in ${a}, the language of their question` : `in ${a.chosen}`;
}

/** The reminder after the question and after a knowledge tool's result. */
export const answerInLine = (a: AnswerIn): string =>
  typeof a === "string" ? `(Answer in ${a}, the language of the question.)` : `(Answer in ${a.chosen}.)`;
