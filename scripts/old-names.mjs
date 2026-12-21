#!/usr/bin/env node
// The names of before 1.0.45 (embed-assistant in any spelling, and the short name ea) are gone since 1.0.56: no file
// of the repository writes one, except the files ALLOWED lists with the reason. This script renames the ones a change
// writes again to today's names, and fails when one is left that no rule renames (an alias to remove by hand).
// The same rules every time: a second run changes nothing.
//
//   node scripts/old-names.mjs             rename, then check: exit 1 and list each old name left
//   node scripts/old-names.mjs --check     check only: list each old name outside ALLOWED, exit 1 if any
//   node scripts/old-names.mjs --dry-run   list the files a rename would change, change nothing
//
// apps/server/test/oldNames.test.ts runs the check in CI.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * An old name: embed-assistant in any case and with any separator (or none), and the short name ea before - or _,
 * or as the first word of a camelCase name (eaName). Not inside a word (idea-board, area_code), nor in ga_.
 */
export const OLD = /[Ee][Mm][Bb][Ee][Dd][-_. ]?[Aa][Ss][Ss][Ii][Ss][Tt][Aa][Nn][Tt]|(?<![A-Za-z0-9_])(?:[Ee][Aa](?=[-_])|ea(?=[A-Z]))/g;

/**
 * The leftover of an alias, which no rename removes: a comment that names the release that was to remove it (1.0.48
 * for every one of them), or a name of the alias code removed in 1.0.56.
 */
export const ALIAS_MARK =
  /\b[Aa]lias(?:es)? until 1\.0\.\d+|\b[Uu]ntil 1\.0\.48\b|\b1\.0\.48 at the earliest\b|\b(?:withOldTokens|movePrefix|OLD_SALT|oldSaltKey|isOldSalt|OLD_ISSUER|OLD_AUDIENCE|OLD_STATE_COOKIE|OLD_CRAWLER_AGENT|OLD_DIGESTS_LOCK|OLD_LOCK_PREFIX|OLD_CHANNEL|OLD_CONV_CHANNEL|old_payload|olderServers|secretSaltMover|moveSecretsSalt)\b/g;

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
 * Files that may still write an old name, and why. Paths from the repository's root, with /. A string allows the whole
 * file; { why, lines } allows old names only on the lines `lines` matches (an alias's leftover is listed anywhere).
 */
export const ALLOWED = {
  "CHANGELOG.md": "history: the entries of past versions",
  "apps/server/migrations/001_init.sql": "history: a migration already applied is never edited",
  "changes/chore-nomi-vecchi-1055.md": "the release note of this removal, which names what it removes (folded into CHANGELOG.md at release)",
  "docs/guide/en/website-integration.md": { why: "the rows of the table that says what replaces each old name in a page", lines: /^\| / },
  "docs/guide/it/integrazione-sito.md": { why: "the same table, in Italian", lines: /^\| / },
  "docs/theming.md": { why: "the lines that say what the tokens and attributes were before 1.0.45", lines: /1\.0\.45/ },
  "apps/server/test/wireNames.test.ts": "tests that the old names are refused or no longer sent",
  "apps/server/test/sso.test.ts": "tests that the old keys, sessions and sign-in state are refused",
  "apps/server/test/smoke.test.ts": "tests that the old type declarations address answers 404",
  "apps/server/test/oldNames.test.ts": "the tests of this script, with an example of each spelling",
  "packages/widget/test/wireNames.test.ts": "tests that a page written for the old names gets nothing",
  "packages/widget/test/launcherLook.test.ts": "takes the old names out of the 1.0.46 snapshot",
  "packages/widget/test/fixtures/loader-1.0.46.json": "the widget as 1.0.46 drew it",
  "scripts/old-names.mjs": "this script",
};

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

/** Every old name outside ALLOWED: path, line, the name and the line's text. */
export function scanRepo(root) {
  const found = [];
  for (const path of repoFiles(root)) {
    const allowed = ALLOWED[path];
    if (typeof allowed === "string") continue;
    const text = read(root, path);
    if (text === null) continue;
    for (const f of findInText(text, allowed?.lines)) found.push({ path, ...f });
  }
  return found;
}

/** Renames the old names outside ALLOWED; returns the files changed (written unless dryRun). */
export function renameRepo(root, { dryRun = false } = {}) {
  const changed = [];
  for (const path of repoFiles(root)) {
    const allowed = ALLOWED[path];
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
    return 1;
  }
  console.log("old names: none left");
  return 0;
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
