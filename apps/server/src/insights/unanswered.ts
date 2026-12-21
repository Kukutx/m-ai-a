/**
 * Questions without an answer: one rule for every count (Overview, Insights, topics, the resolved rule and the usage
 * export). A run that completed from 1.0.46 on stores the decision taken when its answer was stored
 * (`runs.unanswered`, from unansweredAnswer); older runs, and runs that did not complete, count as before: the search
 * found nothing and no guardrail stopped the question.
 */
import type { Sql } from "../db/pool.js";

/**
 * SQL, true when the run aliased `r` counts as a question with its answer: not one whose answer only offered the
 * visitor a person (1.0.47, the card; `handoff_proposals.offer_only`), which is neither an answer nor a question without one.
 */
export const countedRun = (sql: Sql) =>
  sql`NOT EXISTS (SELECT 1 FROM handoff_proposals p WHERE p.message_id = r.assistant_message_id AND p.offer_only)`;

/** SQL, true when the run aliased `r` is a question without an answer (never null). */
export const unansweredRun = (sql: Sql) => sql`coalesce(r.unanswered, r.source_count = 0 AND r.guardrail IS NULL, false)`;

/** What an answer was written from and what it cites, as the run ends. */
export interface AnswerFacts {
  /** Passages the answer was given, extra searches included (none when a quotes-only answer found none that fits). */
  passages: number;
  /**
   * Of those, the passages a short follow-up got only from the topic before it: neither its own search found them nor do
   * they hold its words (runs/assist.ts, turnPassages). 0 when none.
   */
  earlier?: number;
  /** Of those, the ones the answer cites. */
  cited: number;
  /** A guardrail stopped the question or the answer. */
  guardrail: boolean;
  /** The model refused. */
  refused: boolean;
  /** The assistant answers only from its sources. */
  grounded: boolean;
  /** The model searched the knowledge again while answering. */
  searched: boolean;
  /** The answer had more than the numbered passages to draw on: a tool other than search and handoff, files, images or remembered facts. */
  otherMaterial: boolean;
  /** The question is only a greeting, a thank-you, a goodbye or an acknowledgement (onlyCourtesy): nothing to answer. */
  courtesy?: boolean;
}

/**
 * Words of greetings, thanks, goodbyes and acknowledgements in the server's languages (lower case, accents folded). Every
 * word of a message must be one of them: «ciao, come funziona l'ISEE?» is a question.
 */
const COURTESY = new Set(
  [
    // Italian
    "ciao salve buongiorno buonasera buonanotte buon pomeriggio giorno grazie mille tante molte infinite ringrazio ti la vi arrivederci arrivederla presto saluti " +
      "ok okay va bene benissimo perfetto ottimo prego gentile gentilissimo gentilissima hey ehi ehila tutto chiaro a",
    // English
    "hi hello hey hiya thanks thank you thx ty very much cheers bye goodbye see good morning afternoon evening night ok okay great perfect fine lot so",
    // German, French, Spanish, Portuguese
    "hallo danke schon sehr vielen dank tschuss guten tag morgen abend gut alles klar bonjour bonsoir salut merci beaucoup au revoir d accord bien " +
      "hola gracias muchas buenos buenas dias tardes noches adios vale ola obrigado obrigada muito bom dia boa tarde noite tchau",
    // Romanian, Slovenian, Albanian
    "buna multumesc mersi revedere zivjo hvala lepa lep pozdrav dober dan pershendetje faleminderit mire tung",
    // Ukrainian, Arabic
    "привіт вітаю дякую добрий день вечір ранок до побачення бувай مرحبا شكرا سلام السلام عليكم اهلا",
  ]
    .join(" ")
    .split(/\s+/),
);
/** Whole messages without spaces between words (Japanese, Chinese). */
const COURTESY_PHRASES = /^(?:こんにちは|こんばんは|おはようございます|ありがとう(?:ございます|ございました)?|さようなら|你好|您好|谢谢(?:你|您)?|謝謝|再见|再見|早上好|晚上好|好的)+$/u;

/** A message that is only a greeting, a thank-you, a goodbye or an acknowledgement («ciao», «grazie mille!», «ok, thanks»). */
export function onlyCourtesy(text: string): boolean {
  const folded = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const words = folded.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (!words.length || words.length > 8) return false;
  // Composed again for the phrases: a decomposed kana's sound mark is not a letter.
  return words.every((w) => COURTESY.has(w)) || COURTESY_PHRASES.test(text.normalize("NFC").replace(/[\s\p{P}\p{S}]+/gu, ""));
}

/**
 * A question without an answer: the search found nothing (for a short follow-up, nothing but the earlier topic, which the
 * answer does not cite), or the model, answering only from the sources, searched
 * again and its answer still cites none of them (it says it does not know). Never only because nothing is cited: a
 * greeting or a thank-you cites nothing too, and neither does an answer from a tool, a file or a remembered fact. A
 * message that is only a greeting or a thank-you is never one, nor is a guardrail's refusal (counted as such).
 */
export function unansweredAnswer(f: AnswerFacts): boolean {
  // A greeting or a thank-you has nothing to answer, whatever the search found for it.
  if (f.guardrail || f.courtesy) return false;
  // Nothing found, or for a short follow-up only the earlier topic's passages, none of them cited.
  if (f.passages - (f.earlier ?? 0) <= 0 && f.cited === 0) return true;
  if (f.refused || f.cited > 0) return false;
  return f.grounded && f.searched && !f.otherMaterial;
}
