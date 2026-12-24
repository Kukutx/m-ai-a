/**
 * Small, safe Markdown renderer that builds DOM nodes directly (never innerHTML),
 * so model output cannot inject markup or scripts. Supports what assistants
 * actually produce: paragraphs, headings, lists, quotes, fenced code, tables,
 * emphasis, inline code, links, and citation markers like [1].
 * Tolerates incomplete input while an answer is still streaming.
 */

import { last } from "./compat.js";
import { LIST_GAP, cuedBy, isPhone, otherNumber, phoneColumn, phoneLike, telLabelHonest, telUrl } from "./phones.js";

export interface RenderOptions {
  /** Build the element for a citation marker [n]; return null to render it as text. */
  citation?: (n: number) => Node | null;
  /** Finish a link (target, icons...). Default: opens in a new tab. */
  link?: (a: HTMLAnchorElement) => void;
  /** Accessible names of the scrollable table and code regions. */
  labels?: { table?: string; code?: string };
  /** Heading level of the answer's top heading (default 3: under the panel's h2). */
  headingLevel?: number;
  /** Each table cell with its column's heading before it, hidden from screen readers (.ga-cell-label), for a table
   *  shown as cards; the widget's styles show it only there. Off: the console's tables have no cards. */
  cellLabels?: boolean;
  /** Bare phone numbers named as such become links to call: only in an answer written to its end (see phones.ts). */
  phones?: boolean;
}

const SAFE_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

/** An allowed address of a link in the text: a web or e-mail address, or a number to call (telUrl). */
const linkUrl = (raw: string) => safeUrl(raw) ?? telUrl(raw);

export function safeUrl(raw: string): string | null {
  try {
    const u = new URL(raw, "https://invalid.example/");
    if (!SAFE_PROTOCOLS.has(u.protocol) || u.hostname === "invalid.example") return null;
    return u.href;
  } catch {
    return null;
  }
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  return e;
}

// Code spans are cut out first (see protectCode), so this pattern never sees backticks as syntax.
// Links and images: the address may hold one level of parentheses ("…/Foo_(bar)"). A bare address: of a page, or an e-mail
// where it is clearly one: no letter with an accent beside it or in it (\u1fff: up to Greek, Cyrillic and Arabic; Chinese and
// Japanese write no space before it), no file's name ("logo@2x.png"), no word run on after its last dot ("example.it.The").
const INLINE_REST =
  /(!?)\[([^\]\n]*)\]\(((?:[^()\s\uE000]|\([^()\s\uE000]*\))+)(?:\s+"[^"]*")?\)|\[(\d{1,2})\]|(https?:\/\/[^\s<>()\uE000]*[^\s<>().,;:!?'"*\uE000]|\w(?:[\w+-]|\.(?![.@])){0,63}@(?!\S{0,63}\.(?:png|jpe?g|gif|svg|webp|pdf)\b)(?:\w[\w-]{0,62}\.)+(?:[a-z]{2,}|[A-Z]{2,})(?![\w@\u00c0-\u1fff-]|\.[\w\u00c0-\u1fff]))/;
