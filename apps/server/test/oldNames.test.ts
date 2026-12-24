/**
 * What is over stays out of the repository (scripts/old-names.mjs). The names of before 1.0.45 (embed-assistant in any
 * spelling, and the short name ea) are no longer read since 1.0.59: no file writes them, except the ones the script lists
 * with the reason; `node scripts/old-names.mjs` renames a new one, or lists what is left to remove by hand. And what a
 * line says is «to be removed in X.Y.Z» is gone when X.Y.Z is built.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { ALIAS_MARK, ALLOWED, findInText, OLD, otherWordsInText, promisesInText, renameRepo, renameText, scanPromises, scanRepo, versionBeingBuilt } from "../../../scripts/old-names.mjs";

const REPO = join(import.meta.dirname, "..", "..", "..");
/** A repository of these files, removed after `use`. */
function repository<T>(files: Record<string, string>, use: (root: string) => T): T {
  const root = mkdtempSync(join(tmpdir(), "ga-old-names-"));
  try {
    execFileSync("git", ["init", "-q"], { cwd: root });
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    return use(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
const matches = (s: string) => [...s.matchAll(OLD)].map((m) => m[0]);

describe("names of before 1.0.45", () => {
  it("are written only where scripts/old-names.mjs says why", () => {
    expect(scanRepo(REPO).map((f: { path: string; line: number; name: string }) => `${f.path}:${f.line}: ${f.name}`)).toEqual([]);
  });

  it("are listed only for files that exist, each with its reason", () => {
    for (const [path, entry] of Object.entries(ALLOWED as Record<string, string | { why: string; lines: RegExp }>)) {
      // The folder of the notes is empty right after a release.
      if (!path.endsWith("/")) expect(existsSync(join(REPO, path)), path).toBe(true);
      expect(typeof entry === "string" ? entry : entry.why, path).toMatch(/\w{3,}/);
    }
  });

  it("are allowed in a document only on the lines its entry names", () => {
    const table = "| `window.EmbedAssistant` | `window.MAiA` |";
    expect(findInText(`Pages\n${table}`, /^\| /)).toEqual([]);
    expect(findInText(`Pages use window.EmbedAssistant\n${table}`, /^\| /).map((f: { line: number; name: string }) => `${f.line}:${f.name}`)).toEqual(["1:EmbedAssistant"]);
    // An alias's leftover is listed on any line.
    expect(findInText("| Until 1.0.48 the old ones still work |", /^\| /).map((f: { name: string }) => f.name)).toEqual(["Until 1.0.48"]);
  });

  it("are found in a file's name and in any file outside the list, and renamed there; the change notes may name them", () => {
    const files = { "package.json": '{"version":"1.0.58"}', "docs/ea-guide.md": "The widget.\n", "src/a.ts": "const x = 1;\nconst eaName = x;\n", "changes/fix-x.md": "`ea_admin_` is gone.\n", "CHANGELOG.md": "`embed-assistant`\n" };
    repository(files, (root) => {
      const found = () => scanRepo(root).map((f: { path: string; line: number; name: string }) => `${f.path}:${f.line}: ${f.name}`);
      expect(found()).toEqual(["docs/ea-guide.md:0: ea", "src/a.ts:2: ea"]);
      expect(renameRepo(root)).toEqual(["src/a.ts"]);
      expect(found()).toEqual(["docs/ea-guide.md:0: ea"]);
    });
  });

  it("are looked for in every folder: code, tests, kits, guides, scripts and workflows", () => {
    const paths = [".github/workflows/a.yml", "apps/server/src/a.ts", "apps/server/static/admin/a.js", "apps/server/test/a.test.ts", "deploy/helm/m-ai-a/values.yaml", "deploy/single-server/a.sh", "docs/a.md", "docs/guide/it/a.md", "e2e/a.spec.js", "packages/widget/src/a.ts", "scripts/a.mjs"];
    const files = { "package.json": '{"version":"1.0.58"}', ...Object.fromEntries(paths.map((p) => [p, "x\nEMBED_ASSISTANT_VERSION\n"])) };
    repository(files, (root) => expect(scanRepo(root).map((f: { path: string; line: number }) => `${f.path}:${f.line}`)).toEqual(paths.map((p) => `${p}:2`)));
  });

  it("are found in each spelling, and not in words that only contain the letters", () => {
    for (const s of ["embed-assistant", "embed_assistant", "EmbedAssistant", "embedAssistant", "EMBED_ASSISTANT", "Embed Assistant", "embed.assistant", "--ea-bg", "data-ea-x", "ea_admin_", "EA-Signature", "$EA_VERSION", "eaWidget", "eaURL", "Ea-x",
      "setEaToken(x)", "const OLD_EA_KEY", "__ea_token", "my_ea_x", "ea\\_admin\\_", "[data-ea]", "/ea/", "ea:chat", "the short name `ea`", "embed%20assistant", "embed\\_assistant", "embed\u2011assistant", "embed \u2013 assistant",
      "embed  assistant", "embed\nassistant", " * the embed\n * assistant", "/embed[-_]assistant/", '"embed" + "-assistant"']) {
      expect(matches(s), s).not.toEqual([]);
    }
    for (const s of ["idea-board", "area_code", "embedding", "ga_admin_", "MEDIA_TYPE", "readerA", "Korea-based", "tea_time", "ea", "each", "earlier", "forEach", "const ea = await read()", "ea.style", "eu tu el ea noi", "el/ea", "[eb, ea]", "Embed the assistant"]) {
      expect(matches(s), s).toEqual([]);
    }
  });

  it("are renamed to today's names in each spelling the rules know", () => {
    const cases: [string, string][] = [
      ["window.EmbedAssistant(\"open\")", "window.MAiA(\"open\")"],
      ["window.__embedAssistantMount", "window.__mAiAMount"],
      ["EMBED_ASSISTANT_VERSION=1", "M_AI_A_VERSION=1"],
      ["POSTGRES_DB=embed_assistant", "POSTGRES_DB=m_ai_a"],
      ["ghcr.io/kukutx/embed-assistant:1.0.56", "ghcr.io/kukutx/m-ai-a:1.0.56"],
      ["the Embed Assistant console", "the m-ai-a console"],
      [".ea-launcher { color: var(--ea-accent, #000) }", ".ga-launcher { color: var(--ga-accent, #000) }"],
      ["<div data-ea-scheme=\"dark\">", "<div data-ga-scheme=\"dark\">"],
      ["ea_admin_abc ea_mcp_abc ea_cs_abc", "ga_admin_abc ga_mcp_abc ga_cs_abc"],
      ["EA-Signature: t=1 Ea-User-Id: 7", "GA-Signature: t=1 Ga-User-Id: 7"],
      ["echo $EA_VERSION", "echo $GA_VERSION"],
      ["const eaName = 1;", "const gaName = 1;"],
    ];
    for (const [before, after] of cases) {
      expect(renameText(before), before).toBe(after);
      // Nothing is left, and a second run changes nothing.
      expect(findInText(renameText(before)), before).toEqual([]);
      expect(renameText(after), after).toBe(after);
    }
  });

  it("leaves other products' names and unknown spellings, which the check lists", () => {
    expect(renameText("dnf install ea-nodejs22")).toBe("dnf install ea-nodejs22");
    expect(findInText("dnf install ea-nodejs22")).toEqual([]);
    // Nor letters that fall so in an integrity hash.
    const hash = "integrity: sha512-aB3/eaXy9+eaQ0Ea1kEaZzPq+/ea/Lm0123456789AbCdEfGh==";
    expect(findInText(hash)).toEqual([]);
    expect(renameText(hash)).toBe(hash);
    // A spelling no rule knows stays, and is listed with its line for a hand fix.
    expect(renameText("eA-x and embed.assistant")).toBe("eA-x and embed.assistant");
    expect(findInText("ok\neA-x and embed.assistant").map((f: { line: number; name: string }) => `${f.line}:${f.name}`)).toEqual(["2:eA", "2:embed.assistant"]);
  });

  it("list an alias's leftover comment, which a rename cannot remove", () => {
    const left = "headers[`ga-${k}`] = headers[`ga-${k}`]; // alias until 1.0.48";
    expect([...left.matchAll(ALIAS_MARK)].length).toBe(1);
    expect(findInText(left).map((f: { name: string }) => f.name)).toEqual(["alias until 1.0.48"]);
    // Also as a comment block opens it, or says when the aliases end.
    expect(findInText(" * Alias until 1.0.48: what the widget kept in this browser").map((f: { name: string }) => f.name)).toEqual(["Alias until 1.0.48"]);
    expect(findInText("// until 1.0.48 at the earliest the old ones are aliases").map((f: { name: string }) => f.name)).toEqual(["until 1.0.48"]);
    expect(findInText("<!-- aliases until 1.0.50 -->").map((f: { name: string }) => f.name)).toEqual(["aliases until 1.0.50"]);
    // And the alias code's own names, which a merge could bring back without its comment.
    for (const name of ["withOldTokens", "movePrefix", "OLD_SALT", "oldSaltKey", "OLD_CHANNEL", "OLD_LOCK_PREFIX", "secretSaltMover"]) {
      expect(findInText(`const x = ${name}(y);`).map((f: { name: string }) => f.name), name).toEqual([name]);
    }
    expect(findInText("/** The old page API: removed in 1.0.48 at the earliest. */").map((f: { name: string }) => f.name)).toEqual(["1.0.48 at the earliest"]);
    // Other mentions of a version are not.
    expect(findInText("1: until 1.0.45 (not in the hash)")).toEqual([]);
    expect(findInText("/** Styles of the floating button (1.0.48): see launcherStyle. */")).toEqual([]);
  });
});

describe("what is to be removed in a release", () => {
  type Found = { path: string; line: number; name: string };
  const listed = (found: Found[]) => found.map((f) => `${f.path}:${f.line}: ${f.name}`);

  it("is gone when that release is built", () => {
    expect(listed(scanPromises(REPO))).toEqual([]);
  });

  it("is due in that release and after it, not before", () => {
    const text = "/** The old field: to be removed in 1.0.60. */\nexport const old = 1;\n// To be removed in 1.1.0 with its reader.\n";
    const due = (version: string) => promisesInText(text, version).map((f: Found) => `${f.line}: ${f.name}`);
    expect(due("1.0.59")).toEqual([]);
    expect(due("1.0.60")).toEqual(["1: to be removed in 1.0.60"]);
    expect(due("1.0.61")).toEqual(["1: to be removed in 1.0.60"]);
    expect(due("1.1.0")).toEqual(["1: to be removed in 1.0.60", "3: To be removed in 1.1.0"]);
    expect(due("2.0.0")).toHaveLength(2);
    // 1.0.100 comes after 1.0.60, not before; 1.1 is 1.1.0.
    expect(due("1.0.100")).toEqual(["1: to be removed in 1.0.60"]);
    expect(promisesInText("to be removed in 1.1", "1.0.59")).toEqual([]);
    expect(promisesInText("to be removed in 1.1", "1.1.0")).toHaveLength(1);
  });

  it("is read over two lines of a comment, in scripts and pages, and in Italian", () => {
    for (const text of [" * kept for older clients (to be removed in\n * 1.0.60)", "// to be\n// removed in 1.0.60", "x=1  # to be removed in v1.0.60", "<!-- to be removed in 1.0.60 -->", "Il campo resta (da togliere nella 1.0.60)."]) {
      expect(promisesInText(text, "1.0.60"), text).toHaveLength(1);
      expect(promisesInText(text, "1.0.59"), text).toEqual([]);
    }
  });

  it("is not read in prose that tells what was so before", () => {
    for (const text of ["Until 1.0.54 the texts were longer.", "The old field was removed in 1.0.50.", "above it until 1.0.59", "Fino alla 1.0.58 era diverso.", "The key is to be removed on saving.", "documents to be removed in 3 days"]) {
      expect(promisesInText(text, "1.0.59"), text).toEqual([]);
    }
  });

  it("is asked to take the one form when a later version is named in other words, never for a version of before", () => {
    const words = ["Kept until 1.0.61.", "The old field is removed in 1.0.61.", "Remove with 1.0.61", "// To be dropped in version 1.0.61", "To be removed with 1.0.61", "deprecated, gone in `1.0.61`", "resta fino alla 1.0.61", "da rimuovere nella 1.0.61", "da togliere con la 1.0.61", "until 1.1"];
    for (const text of words) {
      expect(otherWordsInText(text, "1.0.59"), text).toHaveLength(1);
      expect(promisesInText(text, "1.1.0"), text).toEqual([]);
      // Once that version is out, the same words tell what was so before.
      expect(otherWordsInText(text, "1.1.0"), text).toEqual([]);
    }
    for (const text of ["To be removed in 1.0.61.", " * (to be removed in\n * 1.0.61)", "da togliere nella 1.0.61", "removed in 2.0.0 of the library", "wait until 1.5s", "since 1.0.61", "until 1.0.58 it was 1.0.61"]) expect(otherWordsInText(text, "1.0.59"), text).toEqual([]);
    repository({ "package.json": '{"version":"1.0.59"}', "CHANGELOG.md": "Read until 1.0.70.\n", "docs/a.md": "Read until 1.0.70.\n" }, (root) => expect(listed(scanPromises(root))).toEqual(["docs/a.md:1: until 1.0.70"]));
  });

  it("is looked for in code, scripts, kits and guides, not in the change log, the notes and the migrations", () => {
    const line = "to be removed in 1.0.59\n";
    const paths = ["apps/server/src/a.ts", "deploy/kit/install.sh", "docs/guide/en/a.md", "scripts/a.mjs"];
    const history = ["docs/guide/it/novita.md", "changes/fix-a.md", "apps/server/migrations/200_a.sql"];
    const files = { "package.json": '{"version":"1.0.58"}', "CHANGELOG.md": `# Changelog\n\n## 1.0.58\n\n- ${line}`, ...Object.fromEntries([...paths, ...history].map((p) => [p, line])) };
    repository(files, (root) => expect(listed(scanPromises(root))).toEqual(paths.map((p) => `${p}:1: to be removed in 1.0.59`)));
  });

  it("goes by the version in the making: package.json's, or the next one once it has notes or its section", () => {
    const version = (changelog: string, notes: Record<string, string> = {}) => repository({ "package.json": '{"version":"1.0.58"}', "CHANGELOG.md": changelog, ...notes }, versionBeingBuilt);
    expect(version("## 1.0.58\n")).toBe("1.0.58");
    expect(version("## 1.0.58\n", { "changes/fix-a.md": "### Fixes\n\n- **A.**\n" })).toBe("1.0.59");
    // Folded, before package.json is raised; and a version that raises another number.
    expect(version("## 1.0.59 (Unreleased)\n\n## 1.0.58\n")).toBe("1.0.59");
    expect(version("## 1.1.0 (Unreleased)\n\n## 1.0.58\n", { "changes/fix-a.md": "" })).toBe("1.1.0");
  });
});
