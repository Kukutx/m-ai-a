/**
 * How well a passage fits a question, for answers that only quote passages (no language model to
 * judge them). Language-neutral: the question's words are those the keyword search uses, without
 * the stop words of stopwords.ts; they are compared as the search compares them, also without
 * accents and final vowels ("identita" finds "identità", "certificato" finds "certificati",
 * "scolastica" finds "scolastiche"). In a question clearly in a language with known endings, a word's
 * root counts too (see stem): fully in a title or heading only as a form of the same word ("pratiche" and
 * "pratica"), as text when the word there only starts with it ("assegno" and "assegnazione"). Chinese and
 * Japanese count by character, matched in pairs.
 * Computed only when such an answer is written with a floor on, for a bounded number of words and
 * passages.
 */
import type { SourcePassage } from "../models/types.js";
import { holdsOfficeDetails } from "./keywordRank.js";
import { questionPart } from "./answerText.js";
import { foldLanguage, queryParts, searchTokens, stem, stripAccents, termMatches, wordsText } from "./tokenize.js";

/** What retrieval knows about a passage's fit to the question it was found for. */
export interface PassageMatch {
  /**
   * How much of the question the passage covers, 0 to 1. Each of the question's words counts fully
   * when it is in the passage's title or section heading (for a verified answer: any of its question
   * lines), half when it is only in its text, nothing when the passage lacks it. 0 when none is in the
   * title or heading: a form that lists "identity card" among its documents is not about it. null
   * when the question has no word to judge by (only stop words).
   */
  topic: number | null;
  /** Cosine similarity (0-1) to the question, when the vector search found the passage; null otherwise. */
  similarity: number | null;
}

/** A word only in the text counts this much of one in the title or heading. */
const IN_TEXT = 0.5;
/** A Chinese or Japanese character counts this much of a word (a word is about two characters). */
const CJK_CHAR = 0.5;

/** At most this many of the question's words count, and this many of its Chinese or Japanese characters (as the keyword search's 32 terms). */
const MAX_WORDS = 32;
const MAX_CJK_CHARS = 64;

const VOWELS = new Set("aeiouy");
/** Without final vowels (and an "h" before them), for words of five letters or more (Latin script): plural and gender endings. */
function fold(w: string): string {
  if (w.length < 5 || !/^[a-z]+$/.test(w)) return w;
  // A loop, not a regular expression: its time grows only with the word's length.
  let end = w.length;
  while (end > 0 && VOWELS.has(w[end - 1]!)) end--;
  if (end < w.length && end > 0 && w[end - 1] === "h") end--;
  return w.slice(0, end);
}

interface Words {
  exact: Set<string>;
  folded: Set<string>;
  chars: Set<string>;
}

function words(text: string): Words {
  const exact = new Set(searchTokens(text).map(stripAccents));
  return { exact, folded: new Set([...exact].map(fold)), chars: new Set(Array.from(stripAccents(wordsText(text).normalize("NFKC").toLowerCase()))) };
}

const found = (term: string, w: Words) => {
  const t = stripAccents(term);
  const f = fold(t);
  return termMatches(t, w.exact) || (f !== t && f.length >= 4 && w.folded.has(f));
};

/** Singular and plural endings that make one word two forms (Italian; s/es and y/ies elsewhere), never another word. */
const NUMBER_ENDINGS: readonly (readonly [string, string])[] = [
  ["a", "e"], ["o", "i"], ["e", "i"], ["ca", "che"], ["ga", "ghe"], ["co", "chi"], ["go", "ghi"], ["io", "i"], ["cia", "ce"], ["gia", "ge"],
  ["", "s"], ["", "es"], ["y", "ies"],
];

/**
 * Whether a word of a question and a word of a text are the same word, for telling what a passage is about: the same
 * without accents or, for a word of four letters or more, its singular and plural (`NUMBER_ENDINGS`: "mensa" and
 * "mense", "passport" and "passports"), or a compound that ends in it ("Schulmensa", "Mensa"). Never by prefix ("tari"
 * is not "tariffa") and never another word that differs in its last vowel ("banca" is not "banco", "posta" is not
 * "posto"). `language` is not needed: the endings hold in every language they come from.
 */