/** "**words**"; a note's "(**)" is none (1.0.59). */
const BOLD = /\*\*(?![,;:)\]])([\s\S]+?)\*\*/;
// It begins with a word, not with a stop or a closing bracket: "(*)", "22 €*, 30 €*" and "*.pdf" are no italics; a bold in it
// is whole (1.0.59).
const ITALIC = /\*([^*\s.,;:!?)\]](?:(?:\*\*[^*\n]+\*\*|(?!\*\*)[\s\S])*?(?:\*\*[^*\n]+\*\*|[^*\s]))??)\*(?!\*)/;
const INLINE = `${BOLD.source}|${ITALIC.source}|${INLINE_REST.source}`;
/** A text whose last star begins an italic. */
const ITALIC_OPEN = /\*[^*\s.,;:!?)\]][^*]*$/;
/** Before a bare e-mail address (1.0.56): what may be a part of it that INLINE does not read, so it is no link. */
const MAIL_CUT = /[\w!#-'+./=?@^{|}~\u2019\u00c0-\u1fff-]/;
/** A bare number, maybe one to call (see isPhone): digits with single spaces, slashes or dashes between them. */
const PHONE_NUMBER = String.raw`|(\+?\d(?:[ \u00a0/-]?\d){5,})`;
/** One link with text, maybe bold, maybe followed by its citations and a period. */
const LINK_ONLY = String.raw`(?<b>\*\*)?\[[^\]\n]+\]\((?:[^()\s]|\([^()\s]*\))+(?:\s+"[^"]*")?\)\k<b>(?:\s*\[\d{1,2}\])*\.?`;
/** A whole paragraph that is one link: the answer's action. */
const ACTION_LINK = new RegExp(`^${LINK_ONLY}$`);
/** A paragraph that ends with a colon, then one link ("Book here: [Book](…) [1]"). */
const AFTER_COLON = new RegExp(String.raw`[:\uff1a](?:\*\*)?\s*(${LINK_ONLY})$`);
/** A link or a bare address. */
const HAS_LINK = /\]\(|https?:\/\//;
/** A link with its address, as INLINE finds it. */
const WHOLE_LINK = /\[[^\]\n]*\]\((?:[^()\s]|\([^()\s]*\))+(?:\s+"[^"]*")?\)/g;
/** A bare web address, as INLINE finds it. */
const BARE_URL = /https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"*]/g;
/** Another citation marker right after one, maybe after a comma (not a link's text). Sticky: read from where the last one ended. */
const NEXT_CITE = /([,;\s]*)\[(\d{1,2})\](?!\()/y;
/** Punctuation kept on the line of the markers before it. Sticky. */
const CITE_TAIL = /[.,;:!?)\]\xbb\u201d\u2019\u3001\u3002\uff01\uff09\uff0c\uff1a\uff1b\uff1f]+/y;
/** Most characters of the word before a marker kept on its line (a whole long word could overflow a phone screen). */
const CITE_WORD = 12;
/** Markers kept together at most: the ones after them start a group of their own. */
const CITE_MOST = 4;
/** Scripts written without spaces, which break between any two characters: two of them are enough. */
const NO_SPACES = /[\u3040-\u9fff\uac00-\ud7af\uff00-\uffef]/;
/** What the end of a word kept with its marker is made of: letters, accents, digits, punctuation (no symbol, no emoji). */
const WORD = /[\p{L}\p{M}\p{N}\p{P}]/u;
/** Never cut before these: they join the character before (accents, vowel signs, Hangul vowels and finals, sound marks). */
const JOINS_BEFORE = /[\p{M}\u0e33\u0eb3\u1160-\u11ff\ud7b0-\ud7ff\uff9e\uff9f]/u;
/** Nor after these: they join the character after (joiners, Indic viramas, Hangul initials, signs before a number). */
const JOINS_AFTER = /[\u200c\u200d\u094d\u09cd\u0acd\u0b4d\u0c4d\u0d4d\u1100-\u115f\ua960-\ua97f\u0600-\u0605\u06dd\u070f\u0890\u0891\u08e2\u0d4e]/;
/** Placeholder of a code span:  index . */
const CODE_MARK = /\uE000(\d+)\uE001/g;

/**
 * Replaces code spans with placeholders in one linear pass. A regex for code spans takes
 * cubic time on long runs of backticks, and the answer is rendered again on every delta.
 */
function protectCode(text: string, codes: string[]): string {
  const runs: { at: number; len: number }[] = [];
  for (let i = text.indexOf("`"); i >= 0; i = text.indexOf("`", i)) {
    let j = i;
    while (text[j] === "`") j++;
    runs.push({ at: i, len: j - i });
    i = j;
  }
  if (!runs.length) return text;
  // next[k]: the next run with the same length as run k.
  const next = new Array<number>(runs.length).fill(-1);
  const seen = new Map<number, number>();
  for (let k = runs.length - 1; k >= 0; k--) {
    next[k] = seen.get(runs[k]!.len) ?? -1;
    seen.set(runs[k]!.len, k);
  }
  let out = "";
  let last = 0;
  for (let k = 0; k < runs.length; k++) {
    const close = next[k]!;
    if (close < 0) continue;
    const open = runs[k]!;
    const end = runs[close]!;
    const code = text.slice(open.at + open.len, end.at);
    out += `${text.slice(last, open.at)}\uE000${codes.length}\uE001`;
    codes.push(code.replace(/^ ([\s\S]*) $/, "$1"));
    last = end.at + end.len;
    k = close;
  }
  return out + text.slice(last);
}

/** Text with code placeholders turned back into <code> elements. */
function appendText(text: string, parent: Node, codes: string[]): void {
  let last = 0;
  for (const m of text.matchAll(CODE_MARK)) {
    if (m.index > last) parent.appendChild(document.createTextNode(text.slice(last, m.index)));
    const code = el("code");
    code.textContent = codes[Number(m[1])] ?? "";
    parent.appendChild(code);
    last = m.index + m[0].length;
  }
  if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
}

const COMMON_TLDS = /\.(it|eu|com|org|net|gov|edu|info|io|uk|de|fr|es|ch)$/i;

