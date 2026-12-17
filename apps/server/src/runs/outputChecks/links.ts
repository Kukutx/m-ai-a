/**
 * Links only from what the model was given. A web or e-mail link in an answer must lead to an address the model read:
 * a passage's own page, a link inside a passage, or one in the other texts it was given (the assistant's instructions,
 * a tool's result, an earlier answer, the page the visitor is on). The visitor's own messages do not count: a link the
 * visitor pasted is not a source. A link to an address nobody gave is replaced with the page it most likely meant, when
 * one page clearly fits; otherwise only its text stays.
 */
import type { ChatTurn, SourcePassage, ToolDef } from "../../models/types.js";

/** What the model was given besides the passages, as a run builds it. */
export interface ModelInput {
  system: string;
  messages: readonly ChatTurn[];
  /** The visitor's question as written in the last user turn: its addresses are not a source. */
  question: string;
  tools?: readonly ToolDef[] | undefined;
}

/**
 * The texts the model was given besides the passages: the instructions, the tools' descriptions and results, earlier
 * answers, and the last user turn (sources, page, files, memory) without the visitor's question. Earlier user turns
 * are the visitor's own words and do not count.
 */
export function givenTexts(input: ModelInput): string[] {
  const out = [input.system, ...(input.tools ?? []).map((t) => t.description)];
  let last = -1;
  input.messages.forEach((m, i) => m.role === "user" && (last = i));
  input.messages.forEach((m, i) => {
    if (m.role === "assistant") out.push(m.content);
    else if (m.role === "tool") for (const r of m.results) out.push(r.content);
    else if (i === last) out.push(input.question ? m.content.split(input.question).join("\n") : m.content);
  });
  return out;
}

const decode = (s: string): string => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/**
 * An address as two links to one page compare: host in lower case without «www.» and its default port, path and query
 * decoded, without the slash at the end, and no fragment unless it is a route («#/servizi»); the scheme (http or https)
 * left out. An e-mail address in lower case. Null for anything else.
 */
export function linkKey(raw: string): string | null {
  const s = raw.trim();
  if (/^mailto:/i.test(s)) {
    const address = decode(s.slice(7).split("?")[0] ?? "").trim().toLowerCase();
    return address.includes("@") ? `mailto:${address}` : null;
  }
  if (!URL.canParse(s)) return null;
  const u = new URL(s);
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  const route = /^#[!/]/u.test(u.hash) ? decode(u.hash) : "";
  const path = decode(u.pathname).replace(/\/+$/u, "");
  return `${hostOf(u)}${path}${decode(u.search)}${route}`;
}

const hostOf = (u: URL): string => u.host.toLowerCase().replace(/^www\./u, "");