export function sameWord(term: string, token: string, _language?: string | null): boolean {
  const t = stripAccents(term);
  const d = stripAccents(token);
  if (t === d) return true;
  if (Math.min(t.length, d.length) < 4 || !/^[a-z]+$/.test(t) || !/^[a-z]+$/.test(d)) return false;
  return NUMBER_ENDINGS.some(([one, many]) => numberPair(t, d, one, many) || numberPair(d, t, one, many)) || compound(t, d) || compound(d, t);
}

/** Whether `long` is a compound that ends in `word` ("schulmensa", "mensa"): a word of five letters or more after four or more. */
const compound = (word: string, long: string) => word.length >= 5 && long.length - word.length >= 4 && long.endsWith(word);

/** Whether `a` ends in `one` and `b` is the same word ending in `many`, with a root of three letters or more. */
function numberPair(a: string, b: string, one: string, many: string): boolean {
  if (!a.endsWith(one) || !b.endsWith(many)) return false;
  const root = a.slice(0, a.length - one.length);
  // A vowel swap needs a word of five letters or more ("tari" is no plural of "taro"); an added -s or -es, four.
  if (one !== "" && one.length === many.length && a.length < 5) return false;
  return root.length >= 3 && root === b.slice(0, b.length - many.length);
}

/**
 * The other number of a word, as sameWord knows it, for searches that match whole words ("orari" and "orario", "multa" and
 * "multe", "library" and "libraries"). Not the forms a search by prefix finds already (an added -s or -es). Some are no
 * word at all ("orarii"): they find nothing.
 */
export function numberForms(word: string): string[] {
  if (word.length < 4 || !/^[a-z]+$/.test(word)) return [];
  const forms = new Set<string>();
  for (const [one, many] of NUMBER_ENDINGS) {
    if (one === "") continue;
    for (const [from, to] of [[one, many], [many, one]] as const) {
      const other = word.slice(0, word.length - from.length) + to;
      if (numberPair(word, other, from, to)) forms.add(other);
    }
  }
  forms.delete(word);
  return [...forms];
}

/** A word of the question as the search folds it without a language (`word`), and its root in the question's `language`. */
interface Term {
  word: string;
  root: string;
  language: string | null;
}

/**
 * Where a word of the question is (see Place). Its root counts in the title or heading only when a word there
 * is a form of the same word (the same root, "pratica" for "pratiche"); a word there that only starts with it
 * ("assegnazione" for "assegno") counts as text, as the root anywhere in the text does.
 */
function placeOf(t: Term, head: Words, body: Words): Place {
  if (found(t.word, head)) return 2;
  const root = t.root === t.word ? null : stripAccents(t.root);
  if (root && [...head.exact].some((d) => d.startsWith(root) && stem(d, t.language) === root)) return 2;
  if (found(t.word, body)) return 1;
  return root && (termMatches(root, head.exact) || termMatches(root, body.exact)) ? 1 : 0;
}

/** Where a part of the question is: 2 in the title or heading, 1 only in the text, 0 nowhere. */
type Place = 0 | 1 | 2;

/** The place of each character of a CJK piece: the best place of a character pair it belongs to (the character itself when the piece is one). */
function cjkPlaces(piece: string, head: Words, body: Words): Place[] {
  const chars = Array.from(stripAccents(piece));
  if (chars.length === 1) return [head.chars.has(chars[0]!) ? 2 : body.chars.has(chars[0]!) ? 1 : 0];
  const pair = (i: number): Place => {
    if (i < 0 || i + 1 >= chars.length) return 0;
    const p = chars[i]! + chars[i + 1]!;
    return head.exact.has(p) ? 2 : body.exact.has(p) ? 1 : 0;
  };
  return chars.map((_, i) => Math.max(pair(i - 1), pair(i)) as Place);
}

