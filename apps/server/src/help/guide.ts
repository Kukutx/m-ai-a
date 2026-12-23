/**
 * The user guides shipped with the server (docs/guide, copied into the image as GUIDE_DIR), read once into sections
 * for the console's help assistant (search.ts finds the ones that answer a question), and the customers' release
 * notes (novita.md) for the update notice. The guide is the installed version's own, so it always describes the
 * console the person is looking at.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { findParts, type GuideHit, type SearchOptions } from "./search.js";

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
  /** The parts above it, from the guide's chapter down, as `<file>#<anchor>`. */
  under: string[];
  /** The text as Markdown, without links to other files of the guide (their words stay). */
  content: string;
}

export interface Guide {
  /** Where it was read from; null when no guide was found. */
  dir: string | null;
  sections: Record<GuideLanguage, GuideSection[]>;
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
  /** The anchor of each heading in `path`. */
  const anchors: string[] = [];
  let body: string[] = [];
  let anchor = "";
  let fence = false;
  const used = new Map<string, number>();
  const flush = () => {
    const content = withoutGuideLinks(body.join("\n")).trim();
    if (content) out.push({ id: `${language}/${name}${anchor ? `#${anchor}` : ""}`, guide: title, path: [...path], under: anchors.slice(0, -1).filter(Boolean).map((x) => `${name}#${x}`), content });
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
    path.length = anchors.length = Math.min(path.length, level - 2);
    while (path.length < level - 2) {
      path.push("");
      anchors.push("");
    }
    path.push(heading);
    const base = anchorOf(heading);
    const n = used.get(base) ?? 0;
    used.set(base, n + 1);
    anchor = n ? `${base}-${n}` : base;
    anchors.push(anchor);
  }
  flush();
  return out.map((s) => ({ ...s, path: s.path.filter(Boolean) }));
}

const readText = (file: string): string | null => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
};

/** Reads the guide from `dir` (each language's folder, every `.md` but the release notes). */
export function loadGuide(dir: string | null): Guide {
  const sections: Record<GuideLanguage, GuideSection[]> = { it: [], en: [] };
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
      if (text) sections[language].push(...sectionsOf(language, file, text));
    }
  }
  return { dir, sections, notes: readText(join(dir, "it", NOTES_FILE)) };
}

/** The guide's language for a console language (`it`, `en`, `zh`…): its own when written, else English. */
export const guideLanguage = (lang: string | null | undefined): GuideLanguage => {
  const base = String(lang ?? "").toLowerCase().split(/[-_]/)[0];
  return (GUIDE_LANGUAGES as readonly string[]).includes(base!) ? (base as GuideLanguage) : "en";
};

/** The parts of the guide in a console's language that answer `question`, best first (search.ts). */
export const searchGuide = (guide: Guide, question: string, lang: string | null | undefined, opts: SearchOptions = {}): GuideHit[] =>
  findParts(guide, question, lang, guideLanguage(lang), opts).hits;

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
