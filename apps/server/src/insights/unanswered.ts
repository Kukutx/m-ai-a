/**
 * Questions without an answer: one rule for every count (Overview, Insights, topics, the resolved rule and the usage
 * export). A run that completed from 1.0.46 on stores the decision taken when its answer was stored
 * (`runs.unanswered`, from unansweredAnswer); older runs, and runs that did not complete, count as before: the search
 * found nothing and no guardrail stopped the question.
 */
import type { Sql } from "../db/pool.js";
import { textLanguage } from "../i18n/messages.js";
import { saysSourcesLack } from "./sourcesLack.js";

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
  /**
   * What a model wrote and cites, without the server's own lines; absent for a quotes-only answer, whose opening is the
   * server's. `language`: the one it was asked to answer in, for a text whose own language is unclear.
   */
  answer?: { text: string; citations: readonly { official?: string | undefined; verified?: boolean | undefined }[]; language?: string } | undefined;
}

/** Lower case without accents: how a message's words are compared with the word lists. */
const fold = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const wordSet = (...lists: string[]) => new Set(lists.join(" ").split(/\s+/).filter(Boolean).map(fold));

/**
 * Words that are a greeting, a thank-you, a goodbye or an acknowledgement on their own, in the server's languages, and
 * the openers of a greeting («good», «guten», «buenas», «buon», «bom», «dober», «добрий»).
 */
const COURTESY = wordSet(
  // Italian
  "ciao salve buongiorno buonasera buonanotte buon grazie ringrazio arrivederci arrivederla saluti ok okay perfetto ottimo benissimo prego ehi ehila",
  // English
  "hi hello hey hiya thanks thank thx ty cheers bye goodbye good great perfect",
  // German, French, Spanish, Portuguese
  "hallo danke dank tschuss guten bonjour bonsoir salut merci revoir accord hola gracias adios vale buenos buenas ola obrigado obrigada tchau bom boa",
  // Romanian, Slovenian, Albanian
  "buna multumesc mersi revedere zivjo hvala pozdrav dober nasvidenje pershendetje faleminderit miredita mirembrema mirmengjes tung",
  // Ukrainian, Arabic
  "привіт вітаю дякую добрий побачення бувай مرحبا شكرا سلام السلام اهلا",
);
/**
 * Words that are courtesy only beside one of COURTESY («grazie mille», «good afternoon», «Guten Morgen»): alone they
 * ask something («Morgen?», «Tarde?», «afternoon?», «presto?»).
 */
const WITH_COURTESY = wordSet(
  "giorno pomeriggio sera mille tante molte infinite ti la vi a presto va bene gentile gentilissimo gentilissima tutto chiaro molto",
  "you very much lot so morning afternoon evening night day see fine all",
  "schon sehr vielen tag morgen abend gut alles klar beaucoup au d bien tres muchas muchos dias tardes noches tarde muito dia noite",
  "ziua la lepa lep dan mire",
  "день вечір ранок до عليكم",
);
/** Whole messages without spaces between words (Japanese, Chinese). */
const COURTESY_PHRASES = /^(?:こんにちは|こんばんは|おはようございます|ありがとう(?:ございます|ございました)?|さようなら|你好|您好|谢谢(?:你|您)?|謝謝|再见|再見|早上好|晚上好|好的)+$/u;
/** Goodbyes and acknowledgements of two words that are not in COURTESY («a presto», «alles klar»). */
const COURTESY_PAIRS = wordSet("a_presto va_bene tutto_chiaro see_you alles_klar bis_bald hasta_luego a_bientot ate_logo");

/** A message that is only a greeting, a thank-you, a goodbye or an acknowledgement («ciao», «grazie mille!», «ok, thanks»). */
export function onlyCourtesy(text: string): boolean {
  const words = fold(text).match(/[\p{L}\p{N}]+/gu) ?? [];
  if (!words.length || words.length > 8) return false;
  if (words.every((w) => COURTESY.has(w) || WITH_COURTESY.has(w)) && (words.some((w) => COURTESY.has(w)) || COURTESY_PAIRS.has(words.join("_")))) return true;
  // Composed again for the phrases: a decomposed kana's sound mark is not a letter.
  return COURTESY_PHRASES.test(text.normalize("NFC").replace(/[\s\p{P}\p{S}]+/gu, ""));
}

/** The answer opens by saying that the sources lack what was asked, and neither an official website nor the team's own answer gives it. */
function admitsLack({ text, citations, language = "" }: NonNullable<AnswerFacts["answer"]>): boolean {
  return !citations.some((c) => c.official || c.verified) && saysSourcesLack(text, textLanguage(text, language || null) ?? language);
}

/**
 * A question without an answer: the search found nothing (for a short follow-up, nothing but the earlier topic, which the
 * answer does not cite), or the model, answering only from the sources, searched
 * again and its answer still cites none of them (it says it does not know), or the answer opens by saying that the
 * sources lack what was asked, whatever it cites beside that (1.0.59, sourcesLack.ts). Never only because nothing is cited: a
 * greeting or a thank-you cites nothing too, and neither does an answer from a tool, a file or a remembered fact. A
 * message that is only a greeting or a thank-you is never one, nor is a guardrail's refusal (counted as such).
 */
export function unansweredAnswer(f: AnswerFacts): boolean {
  // A greeting or a thank-you has nothing to answer, whatever the search found for it.
  if (f.guardrail || f.courtesy) return false;
  // Nothing found, or for a short follow-up only the earlier topic's passages, none of them cited.
  if (f.passages - (f.earlier ?? 0) <= 0 && f.cited === 0) return true;
  if (f.refused || f.otherMaterial) return false;
  if (f.answer && admitsLack(f.answer)) return true;
  return f.cited === 0 && f.grounded && f.searched;
}
