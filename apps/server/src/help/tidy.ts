/**
 * What the model wrote, made ready for the console: the lines naming what it used read and taken out, bold that does
 * not close or opens twice mended, links and addresses that are not the guide's removed. Nothing here trusts the model.
 */
import { isTopicWord, searchTokens, stem, stripAccents } from "../knowledge/tokenize.js";
import { plain } from "./plain.js";

/** «PARTS: 1, 3», alone or at the end of the last sentence, bold or in brackets, however the model dressed it. */
const PARTS_LINE = /[ \t]*[*_([]*\bPARTS?\b[*_]*\s*[:\uFF1A]\s*[*_]*((?:NONE|\[?\d{1,2}\]?)(?:\s*(?:,|;|&|and|e|\s)\s*\[?\d{1,2}\]?)*)[*_)\].]*[ \t]*$/gimu;
/** Numbers left in the text: [1], [1, 2]. */
const INLINE = /[ \t]*\[(\d{1,2}(?:\s*,\s*\d{1,2})*)\]/g;
/** «TITLE: 12», alone on a line: the entry of the guide it means, by its number. */
const TITLE_LINE = /^[ \t]*[*_"«([]*TITLES?\b[*_]*\s*[:\uFF1A]\s*[*_[(]*T?(\d{1,2})\b.*$/gimu;
const NOTHING = /^[\s*_"«]*NONE\b/;
/** The same word alone on a line after a text: with no part named, the text is not the guide's. */
const NONE_LINE = /^[ \t]*[*_"«([]*NONE[*_"»)\].]*[ \t]*$/gmu;

/** More than an answer of the most tokens it may have (answer.ts), in characters. */
const LONGEST = 12_000;
/** What some models think before they answer: up to where it closes, or all of it. */
const ALOUD = /^\s*<think(?:ing)?>(?:[^]*?<\/think(?:ing)?>|[^]*$)|^[^]*?<\/think(?:ing)?>/i;
/** The text to read: as long as an answer is, without what was thought before it and the runs of blanks or of one sign that some models fall into. */
const readable = (raw: string) => raw.replace(ALOUD, "").replace(/[ \t]{9,}/g, " ").replace(/([^\p{L}\p{N}])\1{8,}/gu, "$1$1$1").slice(0, LONGEST);

/** The number of the title the model named instead of answering; null when it named none. */
export const titleNamed = (raw: string): number | null => {
  const [found] = readable(raw).matchAll(TITLE_LINE);
  return found ? Number(found[1]) : null;
};

/** The answer to show (empty: nothing of it can be) and the parts it names (1-based; null when the model named none at all). */
export function tidyAnswer(raw: string, parts: readonly string[], system: string): { text: string; parts: number[] | null } {
  if (NOTHING.test(raw.replace(ALOUD, ""))) return { text: "", parts: [] };
  const named = new Set<number>();
  let said = false;
  const name = (list: string) => {
    said = true;
    for (const n of list.match(/\d+/g) ?? []) if (Number(n) >= 1 && Number(n) <= parts.length) named.add(Number(n));
  };
  let text = readable(raw).replace(/\r\n?/g, "\n").replace(TITLE_LINE, "").replace(PARTS_LINE, (_, list: string) => (name(list), ""));
  text = text.replace(INLINE, (_, list: string) => (name(list), "")).replace(NONE_LINE, () => ((said = true), ""));
  if (!said) text = whole(text);
  text = withoutLinks(text, parts.join("\n"));
  text = text.split("\n").map(tidyLine).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  if (repeats(text, system)) return { text: "", parts: [] };
  return { text, parts: said ? [...named] : null };
}

/** A text cut short (the end is missing) up to its last whole line or sentence. */
function whole(text: string): string {
  const t = text.trimEnd();
  if (/[.!?:;»”")*。！？：]$/u.test(t)) return t;
  const lines = t.split("\n");
  const last = lines.pop()!;
  const end = Math.max(last.lastIndexOf(". "), last.lastIndexOf("。"));
  // A step or a short line without its full stop is whole as it is.
  if (lines.length && last.length < 160 && /^\s*(?:\d+\.|[-*])\s/.test(last)) return t;
  return end > 0 ? [...lines, last.slice(0, end + 1)].join("\n") : lines.length ? lines.join("\n") : t;
}

/** Links as their words; an address or an e-mail only when a given part of the guide has it. */
function withoutLinks(text: string, guide: string): string {
  const known = (address: string) => guide.includes(address);
  return text
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
    .replace(/<\/?[a-z][^>\n]*>/gi, "")
    .replace(/\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.)[^\s<>"'`*)]+/gi, (url) => {
      const address = url.replace(/[.,;:!?]+$/, "");
      return known(address) ? url : url.slice(address.length);
    })
    .replace(/\b(?:javascript|data|mailto):\S*/gi, "")
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, (mail) => (known(mail) ? mail : ""));
}

