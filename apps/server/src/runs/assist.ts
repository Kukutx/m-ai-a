import type { ModelRegistry } from "../models/registry.js";
import type { SourcePassage, TextTurn } from "../models/types.js";
import type { Logger } from "pino";
import { questionPart } from "../knowledge/answerText.js";
import { coversPassage } from "../knowledge/retrieve.js";
import { ATTRIBUTE_WORDS, QUALIFIER_WORDS } from "../knowledge/stopwords.js";
import { sameWord } from "../knowledge/relevance.js";
import { cjkPairs, foldLanguage, queryParts, queryTokens, searchTokens, stripAccents, termMatches } from "../knowledge/tokenize.js";
import { languageName, type Language } from "../i18n/messages.js";

/**
 * Alias for a helper call (query rewrite, safety check, follow-ups, summaries, judging): `helper`
 * when a language model serves it and it keeps data at least as close as the assistant's alias;
 * otherwise the assistant's own alias. Without a language model there, the helper is skipped.
 */
export function auxAlias(models: ModelRegistry, alias: string, helper = "fast"): string {
  return models.hasLanguageModel(helper) && models.atLeastAsPrivate(helper, alias) ? helper : alias;
}

/**
 * The models for helper calls on `aux` for `alias`'s assistants: every call keeps within the data limit
 * of `alias`, also when the models of `aux` change after it was chosen (its own alias keeps its own rule).
 */