/** The question's words and Chinese or Japanese pieces that count, within the bounds above. */
function questionParts(query: string): { words: Term[]; cjk: string[] } {
  const q = queryParts(query);
  const language = foldLanguage(query);
  // The same words in the same order, folded by the question's language.
  const roots = language ? queryParts(query, language).words : q.words;
  const seen = new Set<string>();
  const words = q.words
    .map((word, i): Term => ({ word, root: roots[i]!, language }))
    .filter((t) => !seen.has(t.word) && !!seen.add(t.word))
    .slice(0, MAX_WORDS);
  const cjk: string[] = [];
  let chars = 0;
  for (const piece of q.cjk) {
    const left = Array.from(piece).slice(0, MAX_CJK_CHARS - chars);
    if (!left.length) break;
    cjk.push(left.join(""));
    chars += left.length;
  }
  return { words, cjk };
}

type Judged = Pick<SourcePassage, "title" | "heading" | "content" | "verified" | "equivalents">;

/**
 * How the passage matches the question (`query`: the text the keyword search used; `similarity`:
 * from the vector search, or null).
 */
export function passageMatch(query: string, p: Judged, similarity: number | null): PassageMatch {
  return matchOf(questionParts(query), p, similarity);
}

function matchOf(q: { words: Term[]; cjk: string[] }, p: Judged, similarity: number | null): PassageMatch {
  // A verified answer is about every way its question is asked, not only the first.
  const head = words(`${p.title} ${p.heading ?? ""} ${p.verified ? questionPart(p) : ""}`);
  const body = words(p.content);
  let total = 0;
  let inHead = 0;
  let inText = 0;
  const count = (weight: number, place: Place) => {
    total += weight;
    if (place === 2) inHead += weight;
    else if (place === 1) inText += weight;
  };
  // A glossary term counts only for a word the passage lacks: it bridges another wording, it never moves a word the
  // passage has in its text up to its title ("città" in a title is not "comune" in it).
  for (const t of q.words) {
    const own = placeOf(t, head, body);
    count(1, own || equivalentPlace(t, p.equivalents, head));
  }
  for (const piece of q.cjk) for (const place of cjkPlaces(piece, head, body)) count(CJK_CHAR, place);
  if (!total) return { topic: null, similarity };
  // Rounded, so a share such as 3/4 compares with the floor exactly.
  return { topic: inHead ? Math.round(((inHead + IN_TEXT * inText) / total) * 1e4) / 1e4 : 0, similarity };
}

/**
 * Where the passage holds a search glossary term that stands for the question's word (1.0.55, retrieve.ts), for a word
 * it does not hold itself: in the title or heading when all its words are there, else 0. A term only in the text is too weak a sign that the passage
 * is about the question ("con SPID o CIE" in an answer about signing in), so it counts for nothing.
 */
function equivalentPlace(t: Term, equivalents: Judged["equivalents"], head: Words): Place {
  const word = stripAccents(t.word);
  for (const e of equivalents ?? []) {
    if (!e.stands.some((s) => stripAccents(stem(s)) === word || stripAccents(s) === word)) continue;
    if (e.words.every((w) => found(w, head))) return 2;
  }
  return 0;
}

/** Whether the passage's title or heading (a verified answer's question lines too) holds a search glossary term it carries. */
function equivalentInHead(p: Judged): boolean {
  const head = words(`${p.title} ${p.heading ?? ""} ${p.verified ? questionPart(p) : ""}`);
  return (p.equivalents ?? []).some((e) => e.words.every((w) => found(w, head)));
}

/** How an answer that only quotes passages judges them. */
export interface QuoteRules {
  /** The text the keyword search used for the passages (the question, or with the previous one for a short follow-up). */
  query: string;
  /** The share of the question a passage must cover, 0 to 1 (0 = every passage is quoted, none is judged). */
  floor: number;
  /** Vector hits at least this similar (cosine) pass whatever their words (0 = none on that alone). */
  minSimilarity?: number | undefined;
}

