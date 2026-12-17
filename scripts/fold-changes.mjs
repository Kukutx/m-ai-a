#!/usr/bin/env node
// Folds the change notes of changes/ into CHANGELOG.md, at release. Node 22+, no dependencies.
//
//   node scripts/fold-changes.mjs --dry-run    shows the result and writes nothing
//   node scripts/fold-changes.mjs              folds the notes and deletes them
//
// A pull request never edits CHANGELOG.md: it adds changes/<its branch, with / as ->.md, so that
// open pull requests do not conflict over one file. See CONTRIBUTING.md.
import { readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const USAGE = `Folds the change notes of changes/ into CHANGELOG.md, at release.

Usage:
  node scripts/fold-changes.mjs [--dry-run] [--version <x.y.z>]

  --dry-run            show the notes and the section they make; write and delete nothing
  --version <x.y.z>    version of the section to create when CHANGELOG.md has no
                       "## x.y.z (Unreleased)" (default: the newest release with its last
                       number raised by one)

Every note's bullets go under the same heading of the "## x.y.z (Unreleased)" section, after
the bullets already there, notes in the order of their file names. The section is created
above the newest release when there is none. The notes are then deleted. A bullet already in
the section is not added again, so a second run changes nothing.

Exit status: 0 when done (or nothing to do), 1 when a note or CHANGELOG.md has a problem
(nothing is written then), 2 for a usage error.`;

/** The headings a note may hold, in the order CHANGELOG.md gives them. */
export const HEADINGS = ["Before you upgrade", "New", "Changed", "Fixes"];
/** A note's file name: its branch's name with every / as -, then .md. */
export const NOTE_NAME = /^[a-z0-9][a-z0-9._-]*\.md$/;
const ORDER = HEADINGS.map((h) => `### ${h}`).join(", ");
const UNRELEASED = /^## (\d+\.\d+\.\d+) \(Unreleased\)\s*$/;
const RELEASED = /^## (\d+\.\d+\.\d+)(?:\s|$)/;
const VERSION = /^\d+\.\d+\.\d+$/;

class UsageError extends Error {}
/** CHANGELOG.md cannot take the notes as it is. */
export class FoldError extends Error {}

/** The file name a branch's note has: `feat/console-n3` → `feat-console-n3.md`. */
export const noteFileName = (branch) => `${branch.replaceAll("/", "-")}.md`;

/** The text's lines without a byte-order mark, a trailing line break or trailing spaces. */
function noteLines(text) {
  const body = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  return body === "" ? [] : body.split("\n").map((l) => l.trimEnd());
}

/** Lines of a heading of any level (`#` to `######`), also indented inside a bullet. */
const isHeading = (line) => /^\s*#{1,6}(?:\s|$)/.test(line);
/** The heading's title when the line is one of the four, else undefined. */
const knownHeading = (line) => {
  const m = /^### (.+)$/.exec(line);
  return m && HEADINGS.includes(m[1]) ? m[1] : undefined;
};

/**
 * Reads one note: its headings, each with its bullets (a bullet is a line "- …" and the indented
 * lines under it), and what is wrong with it, each problem with its line.
 * @returns {{ sections: { heading: string, items: string[][] }[], problems: string[] }}
 */
export function parseNote(text) {
  const lines = noteLines(text);
  const sections = [];
  const problems = [];
  let section; // the heading being read; null after a heading that is not one of the four
  let item; // the bullet being read
  let strayReported = false;
  const closeItem = () => {
    if (!item) return;
    while (item.at(-1) === "") item.pop();
    section?.items.push(item);
    item = undefined;
  };
  const closeSection = () => {
    closeItem();
    if (section && section.items.length === 0) problems.push(`### ${section.heading} has no bullets`);
  };
  lines.forEach((line, i) => {
    const at = `line ${i + 1}`;
    if (line === "") {
      if (item) item.push("");
      return;
    }
    if (isHeading(line)) {
      const heading = knownHeading(line);
      closeSection();
      if (!heading) {
        problems.push(`${at}: «${line.trim()}» is not a heading a note may have (${ORDER})`);
        section = null;
        return;
      }
      const last = sections.at(-1);
      if (sections.some((s) => s.heading === heading)) problems.push(`${at}: ### ${heading} is there twice: put all its bullets under one`);
      else if (last && HEADINGS.indexOf(heading) < HEADINGS.indexOf(last.heading)) problems.push(`${at}: ### ${heading} comes after ### ${last.heading}: the order is ${ORDER}`);
      section = { heading, items: [] };
      sections.push(section);
      return;
    }
    if (section === undefined) {
      if (!strayReported) problems.push(`${at}: text before the first heading: a note starts with one of ${ORDER}`);
      strayReported = true;
      return;
    }
    if (/^-$/.test(line) || /^\s+(?:[-*+]|\d+[.)])$/.test(line)) {
      problems.push(`${at}: empty bullet`);
      if (/^-$/.test(line)) closeItem();
      return;
    }
    if (/^- \S/.test(line)) {
      closeItem();
      item = [line];
      return;
    }
    if (/^\s/.test(line) && item) {
      item.push(line);
      return;
    }
    if (section === null) return; // under a heading already reported
    if (/^(?:[*+]|\d+[.)])\s/.test(line)) problems.push(`${at}: a bullet starts with «- »`);
    else problems.push(`${at}: text outside a bullet (write it on the bullet's line, or on a line indented by two spaces under it)`);
  });
  closeSection();
  if (sections.length === 0 && problems.length === 0) problems.push(`no heading: a note holds one or more of ${ORDER}, each with its bullets`);
  return { sections, problems };
}

