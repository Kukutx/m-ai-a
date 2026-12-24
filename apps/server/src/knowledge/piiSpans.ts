/**
 * Where redactPii finds personal data in a text: exactly what it masks, in order, as places in the text as given. It
 * returns the masked text only, so the places are read back from what it kept: written in characters it reads as the
 * same ones (full-width ones, other spaces), the ones it kept say where they were. No pattern of its own.
 */
import type { PiiKind } from "@m-ai-a/protocol";
import { PII_PLACEHOLDERS, redactPii } from "../lib/pii.js";

const KIND_OF = new Map(Object.entries(PII_PLACEHOLDERS).map(([k, p]) => [p as string, k as PiiKind]));
const PLACEHOLDER = new RegExp(`(${Object.values(PII_PLACEHOLDERS).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`);
/** The spaces redactPii reads as a plain one. */
const SPACES = " \u00A0\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200A\u202F\u205F\u3000";
const wide = (c: number) => String.fromCharCode(c + 0xfee0);

/** The same text for redactPii, its characters written so that `round` tells one place from another. */
function marked(text: string, round: number): string {
  let spaces = 0;
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const n = text.charCodeAt(i);
    if (n === 0x20) out += SPACES[Math.floor(spaces++ / SPACES.length ** (round - 1)) % SPACES.length];
    else if (n > 0x20 && n < 0x7f && (Math.imul(i + 1, 0x9e3779b1) >>> (32 - 2 * round)) & 1) out += wide(n);
    else out += text[i];
  }
  return out;
}
const ROUNDS = 6;
/** The longest detail looked for before anything longer: an address or a row of numbers, and any other. */
const DETAIL_CHARS = 400;
const NUMBER_CHARS = 100;

export function piiSpans(text: string): { start: number; end: number; kind: PiiKind }[] {
  // Every "[" in its full-width form, which reads the same: those of the result are the placeholders'.
  const read = text.replaceAll("[", wide(0x5b));
  const split = (masked: string) => {
    const parts = masked.split(PLACEHOLDER);
    return { kept: parts.filter((_, i) => i % 2 === 0), found: parts.filter((_, i) => i % 2 === 1) };
  };
  const { kept, found } = split(redactPii(read));
  if (!found.length) return [];
  const rounds = [{ text: read, kept }];
  let tried = 0;
  const markMore = (): boolean => {
    while (tried < ROUNDS) {
      const again = marked(read, ++tried);
      const r = split(redactPii(again));
      if (r.found.length !== found.length || r.kept.some((k, i) => k.length !== kept[i]!.length)) continue;
      rounds.push({ text: again, kept: r.kept });
      return true;
    }
    return false;
  };
  // The characters after each detail, at least: what was kept, and one for each other detail.
  const after = kept.map((k) => k.length);
  for (let i = after.length - 2; i >= 0; i--) after[i]! += after[i + 1]! + 1;
  const spans: { start: number; end: number; kind: PiiKind }[] = [];
  /**
   * The last place looked at first for the end of a detail that starts at `at`: an address has one "@"; a row of digits
   * and marks that is not read as several details may be masked whole as one number.
   */
  const farthest = (detail: string, at: number): number => {
    if (detail !== PII_PLACEHOLDERS.email) {
      const first = read.slice(at, at + NUMBER_CHARS);
      const oneRow = /^[\d ()./\t\r\n+-]*$/.test(first) && split(redactPii(first)).found.length < 2;
      return at + (oneRow ? DETAIL_CHARS : NUMBER_CHARS);
    }
    const first = read.indexOf("@", at);
    const second = first === -1 ? -1 : read.indexOf("@", first + 1);
    return second === -1 ? at + DETAIL_CHARS : Math.min(at + DETAIL_CHARS, second);
  };
  let start = kept[0]!.length;
  for (let i = 0; i < found.length; i++) {
    const next = i + 1;
    const latest = text.length - after[next]!;
    /** The places up to `limit` where what follows the detail can start. */
    const places = (limit: number, most: number) => {
      const out: number[] = [];
      for (let p = read.indexOf(kept[next]!, start + 1); p !== -1 && p <= limit && out.length < most; p = read.indexOf(kept[next]!, p + 1)) {
        if (rounds.every((r) => r.text.startsWith(r.kept[next]!, p))) out.push(p);
      }
      return out;
    };
    let end = latest;
    if (i < found.length - 1) {
      const near = Math.min(latest, farthest(found[i]!, start));
      let hits = places(near, 2);
      while (hits.length > 1 && markMore()) hits = places(near, 2);
      // Still several (only a line break, or nothing, follows): the longest that is this detail and nothing else.
      if (hits.length > 1) {
        const all = places(near, DETAIL_CHARS);
        hits = [all.findLast((p) => redactPii(read.slice(start, p)) === found[i]) ?? all[0]!];
      }
      end = hits[0] ?? places(latest, 1)[0] ?? latest;
    }
    spans.push({ start, end, kind: KIND_OF.get(found[i]!)! });
    start = end + kept[next]!.length;
  }
  return spans;
}