/** Web addresses in a text, as a link's target or bare (one level of parentheses inside, as Markdown links have). */
const WEB = /https?:\/\/(?:[^\s<>()"'`[\]{}|\\^]|\([^\s<>()"']*\))+/giu;
/** E-mail addresses in a text (also behind «mailto:»). */
const MAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/giu;
/** Punctuation a sentence puts right after an address, not part of it. */
const TRAILING = /[.,;:!?'"*»”’]+$/u;

/** The keys (linkKey) of the addresses a text holds. */
export function linkKeysIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(WEB)) {
    const key = linkKey(m[0].replace(TRAILING, ""));
    if (key) out.push(key);
  }
  for (const m of text.matchAll(MAIL)) out.push(`mailto:${m[0].replace(TRAILING, "").toLowerCase()}`);
  return out;
}

/** A page a link may be replaced with: a passage's own address, with its title and the passages under it. */
interface Page {
  url: string;
  key: string;
  titles: string[];
  indexes: number[];
}

/** What links are checked against: every address given, the hosts of those addresses, and the passages' pages. */
export interface LinkScope {
  keys: Set<string>;
  hosts: Set<string>;
  pages: Page[];
  /** A passage's page, by its number. */
  pageOf: Map<number, Page>;
}

/** The addresses a run's passages and given texts hold, for the check. */
export function linkScope(passages: readonly SourcePassage[], texts: readonly string[]): LinkScope {
  const keys = new Set<string>();
  const pages = new Map<string, Page>();
  const pageOf = new Map<number, Page>();
  const add = (text: string) => {
    for (const k of linkKeysIn(text)) keys.add(k);
  };
  for (const s of passages) {
    for (const p of [s, ...(s.copies ?? [])]) {
      add(`${p.title}\n${p.content}`);
      const key = p.url ? linkKey(p.url) : null;
      if (!p.url || !key) continue;
      keys.add(key);
      const page = pages.get(key) ?? { url: p.url, key, titles: [], indexes: [] };
      pages.set(key, page);
      page.titles.push(p.title, ...(p.heading ? [p.heading.split(" › ").at(-1)!] : []));
      if (p === s) {
        page.indexes.push(s.index);
        pageOf.set(s.index, page);
      }
    }
  }
  for (const t of texts) add(t);
  const hosts = new Set<string>();
  for (const k of keys) if (!k.startsWith("mailto:")) hosts.add(k.split(/[/?#]/u)[0]!);
  return { keys, hosts, pages: [...pages.values()], pageOf };
}

/** Whether a link leads to an address the model was given, or to the home page of a site it was given an address of. */
export function linkAllowed(url: string, scope: LinkScope): boolean {
  const key = linkKey(url);
  if (!key) return true;
  if (scope.keys.has(key)) return true;
  // A site's home page («https://www.comune.example/»): a site whose pages were given.
  return !key.startsWith("mailto:") && !/[/?#]/u.test(key) && scope.hosts.has(key);
}

/** Words of an address's path and query, as two addresses of one site are compared. */
const pathWords = (key: string): Set<string> =>
  new Set(
    key
      .slice(key.search(/[/?#]/u) < 0 ? key.length : key.search(/[/?#]/u))
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length > 1 && !/^(?:html?|php|aspx?|jsp|index|it|en|www)$/u.test(w)),
  );

/** Below this share of words in common, a page of the same site is not the one a made-up address meant. */
const NEAR_SHARE = 0.5;

/**
 * The page a made-up address most likely meant: a passage's page on the same site whose path shares at least
 * NEAR_SHARE of its words, clearly more than any other. Null when none fits, or two fit alike.
 */
export function nearPage(url: string, scope: LinkScope): Page | null {
  const key = linkKey(url);
  if (!key || key.startsWith("mailto:")) return null;
  const host = key.split(/[/?#]/u)[0]!;
  const words = pathWords(key);
  if (!words.size) return null;
  const scored = scope.pages
    .filter((p) => p.key.split(/[/?#]/u)[0] === host)
    .map((p) => {
      const theirs = pathWords(p.key);
      const common = [...words].filter((w) => theirs.has(w)).length;
      return { p, share: common / new Set([...words, ...theirs]).size };
    })
    .sort((a, b) => b.share - a.share);
  const [best, next] = scored;
  return best && best.share >= NEAR_SHARE && (!next || next.share < best.share) ? best.p : null;
}

const fold = (s: string): string =>
  s
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/**
 * The page a link's text names: one page whose title (or section) is the text, or holds it whole when the text has
 * at least two words and ten letters. Null when none or several do.
 */
export function namedPage(text: string, scope: LinkScope): Page | null {
  const t = fold(text);
  if (!t) return null;
  const long = t.includes(" ") && t.replace(/ /gu, "").length >= 10;
  const fits = scope.pages.filter((p) =>
    p.titles.some((title) => {
      const f = fold(title);
      return f === t || (long && f.includes(t)) || (f.length >= 10 && f.includes(" ") && t.includes(f));
    }),
  );
  return fits.length === 1 ? fits[0]! : null;
}

/** The one page these passage numbers name, or null (none, or several pages). */
export function citedPage(numbers: readonly number[], scope: LinkScope): Page | null {
  const named = new Set(numbers.map((n) => scope.pageOf.get(n)).filter((p): p is Page => !!p));
  return named.size === 1 ? [...named][0]! : null;
}