/**
 * The passages that may be quoted, in order: those whose topic share reaches the floor, and those
 * the vector search found at least `minSimilarity` similar, whatever their words: a question in
 * another language than the knowledge shares none. A passage that does not fit gives its place (and
 * number) to the first of its copies on other pages that does: the same text under a title about
 * the question. The same text of the same page is quoted once.
 *
 * The first passage may be quoted without a word of the question in its title too, when the question asks an office's
 * hours, place or contacts and its text holds all of it (holdsOfficeDetails): "registry hours" and the page
 * "Demographic services", with the registry and its hours. Only the first, the one the search puts before all others:
 * further down, both words are often there by chance. All its words are in its text, which counts half: a floor above
 * that asks for more, and refuses it. A copy of it under a title about the question goes before it.
 */
export function quotablePassages(passages: SourcePassage[], rules: QuoteRules): SourcePassage[] {
  if (rules.floor <= 0) return passages;
  const q = questionParts(rules.query);
  // A short page given whole, or two passages of it, is judged by the sections the search matched in it, as that is
  // what gets quoted: it fits when one of them does.
  const judgedAs = (p: SourcePassage, part: SourcePassage["matched"], glossary: boolean) => {
    const base = glossary ? p : { ...p, equivalents: undefined };
    return quotable(matchOf(q, part ? { ...base, ...part } : base, p.similarity ?? null), rules.floor, rules.minSimilarity ?? 0);
  };
  const judged = (p: SourcePassage, glossary: boolean) => judgedAs(p, p.matched, glossary) || (!!p.alsoMatched && judgedAs(p, p.alsoMatched, glossary));
  // The search glossary (1.0.55) helps only an answer that would quote nothing without it: when the question's own
  // passages, judged by their own words, give something to quote, the answer quotes as without a glossary. Then a
  // passage only the glossary found is quoted only when its title or heading holds the glossary's term: else it may be
  // about something else that its words share with the question ("quanto costa" a certificate).
  const own = (p: SourcePassage) => !p.glossary && judged(p, false);
  const first = passages[0];
  const answersFirst = !!first && rules.floor <= IN_TEXT && holdsOfficeDetails(rules.query, `${first.title} ${first.heading ?? ""} ${first.content}`);
  const bridged = !answersFirst && !passages.some((p) => own(p) || !!p.copies?.some(own));
  const fitsAs = (p: SourcePassage, part: SourcePassage["matched"]) =>
    bridged ? (!p.glossary || equivalentInHead(p)) && judgedAs(p, part, true) : !p.glossary && judgedAs(p, part, false);
  const fits = (p: SourcePassage) => fitsAs(p, p.matched) || (!!p.alsoMatched && fitsAs(p, p.alsoMatched));
  const key = (p: SourcePassage) => `${p.documentId} ${p.content}`;
  const quoted = new Set<string>();
  const out: SourcePassage[] = [];
  for (const p of passages) {
    const pick = fits(p) ? p : (p.copies?.find((c) => !quoted.has(key(c)) && fits(c)) ?? (answersFirst && p === first ? p : undefined));
    if (!pick || quoted.has(key(pick))) continue;
    quoted.add(key(pick));
    // A copy is quoted under the number of the passage it stands in for (its own may be stale: later searches renumber).
    const kept = pick === p ? p : { ...pick, index: p.index };
    // Of the two sections matched in a page, those that fit: the second alone in the first's place.
    if (kept.alsoMatched && !fitsAs(kept, kept.alsoMatched)) {
      const { alsoMatched: _, ...rest } = kept;
      out.push(rest);
    } else if (kept.alsoMatched && !fitsAs(kept, kept.matched)) {
      const { alsoMatched, ...rest } = kept;
      out.push({ ...rest, matched: alsoMatched });
    } else out.push(kept);
  }
  return out;
}

/** One passage's match, as quotablePassages judges it. */
export function quotable(match: PassageMatch | undefined, floor: number, minSimilarity = 0): boolean {
  if (floor <= 0 || !match) return true;
  if (minSimilarity > 0 && match.similarity !== null && match.similarity >= minSimilarity) return true;
  // Above 0 only with one of the question's words in the title or heading.
  return match.topic !== null && match.topic >= floor;
}