/**
 * Reads every note of a changes/ folder (a missing folder has none), in the order of their file
 * names, and what is wrong with them, each problem starting with its file.
 * @returns {{ notes: { file: string, name: string, sections: { heading: string, items: string[][] }[] }[], problems: string[] }}
 */
export function readNotes(dir) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    if (err?.code === "ENOENT") return { notes: [], problems: [] };
    throw err;
  }
  const notes = [];
  const problems = [];
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const { name } = entry;
    const shown = `changes/${name}`;
    if (!entry.isFile()) {
      problems.push(`${shown}: only note files go in changes/, no folders or links`);
      continue;
    }
    if (!NOTE_NAME.test(name)) {
      problems.push(`${shown}: a note is named after its branch, with / as - and ending in .md (lowercase letters, digits, . _ -), e.g. changes/fix-inbox-focus.md`);
      continue;
    }
    const file = join(dir, name);
    const { sections, problems: own } = parseNote(readFileSync(file, "utf8"));
    for (const p of own) problems.push(`${shown}: ${p}`);
    notes.push({ file, name, sections });
  }
  return { notes, problems };
}

/** The lines of each bullet in `lines` (a bullet is "- …" and the indented lines under it), as keys. */
function bulletKeys(lines) {
  const keys = new Set();
  let item;
  const close = () => {
    if (!item) return;
    while (item.at(-1) === "") item.pop();
    keys.add(item.map((l) => l.trimEnd()).join("\n"));
    item = undefined;
  };
  for (const line of lines) {
    if (/^- /.test(line)) {
      close();
      item = [line];
    } else if (item && (line.trim() === "" || /^\s/.test(line))) item.push(line);
    else close();
  }
  close();
  return keys;
}

