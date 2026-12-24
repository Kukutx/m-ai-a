#!/usr/bin/env node
// Folds the change notes of changes/ into CHANGELOG.md and, for customers, into the Italian
// release notes, at release. Node 24+, no dependencies.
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

/** The headings a note may hold, in the order CHANGELOG.md gives them. */
export const HEADINGS = ["Before you upgrade", "New", "Changed", "Fixes"];
/** The headings people who use the product read: a note with one of them says what changes for customers. */
export const FOR_USERS = ["New", "Changed", "Fixes"];
/** The note's optional section for customers, in Italian, after the headings above. */
export const CUSTOMER_SECTION = "Per i clienti";
/** Its headings, in the same order as HEADINGS. */
export const CUSTOMER_HEADINGS = ["Prima di aggiornare", "Novità", "Modifiche", "Correzioni"];
/** Where the customers' bullets are folded, from the repository's root. */
export const CUSTOMER_NOTES = "docs/guide/it/novita.md";
/** A note's file name: its branch's name with every / as -, then .md. */
export const NOTE_NAME = /^[a-z0-9][a-z0-9._-]*\.md$/;

const CHANGELOG = { file: "CHANGELOG.md", headings: HEADINGS, marker: "Unreleased" };
const CUSTOMERS = { file: CUSTOMER_NOTES, headings: CUSTOMER_HEADINGS, marker: "in preparazione" };
const listed = (headings) => headings.map((h) => `### ${h}`).join(", ");
const ORDER = listed(HEADINGS);
const ORDER_IT = listed(CUSTOMER_HEADINGS);
const RELEASED = /^## (\d+\.\d+\.\d+)(?:\s|$)/;
const VERSION = /^\d+\.\d+\.\d+$/;
const pending = (marker) => new RegExp(`^## (\\d+\\.\\d+\\.\\d+) \\(${marker}\\)\\s*$`);

const USAGE = `Folds the change notes of changes/ into CHANGELOG.md, and their part for customers into
${CUSTOMER_NOTES}, at release.

Usage:
  node scripts/fold-changes.mjs [--dry-run] [--version <x.y.z>]

  --dry-run            show the notes and the sections they make; write and delete nothing
  --version <x.y.z>    version of the section to create when CHANGELOG.md has no
                       "## x.y.z (Unreleased)" (default: the newest release with its last
                       number raised by one)

Every note's bullets go under the same heading of CHANGELOG.md's "## x.y.z (Unreleased)"
section, after the bullets already there, notes in the order of their file names; the bullets
under "## ${CUSTOMER_SECTION}" go the same way into "## x.y.z (in preparazione)" of
${CUSTOMER_NOTES}. A section is created above the newest release when there is none. The
notes are then deleted. A bullet already in its section is not added again, so a second run
changes nothing.

Exit status: 0 when done (or nothing to do), 1 when a note or a file has a problem (nothing is
written then), 2 for a usage error.`;

class UsageError extends Error {}
/** A file cannot take the notes as it is. */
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

/**
 * Reads one note: its headings, each with its bullets (a bullet is a line "- …" and the indented
 * lines under it), those of its section for customers (null without one, empty when it is there
 * with nothing under it), and what is wrong with it, each problem with its line.
 * @returns {{ sections: Section[], customer: Section[] | null, problems: string[] }}
 * @typedef {{ heading: string, items: string[][] }} Section
 */
export function parseNote(text) {
  const lines = noteLines(text);
  const en = { headings: HEADINGS, sections: [] };
  const it = { headings: CUSTOMER_HEADINGS, sections: [] };
  const problems = [];
  let part = en; // the changelog's headings, then those for customers
  let customer = false;
  let section; // the heading being read; null after a heading that is not allowed there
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
      closeSection();
      if (line === `## ${CUSTOMER_SECTION}`) {
        if (customer) problems.push(`${at}: ## ${CUSTOMER_SECTION} is there twice`);
        else if (en.sections.length === 0) problems.push(`${at}: ## ${CUSTOMER_SECTION} comes after the changelog's headings (${ORDER})`);
        customer = true;
        part = it;
        section = undefined;
        strayReported = false;
        return;
      }
      const m = /^### (.+)$/.exec(line);
      const heading = m && part.headings.includes(m[1]) ? m[1] : undefined;
      if (!heading) {
        const allowed = part === en ? `a note may have (${ORDER}; for customers, in Italian, under ## ${CUSTOMER_SECTION})` : `of ## ${CUSTOMER_SECTION} (${ORDER_IT})`;
        problems.push(`${at}: «${line.trim()}» is not a heading ${allowed}`);
        section = null;
        return;
      }
      const last = part.sections.at(-1);
      if (part.sections.some((s) => s.heading === heading)) problems.push(`${at}: ### ${heading} is there twice: put all its bullets under one`);
      else if (last && part.headings.indexOf(heading) < part.headings.indexOf(last.heading)) problems.push(`${at}: ### ${heading} comes after ### ${last.heading}: the order is ${listed(part.headings)}`);
      section = { heading, items: [] };
      part.sections.push(section);
      return;
    }
    if (section === undefined) {
      if (!strayReported) problems.push(part === en ? `${at}: text before the first heading: a note starts with one of ${ORDER}` : `${at}: text under ## ${CUSTOMER_SECTION} before its first heading (${ORDER_IT})`);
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
  if (en.sections.length === 0 && problems.length === 0) problems.push(`no heading: a note holds one or more of ${ORDER}, each with its bullets`);
  return { sections: en.sections, customer: customer ? it.sections : null, problems };
}

