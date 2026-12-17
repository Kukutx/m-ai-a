/**
 * The links and source numbers of an answer checked as it streams, holding back only what is checked: a link until its
 * target is closed (a made-up one, until the end of its sentence, whose source numbers may name its page), a bare
 * address until it ends, a source number until it is closed. Everything else goes on as it comes.
 *
 * The text is read once, left to right, as the widget reads it (Markdown links and images, bare web addresses, source
 * numbers; code as it is). A part is given out only once nothing that follows can change how it reads, and what is
 * decided about it reads only the text up to there: so the parts given out while the answer streams are, together,
 * what the whole answer gives at the end, however it was cut. A decision is also kept for the end (`memo`), so that
 * passages added meanwhile change nothing that was shown.
 */
import { citedPage, linkAllowed, namedPage, nearPage, type LinkScope } from "./links.js";
import { markFor, type markPages } from "./marks.js";

export interface TextScope {
  links(): LinkScope;
  marks(): ReturnType<typeof markPages>;
}

/** What the check changed. */
export interface TextChanges {
  /** Links to an address nobody gave, replaced with a page of the sources. */
  linksReplaced: number;
  /** Links to an address nobody gave, left as their text (bare addresses: left out). */
  linksRemoved: number;
  /** Source numbers moved to the page that states the sentence's numbers. */
  marksMoved: number;
}

/** Characters that may start something read apart. */
const SPECIAL = new Set(["`", "~", "!", "[", "h"]);
/** A label longer than this is no link's text: it goes as written. */
const LABEL_MOST = 300;
/** An address longer than this goes as written. */
const TARGET_MOST = 2000;
/** Inline code longer than this is no code: its backticks are text. */
const CODE_MOST = 200;

/** What is shown of a link or an address, and what changed. */
interface Decision {
  out: string;
  change: "replaced" | "removed" | null;
}

/** The decisions taken on an answer's links and source numbers, by what each read: kept for the end. */
export interface Memo {
  links: Map<string, Decision>;
  marks: Map<string, number>;
}
export const newMemo = (): Memo => ({ links: new Map(), marks: new Map() });

interface Link {
  end: number;
  label: string;
  target: string;
  /** The title with the space before it (` "Titolo"`), or "". */
  title: string;
}

/** An address as a link's target: spaces and parentheses escaped. */
const safeTarget = (url: string): string => url.replace(/[ ()]/gu, (c) => encodeURIComponent(c));