/** One line: headings and rules as plain text, bold that opens and closes. */
export function tidyLine(line: string): string {
  if (/^\s*(?:[-*_]\s*){3,}$/.test(line)) return "";
  const heading = /^\s*#{1,6}\s+(.*?)\s*#*$/.exec(line);
  const text = heading ? `**${heading[1]!.replaceAll("**", "")}**` : line;
  const pieces = text.replace(/\*{3,}/g, "**").split("**");
  let out = pieces[0]!;
  let open = false;
  for (let i = 1; i < pieces.length; i++) {
    const before = pieces[i - 1]!;
    const after = pieces[i]!;
    if (open) {
      // A second opening inside bold is dropped; the one that closes stays.
      const closes = /\S$/.test(before) && (!/^\S/.test(after) || !/^[\p{L}\p{N}«]/u.test(after) || i === pieces.length - 1);
      if (closes) {
        out += `**${after}`;
        open = false;
      } else out += after;
    } else if (i < pieces.length - 1 && /^\S/.test(after)) {
      out += `**${after}`;
      open = true;
    } else out += after;
  }
  // Never closed: the mark that opened it goes.
  if (open) {
    const at = out.lastIndexOf("**");
    out = out.slice(0, at) + out.slice(at + 2);
  }
  return out.replace(/\*\*\*\*/g, "").replace(/[ \t]+([.,;:!?])/g, "$1").trimEnd();
}

/** Whether a text gives the instructions away: eight words of theirs in a row. */
export function repeats(text: string, system: string): boolean {
  const words = (t: string) => t.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const own = words(system);
  const said = ` ${words(text).join(" ")} `;
  for (let i = 0; i + 8 <= own.length; i++) if (said.includes(` ${own.slice(i, i + 8).join(" ")} `)) return true;
  return false;
}

/**
 * Whether an answer sends to something that is not there: a name in bold, with a capital as the screen writes them, that is
 * neither in `given` (what the model read) nor among the console's own texts (`known`). Words only stressed are no names,
 * nor can Chinese ones be told from them.
 */
export function madeUp(answer: string, given: string, known: ReadonlySet<string>): boolean {
  const said = plain(given);
  return namesIn(answer.replace(LABEL, "")).some((name) => {
    const own = plain(name);
    if (own.split(" ").length > MOST_WORDS || !/^\P{L}*\p{Lu}/u.test(name)) return false;
    return !known.has(own) && !` ${said} `.includes(` ${own} `);
  });
}
/** Bold that heads a line, alone on it or before a colon («Passi», «Nota:»): it says what follows. */
const LABEL = /^[ \t]*(?:[-*]|\d+\.)?[ \t]*\*\*[^*\n]+(?::\*\*|\*\*(?=[ \t]*(?::|$)))/gmu;
/** More words than this in bold are a sentence. */
const MOST_WORDS = 10;
/** The names an answer has in bold, each of a way through the console by itself («Settings → Appearance»). */
const namesIn = (answer: string): string[] => [...answer.matchAll(/\*\*([^*\n]+)\*\*/g)].flatMap((m) => m[1]!.split(/\s*(?:→|>|›)\s*/));

/** How much of an answer's words a part must hold to be one it rests on, and the fewest words that say anything about it. */
const HOLDS = 0.5;
const LEAST_WORDS = 6;

/**
 * The parts an answer rests on, read from what it writes, for a model that did not name them: a part that has every name
 * the answer gives in bold and enough of its words. None, or a text too short to tell: it is not the guide's.
 */
export function restsOn(answer: string, parts: readonly string[]): number[] {
  const root = (w: string) => stripAccents(stem(w)).slice(0, 6);
  const wordsOf = (t: string) => new Set(searchTokens(t).filter((w) => isTopicWord(w) && w.length > 3).map(root));
  const names = namesIn(answer).map((n) => n.toLowerCase().trim()).filter(Boolean);
  const said = wordsOf(answer);
  if (said.size < LEAST_WORDS) return [];
  const held = parts.map((part, i) => {
    const own = wordsOf(part);
    const lower = part.toLowerCase();
    const words = [...said].filter((w) => own.has(w)).length / said.size;
    return { n: i + 1, share: names.every((n) => lower.includes(n)) ? words : 0 };
  });
  const best = Math.max(0, ...held.map((h) => h.share));
  return held.filter((h) => h.share >= HOLDS && h.share >= best * 0.8).sort((x, y) => y.share - x.share).slice(0, 2).map((h) => h.n);
}
