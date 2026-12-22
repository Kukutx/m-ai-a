/**
 * The user guides shipped with the server (docs/guide, copied into the image as GUIDE_DIR), read once into sections
 * for the console's help assistant: a keyword search over them (no model, no database), and the customers' release
 * notes (novita.md) for the update notice. The guide is the installed version's own, so it always describes the
 * console the person is looking at.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { queryTokens, searchTokens, termMatches, foldLanguage } from "../knowledge/tokenize.js";

/** Languages the guide is written in; any other console language reads the English one. */
export const GUIDE_LANGUAGES = ["it", "en"] as const;
export type GuideLanguage = (typeof GUIDE_LANGUAGES)[number];
/** The customers' release notes, in Italian (scripts/fold-changes.mjs writes them at release). */
export const NOTES_FILE = "novita.md";

/** One part of a guide: the text under one heading, up to the next heading of any level. */
export interface GuideSection {
  /** `<language>/<file>#<anchor>`: stable while the heading keeps its words. */
  id: string;
  /** The guide's own title (its `# ` heading). */
  guide: string;
  /** The headings above and of this part, the guide's title left out (empty for the text before the first heading). */
  path: string[];
  /** The text as Markdown, without links to other files of the guide (their words stay). */
  content: string;
}

interface Indexed extends GuideSection {
  tokens: string[];
  set: Set<string>;
  head: Set<string>;
}

export interface Guide {
  /** Where it was read from; null when no guide was found. */
  dir: string | null;
  sections: Record<GuideLanguage, Indexed[]>;
  /** novita.md as it is, or null. */
  notes: string | null;
}

/**
 * Where the guide is looked for without GUIDE_DIR, from this file's folder (`dist/help` or `src/help`): the `guide` folder
 * beside the server's `dist`, as the image and the installation packages lay it out (`app/dist`, `app/guide`), then the
 * repository's docs/guide (a checkout).
 */
export const guideDirCandidates = (here: string = dirname(fileURLToPath(import.meta.url))): string[] => [
  join(here, "..", "..", "guide"),
  join(here, "..", "..", "..", "..", "docs", "guide"),
];

/** GUIDE_DIR when set, else the first of the usual places that exists; null when there is none. */
export function resolveGuideDir(configured: string | undefined, candidates: string[] = guideDirCandidates()): string | null {
  if (configured) return configured;
  return candidates.find((dir) => existsSync(dir)) ?? null;
}

/** GitHub's anchor for a heading: lower case, punctuation dropped, spaces as hyphens. */
export const anchorOf = (heading: string): string =>
  heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");

/**
 * A link to another page of the guide, or to a part of this one, gives only its words (the help panel shows parts, not
 * pages); a link to a web address stays.
 */
export const withoutGuideLinks = (md: string): string => md.replace(/\[([^\]]*)\]\((?!https?:|mailto:)[^)\s]*\)/g, "$1");

