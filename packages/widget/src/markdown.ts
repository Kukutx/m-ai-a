/**
 * Small, safe Markdown renderer that builds DOM nodes directly (never innerHTML),
 * so model output cannot inject markup or scripts. Supports what assistants
 * actually produce: paragraphs, headings, lists, quotes, fenced code, tables,
 * emphasis, inline code, links, and citation markers like [1].
 * Tolerates incomplete input while an answer is still streaming.
 */

export interface RenderOptions {
  /** Build the element for a citation marker [n]; return null to render it as text. */
  citation?: (n: number) => Node | null;
  /** Finish a link (target, icons...). Default: opens in a new tab. */
  link?: (a: HTMLAnchorElement) => void;
  /** Accessible names of the scrollable table and code regions. */
  labels?: { table?: string; code?: string };
  /** Heading level of the answer's top heading (default 3: under the panel's h2). */
  headingLevel?: number;
}

const SAFE_PROTOCOLS = new Set(["http:", "https:", "mailto:", "tel:"]);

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
// Links and images: the address may hold one level of parentheses ("…/Foo_(bar)").
const INLINE =
  /\*\*([\s\S]+?)\*\*|\*([^*\s](?:[\s\S]*?[^*\s])?)\*|(!?)\[([^\]\n]*)\]\(((?:[^()\s\uE000]|\([^()\s\uE000]*\))+)(?:\s+"[^"]*")?\)|\[(\d{1,2})\]|(https?:\/\/[^\s<>()\uE000]*[^\s<>().,;:!?'"*\uE000])|(\+?\d{1,4}(?:[./]\d|[ \u00a0-]?\d)(?:[ \u00a0-]?\d){4,13})/g;
/**
 * A word or sign that says the number after it is a phone number, in the widget's languages (not "telematico",
 * "called"). `NOT_PHONE` between it and the number says the number is something else (a fax, a tax or case number).
 */
const PHONE_WORD =
  /(?<!\p{L})(?:tel(?:efon\p{L}*|\u00e9fono)?|t\u00e9l(?:\u00e9phone)?|phone|cell\p{L}*|mobile?|chiam\p{L}*|call|appel\p{L}*|llam\p{L}*|anruf\p{L}*|rufnummer|num[e\u00e9]ro verde|whatsapp|\u0442\u0435\u043b\p{L}*|\u0647\u0627\u062a\u0641|\u7535\u8bdd|\u96fb\u8a71)(?!\p{L})|[\u260e\u{1f4de}\u{1f4f1}]/giu;
const NOT_PHONE =
  /(?<!\p{L})(?:fax|p\.?\s?iva|iva|vat|c\.?f|codice|cod\.|fiscal\p{L}*|prot(?:ocollo|\.)|pratica|fattura|invoice|iban|cap)(?!\p{L})|[.!?]\s+\p{Lu}|\n/iu;
/** A plain "number" right before it: a phone number when it is written in groups ("al numero 035 123456"). */
const NUMBER_WORD = /(?<!\p{L})(?:num[e\u00e9]ro|n\u00famero|number|nummer)[\s:]{1,3}$/iu;
/** Numbers shaped like a date, a year or years, or a price, whatever comes before them. */
const NOT_PHONE_SHAPE = /^(?:\d{1,2}([./-])\d{1,2}\1\d{2,4}|\d{4}([./-])\d{1,2}\2\d{1,2}|(?:(?:19|20)\d\d[ \u00a0/-]?)+)$/;
/** Characters a phone number never touches: with one of them before or after, it is part of something else. */
const JOINED = /[\p{L}\p{N}_@/+\-.,\u20ac$\u00a3]/u;

/**
 * Whether the bare number found at `at` (up to `end`) in `text` is a phone number to call: it stands alone (nothing it is
 * part of before or after it, a full stop or a comma after it only at the end of a clause, no currency), has the digits
 * of one (6 to 12, 15 with a leading +), is not shaped like a date or years, and something says it is one: a leading
 * `+`, a phone word a few characters before it with nothing between that names something else, a plain "number" right
 * before it with the number in groups, or `cue` (a table column named by a phone word). A number alone may be a date, a
 * tax id, a record: it stays text.
 */
function isPhone(text: string, at: number, end: number, cue: boolean): boolean {
  const n = text.slice(at, end);
  const after = text.slice(end, end + 6);
  const digits = n.replace(/\D/g, "").length;
  if (JOINED.test(text[at - 1] ?? "") || /^(?:[.,]?[\p{L}\p{N}_@/+\-\u20ac$\u00a3]|\s*(?:\u20ac|eur))/iu.test(after)) return false;
  // A digit just before it (after a space), or a currency sign: the end of a longer number, or a price.
  if (/(?:\d[ \u00a0-]|[\u20ac$\u00a3]\s?)$/.test(text.slice(Math.max(0, at - 2), at)) || digits > (n[0] === "+" ? 15 : 12) || NOT_PHONE_SHAPE.test(n)) return false;
  const before = text.slice(Math.max(0, at - 32), at);
  return n[0] === "+" || cue || cued(before) || (NUMBER_WORD.test(before) && /\s|-/.test(n) && digits >= 8);
}

