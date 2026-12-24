/**
 * An excerpt of a passage that stops where a sentence does (answers that only quote passages). A full stop also closes
 * an abbreviation («ai sensi dell'art. 46»), a title («il Sig. Rossi»), a list's number and a German date, so what
 * stands on both sides of it decides. When unsure it is not an end: the excerpt then stops at another sentence, which
 * nobody notices, while one that stops at «art.» is plain to see.
 */

/** A mark that may end a sentence, with what closes after it; the CJK marks need no space after them. A row of marks is read once, from its start. */
const MARKS = /[。！？]+[」』）】”’]*|(?<![.!?…؟])[.!?…؟]+[)\]}»"”’'*_]*(?=\s|$)/gu;
/** What may open a word or a sentence before its first letter. */
const OPENERS = /^[\s([{«"“„'‘’*_]+/u;
/** An elided article or preposition: «dell'art», «l'ing»; not English «don't». */
const ELISION = /^\p{L}+['’](?=\p{L}{2})/u;
/** Short forms with dots inside: «D.Lgs», «d.P.R», «s.p.a», «z.B», «e.g». */
const DOTTED = /^\p{L}{1,4}(?:\.\p{L}{1,4})+$/u;
/** Before a German ordinal: «am 1. März», «im 2. Stock», «der 3. Antrag». */
const ORDINAL_BEFORE = /(?:^|\s)(?:der|die|das|den|dem|des|am|im|vom|zum|zur|beim)$/iu;
const GERMAN_MONTH = /^(?:januar|jänner|februar|märz|april|mai|juni|juli|august|september|oktober|november|dezember)(?!\p{L})/iu;
/** The longest word taken for an abbreviation («Suppl.», «approx.»). */
const SHORT = 6;
/**
 * Abbreviations no rule below tells from a word, as they stand before a capital («Prof. Bianchi», "inkl. Mahlzeiten",
 * «Avda. Mayor»); lowercase, without accents. Italian needs none: its short words end in a vowel. One missing here is
 * taken for the end of a sentence only in the other languages, and only before a capital.
 */
const ABBREVIATIONS = new Set(
  (
    "prof ing rev hon gov inc co dept ave approx est etc art sec vol fig tel fax ext ref ed al max min " +
    "inkl exkl evtl einschl gem geb abs abt allg usw ca " +
    "av boul env ex sra srta dra avda ud uds ej pag num admon excmo ilmo exmo eng " +
    "alin lit jud mun oz ul вул просп обл тел див ім"
  ).split(" "),
);

const plain = (word: string) => word.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();

/** Whether the single full stop at `dot` ends a sentence; `next`: the text after it, without what opens it. */
function stopEnds(text: string, dot: number, next: string, language: string | null): boolean {
  const before = text.slice(Math.max(0, dot - 200), dot);
  const token = before.match(/\S+$/u)?.[0] ?? "";
  const word = token.replace(OPENERS, "").replace(ELISION, "");
  // «L. 241», «lett. c. del»: a letter alone.
  if (!word || /^\p{L}$/u.test(word) || DOTTED.test(word)) return false;
  if (/^\d{1,3}$/.test(word)) {
    // A list's number («Servono: 1. Il modulo. 2. La carta»), a German date or ordinal; «dalle 9 alle 12. Il sabato» ends.
    const previous = before.slice(0, -token.length).trimEnd();
    return !!previous && !/[.!?:;]$/.test(previous) && !ORDINAL_BEFORE.test(previous) && !GERMAN_MONTH.test(next);
  }
  if (!/^\p{L}+$/u.test(word)) return true;
  // «art. 46», «tel. 0555», "No. 5", «pág. 3».
  if (/^\d/.test(next) && word.length <= SHORT) return false;
  // An acronym («la DSU con l'ISEE. Il modulo»), unless all is in capitals («IL SIG. ROSSI»).
  if (word === word.toUpperCase() && word !== word.toLowerCase() && !/^\p{Lu}{2}/u.test(next)) return true;
  const letters = plain(word);
  if (ABBREVIATIONS.has(letters)) return false;
  // No vowel: «dr», «nr», «str», «bzw», «ст».
  if (/^(?:[a-zßđħłøœæ]+|[\u0400-\u04ff]+)$/u.test(letters) && !/[aeiouyøœæаеєиіїоуюяыэё]/u.test(letters)) return false;
  // Italian words end in a vowel, its abbreviations in a consonant: «Dott.», «Avv.», «lett.», «ecc.», «Uff.», «Circ.».
  return !((language === "it" || !language) && word.length <= SHORT && /[b-df-hj-np-tv-z]$/.test(letters));
}

/** A word longer than SHORT, before a stop. */
const LONG_WORD = /[\p{L}\p{N}]{7,}$/u;

/**
 * Where the sentences of a text end: the places after their marks. `language`: the text's, null when unclear.
 * `lowercase`: a full stop before a lowercase word ends one too, for a text typed without capitals («si paga online.
 * serve lo spid»), after a word that is hardly an abbreviation: any the rule for Italian lets through, else a long one.
 */
export function sentenceEnds(text: string, language: string | null = null, lowercase = false): number[] {
  const ends: number[] = [];
  for (const m of text.matchAll(MARKS)) {
    const end = m.index + m[0].length;
    const next = text.slice(end, end + 80).replace(OPENERS, "");
    const stop = /^\.(?![.])/.test(m[0]);
    // Whatever the mark, a lowercase word goes on with the sentence: «ecc. e», «es. la carta», «"Come?" chiede».
    const goesOn = /^\p{Ll}/u.test(next) && !(lowercase && stop && (language === "it" || LONG_WORD.test(text.slice(Math.max(0, m.index - SHORT - 1), m.index))));
    if (!/^[。！？]/u.test(m[0]) && (goesOn || (stop && !stopEnds(text, m.index, next, language)))) continue;
    ends.push(end);
  }
  return ends;
}

/** A Markdown link, `[text](address)`, as the page reader writes links; group 1 is its text. */
const LINK = /\[([^\]\n]*)\]\((?:[^()\s]|\([^()\s]*\))+\)/g;
/** Where a new paragraph, list item or heading starts: what stands before it is a line of its own. */
const LINE_BREAK = /\n\s*\n|\n(?=\s*(?:[-*•+–]|\d{1,3}[.)]|#{1,6})\s)/;
/** A line that announces what follows: a heading, or an introduction to a list. */
const ANNOUNCES = /^#{1,6}\s|^(\*\*|__)[^*_]+\1:?$|[:,]$/;
/** How far past the limit a sentence may be finished, as a share of it. */
const FINISH = 1.5;

/**
 * The start of a passage on one line, about `max` characters: up to the last sentence that ends in the second half of
 * them, else to the end of the sentence they fall in when it is near; else to the end of a line (a list's item), near
 * too; else to a full stop before a lowercase word, near too; else to an earlier sentence. Only text with none of these
 * is cut between two words. A link is never cut in half.
 */
export function excerpt(content: string, max: number, language: string | null = null): string {
  let text = "";
  const lines: number[] = [];
  const ends: number[] = [];
  const lowercase: number[] = [];
  for (const block of content.split(LINE_BREAK)) {
    const line = block.replace(/\s+/g, " ").trim();
    if (!line) continue;
    if (text) text += " ";
    // Read before the lines are joined: «6.» that opens an item does not close the item before it.
    ends.push(...sentenceEnds(line, language).map((at) => text.length + at));
    lowercase.push(...sentenceEnds(line, language, true).map((at) => text.length + at));
    text += line;
    if (!ANNOUNCES.test(line)) lines.push(text.length);
  }
  if (text.length <= max) return text;
  const links = [...text.matchAll(LINK)].map((m) => ({ start: m.index, end: m.index + m[0].length, text: m[1]! }));
  const whole = (at: number) => !links.some((l) => l.start < at && at < l.end);
  // A link's address is not read: a sentence with a long one still ends near.
  const read = (at: number) => at - links.reduce((n, l) => n + (l.end <= at ? l.end - l.start - l.text.length : 0), 0);
  const near = (ends: number[]) => ends.findLast((at) => at > max / 2 && at <= max) ?? ends.find((at) => at > max && read(at) <= max * FINISH);
  const sentences = ends.filter(whole);
  const stop = near(sentences) ?? near(lines.filter(whole)) ?? near(lowercase.filter(whole)) ?? sentences.findLast((at) => at <= max / 2 && at >= max / 5);
  if (stop !== undefined) return stop >= text.length ? text : `${text.slice(0, stop)} …`;
  let cut = text.slice(0, max).replace(/\s+\S*$/, "");
  // Never half a link: the whole link when its text fits (the address does not count), else its text only.
  // The word trim drops the whole last word, also a link in it, so the raw cut is the limit.
  const last = links.find((l) => l.start < max && cut.length < l.end);
  if (last && last.start + 1 + last.text.length <= max) cut = text.slice(0, last.end);
  else if (last && last.start < cut.length) cut = text.slice(0, last.start) + cut.slice(last.start + 1);
  return `${cut} …`;
}