/** The host a link's visible text names ("www.example.org/pagamenti" → example.org), or null. */
function claimedHost(label: string): string | null {
  const text = label.replace(/[*_`]/g, "").trim();
  if (/^[^\s@/]+@[^\s@/]+\.[a-z]{2,}$/i.test(text)) return `mailto:${text.toLowerCase()}`;
  const m = /^(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?::\d+)?(?:[/?#]\S*)?$/i.exec(text);
  if (!m) return null;
  const host = m[1]!.toLowerCase();
  // A bare "name.ext" is a domain only with a scheme, "www." or a common top-level domain ("modulo.pdf" is not).
  return /^(https?:\/\/|www\.)/i.test(text) || COMMON_TLDS.test(host) ? host.replace(/^www\./, "") : null;
}

/** Percent-decoded text; null when an escape is malformed. */
function decoded(s: string): string | null {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
}

/** False when the text looks like an address (a URL, a domain, an e-mail) or a phone number other than the real one. */
function honestLabel(label: string, href: string): boolean {
  const claimed = claimedHost(label);
  const u = new URL(href);
  if (u.protocol === "tel:") return !claimed && telLabelHonest(label, href);
  // A number shown on a page or an e-mail address: a tap on a number is taken to call it. A number in words and another
  // one in the address ("Tel. 035 000000" opening a chat with another number) shows the address.
  if (phoneLike(label) || otherNumber(label, href)) return false;
  if (!claimed) return true;
  if (claimed.startsWith("mailto:")) return u.protocol === "mailto:" && decoded(u.pathname)?.toLowerCase() === claimed.slice(7);
  if (u.protocol === "mailto:") return false;
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  return host === claimed || host.endsWith(`.${claimed}`);
}

/** Longest path a link's text shows in full; a longer one keeps only its last part. */
const SHORT_PATH = 48;

/**
 * A readable address for a link's text: host and path, without scheme, "www.", query or fragment
 * ("https://www.example.org/prenota?id=4" → "example.org/prenota"). The link keeps the full address.
 */
export function shortUrl(href: string): string {
  const u = new URL(href);
  if (u.protocol === "mailto:") return href.slice(7).split("?")[0]!;
  if (u.protocol === "tel:") return href.slice(4);
  const host = u.host.replace(/^www\./, "");
  const parts = u.pathname.split("/").filter(Boolean);
  const path = parts.join("/");
  if (!path) return host;
  if (path.length <= SHORT_PATH) return `${host}/${path}`;
  const tail = last(parts)!;
  return `${host}/…/${tail.length > SHORT_PATH ? `${tail.slice(0, SHORT_PATH - 1)}…` : tail}`;
}

/** An address as a text that breaks over lines only after . @ / and - (never inside a word). */
export const breakable = (s: string) =>
  s
    .replace(/[.@/-]/g, "$&\n")
    .split("\n")
    .flatMap((part, i) => (i ? [el("wbr"), part] : [part]));

/** "Telefono: **035 000000**": emphasis that holds only a number, right after words that name it as a phone number. */
const numberAfterCue = (inner: string, text: string, at: number) => /^\+?[\d\s/-]+$/.test(inner) && cuedBy(text.slice(0, at));

function finishLink(a: HTMLAnchorElement, opts: RenderOptions): void {
  if (opts.link) return opts.link(a);
  // Writing or calling opens no page.
  if (/^(mailto|tel):/.test(a.href)) return;
  a.target = "_blank";
  a.rel = "noopener noreferrer nofollow";
}

/**
 * `cue`: the text is in a table column named by a phone word, so a number alone in it is one to call. `more`: what
 * follows the text (the next line), so that a number cut there is never called in part.
 */
export function renderInline(text: string, parent: Node, opts: RenderOptions, cue = false, more = ""): void {
  const codes: string[] = [];
  inline(protectCode(text.replace(/[\uE000\uE001]/g, ""), codes), parent, opts, codes, cue, false, more);
}

/** `cue`, `more`: see renderInline. `inLink`: the text of a link, where nothing is a link of its own. */
function inline(text: string, parent: Node, opts: RenderOptions, codes: string[], cue = false, inLink = false, more = ""): void {
  let last = 0;
  // The last number to call and where it ended: the next one after "/", "," or "or" may be one too (see isPhone).
  let called = -1;
  let anchor = "";
  const re = new RegExp(opts.phones && !inLink ? INLINE + PHONE_NUMBER : INLINE, "g");
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) appendText(text.slice(last, m.index), parent, codes);
    last = m.index + m[0].length;
    if (m[8] !== undefined) {
      // A number to call: its digits and leading + only, in place.
      const prev = called >= 0 && LIST_GAP.test(text.slice(called, m.index)) ? anchor : null;
      if (isPhone(text + more, m.index, last, cue, prev)) {
        const a = el("a");
        a.href = `tel:${m[8].replace(/[^\d+]/g, "")}`;
        a.textContent = m[8];
        finishLink(a, opts);
        parent.appendChild(a);
        called = last;
        anchor = m[8];
      } else parent.appendChild(document.createTextNode(m[8]));
    } else if (m[1] !== undefined) {
      const b = el("strong");
      // "***words***", "**some *words***": the italic ends there too (1.0.59).
      const both = text[last] === "*" && ITALIC_OPEN.test(m[1]);
      if (both) re.lastIndex = ++last;
      inline(both ? `${m[1]}*` : m[1], b, opts, codes, cue || numberAfterCue(m[1], text, m.index), inLink, text.slice(last) + more);
      parent.appendChild(b);
    } else if (m[2] !== undefined) {
      const i = el("em");
      inline(m[2], i, opts, codes, cue || numberAfterCue(m[2], text, m.index), inLink, text.slice(last) + more);
      parent.appendChild(i);
    } else if (m[4] !== undefined && m[5] !== undefined) {
      // An image is never loaded (tracking, unknown hosts): it becomes a link named by its text.
      const href = linkUrl(m[5]);
      const text = m[4].trim();
      if (href) {
        const a = el("a");
        a.href = href;
        const label = text.replace(CODE_MARK, (_, n: string) => codes[Number(n)] ?? "");
        // Text that names another address or number (or no text) shows the real one instead.
        if (label && honestLabel(label, href)) inline(text, a, opts, codes, false, true);
        else a.textContent = shortUrl(href);
        finishLink(a, opts);
        parent.appendChild(a);
      } else {
        // An address that is not allowed (data:, javascript:, a tel: with more than a number…): its text only.
        inline(text, parent, opts, codes, cue, inLink);
      }
    } else if (m[6] !== undefined) {
      const node = opts.citation?.(Number(m[6]));
      if (node) {
        const s = citeGroup(parent.lastChild, node);
        // The markers right after it, then the punctuation after them ("17 [1][2]." never leaves "." alone).
        for (let r, n = 1; n < CITE_MOST && ((NEXT_CITE.lastIndex = last), (r = NEXT_CITE.exec(text))); n++) {
          const more = opts.citation!(Number(r[2]));
          if (!more) break;
          s.append(r[1]!, more);
          last = r.index + r[0].length;
        }
        CITE_TAIL.lastIndex = last;
        const tail = CITE_TAIL.exec(text)?.[0] ?? "";
        s.append(tail);
        parent.appendChild(s);
        re.lastIndex = last += tail.length;
      } else parent.appendChild(document.createTextNode(m[0]));
    } else if (m[7] !== undefined) {
      const mail = !m[7].includes("://");
      const href = mail && MAIL_CUT.test(text[m.index - 1] ?? "") ? null : safeUrl(mail ? `mailto:${m[7]}` : m[7]);
      // A bare address shows its readable part, not its parameters; an e-mail address is never broken inside a word.
      const shown = mail ? breakable(m[7]) : [href ? shortUrl(href) : m[7]];
      if (href && !inLink) {
        const a = el("a");
        a.href = href;
        a.append(...shown);
        finishLink(a, opts);
        parent.appendChild(a);
      } else (parent as Element).append(...shown);
    }
  }
  if (last < text.length) appendText(text.slice(last), parent, codes);
}

/**
 * One line for a citation marker and the end of the word before it, when that is plain text (not code or a link),
 * so a number never starts a line. Reads only a few characters back: rendering stays linear on every delta.
 */
function citeGroup(prev: ChildNode | null, node: Node): HTMLSpanElement {
  const s = el("span");
  s.style.whiteSpace = "nowrap";
  if (prev instanceof Text) {
    const d = prev.data;
    let i = d.length;
    while (i && /\s/.test(d[i - 1]!)) i--;
    let j = i;
    const most = NO_SPACES.test(d[i - 1] ?? "") ? 2 : CITE_WORD;
    while (j && i - j < most && WORD.test(d[j - 1]!)) j--;
    // Only where one character ends and the next begins: a letter with its accent, or an emoji, stays whole.
    while (j < i && (JOINS_BEFORE.test(d[j]!) || JOINS_AFTER.test(d[j - 1] ?? ""))) j++;
    if (j < i) s.append(prev.splitText(j));
  }
  s.append(node);
  return s;
}

const isFence = (l: string) => /^\s*(```|~~~)/.test(l);
const isHeading = (l: string) => /^\s{0,3}#{1,6}\s+/.test(l);
const isBullet = (l: string) => /^\s*[-*+]\s+/.test(l);
const isOrdered = (l: string) => /^\s*\d{1,3}[.)]\s+/.test(l);
const isQuote = (l: string) => /^\s*>/.test(l);
const isRule = (l: string) => /^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(l);
/** The line under a table's first row. One dash is enough beside a colon (":-:"); alone it is a list's sign. */
const TABLE_SEP = /^\s*\|?\s*(?::?-{2,}:?|:-:?|-:)\s*(?:\|\s*(?::?-{2,}:?|:-:?|-:)\s*)*\|?\s*$/;
/** Whether a text holds a table: its first row with that line under it. */
export const holdsTable = (md: string) => new RegExp(`\\|.*\\n${TABLE_SEP.source.slice(1)}`, "m").test(md);
const isTableSep = (l: string) => TABLE_SEP.test(l);
const splitRow = (l: string) =>
  l
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
const headingMarks = (l: string) => /^\s*(#+)/.exec(l)![1]!.length;

/**
 * An answer not written to its end (1.0.59), its last line as it is meant so far: a bold, an italic or a code begun is
 * drawn as begun, a link and a list, heading or quote sign alone are held back until it is known what they are, and a table
 * is one from its first row. Nothing changes its look when the rest comes. A star that marks a note ("22 €*", "(*)") or a
 * product stays one. `stopped`: nothing more comes, so the words of a link half written stay, without its signs, and so
 * does a number. A finished answer never goes through here.
 */
export function begun(md: string, stopped = false): string {
  const lines = md.split("\n");
  let line = lines.pop()!;
  const before = lines.join("\n");
  // In a code block only the marks that close it.
  if (lines.filter(isFence).length % 2) return /^\s*(``?|~~?)$/.test(line) ? before : md;
  // Three stars are a rule only once the line ends: a bold may begin there ("*   **Uno**").
  if (isFence(line) || isRule(line)) return line.includes("*") ? before : md;
  let rows = 0;
  while (/^\s*\|/.test(lines[lines.length - 1 - rows] ?? "")) rows++;
  // A table's first row is there, the line of dashes under it is not yet, or only in part.
  if (rows === 1 && /^[\s|:-]*$/.test(line)) return `${before}\n|---|`;
  const cell = /^\s*\|/.test(line) ? line.lastIndexOf("|") + 1 : 0;
  line = line.slice(0, cell) + closed(line.slice(cell), stopped, cell ? "" : before);
  // A number alone may begin a list; stopped there, it does only after another.
  const number = /^[\s>]*\d{1,3}[.)]?\s*$/.test(line);
  if (number ? !stopped || isOrdered(line) || isOrdered(last(lines) ?? "") : /^[\s>|]*(?:[-*+]|--|~~?|#{1,6})?$/.test(line.trimEnd())) return before;
  return `${before && `${before}\n`}${line}${cell && !rows ? "\n|---|" : ""}`;
}

/** What is closed in a line: no sign of a note in it (see closed). */
const CLOSED = new RegExp(`${BOLD.source}|${ITALIC.source}`, "g");

/** The end of a line still being written (see begun), its marks closed or left out. `before`: the lines before it, where a note's sign may be. */
function closed(text: string, stopped: boolean, before: string): string {
  const hide = (s: string) => "x".repeat(s.length);
  // The text with what is whole and holds no marks to close (code, links, addresses) hidden, character by character.
  let seen = text;
  const runs = [...text.matchAll(/`+/g)];
  for (let k = 0; k < runs.length; k++) {
    const { 0: run, index } = runs[k]!;
    const end = runs.findIndex((r, i) => i > k && r[0].length === run.length);
    if (end >= 0) {
      const to = runs[end]!.index + run.length;
      seen = seen.slice(0, index) + hide(text.slice(index, to)) + seen.slice(to);
      k = end;
      // Not inside a word, where it is an apostrophe.
    } else if (!/\w/.test(text[index - 1] ?? "")) {
      const code = text.slice(index + run.length).replace(/`+$/, "");
      text = text.slice(0, index) + (code.trim() && run + code + run);
      seen = seen.slice(0, index) + hide(text.slice(index));
      break;
    }
  }
  seen = seen.replace(WHOLE_LINK, hide).replace(BARE_URL, hide);
  const link = /!?\[([^[\]\n]*)(\](?:\(\S*(?:\s+(?:"[^"]*"?)?)?)?)?$/.exec(seen.slice(-2000));
  // Not a source's number, nor, once stopped, words in brackets.
  if (link && !(link[2] === "]" && (stopped || /^\d{1,2}$/.test(link[1]!)))) {
    const at = Math.max(0, seen.length - 2000) + link.index;
    const words = at + link[0].indexOf("[") + 1;
    const to = stopped && !/^\d{0,2}$/.test(link[1]!) ? words + link[1]!.length : words;
    text = text.slice(0, at) + text.slice(words, to);
    seen = seen.slice(0, at) + seen.slice(words, to);
  }
  // The stars, read as INLINE reads them: what is closed is passed over, what begins something is closed at the end (`open`),
  // and any other is a star. No italic ends after `most`.
  let most = seen.length;
  while (most > 0 && !(seen[most] === "*" && /\S/.test(seen[most - 1]!))) most--;
  const italic = new RegExp(ITALIC, "y");
  let open = "";
  for (let p = seen.indexOf("*"); p >= 0; p = seen.indexOf("*", p)) {
    let n = 1;
    while (seen[p + n] === "*") n++;
    const was = seen[p - 1] ?? " ";
    const next = seen[p + n];
    // "*-10%*", an italic that begins with a number's sign; not "*-" alone, nor a list's "-" or "+".
    const signed = n < 2 && /\s/.test(was) && /^[+-]\d?$/.test(seen.slice(p + 1, p + 3));
    if (!next || (signed && !stopped && !seen[p + 2])) {
      // The last thing written: the start or a part of a sign, or a star after a word.
      if (!stopped || open || /[\s'\u2019\u00ab"]/.test(was)) text = text.slice(0, p);
      break;
    }
    italic.lastIndex = p;
    const end = n > 1 ? (/[,;:)\]]/.test(next) ? 1 : seen.indexOf("**", p + 3) + 2) : most > p + 1 && italic.test(seen) ? italic.lastIndex : 1;
    if (end > 1) {
      // The bold's end with an italic's (see inline): its last star is there, or on its way.
      const both = n > 1 && ITALIC_OPEN.test(seen.slice(p + 2, end - 2));
      if (both && !seen[end]) return `${text}*${open}`;
      p = end + (both && seen[end] === "*" ? 1 : 0);
    } else if (
      // Words after it, and before it no letter of ours, number or price, nor "5 *3".
      n > 3 ||
      (n < 2 && open.length % 2) ||
      /[\s.,;:!?%)\]}\u00bb\u201d/|=>]/.test(next) ||
      // A bold may begin with these ("**+39 035 123 456**").
      (n < 2 && !(signed && seen[p + 2]) && /[\u2019+<-]/.test(next)) ||
      /[\w\u00c0-\u024f\u20ac$\u00a3%)\]]/.test(was) ||
      (n < 2 && /\d \*[+-]?\d/.test(seen.slice(Math.max(0, p - 2), p + 3))) ||
      // The line of a note, whose stars were after a word before.
      (!seen.slice(0, p).trim() && before.split("\n").some((l) => new RegExp(`[^\\s*]\\*{${n}}(?![\\w*])`).test(l.replace(CLOSED, ""))))
    )
      p += n;
    else {
      const sign = n < 2 ? "*" : "**";
      open = sign + open;
      p += sign.length;
    }
  }
  return (open[0] === "*" && open.length % 2 ? text.replace(/\s[\s*]*$/, "") : text) + open;
}

/** A table cell's text; up to 20 characters ("Lunedì – Venerdì", "9:00 – 12:30", "+39 035 123 4567") marks it short. */
function role<T extends HTMLElement>(e: T, name: string): T {
  e.setAttribute("role", name);
  return e;
}

function shortCell(c: HTMLElement): string {
  const text = (c.textContent ?? "").replace(/\s+/g, " ").trim();
  if (text && text.length <= 20) c.classList.add("ga-short");
  return text;
}

/** A focusable, named region that can scroll sideways (tables, code). */
function region<T extends HTMLElement>(e: T, label: string): T {
  e.tabIndex = 0;
  e.setAttribute("role", "region");
  e.setAttribute("aria-label", label);
  return e;
}

export function renderMarkdown(src: string, opts: RenderOptions = {}): DocumentFragment {
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  // The answer's biggest heading gets `headingLevel`, the others follow, so levels never skip.
  let top = 6;
  let fenced = false;
  for (const l of lines) {
    if (isFence(l)) fenced = !fenced;
    else if (!fenced && isHeading(l)) top = Math.min(top, headingMarks(l));
  }
  const base = Math.min(6, Math.max(1, opts.headingLevel ?? 3));
  return blocks(lines, opts, (n) => Math.min(6, base + n - top));
}

/** `inList`: inside a list item, where a link never shows as a button. */
function blocks(lines: string[], opts: RenderOptions, level: (marks: number) => number, inList = false): DocumentFragment {
  const frag = document.createDocumentFragment();
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i++;
      continue;
    }
    if (isFence(line)) {
      const fence = line.trim().slice(0, 3);
      const lang = line.trim().slice(3).trim().split(/\s/)[0] ?? "";
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trim().startsWith(fence)) body.push(lines[i++]!);
      i++; // closing fence (or end of streaming input)
      const pre = region(el("pre"), opts.labels?.code ?? "Code");
      const code = el("code");
      if (lang) code.dataset.lang = lang.replace(/[^\w+-]/g, "");
      code.textContent = body.join("\n");
      pre.appendChild(code);
      frag.appendChild(pre);
      continue;
    }
    if (isHeading(line)) {
      const h = el(`h${level(headingMarks(line))}` as "h3");
      renderInline(line.replace(/^\s*#+\s+/, "").replace(/\s+#+\s*$/, ""), h, opts);
      frag.appendChild(h);
      i++;
      continue;
    }
    if (isRule(line)) {
      frag.appendChild(el("hr"));
      i++;
      continue;
    }
    if (isQuote(line)) {
      const body: string[] = [];
      while (i < lines.length && isQuote(lines[i]!)) body.push(lines[i++]!.replace(/^\s*>\s?/, ""));
      const q = el("blockquote");
      q.appendChild(blocks(body, opts, level, inList));
      frag.appendChild(q);
      continue;
    }
    if (line.includes("|") && i + 1 < lines.length && isTableSep(lines[i + 1]!)) {
      // Each cell carries its column's heading (data-label): in a narrow panel a row shows as a card of "heading: value"
      // lines (styles/messages.ts). A short cell (a time, a day, a number) is kept on one line (ga-short). The roles are
      // the elements' own, said again: a table shown as blocks keeps them (Safari drops a display:block table's otherwise).
      const table = role(el("table"), "table");
      const head = role(el("thead"), "rowgroup");
      const tr = role(el("tr"), "row");
      const labels: string[] = [];
      // A column named by a phone word ("Telefono") holds numbers to call.
      const cues = splitRow(line).map((c) => !!opts.phones && phoneColumn(c));
      for (const cell of splitRow(line)) {
        const th = role(el("th"), "columnheader");
        th.scope = "col";
        renderInline(cell, th, opts);
        labels.push(shortCell(th));
        tr.appendChild(th);
      }
      head.appendChild(tr);
      table.appendChild(head);
      const tbody = role(el("tbody"), "rowgroup");
      i += 2;
      while (i < lines.length && lines[i]!.includes("|") && lines[i]!.trim()) {
        const row = role(el("tr"), "row");
        splitRow(lines[i]!).forEach((cell, k) => {
          const td = role(el("td"), "cell");
          renderInline(cell, td, opts, cues[k]);
          shortCell(td);
          if (labels[k]) {
            td.dataset.label = labels[k];
            // The heading seen before the value in a card (styles/messages.ts); screen readers have the column's own.
            // None in an empty cell: it shows nothing.
            if (opts.cellLabels && td.firstChild) {
              const seen = el("span", "ga-cell-label");
              seen.setAttribute("aria-hidden", "true");
              seen.textContent = `${labels[k]}: `;
              td.prepend(seen);
            }
          }
          row.appendChild(td);
        });
        tbody.appendChild(row);
        i++;
      }
      table.appendChild(tbody);
      const wrap = region(el("div", "ga-table"), opts.labels?.table ?? "Table");
      // A heading with a link or a button stays a grid: the cards hide the headings, and a hidden link would still take focus.
      if (head.querySelector("a,button")) wrap.classList.add("ga-table-grid");
      wrap.appendChild(table);
      frag.appendChild(wrap);
      continue;
    }
    if (isBullet(line) || isOrdered(line)) {
      const ordered = isOrdered(line);
      const list = el(ordered ? "ol" : "ul");
      if (ordered) {
        const start = Number(/^\s*(\d+)/.exec(line)![1]);
        if (start !== 1) (list as HTMLOListElement).start = start;
      }
      const baseIndent = /^\s*/.exec(line)![0].length;
      let item: HTMLLIElement | null = null;
      let itemLines: string[] = [];
      const flushItem = () => {
        if (!item) return;
        const content = itemLines.join("\n");
        // Tight items render inline; items with nested blocks render as blocks.
        if (/\n\s*([-*+]|\d{1,3}[.)])\s+|\n\s*```/.test(content)) item.appendChild(blocks(content.split("\n"), opts, level, true));
        else renderInline(content.replace(/\n\s*/g, " "), item, opts);
        list.appendChild(item);
      };
      while (i < lines.length) {
        const l = lines[i]!;
        const indent = /^\s*/.exec(l)![0].length;
        const sameLevel = indent <= baseIndent + 1 && (ordered ? isOrdered(l) : isBullet(l));
        if (sameLevel) {
          flushItem();
          item = el("li");
          itemLines = [l.replace(/^\s*([-*+]|\d{1,3}[.)])\s+/, "")];
          i++;
        } else if (l.trim() && (indent > baseIndent || !(isHeading(l) || isFence(l) || isQuote(l) || isBullet(l) || isOrdered(l))) && indent >= baseIndent + 2) {
          itemLines.push(l.slice(Math.min(indent, baseIndent + 2)));
          i++;
        } else if (!l.trim() && i + 1 < lines.length && /^\s+/.test(lines[i + 1]!) && lines[i + 1]!.trim()) {
          itemLines.push("");
          i++;
        } else break;
      }
      flushItem();
      frag.appendChild(list);
      continue;
    }
    // Paragraph: consecutive lines until a blank line or another block starts.
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i]!.trim() &&
      !isFence(lines[i]!) &&
      !isHeading(lines[i]!) &&
      !isQuote(lines[i]!) &&
      !isBullet(lines[i]!) &&
      !isOrdered(lines[i]!) &&
      !(para.length && (isRule(lines[i]!) || (lines[i]!.includes("|") && isTableSep(lines[i + 1] ?? ""))))
    ) {
      para.push(lines[i++]!);
    }
    if (para.length === 0) {
      // Safety valve: a line no block rule consumed.
      para.push(lines[i++]!);
    }
    const text = para.map((l) => l.trim()).join("\n");
    // One link after a closing colon is the action too: the text, then the link on a line of its own.
    const m = inList ? null : AFTER_COLON.exec(text);
    if (m && !m[1]!.includes("\n") && !HAS_LINK.test(text.slice(0, m.index))) {
      frag.append(paragraph(text.slice(0, -m[1]!.length).trimEnd(), opts, false), paragraph(m[1]!, opts, true));
    } else frag.appendChild(paragraph(text, opts, !inList));
  }
  return frag;
}

function paragraph(text: string, opts: RenderOptions, action: boolean): HTMLParagraphElement {
  const p = el("p");
  const lines = text.split("\n");
  lines.forEach((l, idx) => {
    if (idx > 0) p.appendChild(el("br"));
    renderInline(l, p, opts, false, lines[idx + 1] === undefined ? "" : `\n${lines[idx + 1]}`);
  });
  // A paragraph that is only a link with text (an action: book, apply, pay) shows it as a button.
  if (action && !text.includes("\n") && ACTION_LINK.test(text)) {
    const first = p.firstChild;
    const a = first?.nodeName === "A" ? first : first?.nodeName === "STRONG" && first.firstChild?.nodeName === "A" ? first.firstChild : null;
    if (a) {
      (a as HTMLAnchorElement).classList.add("ga-link-action");
      // Its source numbers stay beside it.
      p.className = "ga-action";
    }
  }
  return p;
}

/**
 * Plain text of an answer, for screen readers and copy: no citation markers, links reduced to
 * their text (`urls`: "text (address)"), no code, emphasis or heading marks.
 */
export function plainText(md: string, { urls = false }: { urls?: boolean } = {}): string {
  return tabbed(md)
    .replace(/\s?\[(\d{1,2})\](?!\()/g, "")
    .replace(/!?\[([^\]\n]*)\]\(((?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"]*")?\)/g, (_, label: string, url: string) => {
      // A link reads as it shows: one to call, or one whose text is a phone number, by where it goes when its text names another.
      const href = linkUrl(url);
      const text = href && label.trim() && (href.startsWith("tel:") || phoneLike(label) || otherNumber(label, href)) && !honestLabel(label, href) ? shortUrl(href) : label;
      return urls && linkUrl(url) && ![url, url.replace(/^(mailto|tel):/, "")].includes(text.trim()) ? `${text.trim() ? `${text} ` : ""}(${url.replace(/^(mailto|tel):/, "")})` : text;
    })
    // Without `urls`, a bare address reads as it shows, without its parameters.
    .replace(BARE_URL, (u) => {
      const href = urls ? null : safeUrl(u);
      return href ? shortUrl(href) : u;
    })
    .replace(/^\s*(```|~~~).*$/gm, "")
    .replace(/`+/g, "")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(new RegExp(TABLE_SEP, "gm"), "")
    .replace(/(\*\*|__)(?![\s,;:)\]])([^\n]*?\S)\1/g, "$2")
    .replace(/(^|[^\w*])[*_](?=[^\s*_])([^*_\n]*?[^\s*_])[*_](?![\w*])/g, "$1$2")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** A table's rows as lines of cells apart by tabs, as a spreadsheet or a document takes a table; no line of dashes (1.0.55). */
function tabbed(md: string): string {
  const lines = md.split("\n");
  const out: string[] = [];
  let fenced = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    if (isFence(l)) fenced = !fenced;
    if (fenced || !l.includes("|") || !isTableSep(lines[i + 1] ?? "")) {
      out.push(l);
      continue;
    }
    out.push(splitRow(l).join("\t"));
    for (i += 2; i < lines.length && lines[i]!.includes("|") && lines[i]!.trim(); i++) out.push(splitRow(lines[i]!).join("\t"));
    i--;
  }
  return out.join("\n");
}

/** Code spans, link addresses and bare addresses: where "[1]" is no citation marker (1.0.55). */
const NOT_MARKERS = /`[^`\n]+`|\]\((?:[^()\s]|\([^()\s]*\))+(?:\s+"[^"]*")?\)|https?:\/\/[^\s<>()]*/g;

/** `f` applied to `text` with the parts `re` finds set aside meanwhile (kept as they are). Linear. */
function aside(text: string, re: RegExp, f: (s: string) => string): string {
  const kept: string[] = [];
  return f(text.replace(/[\uE000\uE001]/g, "").replace(re, (m) => `\uE000${kept.push(m) - 1}\uE001`)).replace(CODE_MARK, (_, n: string) => kept[Number(n)] ?? "");
}

/** A citation marker, not a link's text, with the spaces before it. */
const MARKER = /[ \t]*\[(\d{1,2})\](?!\()/g;
/** Markers right before the end of a clause or sentence, which they then follow ("sportello [1]." reads "sportello.[1]"). */
const AFTER_STOP = /((?:\[\d{1,2}\])+)([.,;:!?]+)(?=\s|$)/g;

/**
 * Fewer citation markers (1.0.50): in each block (a paragraph, a whole list, a table), a source cited several times shows
 * one marker, at its last place ("A [1], B [1] and C [1]." reads "A, B and C.[1]"), and every marker sits right after
 * the word before it, or after the punctuation that ends its clause. Code is left as it is. Linear in the text's length.
 */
export function collapseCitations(md: string): string {
  let fenced = false;
  const blocks: string[][] = [[]];
  for (const line of md.split("\n")) {
    const fence = isFence(line);
    if (!fenced && !fence && !line.trim() && last(blocks)!.length) blocks.push([]);
    if (fence) fenced = !fenced;
    last(blocks)!.push(line);
  }
  return blocks
    .map((lines) => {
      const text = lines.join("\n");
      if (lines.some(isFence) || !text.includes("[")) return text;
      return aside(text, NOT_MARKERS, (rest) => {
        const lastAt = new Map<string, number>();
        for (const m of rest.matchAll(MARKER)) lastAt.set(m[1]!, m.index);
        return rest.replace(MARKER, (all: string, n: string, at: number) => (lastAt.get(n) === at ? all.trimStart() : "")).replace(AFTER_STOP, "$2$1");
      });
    })
    .join("\n");
}

/**
 * Display numbers for citation markers: 1, 2, 3... in order of first appearance, so an answer
 * that cites passages 4 and 6 shows [1] and [2]. Numbers stay stable while an answer streams.
 * With `known`, markers for other numbers are left out of the numbering.
 */
export function citationNumbers(md: string, known?: Set<number>): Map<number, number> {
  const out = new Map<number, number>();
  // Not in code (a block, a span) nor in an address: numbers there are no sources (also while an answer streams).
  let fenced = false;
  const prose = md
    .split("\n")
    .filter((l) => (isFence(l) ? ((fenced = !fenced), false) : !fenced))
    .join("\n")
    .replace(NOT_MARKERS, "");
  for (const m of prose.matchAll(/\[(\d{1,2})\](?!\()/g)) {
    const n = Number(m[1]);
    if (!out.has(n) && (!known || known.has(n))) out.set(n, out.size + 1);
  }
  return out;
}