export function helperModels(models: ModelRegistry, alias: string, aux: string): ModelRegistry {
  return aux === alias ? models : models.callsWithin(models.dataLimit(alias));
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

/**
 * Turn a follow-up ("and how much does it cost?") into a standalone search query,
 * so retrieval finds the right documents. Uses a fast model when available and
 * enabled, otherwise the question as written: a short follow-up is also searched
 * with the previous question (see turnPassages).
 */
export async function contextualQuery(
  models: ModelRegistry,
  p: { alias: string; question: string; history: TextTurn[]; useModel: boolean; signal?: AbortSignal; beforeFailover?: () => Promise<void> },
): Promise<string> {
  const lastUser = [...p.history].reverse().find((t) => t.role === "user")?.content;
  if (!lastUser) return p.question;
  if (p.useModel) {
    const transcript = p.history
      .slice(-6)
      .map((t) => `${t.role === "user" ? "User" : "Assistant"}: ${clip(t.content.replace(/\s+/g, " "), 500)}`)
      .join("\n");
    const out = await models.complete(p.alias, {
      system:
        "You rewrite the user's latest message into one standalone search query for a documentation search engine. " +
        "Resolve pronouns and references using the conversation. Keep the user's language and key terms. " +
        "If the message is already standalone, return it unchanged. Output only the query, no quotes or explanation.",
      prompt: `<conversation>\n${transcript}\n</conversation>\n\nLatest message: ${p.question}`,
      maxOutputTokens: 120,
      timeoutMs: models.helperTimeouts.rewriteMs,
      ...(p.signal ? { signal: p.signal } : {}),
      ...(p.beforeFailover ? { beforeFailover: p.beforeFailover } : {}),
    });
    const line = out?.split("\n").map((l) => l.trim()).find(Boolean);
    if (line && line.length <= 500) return line.replace(/^["'“]|["'”]$/g, "");
  }
  return p.question;
}

/** A follow-up with fewer search words than this is searched with the previous question too. */
const SHORT_FOLLOW_UP = 6;
/** Passages given for a question, as retrieve gives them. */
const PASSAGES = 6;
/** Passages of the earlier topic without the follow-up's words, when the follow-up finds passages of its own. */
const EARLIER_MOST = 2;
/** The questions of the earlier topic, at most: the latest, and the short ones before it back to the one with a subject. */
const TOPIC_QUESTIONS = 3;

/**
 * The earlier topic's questions with a short follow-up ("e lunedì?" after "a che ora apre l'anagrafe domani?"), for a
 * second search; null for a first question or one with enough words of its own. Short by its search words alone, in
 * any language: a short question with a subject of its own is then searched as a first question (see turnPassages).
 */
export function withPreviousQuestion(question: string, history: TextTurn[]): string | null {
  const previous = earlierQuestions(history);
  if (!previous || queryTokens(question).length >= SHORT_FOLLOW_UP) return null;
  return `${previous} ${question}`;
}

/**
 * The questions of the earlier topic: the latest one before this, and before it the short ones that only went on with
 * it, back to the one that named its subject ("Come si chiede la carta d'identità? E quanto costa?" before "E dove si
 * paga?"), at most TOPIC_QUESTIONS. Null for a first question.
 */
function earlierQuestions(history: TextTurn[]): string | null {
  const asked = history.filter((t) => t.role === "user" && t.content.trim()).map((t) => t.content);
  const topic: string[] = [];
  for (let i = asked.length - 1; i >= 0 && topic.length < TOPIC_QUESTIONS; i--) {
    topic.unshift(asked[i]!);
    if (queryTokens(asked[i]!).length >= SHORT_FOLLOW_UP || subjectWords(asked[i]!).length) break;
  }
  return topic.length ? topic.join(" ") : null;
}

/** A passage's title, section heading and text. */
const wholeText = (x: SourcePassage) => `${x.title} ${x.heading ?? ""} ${x.content}`;
/** What a passage is about: its title and section heading, and a verified answer's question lines. */
const aboutText = (x: SourcePassage) => `${x.title} ${x.heading ?? ""} ${x.verified ? questionPart(x) : ""}`;

/** Whether a passage holds more than half of `words` as the keyword search matches them (its title, heading and text); true without words. */
const holdsMost = (words: string[]) => (x: SourcePassage) => {
  if (!words.length) return true;
  const have = new Set(searchTokens(wholeText(x)));
  return 2 * words.filter((w) => termMatches(w, have)).length > words.length;
};

/** The same with the same words (sameWord, never by prefix) in `text`: what tells what a passage is about. */
const holdsSame =
  (words: string[], language: string | null, text: (x: SourcePassage) => string = wholeText) =>
  (x: SourcePassage) => {
    if (!words.length) return true;
    const have = searchTokens(text(x));
    return 2 * words.filter((w) => have.some((d) => sameWord(w, d, language))).length > words.length;
  };

/** The follow-up's own words, as the keyword search reads them: folded words, CJK pieces as character pairs. */
function ownWords(question: string): string[] {
  const parts = queryParts(question, foldLanguage(question));
  return [...new Set([...parts.words, ...parts.cjk.flatMap(cjkPairs)])];
}

/** A verb with an object pronoun ("chiederla", "pedirlo"): it asks about the earlier topic, it names none. */
const WITH_PRONOUN = /^\p{L}{2,}(?:ar|er|ir)(?:la|le|li|lo|ne|gli|las|les|los)$/u;
let attributeKinds: Map<string, Set<string>> | null = null;
/**
 * What each form of the attribute words (stopwords.ts) asks for, folded as each language folds them and as written
 * without accents: a short question's language is often unclear.
 */
function kindsOfForms(): Map<string, Set<string>> {
  if (attributeKinds) return attributeKinds;
  const languages = [null, ...new Set(Object.values(ATTRIBUTE_WORDS).flatMap((byLanguage) => Object.keys(byLanguage)))];
  const kinds = new Map<string, Set<string>>();
  for (const [kind, byLanguage] of Object.entries(ATTRIBUTE_WORDS)) {
    for (const w of Object.values(byLanguage).flat()) {
      for (const form of new Set([stripAccents(w), ...languages.flatMap((l) => [...queryParts(w, l).words, ...queryParts(stripAccents(w), l).words])])) {
        kinds.set(form, (kinds.get(form) ?? new Set<string>()).add(kind));
      }
    }
  }
  return (attributeKinds = kinds);
}

/** A question's words that name a subject (as written, without accents), what its other words ask for, its language. */
interface Asked {
  subject: string[];
  /** The kinds of thing it asks for (ATTRIBUTE_WORDS), without `other`. */
  kinds: Set<string>;
  language: string | null;
}

/**
 * What a question asks: the words that name a subject, without those that ask for something about it (a cost, a
 * payment, hours, a place, dates, documents, online: stopwords.ts), numbers and verbs with an object pronoun; and the
 * kinds of thing those ask for. No subject for "e quanto costa?" (a cost), "posso farla online?", "and the price?";
 * "tari" for "Posso pagare la TARI con PagoPA?" (a payment).
 */
function askedIn(question: string): Asked {
  const language = foldLanguage(question);
  const forms = kindsOfForms();
  const subject: string[] = [];
  const kinds = new Set<string>();
  for (const token of searchTokens(question)) {
    if (WITH_PRONOUN.test(token) || /^\d+$/.test(token)) continue;
    const folded = queryParts(token, language).words;
    if (!folded.length) continue;
    const of = folded.map((w) => forms.get(w) ?? forms.get(stripAccents(token)));
    if (of.every((k) => k)) for (const k of of) for (const kind of k!) kinds.add(kind);
    else subject.push(stripAccents(token));
  }
  kinds.delete("other");
  return { subject: [...new Set([...subject, ...queryParts(question).cjk.flatMap(cjkPairs)])], kinds, language };
}

/** Whether a follow-up narrows the earlier request ("e per i pensionati?"; QUALIFIER_WORDS): its first word, or the one after a lead. */
function narrows(question: string): boolean {
  const tokens = searchTokens(question).map(stripAccents);
  return Object.values(QUALIFIER_WORDS).some(({ lead, words }) => {
    const i = tokens[0] !== undefined && lead.includes(tokens[0]) ? 1 : 0;
    return tokens[i] !== undefined && words.includes(tokens[i]!);
  });
}

/** The words of a question that name a subject (askedIn). */
const subjectWords = (question: string): string[] => askedIn(question).subject;

/** Whether a rewrite changed only case, accents, punctuation or spaces: it is then the question as written. */
export function sameQuestion(a: string, b: string): boolean {
  const words = (s: string) => searchTokens(s).map(stripAccents).join(" ");
  return words(a) === words(b);
}

/**
 * Whether a verified answer answers the follow-up, by its question lines alone (never by words only its answer has):
 * they ask the follow-up's own subject or, for a follow-up that only asks something about the earlier topic ("e
 * quanto costa?"), the earlier topic's `service`; and, when the follow-up asks for something, the same kind of thing
 * (a price answer is no answer about the hours). Never for a follow-up that asks nothing of its own ("Dove?", "e
 * quella?"), or with no service the earlier topic's pages are about.
 */
const answersTurn =
  (asked: Asked, service: string[], serviceLanguage: string | null) =>
  (x: SourcePassage): boolean => {
    if (!x.verified) return true;
    const question = questionPart(x);
    if (asked.kinds.size) {
      const has = askedIn(question).kinds;
      if (![...asked.kinds].some((k) => has.has(k))) return false;
    }
    if (asked.subject.length) return holdsSame(asked.subject, asked.language, () => question)(x);
    return asked.kinds.size > 0 && service.length > 0 && holdsSame(service, serviceLanguage, () => question)(x);
  };

/**
 * The earlier topic's subject words that the pages found with its questions are about (titles, headings, verified
 * questions): the service a follow-up goes on with ("mensa", "scolastica" after "come iscrivo mio figlio alla mensa
 * scolastica?", not "iscrivo" or "figlio").
 */
const serviceOf = (earlier: Asked, topic: SourcePassage[]): string[] =>
  earlier.subject.filter((w) => topic.some((x) => searchTokens(aboutText(x)).some((d) => sameWord(w, d, earlier.language))));

/** The passages of a turn, and where they come from. */
export interface TurnPassages {
  sources: SourcePassage[];
  /** What the second search looked for (the previous question with the follow-up), if it ran and answered. */
  also: string | null;
  /**
   * Of `sources`, the passages only the earlier topic gave: neither found by the follow-up's own search nor holding
   * its words. An answer that has only these and cites none counts as one without an answer (insights/unanswered.ts).
   */
  earlierOnly: number;
}

/**
 * The passages for a turn: those found for its query and, for a short follow-up that goes on with the earlier topic,
 * also those found for the earlier topic's questions with it (`findWords`: by words only, no model called).
 *
 * A verified answer comes only when its question asks what the turn asks (answersTurn): a follow-up's own subject, or
 * the earlier topic's service for one that only asks about it, and the same kind of thing. This holds on every path,
 * also when the search with the earlier topic fails.
 *
 * A follow-up as written (or rewritten only in case, accents or punctuation) that names a subject of its own is a new
 * topic when its own search finds a page about it (title, section heading or a verified answer's question lines) that
 * is not of the earlier topic, and no page of the earlier topic is about it or names it ("Posso pagare la TARI con
 * PagoPA?" after the identity card's price): its own passages only, quotes judged on its words alone. Otherwise it goes
 * on with the earlier topic, which then gives only its passages that name the follow-up's subject themselves and are
 * of the same service ("e per i pensionati?" after the waste tax's reductions: a passage of those pages that names
 * pensioners), first, then the follow-up's own; never one that does not name it ("e la carbonara?"). One that narrows
 * the earlier request ("e per gli stranieri?", "and for students?"; narrows) and finds none that names it keeps two
 * ordinary passages of the earlier service: after its own that name it elsewhere (then quoted by its words alone), else
 * first. That is the path of a follow-up no model rewrote (rewrite off, failed, timed out or unchanged).
 *
 * A follow-up that only asks about the earlier topic ("e quanto costa?", "e gli orari?", "posso farla online?", "and
 * the price?") or asks nothing of its own goes on with it as before: first the passages of the second search that hold
 * more than half of the follow-up's own words ("e lunedì?": the office's Monday hours), then its own passages and, in
 * turn, the other ordinary passages of the earlier topic, at most EARLIER_MOST of those when the follow-up found
 * passages itself.
 *
 * A changed rewrite names the topic: its own passages first, then the ordinary passages of the second search that hold
 * the follow-up's words and name the rewrite's subject themselves (or, for a rewrite that names none, are of the earlier
 * topic's service).
 *
 * Up to the passages of one search; the follow-up's own passages as they were when nothing is added or left out. When
 * the search with the earlier topic fails (logged), the follow-up's own passages, verified answers judged as above.
 */
export async function turnPassages(
  find: (q: string) => Promise<SourcePassage[]>,
  findWords: (q: string) => Promise<SourcePassage[]>,
  p: { query: string; question: string; history: TextTurn[]; log?: Pick<Logger, "warn"> },
): Promise<TurnPassages> {
  const also = withPreviousQuestion(p.question, p.history);
  const previous = earlierQuestions(p.history);
  if (!also || !previous) return { sources: await find(p.query), also: null, earlierOnly: 0 };
  const rewritten = !sameQuestion(p.query, p.question);
  const asked = askedIn(rewritten ? p.query : p.question);
  const earlier = askedIn(previous);
  // The earlier topic alone tells whether a follow-up as written names a subject of its own.
  const needTopic = !rewritten && asked.subject.length > 0;
  const [own, searched] = await Promise.all([
    find(p.query),
    Promise.all([findWords(also), needTopic ? findWords(previous) : Promise.resolve([])]).catch((err: unknown) => {
      p.log?.warn({ err: err instanceof Error ? err.message : String(err) }, "search with the previous question failed; the follow-up's own passages only");
      return null;
    }),
  ]);
  const service = searched ? serviceOf(earlier, [...searched[1], ...searched[0]]) : [];
  const fits = answersTurn(asked, service, earlier.language);
  const mine = own.filter(fits);
  const ownOnly = (more: { also: string | null }) => ({ sources: mine.length === own.length ? own : renumbered(mine), ...more, earlierOnly: 0 });
  if (!searched) return ownOnly({ also: null });
  const [found, topicPassages] = searched;
  const topic = new Set(topicPassages.map((x) => x.documentId));
  const ofService = (x: SourcePassage) => topic.has(x.documentId) || (service.length > 0 && holdsSame(service, earlier.language, aboutText)(x));
  const holdsOwn = holdsMost(ownWords(p.question));
  if (rewritten) {
    const names = asked.subject.length ? holdsSame(asked.subject, asked.language) : ofService;
    const more = found.filter((x) => !x.verified && holdsOwn(x) && names(x));
    return more.length ? { sources: merged([...mine, ...more], queryTokens(also)), also, earlierOnly: 0 } : ownOnly({ also });
  }
  if (asked.subject.length) {
    const about = holdsSame(asked.subject, asked.language, aboutText);
    const names = holdsSame(asked.subject, asked.language);
    const first = found.filter((x) => names(x) && ofService(x) && fits(x));
    // Narrowing the earlier request with nothing of it that names the case: the earlier service's page stays, after
    // the follow-up's own passages that name it elsewhere (then quoted by its words alone), else first.
    const page = !first.length && narrows(p.question) ? found.filter((x) => !x.verified && ofService(x)).slice(0, EARLIER_MOST) : [];
    if (page.length) {
      const ownFirst = mine.some((x) => names(x) && !ofService(x));
      const sources = ownFirst ? merged([...mine.slice(0, PASSAGES - page.length), ...page], queryTokens(p.question)) : merged([...page, ...mine], queryTokens(also));
      const theirs = new Set(mine.flatMap((x) => [x, ...(x.copies ?? [])]).map(passageKey));
      const earlierOnly = sources.filter((x) => ![x, ...(x.copies ?? [])].some((c) => theirs.has(passageKey(c)))).length;
      return { sources, also: ownFirst ? null : also, earlierOnly };
    }
    if (own.some((x) => about(x) && !topic.has(x.documentId)) && !topicPassages.some((x) => about(x) || names(x))) return { sources: renumbered(mine), also: null, earlierOnly: 0 };
    return first.length ? { sources: merged([...first, ...mine], queryTokens(also)), also, earlierOnly: 0 } : ownOnly({ also });
  }
  const first = found.filter((x) => holdsOwn(x) && fits(x));
  const rest = found.filter((x) => !holdsOwn(x) && !x.verified).slice(0, mine.length ? EARLIER_MOST : undefined);
  if (!first.length && !rest.length) return ownOnly({ also });
  const sources = merged([...first, ...inTurn(mine, rest)], queryTokens(also));
  const theirs = new Set([...mine, ...first].flatMap((x) => [x, ...(x.copies ?? [])]).map(passageKey));
  const earlierOnly = sources.filter((x) => ![x, ...(x.copies ?? [])].some((c) => theirs.has(passageKey(c)))).length;
  return { sources, also, earlierOnly };
}

/**
 * The text answers that only quote passages judge them against: with the previous question's words when they were
 * searched for a follow-up searched as written (or rewritten only in case, accents or punctuation); the rewrite alone
 * when the question was rewritten (it names its topic).
 */
export function quotesQueryOf(turn: Pick<TurnPassages, "also"> | null, query: string, question: string): string {
  return turn?.also && sameQuestion(query, question) ? turn.also : query;
}

/** `a` and `b` taken in turn, `a` first. */
const inTurn = <T>(a: T[], b: T[]): T[] => Array.from({ length: Math.max(a.length, b.length) }, (_, i) => [a[i], b[i]]).flat().filter((x): x is T => x !== undefined);

const passageKey = (x: SourcePassage) => x.chunkId ?? `${x.documentId}:${x.content.slice(0, 200)}`;

/**
 * Passages in order, each once: not one given already or set aside as a copy of one, nor another page's copy of a
 * given one (coversPassage, `tokens` the words asked), at most two of a document (one of a verified answer), up to
 * PASSAGES, numbered again.
 */
function merged(list: SourcePassage[], tokens: string[]): SourcePassage[] {
  const taken = new Set<string>();
  const perDoc = new Map<string, number>();
  const out: SourcePassage[] = [];
  for (const x of list) {
    if (out.length >= PASSAGES) break;
    if (taken.has(passageKey(x)) || x.copies?.some((c) => taken.has(passageKey(c)))) continue;
    if ((perDoc.get(x.documentId) ?? 0) >= (x.verified ? 1 : 2)) continue;
    if (coversPassage(out.filter((o) => o.documentId !== x.documentId), x, tokens)) continue;
    for (const c of [x, ...(x.copies ?? [])]) taken.add(passageKey(c));
    perDoc.set(x.documentId, (perDoc.get(x.documentId) ?? 0) + 1);
    out.push(x);
  }
  return renumbered(out);
}

/** Passages numbered again in their order (as `merged` numbers them), copies under the number of their passage. */
const renumbered = (list: SourcePassage[]): SourcePassage[] =>
  list.map((x, i) => ({ ...x, index: i + 1, ...(x.copies ? { copies: x.copies.map((c) => ({ ...c, index: i + 1 })) } : {}) }));

/** What may follow a question mark: closing quotes and brackets, emphasis, spaces, invisible characters. */
const CLOSERS = String.raw`[\p{Pe}\p{Pf}\p{Pi}\p{Cf}"'*_\s\uFE0E\uFE0F]*`;
const MARKED = new RegExp(String.raw`(?:[?？؟‽፧⁇⁈⁉❓❔]|[か吗嗎][。.]?)${CLOSERS}$`, "u");
const GREEK = /\p{Script=Greek}/u;
const GREEK_MARK = new RegExp(String.raw`[;\u037e]${CLOSERS}$`, "u");
const STATEMENT_END = new RegExp(`[:：.]${CLOSERS}$`, "u");
const UNMARKED = [/\p{Script=Thai}/u, /\p{Script=Lao}/u, /\p{Script=Khmer}/u, /\p{Script=Myanmar}/u];

/** Whether the line's last letter (or mark) is in `script`: a question in it may still name an office in Latin letters. */
function endsIn(line: string, script: RegExp): boolean {
  const letters = line.match(/[\p{L}\p{M}]/gu);
  return !!letters && script.test(letters[letters.length - 1]!);
}

/**
 * Whether a line the model gave is a question: it ends with its writing's question mark (? ？ ؟ ‽ ⁇ ❓ ፧, Greek ;),
 * Japanese か or Chinese 吗 (a full stop, closing quotes or brackets, or emphasis may follow), or holds Armenian ՞.
 * Thai, Lao, Khmer and Burmese mark no question: a line whose last letter is in one of those scripts counts when the
 * visitor's question is in it too, unless it ends like a statement or a heading (. : ：). Lists of keywords, and the
 * model's notes on why it has nothing to suggest, are not questions (in those four scripts, a note that ends with a
 * word in the script still passes).
 */
export function isQuestionLine(line: string, question: string): boolean {
  if (MARKED.test(line) || line.includes("՞")) return true;
  if (GREEK.test(line) && GREEK_MARK.test(line)) return true;
  if (STATEMENT_END.test(line)) return false;
  return UNMARKED.some((script) => script.test(question) && endsIn(line, script));
}

/** Quotes and brackets a model may put around a whole question. */
const WRAPPERS = ['""', "''", "“”", '"”', '“"', "„“", "‚‘", "‘’", "«»", "»«", "‹›", "「」", "『』", "（）", "()"];

/**
 * A line of the model's reply as the visitor reads it: without invisible formatting characters (the joiners Persian
 * or Sinhala spelling needs stay), list marker (a dash, a number not followed by a digit, a star followed by a
 * space), or bold or italics and quotes or brackets around it, also one inside the other.
 */
export function plainFollowUp(line: string): string {
  let s = line
    .replace(/(?![\u200C\u200D])[\p{Cf}\uFE0E\uFE0F]/gu, "")
    .replace(/^\s*(?:[-•]\s*|\*\s+|\d+[.)](?!\d)\s*)/u, "")
    .trim();
  for (let round = 0; round < 3; round++) {
    const before = s;
    s = s.replace(/^(\*\*|__|\*|_)(.+)\1$/u, "$2").trim();
    const pair = WRAPPERS.find(([open, close]) => s.length > 2 && s.startsWith(open!) && s.endsWith(close!) && !s.slice(1, -1).includes(close!));
    if (pair) s = s.slice(1, -1).trim();
    if (s === before) break;
  }
  return lone(s);
}

/** Without a stray quote at either end: one whose partner is nowhere in the line («"Quanto costa?»); «"SPID" come si attiva?» keeps its quotes. */
function lone(s: string): string {
  if (/^["“]/.test(s) && !/["”]/.test(s.slice(1))) s = s.slice(1);
  else if (/^'/.test(s) && !/'(?!\p{L})/u.test(s.slice(1))) s = s.slice(1);
  if (/["”]$/.test(s) && !/["“]/.test(s.slice(0, -1))) s = s.slice(0, -1);
  else if (/'$/.test(s) && !/(?<!\p{L})'/u.test(s.slice(0, -1))) s = s.slice(0, -1);
  return s.trim();
}

/** Up to three short follow-up questions, in the user's language; none for an answer without passages. */
export async function suggestFollowUps(
  models: ModelRegistry,
  p: { alias: string; question: string; answer: string; sources: SourcePassage[]; signal?: AbortSignal; beforeFailover?: () => Promise<void> },
): Promise<string[]> {
  // Without passages nothing grounds a follow-up (the model can only say so), so the model is not asked.
  if (!p.answer.trim() || !p.sources.length) return [];
  const titles = [...new Set(p.sources.map((s) => s.title))].slice(0, 8).join("; ");
  const out = await models.complete(p.alias, {
    system:
      "You suggest follow-up questions a website visitor might ask next. Write each in the same language as the visitor's " +
      "question, from the visitor's point of view, at most 12 words, answerable from the listed documentation topics. " +
      "Output 2 or 3 questions, one per line, with no numbering or extra text. Output nothing if no useful follow-up exists.",
    prompt: `Visitor question: ${clip(p.question, 600)}\n\nAnswer given: ${clip(p.answer, 2000)}\n\nDocumentation topics: ${titles || "(none)"}`,
    maxOutputTokens: 200,
    timeoutMs: models.helperTimeouts.suggestionsMs,
    ...(p.signal ? { signal: p.signal } : {}),
    ...(p.beforeFailover ? { beforeFailover: p.beforeFailover } : {}),
  });
  if (!out) return [];
  return out
    .split("\n")
    .map(plainFollowUp)
    .filter((l) => l.length >= 3 && l.length <= 140 && isQuestionLine(l, p.question))
    .slice(0, 3);
}

/** A short summary of a conversation for human agents (handoff), in the conversation's language. */
export async function summarizeForHandoff(
  models: ModelRegistry,
  p: { alias: string; transcript: { role: string; content: string }[]; reason: string | null; language: Language; beforeFailover?: () => Promise<void> },
): Promise<string | null> {
  if (!p.transcript.length) return null;
  const text = p.transcript
    .slice(-20)
    .map((t) => `${t.role === "user" ? "Visitor" : "Assistant"}: ${clip(t.content.replace(/\s+/g, " "), 800)}`)
    .join("\n");
  return models.complete(p.alias, {
    system:
      `Summarize a support conversation for the human agent taking over. Write in ${languageName(p.language)}, at most 5 short bullet points: ` +
      "what the visitor wants, relevant details they gave, what the assistant already tried or answered, and what is still open.",
    prompt: `${p.reason ? `Handoff reason: ${p.reason}\n\n` : ""}${text}`,
    maxOutputTokens: 300,
    timeoutMs: models.helperTimeouts.handoffSummaryMs,
    ...(p.beforeFailover ? { beforeFailover: p.beforeFailover } : {}),
  });
}