/** "Telefono: **035 123456**": emphasis that holds only a number, after words that name it as a phone number. */
const numberAfterCue = (inner: string, text: string, at: number) => /^\+?[\d\s./-]+$/.test(inner) && cued(text.slice(Math.max(0, at - 32), at));

/** Whether `before` (the text right before a number) ends with a phone word and nothing after it that names something else. */
function cued(before: string): boolean {
  let word = -1;
  for (const m of before.matchAll(PHONE_WORD)) word = m.index + m[0].length;
  // The full stop of "Tel." is no sentence's end.
  return word >= 0 && !NOT_PHONE.test(before.slice(word).replace(/^\./, ""));
}
/** One link with text, maybe bold, maybe followed by its citations and a period. */
const LINK_ONLY = String.raw`(?<b>\*\*)?\[[^\]\n]+\]\((?:[^()\s]|\([^()\s]*\))+(?:\s+"[^"]*")?\)\k<b>(?:\s*\[\d{1,2}\])*\.?`;
/** A whole paragraph that is one link: the answer's action. */
const ACTION_LINK = new RegExp(`^${LINK_ONLY}$`);
/** A paragraph that ends with a colon, then one link ("Book here: [Book](…) [1]"). */
const AFTER_COLON = new RegExp(String.raw`[:\uff1a](?:\*\*)?\s*(${LINK_ONLY})$`);
/** A link or a bare address. */
const HAS_LINK = /\]\(|https?:\/\//;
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

/** False when the text looks like an address (a URL, a domain, an e-mail, a phone number) other than the real one. */
function honestLabel(label: string, href: string): boolean {
  const u = new URL(href);
  const digits = label.replace(/\D/g, "");
  if (u.protocol === "tel:" && /^[\s*_]*\+?[\d\s()./-]+[\s*_]*$/.test(label) && digits.length >= 6) {
    // A number to call named by a number: the same one, with or without its country code.
    const [a, b] = [digits, (decoded(u.pathname) ?? "").replace(/\D/g, "")].sort((x, y) => x.length - y.length);
    return b!.endsWith(a!);
  }
  const claimed = claimedHost(label);
  if (!claimed) return true;
  if (claimed.startsWith("mailto:")) return u.protocol === "mailto:" && decoded(u.pathname)?.toLowerCase() === claimed.slice(7);
  if (u.protocol === "mailto:" || u.protocol === "tel:") return false;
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
  if (u.protocol === "tel:") return decoded(u.pathname) ?? u.pathname;
  const host = u.host.replace(/^www\./, "");
  const parts = u.pathname.split("/").filter(Boolean);
  const path = parts.join("/");
  if (!path) return host;
  if (path.length <= SHORT_PATH) return `${host}/${path}`;
  const last = parts.at(-1)!;
  return `${host}/…/${last.length > SHORT_PATH ? `${last.slice(0, SHORT_PATH - 1)}…` : last}`;
}

function finishLink(a: HTMLAnchorElement, opts: RenderOptions): void {
  if (opts.link) return opts.link(a);
  // Writing or calling opens no page.
  if (/^(mailto|tel):/.test(a.href)) return;
  a.target = "_blank";
  a.rel = "noopener noreferrer nofollow";
}

/** `phone`: the text is in a table column named by a phone word, so a number in it is one to call. */
export function renderInline(text: string, parent: Node, opts: RenderOptions, phone = false): void {
  const codes: string[] = [];
  inline(protectCode(text.replace(/[\uE000\uE001]/g, ""), codes), parent, opts, codes, phone);
}

/** `phone`: see renderInline. `inLink`: the text of a link, where a number is never a link of its own. */
function inline(text: string, parent: Node, opts: RenderOptions, codes: string[], phone = false, inLink = false): void {
  let last = 0;
  const re = new RegExp(INLINE.source, "g");
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) appendText(text.slice(last, m.index), parent, codes);
    last = m.index + m[0].length;
    if (m[8] !== undefined) {
      // A phone number: a tap calls it (its digits and leading + only), in place.
      if (inLink || !isPhone(text, m.index, last, phone)) parent.appendChild(document.createTextNode(m[8]));
      else {
        const a = el("a");
        a.href = `tel:${m[8].replace(/[^\d+]/g, "")}`;
        a.textContent = m[8];
        finishLink(a, opts);
        parent.appendChild(a);
      }
    } else if (m[1] !== undefined) {
      const b = el("strong");
      inline(m[1], b, opts, codes, phone || numberAfterCue(m[1], text, m.index), inLink);
      parent.appendChild(b);
    } else if (m[2] !== undefined) {
      const i = el("em");
      inline(m[2], i, opts, codes, phone || numberAfterCue(m[2], text, m.index), inLink);
      parent.appendChild(i);
    } else if (m[4] !== undefined && m[5] !== undefined) {
      // An image is never loaded (tracking, unknown hosts): it becomes a link named by its text.
      const href = safeUrl(m[5]);
      const text = m[4].trim();
      if (href) {
        const a = el("a");
        a.href = href;
        const label = text.replace(CODE_MARK, (_, n: string) => codes[Number(n)] ?? "");
        // Text that names another address (or no text) shows the real one instead.
        if (label && honestLabel(label, href)) inline(text, a, opts, codes, phone, true);
        else a.textContent = shortUrl(href);
        finishLink(a, opts);
        parent.appendChild(a);
      } else {
        // An address that is not allowed (data:, javascript:…): its text only.
        inline(text, parent, opts, codes, phone, inLink);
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
      const href = safeUrl(m[7]);
      if (href) {
        const a = el("a");
        a.href = href;
        // A bare address shows its readable part, not its parameters.
        a.textContent = shortUrl(href);
        finishLink(a, opts);
        parent.appendChild(a);
      } else parent.appendChild(document.createTextNode(m[7]));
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
const isTableSep = (l: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
const splitRow = (l: string) =>
  l
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
const headingMarks = (l: string) => /^\s*(#+)/.exec(l)![1]!.length;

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
      const table = el("table");
      const head = el("thead");
      const tr = el("tr");
      // A column named by a phone word ("Telefono") holds numbers to call.
      const phones = splitRow(line).map((c) => [...c.matchAll(PHONE_WORD)].length > 0 && !/fax/i.test(c));
      for (const cell of splitRow(line)) {
        const th = el("th");
        th.scope = "col";
        renderInline(cell, th, opts);
        tr.appendChild(th);
      }
      head.appendChild(tr);
      table.appendChild(head);
      const tbody = el("tbody");
      i += 2;
      while (i < lines.length && lines[i]!.includes("|") && lines[i]!.trim()) {
        const row = el("tr");
        splitRow(lines[i]!).forEach((cell, k) => {
          const td = el("td");
          renderInline(cell, td, opts, phones[k]);
          row.appendChild(td);
        });
        tbody.appendChild(row);
        i++;
      }
      table.appendChild(tbody);
      const wrap = region(el("div", "ga-table"), opts.labels?.table ?? "Table");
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
      !(para.length === 0 ? false : isRule(lines[i]!))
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
  text.split("\n").forEach((l, idx) => {
    if (idx > 0) p.appendChild(el("br"));
    renderInline(l, p, opts);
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
  return md
    .replace(/\s?\[(\d{1,2})\](?!\()/g, "")
    .replace(/!?\[([^\]\n]*)\]\(((?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"]*")?\)/g, (_, text: string, url: string) =>
      urls && safeUrl(url) && ![url, url.replace(/^(mailto|tel):/, "")].includes(text.trim()) ? `${text.trim() ? `${text} ` : ""}(${url.replace(/^(mailto|tel):/, "")})` : text,
    )
    // Without `urls`, a bare address reads as it shows, without its parameters.
    .replace(BARE_URL, (u) => {
      const href = urls ? null : safeUrl(u);
      return href ? shortUrl(href) : u;
    })
    .replace(/^\s*(```|~~~).*$/gm, "")
    .replace(/`+/g, "")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/gm, "")
    .replace(/(\*\*|__)(?=\S)([^\n]*?\S)\1/g, "$2")
    .replace(/(^|[^\w*])[*_](?=[^\s*_])([^*_\n]*?[^\s*_])[*_](?![\w*])/g, "$1$2")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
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
    if (!fenced && !fence && !line.trim() && blocks.at(-1)!.length) blocks.push([]);
    if (fence) fenced = !fenced;
    blocks.at(-1)!.push(line);
  }
  return blocks
    .map((lines) => {
      const text = lines.join("\n");
      if (lines.some(isFence) || !text.includes("[")) return text;
      const lastAt = new Map<string, number>();
      for (const m of text.matchAll(MARKER)) lastAt.set(m[1]!, m.index);
      return text.replace(MARKER, (all: string, n: string, at: number) => (lastAt.get(n) === at ? all.trimStart() : "")).replace(AFTER_STOP, "$2$1");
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
  for (const m of md.matchAll(/\[(\d{1,2})\](?!\()/g)) {
    const n = Number(m[1]);
    if (!out.has(n) && (!known || known.has(n))) out.set(n, out.size + 1);
  }
  return out;
}