/** One guide file's parts, in order. */
export function sectionsOf(language: string, file: string, text: string): GuideSection[] {
  const lines = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  const name = file.replace(/\.md$/, "");
  let title = name;
  const out: GuideSection[] = [];
  const path: string[] = [];
  let body: string[] = [];
  let anchor = "";
  let fence = false;
  const used = new Map<string, number>();
  const flush = () => {
    const content = withoutGuideLinks(body.join("\n")).trim();
    if (content) out.push({ id: `${language}/${name}${anchor ? `#${anchor}` : ""}`, guide: title, path: [...path], content });
    body = [];
  };
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const m = fence ? null : /^(#{1,4})\s+(.+?)\s*#*\s*$/.exec(line);
    if (!m) {
      body.push(line);
      continue;
    }
    const level = m[1]!.length;
    const heading = m[2]!.replace(/[*_`]/g, "");
    if (level === 1) {
      flush();
      title = heading;
      continue;
    }
    flush();
    path.length = Math.min(path.length, level - 2);
    while (path.length < level - 2) path.push("");
    path.push(heading);
    const base = anchorOf(heading);
    const n = used.get(base) ?? 0;
    used.set(base, n + 1);
    anchor = n ? `${base}-${n}` : base;
  }
  flush();
  return out.map((s) => ({ ...s, path: s.path.filter(Boolean) }));
}

const index = (s: GuideSection): Indexed => {
  const tokens = searchTokens(`${s.path.join(" ")} ${s.content}`);
  return { ...s, tokens, set: new Set(tokens), head: new Set(searchTokens(`${s.guide} ${s.path.join(" ")}`)) };
};

const readText = (file: string): string | null => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
};

/** Reads the guide from `dir` (each language's folder, every `.md` but the release notes). */
export function loadGuide(dir: string | null): Guide {
  const sections = { it: [], en: [] } as Record<GuideLanguage, Indexed[]>;
  if (!dir || !existsSync(dir)) return { dir: null, sections, notes: null };
  for (const language of GUIDE_LANGUAGES) {
    let files: string[] = [];
    try {
      files = readdirSync(join(dir, language)).filter((f) => f.endsWith(".md") && f !== NOTES_FILE).sort();
    } catch {
      continue;
    }
    for (const file of files) {
      const text = readText(join(dir, language, file));
      if (text) sections[language].push(...sectionsOf(language, file, text).map(index));
    }
  }
  return { dir, sections, notes: readText(join(dir, "it", NOTES_FILE)) };
}

/** The guide's language for a console language (`it`, `en`, `zh`…): its own when written, else English. */
export const guideLanguage = (lang: string | null | undefined): GuideLanguage => {
  const base = String(lang ?? "").toLowerCase().split(/[-_]/)[0];
  return (GUIDE_LANGUAGES as readonly string[]).includes(base!) ? (base as GuideLanguage) : "en";
};

/** A found part with how well it fits (higher is better). */
export interface GuideHit {
  section: GuideSection;
  score: number;
}

const K1 = 1.2;
const B = 0.75;

/** BM25 of a query's terms over the parts (a term matches a word that starts with it, see termMatches). */
function scores(list: Indexed[], terms: string[]): number[] {
  const out: number[] = list.map(() => 0);
  if (!terms.length || !list.length) return out;
  const avg = list.reduce((a, s) => a + s.tokens.length, 0) / list.length || 1;
  for (const term of terms) {
    const has = list.map((s) => termMatches(term, s.set));
    const df = has.filter(Boolean).length;
    if (!df) continue;
    const idf = Math.log(1 + (list.length - df + 0.5) / (df + 0.5));
    list.forEach((s, i) => {
      if (!has[i]) return;
      let tf = 0;
      for (const t of s.tokens) if (t === term || t.startsWith(term)) tf++;
      tf = Math.max(tf, 1);
      out[i]! += idf * ((tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * s.tokens.length) / avg)));
      // A word of the heading says what the part is about.
      if (termMatches(term, s.head)) out[i]! += idf * 0.8;
    });
  }
  return out;
}

/**
 * The parts that best answer `query`, best first. `page`: the console page's title, whose words count a little (a
 * question asked on Knowledge is likely about Knowledge), never alone.
 */
export function searchGuide(guide: Guide, query: string, lang: string | null | undefined, opts: { page?: string | null; limit?: number } = {}): GuideHit[] {
  const list = guide.sections[guideLanguage(lang)];
  const terms = queryTokens(query, foldLanguage(query) ?? (guideLanguage(lang) === "it" ? "it" : null));
  const main = scores(list, terms);
  const pageTerms = opts.page ? queryTokens(opts.page).filter((t) => !terms.includes(t)) : [];
  const extra = pageTerms.length ? scores(list, pageTerms) : list.map(() => 0);
  return list
    .map((section, i) => ({ section, score: main[i]! > 0 ? main[i]! + extra[i]! * 0.25 : 0 }))
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, opts.limit ?? 5)
    .map(({ section, score }) => ({ section: publicSection(section), score: Math.round(score * 100) / 100 }));
}

/** The part without its search index. */
export const publicSection = (s: GuideSection): GuideSection => ({ id: s.id, guide: s.guide, path: s.path, content: s.content });

// ------------------------------------------------------------------ release notes for customers

/** One version's notes: each heading of novita.md («Novità», «Modifiche», «Correzioni») with its points as Markdown. */
export interface VersionNotes {
  version: string;
  sections: { heading: string; items: string[] }[];
}

/** What happened before the update, not after it: left out of the notice. */
const BEFORE = "Prima di aggiornare";

/** -1, 0 or 1 as `a` is before, equal to or after `b` (x.y.z). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

/**
 * Every version of novita.md with its notes for customers, newest first: `## x.y.z` (or `## x.y.z (in preparazione)`,
 * while it is being prepared), then `### Heading` and `- ` points (a point's indented lines go with it). «Prima di
 * aggiornare» is left out, as it concerns the update already made, unless `before` (an update still to make).
 */
export function parseNotes(text: string, { before = false }: { before?: boolean } = {}): VersionNotes[] {
  const out: VersionNotes[] = [];
  let version: VersionNotes | null = null;
  let section: { heading: string; items: string[] } | null = null;
  let item: string[] | null = null;
  const closeItem = () => {
    if (item && section) section.items.push(item.join("\n").trim());
    item = null;
  };
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    const v = /^## (\d+\.\d+\.\d+)(?:\s.*)?$/.exec(line);
    if (v) {
      closeItem();
      version = { version: v[1]!, sections: [] };
      out.push(version);
      section = null;
      continue;
    }
    if (/^#{1,2}\s/.test(line)) {
      closeItem();
      version = null;
      section = null;
      continue;
    }
    const hd = /^###\s+(.+)$/.exec(line);
    if (hd) {
      closeItem();
      section = version && (before || hd[1]!.trim() !== BEFORE) ? { heading: hd[1]!.trim(), items: [] } : null;
      if (section) version!.sections.push(section);
      continue;
    }
    if (!section) continue;
    if (/^- \S/.test(line)) {
      closeItem();
      item = [line.slice(2)];
    } else if (item && (line === "" || /^\s/.test(line))) item.push(line.replace(/^ {2}/, ""));
  }
  closeItem();
  for (const v of out) v.sections = v.sections.filter((s) => s.items.length);
  return out.filter((v) => v.sections.length).sort((a, b) => compareVersions(b.version, a.version));
}

/**
 * The notes a person has not seen yet, newest first: those of versions after `seen` up to the running one (at most 5),
 * or only the running version's when they have seen none. Empty when the running version has no notes for customers.
 */
export function unseenNotes(all: VersionNotes[], running: string, seen: string | null): VersionNotes[] {
  if (!all.some((v) => v.version === running)) return [];
  if (seen && compareVersions(seen, running) >= 0) return [];
  return all.filter((v) => compareVersions(v.version, running) <= 0 && (seen ? compareVersions(v.version, seen) > 0 : v.version === running)).slice(0, 5);
}