const MARKER = /\[(\d{1,2})\](?!\()/gu;
const numbersIn = (text: string): number[] => [...text.matchAll(MARKER)].map((m) => Number(m[1]));

export class CheckedText {
  private raw = "";
  private pos = 0;
  /** Inside a fence not closed yet: its marks. */
  private fence: string | null = null;
  readonly changes: TextChanges = { linksReplaced: 0, linksRemoved: 0, marksMoved: 0 };

  constructor(
    private readonly scope: TextScope,
    private readonly memo: Memo = newMemo(),
  ) {}

  /** Adds what came; returns what can be shown now. */
  take(piece: string): string {
    this.raw += piece;
    return this.read(false);
  }

  /** At the end: the rest. */
  end(): string {
    return this.read(true);
  }

  /** The text of `text` checked whole (what take and end give together, cut anywhere). */
  static checked(text: string, scope: TextScope, memo?: Memo): { text: string; changes: TextChanges } {
    const t = new CheckedText(scope, memo);
    t.raw = text;
    return { text: t.read(true), changes: t.changes };
  }

  private read(final: boolean): string {
    let out = "";
    while (this.pos < this.raw.length) {
      const r = this.next(final);
      if (!r) break;
      out += r.out;
      this.pos = r.end;
    }
    return out;
  }

  /** The next part from `pos`, or null when what follows decides how it reads. */
  private next(final: boolean): { out: string; end: number } | null {
    const raw = this.raw;
    const i = this.pos;
    const n = raw.length;
    if (this.fence) {
      const close = raw.indexOf(this.fence, i);
      if (close >= 0) {
        this.fence = null;
        return { out: raw.slice(i, close + 3), end: close + 3 };
      }
      if (final) return { out: raw.slice(i), end: n };
      // The closing marks may have come in part.
      let k = n;
      while (k > i && n - k < 2 && raw[k - 1] === this.fence[0]) k--;
      return k > i ? { out: raw.slice(i, k), end: k } : null;
    }
    const c = raw[i]!;
    if (c === "`" || c === "~") {
      const three = c.repeat(3);
      if (raw.startsWith(three, i)) {
        this.fence = three;
        return { out: three, end: i + 3 };
      }
      if (!final && three.startsWith(raw.slice(i))) return null;
      if (c === "~") return { out: c, end: i + 1 };
      // Inline code: closed by as many backticks on its line, within CODE_MOST characters (else the backticks are text).
      let k = 1;
      while (raw[i + k] === "`") k++;
      const ticks = "`".repeat(k);
      const line = raw.indexOf("\n", i + k);
      const close = raw.indexOf(ticks, i + k);
      if (close >= 0 && (line < 0 || close < line) && close + k - i <= CODE_MOST) return { out: raw.slice(i, close + k), end: close + k };
      if (line < 0 && n - i <= CODE_MOST && !final) return null;
      return { out: ticks, end: i + k };
    }
    if (c === "!") {
      if (i + 1 >= n) return final ? { out: c, end: n } : null;
      if (raw[i + 1] === "[") {
        const l = this.link(i + 1, final);
        if (l === null) return null;
        if (l) return this.linkOut(i, l, true, final);
      }
      return { out: c, end: i + 1 };
    }
    if (c === "[") {
      const l = this.link(i, final);
      if (l === null) return null;
      if (l) return this.linkOut(i, l, false, final);
      const m = /^\[(\d{1,2})\]/u.exec(raw.slice(i, i + 4));
      if (m) return this.markOut(i, Number(m[1]), m[0].length);
      return { out: c, end: i + 1 };
    }
    if (c === "h") {
      const head = raw.slice(i, i + 8);
      if (/^https?:\/\//u.test(head)) return this.addressOut(i, final);
      if (!final && i + 8 > n && ("https://".startsWith(head) || "http://".startsWith(head))) return null;
      return { out: c, end: i + 1 };
    }
    let j = i + 1;
    while (j < n && !SPECIAL.has(raw[j]!)) j++;
    // Spaces that may come before an address or a link wait for it: one left out takes them along.
    if (raw[j] === "h" || raw[j] === "[" || (j >= n && !final)) {
      let k = j;
      while (k > i && (raw[k - 1] === " " || raw[k - 1] === "\t")) k--;
      if (k > i) return { out: raw.slice(i, k), end: k };
      if (j >= n) return null;
      if (raw[j] === "[") {
        const l = this.link(j, final);
        if (l === null) return null;
        if (l) return this.linkOut(j, l, false, final, i);
      } else {
        const head = raw.slice(j, j + 8);
        if (/^https?:\/\//u.test(head)) return this.addressOut(j, final, i);
        if (!final && j + 8 > n && ("https://".startsWith(head) || "http://".startsWith(head))) return null;
      }
    }
    return { out: raw.slice(i, j), end: j };
  }

  /**
   * A link at `i` ("[text](target "title")"), as the widget reads one: its text on one line without "]", its target
   * with one level of parentheses and no space, then maybe a title. Undefined when it is none, null when what follows
   * decides.
   */
  private link(i: number, final: boolean): Link | undefined | null {
    const raw = this.raw;
    const n = raw.length;
    let j = i + 1;
    while (j < n && raw[j] !== "]" && raw[j] !== "\n" && j - i <= LABEL_MOST) j++;
    if (j - i > LABEL_MOST || raw[j] === "\n") return undefined;
    if (j + 1 >= n) return final ? undefined : null;
    if (raw[j + 1] !== "(") return undefined;
    const start = j + 2;
    let k = start;
    let depth = 0;
    for (; k < n && k - start <= TARGET_MOST; k++) {
      const ch = raw[k]!;
      if (ch === "(") {
        if (depth) return undefined;
        depth++;
      } else if (ch === ")") {
        if (!depth) break;
        depth--;
      } else if (/\s/u.test(ch)) break;
    }
    if (k - start > TARGET_MOST) return undefined;
    if (k >= n) return final ? undefined : null;
    if (k === start || depth) return undefined;
    const label = raw.slice(i + 1, j);
    const target = raw.slice(start, k);
    if (raw[k] === ")") return { end: k + 1, label, target, title: "" };
    const rest = raw.slice(k);
    const t = /^\s+"[^"]*"\)/u.exec(rest);
    if (t) return { end: k + t[0].length, label, target, title: t[0].slice(0, -1) };
    if (!final && /^\s+(?:"[^"]*"?)?$/u.test(rest)) return null;
    return undefined;
  }

  /** Where the sentence (or line) that goes on at `from` ends, or null when it has not ended yet. */
  private unitEnd(from: number, final: boolean): number | null {
    const re = /[.!?](?=\s)|[。！？]|\n/gu;
    re.lastIndex = from;
    const m = re.exec(this.raw);
    if (m) return m.index + 1;
    return final ? this.raw.length : null;
  }

  /**
   * The source numbers that may name a made-up link's page: those of its sentence after it, else those of the line
   * before when the link starts its line (a link alone on a line, after «Puoi prenotare qui [3]:»).
   */
  private aroundLink(i: number, end: number, final: boolean): { after: number[]; before: number[] } | null {
    const stop = this.unitEnd(end, final);
    if (stop === null) return null;
    const after = numbersIn(this.raw.slice(end, stop));
    const lineStart = this.raw.lastIndexOf("\n", i - 1) + 1;
    const lead = this.raw.slice(lineStart, i);
    let from = 0;
    for (const m of lead.matchAll(/[.!?](?=\s)|[。！？]/gu)) from = m.index + 1;
    let before = numbersIn(lead.slice(from));
    if (!lead.replace(/^\s*(?:[-*+•]|\d{1,2}[.)])?\s*(?:\*\*)?\s*/u, "") && lineStart > 0) {
      const prev = this.raw.slice(this.raw.lastIndexOf("\n", lineStart - 2) + 1, lineStart - 1);
      before = numbersIn(prev);
    }
    return { after, before };
  }

  /**
   * The decision about a link or an address, the same while it streams and at the end: kept when it leads where the
   * model was given; else replaced with one taken without the text after it (`alone`: a page whose address or title
   * fits), else with one that waits for the source numbers of its sentence (`cited`); else `removed`. Kept in `memo`
   * under what it read, so passages added later change nothing shown. Null while the sentence goes on.
   */
  private decide(
    kind: string,
    written: string,
    at: number,
    end: number,
    final: boolean,
    how: { allowed: () => boolean; alone: () => string | null; cited: (around: { after: number[]; before: number[] }) => string | null; removed: () => string },
  ): Decision | null {
    const own = `${kind}\u0000${written}`;
    const kept = this.memo.links.get(own);
    if (kept !== undefined) return kept;
    // Decided with the source numbers around it, as streamed: so also at the end, whatever was added meanwhile.
    const around = this.aroundLink(at, end, final);
    const wide = around ? `${own}\u0000${around.after.join(",")}\u0000${around.before.join(",")}` : null;
    const decided = wide ? this.memo.links.get(wide) : undefined;
    if (decided) return decided;
    if (how.allowed()) return this.remember(own, { out: written, change: null });
    const fits = how.alone();
    if (fits !== null) return this.remember(own, { out: fits, change: fits === how.removed() ? "removed" : "replaced" });
    if (!around || !wide) return null;
    const page = how.cited(around);
    return this.remember(wide, page !== null ? { out: page, change: "replaced" } : { out: how.removed(), change: "removed" });
  }

  private remember(key: string, d: Decision): Decision {
    this.memo.links.set(key, d);
    return d;
  }

  private counted(d: Decision, end: number): { out: string; end: number } {
    if (d.change === "replaced") this.changes.linksReplaced++;
    else if (d.change === "removed") this.changes.linksRemoved++;
    return { out: d.out, end };
  }

  private linkOut(at: number, l: Link, image: boolean, final: boolean, lead = at): { out: string; end: number } | null {
    const written = this.raw.slice(at, l.end);
    const url = l.target;
    // Only web and e-mail addresses are links in the widget; other targets show as text there.
    if (!/^(?:https?:|mailto:)/iu.test(url)) return { out: written, end: l.end };
    const scope = this.scope.links();
    const as = (page: { url: string } | null) => (page ? `${image ? "!" : ""}[${l.label}](${safeTarget(page.url)}${l.title})` : null);
    // A source number written as a link leads nowhere else: the number. Other links: their text only, without an
    // address in it that nobody gave (the widget would show it as a link).
    const number = !image && /^\d{1,2}$/u.test(l.label.trim()) ? `[${l.label.trim()}]` : null;
    const removed = () => number ?? this.withoutAddresses(l.label, scope);
    const d = this.decide("link", written, at, l.end, final, {
      allowed: () => linkAllowed(url, scope),
      alone: () => (number ? number : as(nearPage(url, scope) ?? namedPage(l.label, scope))),
      cited: (a) => as(citedPage(a.after, scope) ?? citedPage(a.before, scope)),
      removed,
    });
    return d && this.counted(this.spaced(d, lead, at, l.end), l.end);
  }

  /** What is shown of a link or an address with the spaces before it: left out with it before a space, a punctuation mark or the end. */
  private spaced(d: Decision, lead: number, at: number, end: number): Decision {
    const spaces = this.raw.slice(lead, at);
    if (!spaces) return d;
    const next = this.raw[end];
    return { ...d, out: d.out || (next !== undefined && !/[\s.,;:!?)\]]/u.test(next)) ? spaces + d.out : "" };
  }

  /** A text with the bare addresses nobody gave left out. */
  private withoutAddresses(text: string, scope: LinkScope): string {
    return text.replace(/https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"*]/gu, (url) => (linkAllowed(url, scope) ? url : "")).replace(/[ \t]{2,}/gu, " ").trim();
  }

  /**
   * A bare address at `at`, as the widget reads one: up to a space or a bracket, without the punctuation after it.
   * `lead`: where the spaces before it start.
   */
  private addressOut(at: number, final: boolean, lead = at): { out: string; end: number } | null {
    const raw = this.raw;
    const run = /[^\s<>()]*/uy;
    run.lastIndex = at;
    const all = run.exec(raw)![0];
    if (at + all.length >= raw.length && !final) return null;
    const url = all.replace(/[.,;:!?'"*]+$/u, "");
    const end = at + url.length;
    if (url.length > TARGET_MOST) return { out: url, end };
    const scope = this.scope.links();
    const d = this.decide("address", url, at, end, final, {
      allowed: () => linkAllowed(url, scope),
      alone: () => nearPage(url, scope)?.url ?? null,
      cited: (a) => (citedPage(a.after, scope) ?? citedPage(a.before, scope))?.url ?? null,
      removed: () => "",
    });
    if (!d) return null;
    if (lead < at) return this.counted(this.spaced(d, lead, at, end), end);
    // Left out at the start of a line: with the space after it.
    const gap = !d.out && raw[end] === " " && (at === 0 || /\s/u.test(raw[at - 1]!));
    return this.counted(d, gap ? end + 1 : end);
  }

  /**
   * The text a source number at `at` follows: its sentence up to the group of numbers it is in (since the line's
   * start, the sentence before, or a group before it).
   */
  private claim(at: number): string {
    const raw = this.raw;
    let g = at;
    for (;;) {
      const m = /\[\d{1,2}\][ \t]*(?:[,;、，；][ \t]*)?$/u.exec(raw.slice(Math.max(0, g - 12), g));
      if (!m) break;
      g -= m[0].length;
    }
    const lineStart = raw.lastIndexOf("\n", g - 1) + 1;
    const before = raw.slice(lineStart, g).replace(/\s+$/u, "");
    let start = 0;
    for (const m of before.matchAll(/[.!?](?=\s)|[。！？]/gu)) start = m.index + 1;
    const sentence = before.slice(start);
    const group = [...sentence.matchAll(/\[\d{1,2}\]/gu)].at(-1);
    return group ? sentence.slice(group.index + group[0].length) : sentence;
  }

  private markOut(at: number, n: number, length: number): { out: string; end: number } {
    const claim = this.claim(at);
    const key = `${n}\u0000${claim}`;
    let m = this.memo.marks.get(key);
    if (m === undefined) {
      m = markFor(n, claim, this.scope.marks());
      this.memo.marks.set(key, m);
    }
    if (m !== n) this.changes.marksMoved++;
    return { out: `[${m}]`, end: at + length };
  }
}
