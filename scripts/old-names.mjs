#!/usr/bin/env node
// Two checks that keep what is over out of the repository:
// 1. Old names. The names of before 1.0.45 (embed-assistant in any spelling, and the short name ea) are gone since
//    1.0.59: no file, and no file's name, writes one, except the files ALLOWED lists with the reason. This script renames
//    the ones a change writes again to today's names, and fails when one is left that no rule renames (an alias to remove
//    by hand). The same rules every time: a second run changes nothing.
// 2. Promises past their date. What stays for older clients or servers only for a while says until when in one written
//    form, «to be removed in X.Y.Z» (PROMISE): the check fails once X.Y.Z is the version being built, or before it.
//
//   node scripts/old-names.mjs             rename, then check: exit 1 and list what is left
//   node scripts/old-names.mjs --check     check only: list each old name outside ALLOWED and each promise due, exit 1 if any
//   node scripts/old-names.mjs --dry-run   list the files a rename would change, change nothing
//
// apps/server/test/oldNames.test.ts runs the check in CI.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * An old name: embed-assistant in any case and with any separator (or none), and the short name ea before - or _,
 * or as the first word of a camelCase name (eaName). Not inside a word (idea-board, area_code), nor in ga_.
 */
export const OLD = /[Ee][Mm][Bb][Ee][Dd][-_. ]?[Aa][Ss][Ss][Ii][Ss][Tt][Aa][Nn][Tt]|(?<![A-Za-z0-9_])(?:[Ee][Aa](?=[-_])|ea(?=[A-Z]))/g;

/**
 * The leftover of an alias, which no rename removes: a comment that names the release that was to remove it (1.0.48
 * for every one of the old names; an alias of today says it as PROMISE does), or a name of the alias code removed in 1.0.59.
 */
export const ALIAS_MARK =
  /\b[Aa]lias(?:es)? until v?\d+\.\d+(?:\.\d+)?|\b[Uu]ntil 1\.0\.48\b|\b\d+\.\d+\.\d+ at the earliest\b|\b(?:withOldTokens|movePrefix|OLD_SALT|oldSaltKey|isOldSalt|OLD_ISSUER|OLD_AUDIENCE|OLD_STATE_COOKIE|OLD_CRAWLER_AGENT|OLD_DIGESTS_LOCK|OLD_LOCK_PREFIX|OLD_CHANNEL|OLD_CONV_CHANNEL|old_payload|olderServers|secretSaltMover|moveSecretsSalt)\b/g;

/** Today's name for each spelling the rules know; any other spelling is listed for a hand fix. */
const RENAMES = new Map([
  ["EmbedAssistant", "MAiA"],
  ["embedAssistant", "mAiA"],
  ["EMBED_ASSISTANT", "M_AI_A"],
  ["embed_assistant", "m_ai_a"],
  ["embed-assistant", "m-ai-a"],
  ["Embed Assistant", "m-ai-a"],
  ["embed assistant", "m-ai-a"],
  ["ea", "ga"],
  ["EA", "GA"],
  ["Ea", "Ga"],
]);

/** Names of other products that only look like an old name: neither renamed nor listed. */
export const IGNORED = [{ re: /(?<![A-Za-z0-9_])ea-nodejs\d*/g, why: "cPanel's EasyApache Node.js package" }];

/**
 * Files that may still write an old name, and why. Paths from the repository's root, with /; one that ends with / is a
 * folder. A string allows the whole file; { why, lines } allows old names only on the lines `lines` matches (an alias's
 * leftover is listed anywhere).
 */
export const ALLOWED = {
  "CHANGELOG.md": "history: the entries of past versions",
  "apps/server/migrations/001_init.sql": "history: a migration already applied is never edited",
  "changes/": "history: the notes that become CHANGELOG.md's entries at release",
  "apps/server/test/oldNames.test.ts": "the tests of this script, with an example of each spelling",
  "scripts/old-names.mjs": "this script",
};
const allowedIn = (path) => ALLOWED[path] ?? ALLOWED[Object.keys(ALLOWED).find((p) => p.endsWith("/") && path.startsWith(p)) ?? ""];