const versionParts = (v) => v.split(".").map(Number);
const newer = (a, b) => {
  const [x, y] = [versionParts(a), versionParts(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
};

/**
 * Puts the notes' bullets under the headings of CHANGELOG.md's "## x.y.z (Unreleased)" section,
 * creating the section (above the newest release) and any heading it lacks (right after the
 * last of HEADINGS before it, or first; other headings stay where they are). Bullets already in
 * the section are left out.
 * Everything outside the section is returned byte for byte.
 * @param {string} changelog
 * @param {{ sections: { heading: string, items: string[][] }[] }[]} notes
 * @param {{ version?: string }} [options] the version of a section to create
 * @returns {{ text: string, version: string | undefined, created: boolean, added: number, skipped: number }}
 */
export function foldChangelog(changelog, notes, { version } = {}) {
  if (version !== undefined && !VERSION.test(version)) throw new FoldError(`--version ${version} is not a version like 1.0.55`);
  const eol = changelog.includes("\r\n") ? "\r\n" : "\n";
  const finalEol = changelog.endsWith(eol);
  const lines = (finalEol ? changelog.slice(0, -eol.length) : changelog).split(eol);

  const heads = lines.flatMap((l, i) => (/^## /.test(l) ? [i] : []));
  const unreleased = heads.filter((i) => UNRELEASED.test(lines[i]));
  if (unreleased.length > 1) throw new FoldError(`CHANGELOG.md has ${unreleased.length} "(Unreleased)" sections (lines ${unreleased.map((i) => i + 1).join(", ")}): keep one, the first`);
  if (unreleased.length === 1 && unreleased[0] !== heads[0]) throw new FoldError(`"${lines[unreleased[0]]}" (line ${unreleased[0] + 1}) is below "${lines[heads[0]]}": the Unreleased section is the first version`);
  const releasedAt = heads.find((i) => RELEASED.test(lines[i]));
  const newest = releasedAt === undefined ? undefined : RELEASED.exec(lines[releasedAt])[1];

  const start = unreleased[0];
  const existing = start === undefined ? undefined : UNRELEASED.exec(lines[start])[1];
  if (existing && version && version !== existing) throw new FoldError(`CHANGELOG.md already has "## ${existing} (Unreleased)": --version ${version} is another one`);

  // The notes' bullets by heading, in the notes' order, without those already in the section.
  const end = start === undefined ? undefined : (heads.find((i) => i > start) ?? lines.length);
  const seen = start === undefined ? new Set() : bulletKeys(lines.slice(start + 1, end));
  const byHeading = new Map(HEADINGS.map((h) => [h, []]));
  let added = 0;
  let skipped = 0;
  for (const note of notes) {
    for (const { heading, items } of note.sections) {
      for (const item of items) {
        const key = item.map((l) => l.trimEnd()).join("\n");
        if (seen.has(key)) {
          skipped++;
          continue;
        }
        seen.add(key);
        byHeading.get(heading).push(...item);
        added++;
      }
    }
  }
  if (added === 0) return { text: changelog, version: existing, created: false, added, skipped };

  let target = existing;
  if (!target) {
    if (version) target = version;
    else if (newest) {
      const [x, y, z] = versionParts(newest);
      target = `${x}.${y}.${z + 1}`;
    } else throw new FoldError("CHANGELOG.md has no released version to count from: give --version");
    if (newest && !newer(target, newest)) throw new FoldError(`--version ${target} is not newer than the newest release, ${newest}`);
  }

  // The section as its text before the first ### (preamble) and its ### parts, each with its lines.
  const body = start === undefined ? [""] : lines.slice(start + 1, end);
  const firstPart = body.findIndex((l) => /^### /.test(l));
  const preamble = firstPart < 0 ? body : body.slice(0, firstPart);
  const parts = [];
  if (firstPart >= 0) {
    for (let i = firstPart; i < body.length; i++) {
      if (/^### /.test(body[i])) parts.push({ heading: body[i].slice(4).trimEnd(), lines: [body[i]] });
      else parts.at(-1).lines.push(body[i]);
    }
  }
  const rank = (p) => HEADINGS.indexOf(p.heading);
  const endsBlank = (ls) => ls.length > 0 && ls.at(-1).trim() === "";
  const touched = new Set();

  for (const heading of HEADINGS) {
    const items = byHeading.get(heading);
    if (items.length === 0) continue;
    const part = parts.find((p) => p.heading === heading);
    if (part) {
      let last = part.lines.length - 1;
      while (last > 0 && part.lines[last].trim() === "") last--;
      part.lines.splice(last + 1, 0, ...(last === 0 ? ["", ...items] : items));
      touched.add(part);
      continue;
    }
    // A heading the section lacks goes right after the last of the four that comes before it, or first.
    const r = HEADINGS.indexOf(heading);
    const at = parts.findLastIndex((p) => rank(p) >= 0 && rank(p) < r) + 1;
    const before = at === 0 ? preamble : parts[at - 1].lines;
    if (!endsBlank(before)) before.push("");
    const created = { heading, lines: [`### ${heading}`, "", ...items] };
    parts.splice(at, 0, created);
    touched.add(created);
  }
  // One blank line after each part changed here; none at the end of the file.
  const atEnd = start === undefined ? heads.length === 0 : end === lines.length;
  parts.forEach((p, i) => {
    if (!touched.has(p)) return;
    if (atEnd && i === parts.length - 1) while (endsBlank(p.lines)) p.lines.pop();
    else if (!endsBlank(p.lines)) p.lines.push("");
  });

  const section = [`## ${target} (Unreleased)`, ...preamble, ...parts.flatMap((p) => p.lines)];
  let out;
  if (start !== undefined) out = [...lines.slice(0, start), ...section, ...lines.slice(end)];
  else if (heads.length > 0) out = [...lines.slice(0, heads[0]), ...section, ...lines.slice(heads[0])];
  else out = [...lines, ...(endsBlank(lines) ? [] : [""]), ...section]; // no version yet: at the end
  return { text: out.join(eol) + (finalEol || atEnd ? eol : ""), version: target, created: start === undefined, added, skipped };
}

/**
 * Folds the notes of `root`/changes/ into `root`/CHANGELOG.md and deletes them; with `dryRun`,
 * only says what it would do. Writes nothing when a note or CHANGELOG.md has a problem.
 * @returns {{ problems: string[], notes: { name: string, sections: { heading: string, items: string[][] }[] }[], before?: string, text?: string, version?: string, created?: boolean, added?: number, skipped?: number, written: boolean }}
 */
export function foldRepository(root, { dryRun = false, version } = {}) {
  const { notes, problems } = readNotes(join(root, "changes"));
  if (problems.length > 0) return { problems, notes, written: false };
  if (notes.length === 0) return { problems, notes, added: 0, skipped: 0, written: false };
  const file = join(root, "CHANGELOG.md");
  const before = readFileSync(file, "utf8");
  let result;
  try {
    result = foldChangelog(before, notes, { version });
  } catch (err) {
    if (err instanceof FoldError) return { problems: [err.message], notes, written: false };
    throw err;
  }
  if (dryRun) return { problems, notes, before, ...result, written: false };
  if (result.text !== before) {
    // Written whole or not at all; the notes go only after, so a run cut short loses nothing.
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, result.text);
    renameSync(tmp, file);
  }
  for (const note of notes) rmSync(note.file);
  return { problems, notes, before, ...result, written: true };
}

/** The "## x.y.z (Unreleased)" section of a changelog's text, for showing. */
function unreleasedSection(text) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => UNRELEASED.test(l));
  if (start < 0) return "";
  const end = lines.findIndex((l, i) => i > start && /^## /.test(l));
  return lines.slice(start, end < 0 ? lines.length : end).join("\n").trimEnd();
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function readOptions(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: { "dry-run": { type: "boolean" }, version: { type: "string" }, help: { type: "boolean", short: "h" } } });
  } catch (err) {
    throw new UsageError(err.message);
  }
  const { values } = parsed;
  if (values.version !== undefined && !VERSION.test(values.version)) throw new UsageError(`--version takes a version like 1.0.55, not "${values.version}"`);
  return { dryRun: Boolean(values["dry-run"]), version: values.version, help: Boolean(values.help) };
}

function main() {
  let opts;
  try {
    opts = readOptions(process.argv.slice(2));
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    console.error(`${err.message}\n\n${USAGE}`);
    process.exitCode = 2;
    return;
  }
  if (opts.help) {
    console.log(USAGE);
    return;
  }
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const result = foldRepository(root, opts);
  if (result.problems.length > 0) {
    console.error(`Fix these first; nothing was written or deleted:\n${result.problems.map((p) => `  ${p}`).join("\n")}`);
    process.exitCode = 1;
    return;
  }
  if (result.notes.length === 0) {
    console.log("No notes in changes/: CHANGELOG.md is unchanged.");
    return;
  }
  for (const note of result.notes) {
    console.log(`changes/${note.name}: ${note.sections.map((s) => `${s.heading} ${s.items.length}`).join(", ")}`);
  }
  const already = result.skipped > 0 ? ` ${plural(result.skipped, "bullet was", "bullets were")} already in the section and left out.` : "";
  const where = result.version ? `"## ${result.version} (Unreleased)"${result.created ? " (new)" : ""}` : "the Unreleased section";
  if (opts.dryRun) {
    console.log(`\n${unreleasedSection(result.text)}\n`);
    console.log(`Dry run: nothing written. Without --dry-run, ${plural(result.added, "bullet goes", "bullets go")} into ${where} of CHANGELOG.md and ${plural(result.notes.length, "note is", "notes are")} deleted.${already}`);
    return;
  }
  console.log(`${plural(result.added, "bullet", "bullets")} folded into ${where} of CHANGELOG.md; ${plural(result.notes.length, "note", "notes")} deleted.${already}`);
}

const self = fileURLToPath(import.meta.url);
const invoked = process.argv[1] ? resolve(process.argv[1]) : "";
if (process.platform === "win32" ? self.toLowerCase() === invoked.toLowerCase() : self === invoked) main();