/**
 * Reads every note of a changes/ folder (a missing folder has none), in the order of their file
 * names: what is wrong with them, each problem starting with its file, and as warnings the notes
 * that change something for people who use the product but say nothing for customers.
 * @returns {{ notes: { file: string, name: string, sections: Section[], customer: Section[] | null }[], problems: string[], warnings: string[] }}
 */
export function readNotes(dir) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    if (err?.code === "ENOENT") return { notes: [], problems: [], warnings: [] };
    throw err;
  }
  const notes = [];
  const problems = [];
  const warnings = [];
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
    const { sections, customer, problems: own } = parseNote(readFileSync(file, "utf8"));
    for (const p of own) problems.push(`${shown}: ${p}`);
    if (own.length === 0 && customer === null && sections.some((s) => FOR_USERS.includes(s.heading))) {
      warnings.push(`${shown}: no «## ${CUSTOMER_SECTION}»: say in Italian what changes for customers, or leave the section empty when nothing does`);
    }
    notes.push({ file, name, sections, customer });
  }
  return { notes, problems, warnings };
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
 * Puts the sections' bullets under the same headings of the text's "## x.y.z (<marker>)" section,
 * creating the section (above the newest release) and any heading it lacks (right after the last
 * of `headings` before it, or first; other headings stay where they are). Bullets already in the
 * section are left out. Everything outside the section is returned byte for byte.
 * @param {string} text
 * @param {Section[]} sections in the notes' order
 * @param {{ file: string, headings: string[], marker: string }} kind
 * @param {string} [version] the version of a section to create
 * @returns {{ text: string, version: string | undefined, created: boolean, added: number, skipped: number }}
 */