/** Between two words of a promise: spaces, or a line's end with the next line's comment mark. */
const GAP = String.raw`(?:[ \t]+|[ \t]*\r?\n[ \t]*(?:\*|//|#|--|<!--)?[ \t]*)`;
const words = (text) => text.replaceAll(" ", GAP);
const NUMBER = String.raw`v?(\d+\.\d+(?:\.\d+)?)\b`;
/**
 * What stays only until a release (an alias, a reading of what an older version wrote, a field) says so in this one form,
 * in code, scripts, kits and guides, also over two lines: «to be removed in 1.1.0», in Italian «da togliere nella 1.1.0».
 * No other wording is read: «until 1.0.54» and «removed in 1.0.50» tell what was so before.
 */
export const PROMISE = new RegExp(`\\b(?:${words("[Tt]o be removed in")}|${words("[Dd]a togliere nella")})${GAP}${NUMBER}`, "g");
/** Past versions and what was so in them: no promise is read there. */
const HISTORY = ["CHANGELOG.md", "docs/guide/it/novita.md", "changes/", "apps/server/migrations/"];
/** The rule's own examples. */
const EXAMPLES = ["scripts/old-names.mjs", "apps/server/test/oldNames.test.ts"];

/** Whether version `a` comes after `b` (1.1 is 1.1.0). */
function after(a, b) {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}

/**
 * The version being built: package.json's, or the one in the making after it. That is CHANGELOG.md's «(Unreleased)»
 * section, or, with notes in changes/, the last number raised by one, as scripts/fold-changes.mjs does at release.
 */
export function versionBeingBuilt(root) {
  const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const open = /^## (\d+\.\d+\.\d+) \(Unreleased\)/m.exec(readFileSync(join(root, "CHANGELOG.md"), "utf8"))?.[1];
  if (open && after(open, version)) return open;
  const notes = join(root, "changes");
  if (!existsSync(notes) || !readdirSync(notes).some((f) => f.endsWith(".md"))) return version;
  const [x, y, z] = version.split(".").map(Number);
  return `${x}.${y}.${z + 1}`;
}