function foldInto(text, sections, { file, headings, marker }, version) {
  if (version !== undefined && !VERSION.test(version)) throw new FoldError(`--version ${version} is not a version like 1.0.55`);
  const PENDING = pending(marker);
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const finalEol = text.endsWith(eol);
  const lines = (finalEol ? text.slice(0, -eol.length) : text).split(eol);

  const heads = lines.flatMap((l, i) => (/^## /.test(l) ? [i] : []));
  const open = heads.filter((i) => PENDING.test(lines[i]));
  if (open.length > 1) throw new FoldError(`${file} has ${open.length} "(${marker})" sections (lines ${open.map((i) => i + 1).join(", ")}): keep one, the first`);
  if (open.length === 1 && open[0] !== heads[0]) throw new FoldError(`${file}: "${lines[open[0]]}" (line ${open[0] + 1}) is below "${lines[heads[0]]}": the (${marker}) section is the first version`);
  const releasedAt = heads.find((i) => RELEASED.test(lines[i]));
  const newest = releasedAt === undefined ? undefined : RELEASED.exec(lines[releasedAt])[1];

  const start = open[0];
  const existing = start === undefined ? undefined : PENDING.exec(lines[start])[1];
  if (existing && version && version !== existing) throw new FoldError(`${file} already has "## ${existing} (${marker})", not ${version}`);

  // The bullets by heading, in the notes' order, without those already in the section.
  const end = start === undefined ? undefined : (heads.find((i) => i > start) ?? lines.length);
  const seen = start === undefined ? new Set() : bulletKeys(lines.slice(start + 1, end));
  const byHeading = new Map(headings.map((h) => [h, []]));
  let added = 0;
  let skipped = 0;
  for (const { heading, items } of sections) {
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
  if (added === 0) return { text, version: existing, created: false, added, skipped };

  let target = existing;
  if (!target) {
    if (version) target = version;
    else if (newest) {
      const [x, y, z] = versionParts(newest);
      target = `${x}.${y}.${z + 1}`;
    } else throw new FoldError(`${file} has no released version to count from: give --version`);
    if (newest && !newer(target, newest)) throw new FoldError(`${file}: version ${target} is not newer than the newest release, ${newest}`);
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
  const rank = (p) => headings.indexOf(p.heading);
  const endsBlank = (ls) => ls.length > 0 && ls.at(-1).trim() === "";
  const touched = new Set();

  for (const heading of headings) {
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
    // A heading the section lacks goes right after the last of the list that comes before it, or first.
    const r = headings.indexOf(heading);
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

  const section = [`## ${target} (${marker})`, ...preamble, ...parts.flatMap((p) => p.lines)];
  let out;
  if (start !== undefined) out = [...lines.slice(0, start), ...section, ...lines.slice(end)];
  else if (heads.length > 0) out = [...lines.slice(0, heads[0]), ...section, ...lines.slice(heads[0])];
  else out = [...lines, ...(endsBlank(lines) ? [] : [""]), ...section]; // no version yet: at the end
  return { text: out.join(eol) + (finalEol || atEnd ? eol : ""), version: target, created: start === undefined, added, skipped };
}

/**
 * Puts the notes' bullets under the same headings of CHANGELOG.md's "## x.y.z (Unreleased)"
 * section (see foldInto); `version` names the section to create when there is none.
 * @param {string} changelog
 * @param {{ sections: Section[] }[]} notes
 */
export const foldChangelog = (changelog, notes, { version } = {}) => foldInto(changelog, notes.flatMap((n) => n.sections), CHANGELOG, version);

/**
 * Puts the bullets of the notes' "## Per i clienti" under the same headings of the customers'
 * notes' "## x.y.z (in preparazione)" section; `version` is the one CHANGELOG.md's section has.
 * @param {string} text
 * @param {{ customer: Section[] | null }[]} notes
 */
export const foldCustomerNotes = (text, notes, { version } = {}) => foldInto(text, notes.flatMap((n) => n.customer ?? []), CUSTOMERS, version);

/** Writes the whole file or nothing (a run cut short leaves the old file). */
function replaceFile(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, file);
}

/**
 * Folds the notes of `root`/changes/ into `root`/CHANGELOG.md and their part for customers into
 * `root`/docs/guide/it/novita.md, then deletes them; with `dryRun`, only says what it would do.
 * Writes nothing when a note or a file has a problem.
 */
export function foldRepository(root, { dryRun = false, version } = {}) {
  const { notes, problems, warnings } = readNotes(join(root, "changes"));
  const base = { problems, warnings, notes, written: false };
  if (problems.length > 0) return base;
  if (notes.length === 0) return { ...base, added: 0, skipped: 0 };
  const changelogFile = join(root, CHANGELOG.file);
  const customerFile = join(root, ...CUSTOMER_NOTES.split("/"));
  const before = readFileSync(changelogFile, "utf8");
  let result;
  let customer;
  try {
    result = foldChangelog(before, notes, { version });
    if (notes.some((n) => n.customer?.length)) {
      let text;
      try {
        text = readFileSync(customerFile, "utf8");
      } catch (err) {
        if (err?.code === "ENOENT") throw new FoldError(`${CUSTOMER_NOTES} is missing: the notes' bullets for customers go there`);
        throw err;
      }
      customer = { before: text, ...foldCustomerNotes(text, notes, { version: result.version }) };
    }
  } catch (err) {
    if (err instanceof FoldError) return { ...base, problems: [err.message] };
    throw err;
  }
  const done = { ...base, before, ...result, customer };
  if (dryRun) return done;
  // Both files are written before any note goes, so a run cut short loses nothing.
  if (result.text !== before) replaceFile(changelogFile, result.text);
  if (customer && customer.text !== customer.before) replaceFile(customerFile, customer.text);
  for (const note of notes) rmSync(note.file);
  return { ...done, written: true };
}

/** The "## x.y.z (<marker>)" section of a text, for showing. */
function pendingSection(text, marker) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => pending(marker).test(l));
  if (start < 0) return "";
  const end = lines.findIndex((l, i) => i > start && /^## /.test(l));
  return lines.slice(start, end < 0 ? lines.length : end).join("\n").trimEnd();
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const counts = (sections) => sections.map((s) => `${s.heading} ${s.items.length}`).join(", ");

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
  for (const w of result.warnings) console.warn(`Warning: ${w}`);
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
    console.log(`changes/${note.name}: ${counts(note.sections)}${note.customer?.length ? `; ${CUSTOMER_SECTION}: ${counts(note.customer)}` : ""}`);
  }
  const into = (r, kind) => `"## ${r.version} (${kind.marker})"${r.created ? " (new)" : ""} of ${kind.file}`;
  const { customer } = result;
  const skipped = result.skipped + (customer?.skipped ?? 0);
  const already = skipped > 0 ? ` ${plural(skipped, "bullet was", "bullets were")} already in its section and left out.` : "";
  const alsoCustomers = customer?.added ? `, ${customer.added} into ${into(customer, CUSTOMERS)}` : "";
  if (opts.dryRun) {
    console.log(`\n${pendingSection(result.text, CHANGELOG.marker)}\n`);
    if (customer?.added) console.log(`${pendingSection(customer.text, CUSTOMERS.marker)}\n`);
    const where = result.added ? into(result, CHANGELOG) : CHANGELOG.file;
    console.log(`Dry run: nothing written. Without --dry-run, ${plural(result.added, "bullet goes", "bullets go")} into ${where}${alsoCustomers} and ${plural(result.notes.length, "note is", "notes are")} deleted.${already}`);
    return;
  }
  const where = result.added ? into(result, CHANGELOG) : CHANGELOG.file;
  console.log(`${plural(result.added, "bullet", "bullets")} folded into ${where}${alsoCustomers}; ${plural(result.notes.length, "note", "notes")} deleted.${already}`);
}

const self = fileURLToPath(import.meta.url);
const invoked = process.argv[1] ? resolve(process.argv[1]) : "";
if (process.platform === "win32" ? self.toLowerCase() === invoked.toLowerCase() : self === invoked) main();