/** The promises of a text that are due when `version` is built: those for it, or for a version before it. */
export function promisesInText(text, version) {
  const lines = text.split("\n");
  return [...text.matchAll(PROMISE)]
    .filter((m) => !after(m[1], version))
    .map((m) => {
      const line = text.slice(0, m.index).split("\n").length;
      return { line, name: m[0].replace(/\s+(?:(?:\*|\/\/|#|--|<!--)\s*)?/g, " "), text: lines[line - 1].trim() };
    });
}

/** IGNORED names hidden behind placeholders (private-use characters, which no file here holds), and the way back. */
const mask = (text) => {
  const kept = [];
  for (const { re } of IGNORED) text = text.replace(re, (m) => `\uE000${kept.push(m) - 1}\uE001`);
  return { text, unmask: (t) => t.replace(/\uE000(\d+)\uE001/g, (_, i) => kept[Number(i)]) };
};

/** The text with every old name the rules know renamed; names of other products (IGNORED) are left as they are. */
export function renameText(text) {
  const m = mask(text);
  return m.unmask(m.text.replace(OLD, (name) => RENAMES.get(name) ?? name));
}

/**
 * Each old name in a text, and each alias's leftover, with its line number and the line. Old names on the lines
 * `allowed` matches are not listed.
 */
export function findInText(text, allowed) {
  const { text: t } = mask(text);
  const original = text.split("\n");
  const out = [];
  t.split("\n").forEach((line, i) => {
    for (const re of allowed?.test(line) ? [ALIAS_MARK] : [OLD, ALIAS_MARK]) {
      for (const m of line.matchAll(re)) out.push({ line: i + 1, name: m[0], text: original[i].trim() });
    }
  });
  return out;
}

/** The repository's text files (tracked, and new ones not ignored), as paths with /. */
export function repoFiles(root) {
  const listed = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return [...new Set(listed.split("\0").filter(Boolean))].filter((p) => existsSync(join(root, p))).sort();
}

const read = (root, path) => {
  const buf = readFileSync(join(root, path));
  return buf.includes(0) ? null : buf.toString("utf8");
};

/** Every old name outside ALLOWED: path, line (0: in the path itself), the name and the line's text. */
export function scanRepo(root) {
  const found = [];
  for (const path of repoFiles(root)) {
    const allowed = allowedIn(path);
    if (typeof allowed === "string") continue;
    for (const f of findInText(path)) found.push({ path, ...f, line: 0 });
    const text = read(root, path);
    if (text === null) continue;
    for (const f of findInText(text, allowed?.lines)) found.push({ path, ...f });
  }
  return found;
}

/** Every promise outside HISTORY that is due when `version` is built. */
export function scanPromises(root, version = versionBeingBuilt(root)) {
  const found = [];
  for (const path of repoFiles(root)) {
    if (EXAMPLES.includes(path) || HISTORY.some((h) => (h.endsWith("/") ? path.startsWith(h) : path === h))) continue;
    const text = read(root, path);
    if (text !== null) for (const f of promisesInText(text, version)) found.push({ path, ...f });
  }
  return found;
}

/** Renames the old names outside ALLOWED; returns the files changed (written unless dryRun). */
export function renameRepo(root, { dryRun = false } = {}) {
  const changed = [];
  for (const path of repoFiles(root)) {
    const allowed = allowedIn(path);
    if (typeof allowed === "string") continue;
    const text = read(root, path);
    if (text === null) continue;
    const next = allowed ? text.split("\n").map((l) => (allowed.lines.test(l) ? l : renameText(l))).join("\n") : renameText(text);
    if (next === text) continue;
    changed.push(path);
    if (!dryRun) writeFileSync(join(root, path), next);
  }
  return changed;
}

function main(argv) {
  const args = new Set(argv);
  for (const a of args) if (!["--check", "--dry-run"].includes(a)) throw new Error(`unknown option ${a} (--check, --dry-run)`);
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: dirname(fileURLToPath(import.meta.url)), encoding: "utf8" }).trim();
  if (args.has("--dry-run")) {
    const changed = renameRepo(root, { dryRun: true });
    for (const p of changed) console.log(`would rename in ${p}`);
    console.log(`${changed.length} file(s) would change`);
    return 0;
  }
  const check = args.has("--check");
  if (!check) for (const p of renameRepo(root)) console.log(`renamed in ${p}`);
  const left = scanRepo(root);
  for (const f of left) console.log(`${f.path}:${f.line}: ${f.name}: ${f.text.slice(0, 160)}`);
  if (left.length) {
    const what = check ? `${left.length} found: node scripts/old-names.mjs renames those its rules know;` : `${left.length} left that no rule renames:`;
    console.error(`old names: ${what} remove the rest by hand (an alias goes with its code), or add the file to ALLOWED in scripts/old-names.mjs with the reason.`);
  } else console.log("old names: none left");
  const version = versionBeingBuilt(root);
  const promises = scanPromises(root, version);
  for (const f of promises) console.log(`${f.path}:${f.line}: ${f.name}: ${f.text.slice(0, 160)}`);
  if (promises.length) console.error(`promises: ${promises.length} due in ${version}, the version being built: remove what the line promises to remove, with the line, or give it a later release.`);
  else console.log(`promises: none due in ${version}`);
  return left.length || promises.length ? 1 : 0;
}

const self = fileURLToPath(import.meta.url);
const invoked = process.argv[1] ? resolve(process.argv[1]) : "";
if (process.platform === "win32" ? self.toLowerCase() === invoked.toLowerCase() : self === invoked) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    console.error(`old-names: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 2;
  }
}
