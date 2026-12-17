/**
 * Change notes and their fold at release (scripts/fold-changes.mjs): into CHANGELOG.md, and their Italian part for
 * customers («## Per i clienti») into docs/guide/it/novita.md. A pull request adds changes/<branch>.md instead of
 * editing CHANGELOG.md. The notes in the repository are checked here on every CI run (names, headings, no empty
 * bullets; a note that changes something for users but says nothing for customers is a warning, not a failure) and
 * must fold into the repository's files; the fold is tested on fixed texts: each bullet under its heading, in the
 * notes' order, the rest of the file byte for byte, a second run a no-op.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CUSTOMER_HEADINGS, CUSTOMER_NOTES, FoldError, HEADINGS, NOTE_NAME, foldChangelog, foldCustomerNotes, foldRepository, noteFileName, parseNote, readNotes } from "../../../scripts/fold-changes.mjs";

const REPO = join(import.meta.dirname, "..", "..", "..");
const SCRIPT = join(REPO, "scripts", "fold-changes.mjs");

type Section = { heading: string; items: string[][] };
type Note = { file: string; name: string; sections: Section[]; customer: Section[] | null };
const note = (name: string, text: string): Note => {
  const { sections, customer, problems } = parseNote(text) as { sections: Section[]; customer: Section[] | null; problems: string[] };
  expect(problems).toEqual([]);
  return { file: name, name, sections, customer };
};
const problemsOf = (text: string): string[] => parseNote(text).problems;

/** A changelog with two releases and no Unreleased section. */
const BASE = [
  "# Changelog",
  "",
  "Intro.",
  "",
  "## 1.0.54",
  "",
  "### Changed",
  "",
  "- **Old change.**",
  "",
  "### Fixes",
  "",
  "- **Old fix.**",
  "  - a detail",
  "",
  "## 1.0.53",
  "",
  "- Flat bullet of an old release.",
  "",
].join("\n");
const FROM_RELEASE = BASE.slice(BASE.indexOf("## 1.0.54"));

const A = "### Before you upgrade\n\n- **Migration 080** adds a column.\n\n### New\n\n- **A new.**\n  - nested point\n";
const B = "### New\n\n- **B new.**\n\n### Fixes\n\n- **B fix one.**\n- **B fix two.**\n  More about it.\n";
const C = "### Changed\n\n- **C changed.**\n";
// The same with a part for customers, and one that says there is nothing for them.
const IT_A = A + "\n## Per i clienti\n\n### Prima di aggiornare\n\n- **Prima.**\n\n### Novità\n\n- **A novità.**\n";
const IT_B = B + "\n## Per i clienti\n\n### Correzioni\n\n- **B correzione.**\n";
const NONE = C + "\n## Per i clienti\n";

/** The customers' notes as the repository starts them, and with one release. */
const IT_EMPTY = "# Novità per i clienti\n\nIntro.\n";
const IT_BASE = "# Novità per i clienti\n\nIntro.\n\n## 1.0.54\n\n### Correzioni\n\n- **Vecchia correzione.**\n";

/** A temporary repository: CHANGELOG.md, the notes in changes/, the customers' notes and scripts/fold-changes.mjs when given. */
function repo(changelog: string, notes: Record<string, string> | null, { script = false, customers }: { script?: boolean; customers?: string } = {}): string {
  const root = mkdtempSync(join(tmpdir(), "m-ai-a-notes-"));
  writeFileSync(join(root, "CHANGELOG.md"), changelog);
  if (customers !== undefined) {
    mkdirSync(join(root, "docs", "guide", "it"), { recursive: true });
    writeFileSync(join(root, CUSTOMER_NOTES), customers);
  }
  if (notes) {
    mkdirSync(join(root, "changes"));
    for (const [name, text] of Object.entries(notes)) writeFileSync(join(root, "changes", name), text);
  }
  if (script) {
    mkdirSync(join(root, "scripts"));
    copyFileSync(SCRIPT, join(root, "scripts", "fold-changes.mjs"));
  }
  return root;
}
const changelogOf = (root: string) => readFileSync(join(root, "CHANGELOG.md"), "utf8");
const customersOf = (root: string) => readFileSync(join(root, CUSTOMER_NOTES), "utf8");
const notesIn = (root: string) => (existsSync(join(root, "changes")) ? readdirSync(join(root, "changes")).sort() : []);

describe("the repository's change notes", () => {
  it("are named after their branch and hold only the four headings, each with bullets", () => {
    const { problems, warnings } = readNotes(join(REPO, "changes"));
    expect(problems).toEqual([]);
    // For now a warning only: a note that changes something for users and says nothing for customers.
    if (warnings.length > 0) console.warn(`Change notes without a part for customers:\n${warnings.join("\n")}`);
  });

  it("fold into CHANGELOG.md and the customers' notes, which keep every release as they are", () => {
    const { notes } = readNotes(join(REPO, "changes"));
    const released = (t: string) => t.slice(Math.max(0, t.search(/^## \d+\.\d+\.\d+\s*$/m)));
    const before = readFileSync(join(REPO, "CHANGELOG.md"), "utf8");
    const folded = foldChangelog(before, notes);
    expect(released(folded.text)).toBe(released(before));
    const customers = readFileSync(join(REPO, CUSTOMER_NOTES), "utf8");
    const forCustomers = foldCustomerNotes(customers, notes, { version: folded.version });
    expect(customers.startsWith("# Novità per i clienti\n")).toBe(true);
    if (/^## \d+\.\d+\.\d+\s*$/m.test(customers)) expect(released(forCustomers.text)).toBe(released(customers));
  });

  it("are named from the branch with every / as -", () => {
    expect(noteFileName("feat/console-n3-assistenti")).toBe("feat-console-n3-assistenti.md");
    expect(noteFileName("dependabot/npm_and_yarn/vite-7.1.2")).toBe("dependabot-npm_and_yarn-vite-7.1.2.md");
    expect(NOTE_NAME.test(noteFileName("release/1.0.55"))).toBe(true);
    expect(HEADINGS).toEqual(["Before you upgrade", "New", "Changed", "Fixes"]);
    expect(CUSTOMER_HEADINGS).toEqual(["Prima di aggiornare", "Novità", "Modifiche", "Correzioni"]);
  });
});

describe("a note", () => {
  it("is read as its headings with their bullets, nested lines included", () => {
    expect(parseNote(A + "\n### Fixes\n\n- **A fix.**\n\n- **Loose list.**\n")).toEqual({
      sections: [
        { heading: "Before you upgrade", items: [["- **Migration 080** adds a column."]] },
        { heading: "New", items: [["- **A new.**", "  - nested point"]] },
        { heading: "Fixes", items: [["- **A fix.**"], ["- **Loose list.**"]] },
      ],
      customer: null,
      problems: [],
    });
    // Saved on Windows: a byte-order mark, CRLF, spaces at the ends of lines.
    expect(parseNote("\uFEFF### Fixes  \r\n\r\n- **Fix.**  \r\n  More.\r\n")).toEqual({ sections: [{ heading: "Fixes", items: [["- **Fix.**", "  More."]] }], customer: null, problems: [] });
  });

  it("may hold only the four headings", () => {
    expect(problemsOf("### Added\n\n- x\n")).toEqual([
      "line 1: «### Added» is not a heading a note may have (### Before you upgrade, ### New, ### Changed, ### Fixes; for customers, in Italian, under ## Per i clienti)",
    ]);
    expect(problemsOf("### new\n\n- x\n")[0]).toMatch(/^line 1: «### new» is not a heading/);
    expect(problemsOf("## 1.0.55\n\n### New\n\n- x\n")[0]).toMatch(/^line 1: «## 1.0.55» is not a heading/);
    expect(problemsOf("### New\n\n- x\n\n#### Detail\n\n- y\n")).toEqual([expect.stringMatching(/^line 5: «#### Detail» is not a heading/)]);
    expect(problemsOf("### New\n\n- x\n  ### Inside a bullet\n")).toEqual([expect.stringMatching(/^line 4: «### Inside a bullet» is not a heading/)]);
    expect(problemsOf("# Title\n")).toEqual([expect.stringMatching(/«# Title» is not a heading/)]);
  });

  it("gives each heading once, in the changelog's order", () => {
    expect(problemsOf("### Fixes\n\n- x\n\n### New\n\n- y\n")).toEqual([
      "line 5: ### New comes after ### Fixes: the order is ### Before you upgrade, ### New, ### Changed, ### Fixes",
    ]);
    expect(problemsOf("### New\n\n- x\n\n### New\n\n- y\n")).toEqual(["line 5: ### New is there twice: put all its bullets under one"]);
  });

  it("has bullets under every heading, none of them empty", () => {
    expect(problemsOf("### New\n\n### Fixes\n\n- y\n")).toEqual(["### New has no bullets"]);
    expect(problemsOf("### Fixes\n")).toEqual(["### Fixes has no bullets"]);
    expect(problemsOf("### New\n\n- \n- y\n")).toEqual(["line 3: empty bullet"]);
    expect(problemsOf("### New\n\n-\n")).toEqual(["line 3: empty bullet", "### New has no bullets"]);
    expect(problemsOf("### New\n\n- x\n  - \n")).toEqual(["line 4: empty bullet"]);
    expect(problemsOf("### New\n\n- x\n    1.\n")).toEqual(["line 4: empty bullet"]);
  });

  it("holds bullets only, starting with «- »", () => {
    expect(problemsOf("### New\n\n* x\n")).toEqual(["line 3: a bullet starts with «- »", "### New has no bullets"]);
    expect(problemsOf("### New\n\n- x\n1. y\n")).toEqual(["line 4: a bullet starts with «- »"]);
    expect(problemsOf("### New\n\nSome prose.\n\n- x\n")).toEqual([expect.stringMatching(/^line 3: text outside a bullet/)]);
    expect(problemsOf("### New\n\n- x\nlazy continuation\n")).toEqual([expect.stringMatching(/^line 4: text outside a bullet/)]);
    expect(problemsOf("Intro.\nMore intro.\n\n### New\n\n- x\n")).toEqual([
      "line 1: text before the first heading: a note starts with one of ### Before you upgrade, ### New, ### Changed, ### Fixes",
    ]);
    expect(problemsOf("")).toEqual([expect.stringMatching(/^no heading/)]);
    expect(problemsOf("\n\n")).toEqual([expect.stringMatching(/^no heading/)]);
  });
});

describe("a note's part for customers", () => {
  it("is read after the changelog's headings, under ## Per i clienti; empty, it says there is nothing for them", () => {
    expect(parseNote(IT_A)).toEqual({
      sections: [
        { heading: "Before you upgrade", items: [["- **Migration 080** adds a column."]] },
        { heading: "New", items: [["- **A new.**", "  - nested point"]] },
      ],
      customer: [
        { heading: "Prima di aggiornare", items: [["- **Prima.**"]] },
        { heading: "Novità", items: [["- **A novità.**"]] },
      ],
      problems: [],
    });
    expect(parseNote(NONE)).toEqual({ sections: [{ heading: "Changed", items: [["- **C changed.**"]] }], customer: [], problems: [] });
  });

  it("holds the four Italian headings only, in order, each with bullets, and comes once, after the others", () => {
    const ORDER_IT = "### Prima di aggiornare, ### Novità, ### Modifiche, ### Correzioni";
    expect(problemsOf("### Novità\n\n- x\n")).toEqual([
      "line 1: «### Novità» is not a heading a note may have (### Before you upgrade, ### New, ### Changed, ### Fixes; for customers, in Italian, under ## Per i clienti)",
    ]);
    expect(problemsOf(C + "\n## Per i clienti\n\n### Fixes\n\n- x\n")).toEqual([`line 7: «### Fixes» is not a heading of ## Per i clienti (${ORDER_IT})`]);
    expect(problemsOf(C + "\n## Per i clienti\n\n### Correzioni\n\n- x\n\n### Novità\n\n- y\n")).toEqual([
      `line 11: ### Novità comes after ### Correzioni: the order is ${ORDER_IT}`,
    ]);
    expect(problemsOf(C + "\n## Per i clienti\n\n### Novità\n\n- \n")).toEqual(["line 9: empty bullet", "### Novità has no bullets"]);
    expect(problemsOf(C + "\n## Per i clienti\n\nNiente.\n")).toEqual([`line 7: text under ## Per i clienti before its first heading (${ORDER_IT})`]);
    expect(problemsOf(C + "\n## Per i clienti\n\n### Novità\n\n- x\n\n## Per i clienti\n")).toEqual(["line 11: ## Per i clienti is there twice"]);
    expect(problemsOf("## Per i clienti\n\n### Novità\n\n- x\n")).toEqual([
      "line 1: ## Per i clienti comes after the changelog's headings (### Before you upgrade, ### New, ### Changed, ### Fixes)",
    ]);
  });
});

describe("the notes of a folder", () => {
  it("are none when the folder is missing or empty", () => {
    expect(readNotes(join(tmpdir(), "m-ai-a-no-such-folder"))).toEqual({ notes: [], problems: [], warnings: [] });
    const root = repo(BASE, {});
    expect(readNotes(join(root, "changes"))).toEqual({ notes: [], problems: [], warnings: [] });
  });

  it("are files named after a branch, in the order of their names", () => {
    const root = repo(BASE, { "fix-b.md": B, "feat-a.md": A, "Feat-Upper.md": C, "feat x.md": C, "notes.txt": C, ".gitkeep": "", "bad.md": "### Added\n\n- x\n" });
    mkdirSync(join(root, "changes", "sub"));
    const { notes, problems } = readNotes(join(root, "changes"));
    expect(notes.map((n: Note) => n.name)).toEqual(["bad.md", "feat-a.md", "fix-b.md"]);
    expect(problems).toEqual([
      expect.stringMatching(/^changes\/\.gitkeep: a note is named after its branch/),
      expect.stringMatching(/^changes\/Feat-Upper\.md: a note is named after its branch/),
      expect.stringMatching(/^changes\/bad\.md: line 1: «### Added» is not a heading/),
      expect.stringMatching(/^changes\/feat x\.md: a note is named after its branch/),
      expect.stringMatching(/^changes\/notes\.txt: a note is named after its branch/),
      "changes/sub: only note files go in changes/, no folders or links",
    ]);
  });

  it("name as a warning each note for users that says nothing for customers", () => {
    const root = repo(BASE, { "a.md": IT_A, "b.md": B, "c.md": NONE, "d.md": "### Before you upgrade\n\n- **For whoever upgrades.**\n", "e.md": "### Added\n\n- x\n" });
    const { problems, warnings } = readNotes(join(root, "changes"));
    expect(problems).toEqual([expect.stringMatching(/^changes\/e\.md: /)]);
    expect(warnings).toEqual(["changes/b.md: no «## Per i clienti»: say in Italian what changes for customers, or leave the section empty when nothing does"]);
  });
});

describe("folding the notes into CHANGELOG.md", () => {
  it("creates the next version's Unreleased section above the newest release, headings in order, notes by name", () => {
    const r = foldChangelog(BASE, [note("a-feat.md", A), note("b-fix.md", B), note("c-chore.md", C)]);
    expect(r).toMatchObject({ version: "1.0.55", created: true, added: 6, skipped: 0 });
    expect(r.text).toBe(
      [
        "# Changelog",
        "",
        "Intro.",
        "",
        "## 1.0.55 (Unreleased)",
        "",
        "### Before you upgrade",
        "",
        "- **Migration 080** adds a column.",
        "",
        "### New",
        "",
        "- **A new.**",
        "  - nested point",
        "- **B new.**",
        "",
        "### Changed",
        "",
        "- **C changed.**",
        "",
        "### Fixes",
        "",
        "- **B fix one.**",
        "- **B fix two.**",
        "  More about it.",
        "",
        FROM_RELEASE,
      ].join("\n"),
    );
    // The section takes another version only when asked, and only a newer one.
    expect(foldChangelog(BASE, [note("c.md", C)], { version: "1.1.0" }).text).toContain("Intro.\n\n## 1.1.0 (Unreleased)\n\n### Changed\n\n- **C changed.**\n\n## 1.0.54\n");
    expect(() => foldChangelog(BASE, [note("c.md", C)], { version: "1.0.54" })).toThrow(/not newer than the newest release, 1\.0\.54/);
    expect(() => foldChangelog(BASE, [note("c.md", C)], { version: "1.0" })).toThrow(FoldError);
  });

  it("adds to an existing Unreleased section after its bullets, keeps its other headings and leaves out bullets already there", () => {
    const existing = [
      "# Changelog",
      "",
      "## 1.0.55 (Unreleased)",
      "",
      "### Before you upgrade",
      "",
      "- **Already there.**",
      "",
      "### Fixes",
      "",
      "- **Fix already there.**",
      "  - its detail",
      "",
      "### Rolling back to 1.0.54",
      "",
      "- Written at release.",
      "",
      "## 1.0.54",
      "",
      "- Old.",
      "",
    ].join("\n");
    const n1 = note("n1.md", "### New\n\n- **N1 new.**\n\n### Fixes\n\n- **N1 fix.**\n");
    const n2 = note("n2.md", "### Changed\n\n- **N2 changed.**\n\n### Fixes\n\n- **Fix already there.**\n  - its detail\n");
    const r = foldChangelog(existing, [n1, n2]);
    expect(r).toMatchObject({ version: "1.0.55", created: false, added: 3, skipped: 1 });
    expect(r.text).toBe(
      [
        "# Changelog",
        "",
        "## 1.0.55 (Unreleased)",
        "",
        "### Before you upgrade",
        "",
        "- **Already there.**",
        "",
        "### New",
        "",
        "- **N1 new.**",
        "",
        "### Changed",
        "",
        "- **N2 changed.**",
        "",
        "### Fixes",
        "",
        "- **Fix already there.**",
        "  - its detail",
        "- **N1 fix.**",
        "",
        "### Rolling back to 1.0.54",
        "",
        "- Written at release.",
        "",
        "## 1.0.54",
        "",
        "- Old.",
        "",
      ].join("\n"),
    );
    // A second fold of the same notes changes nothing.
    expect(foldChangelog(r.text, [n1, n2])).toMatchObject({ text: r.text, added: 0, skipped: 4 });
    // The section keeps its version: another one is refused.
    expect(() => foldChangelog(existing, [n1], { version: "1.0.56" })).toThrow(/already has "## 1\.0\.55 \(Unreleased\)"/);
  });

  it("puts a heading the section lacks right after the last of the four before it, or first", () => {
    const head = "# Changelog\n\n## 1.0.55 (Unreleased)\n\n";
    const tail = "\n## 1.0.54\n\n- Old.\n";
    const known = head + "### Known issues\n\n- **One.**\n" + tail;
    expect(foldChangelog(known, [note("f.md", "### Fixes\n\n- **F.**\n")]).text).toBe(head + "### Fixes\n\n- **F.**\n\n### Known issues\n\n- **One.**\n" + tail);
    const between = head + "### Before you upgrade\n\n- **B.**\n\n### Dependencies\n\n- **D.**\n\n### Fixes\n\n- **F.**\n" + tail;
    expect(foldChangelog(between, [note("c.md", C)]).text).toBe(
      head + "### Before you upgrade\n\n- **B.**\n\n### Changed\n\n- **C changed.**\n\n### Dependencies\n\n- **D.**\n\n### Fixes\n\n- **F.**\n" + tail,
    );
    const flat = head + "- An old-style bullet.\n" + tail;
    expect(foldChangelog(flat, [note("f.md", "### Fixes\n\n- **F.**\n")]).text).toBe(head + "- An old-style bullet.\n\n### Fixes\n\n- **F.**\n" + tail);
    const empty = head + "### Fixes\n" + tail;
    expect(foldChangelog(empty, [note("f.md", "### Fixes\n\n- **F.**\n")]).text).toBe(head + "### Fixes\n\n- **F.**\n" + tail);
  });

  it("works at the end of the file, with no release yet, and keeps CRLF line ends", () => {
    const only = "# Changelog\n\n## 1.0.0 (Unreleased)\n\n### New\n\n- **First.**\n";
    const notes = [note("x.md", "### New\n\n- **Second.**\n\n### Fixes\n\n- **F.**\n")];
    expect(foldChangelog(only, notes).text).toBe("# Changelog\n\n## 1.0.0 (Unreleased)\n\n### New\n\n- **First.**\n- **Second.**\n\n### Fixes\n\n- **F.**\n");
    expect(() => foldChangelog("# Changelog\n", notes)).toThrow(/no released version to count from: give --version/);
    expect(foldChangelog("# Changelog\n", notes, { version: "0.1.0" }).text).toBe("# Changelog\n\n## 0.1.0 (Unreleased)\n\n### New\n\n- **Second.**\n\n### Fixes\n\n- **F.**\n");
    const crlf = BASE.replaceAll("\n", "\r\n");
    const { text } = foldChangelog(crlf, [note("b.md", B)]);
    expect(text).not.toMatch(/(?<!\r)\n/);
    expect(text.endsWith(FROM_RELEASE.replaceAll("\n", "\r\n"))).toBe(true);
  });

  it("refuses a changelog whose Unreleased section is not the first version, or is there twice", () => {
    const below = "# Changelog\n\n## 1.0.54\n\n- Old.\n\n## 1.0.55 (Unreleased)\n\n- New.\n";
    expect(() => foldChangelog(below, [note("c.md", C)])).toThrow(/is below "## 1\.0\.54": the \(Unreleased\) section is the first version/);
    const twice = "# Changelog\n\n## 1.0.56 (Unreleased)\n\n## 1.0.55 (Unreleased)\n\n## 1.0.54\n";
    expect(() => foldChangelog(twice, [note("c.md", C)])).toThrow(/2 "\(Unreleased\)" sections \(lines 3, 5\)/);
  });

  it("changes nothing without notes", () => {
    expect(foldChangelog(BASE, [])).toEqual({ text: BASE, version: undefined, created: false, added: 0, skipped: 0 });
    for (const root of [repo(BASE, null), repo(BASE, {})]) {
      expect(foldRepository(root)).toMatchObject({ problems: [], notes: [], written: false });
      expect(changelogOf(root)).toBe(BASE);
    }
  });
});

describe("folding the part for customers into their notes", () => {
  const expected = [
    "## 1.0.55 (in preparazione)",
    "",
    "### Prima di aggiornare",
    "",
    "- **Prima.**",
    "",
    "### Novità",
    "",
    "- **A novità.**",
    "",
    "### Correzioni",
    "",
    "- **B correzione.**",
  ].join("\n");

  it("takes CHANGELOG.md's version, at the end of a file with no release yet or above the newest release", () => {
    const notes = [note("a.md", IT_A), note("b.md", IT_B), note("c.md", NONE)];
    expect(foldCustomerNotes(IT_EMPTY, notes, { version: "1.0.55" })).toEqual({ text: `${IT_EMPTY}\n${expected}\n`, version: "1.0.55", created: true, added: 3, skipped: 0 });
    const r = foldCustomerNotes(IT_BASE, notes, { version: "1.0.55" });
    expect(r.text).toBe(`${IT_EMPTY}\n${expected}\n\n${IT_BASE.slice(IT_BASE.indexOf("## 1.0.54"))}`);
    expect(foldCustomerNotes(r.text, notes, { version: "1.0.55" })).toMatchObject({ text: r.text, added: 0, skipped: 3 });
    expect(() => foldCustomerNotes(r.text, notes, { version: "1.0.56" })).toThrow(`${CUSTOMER_NOTES} already has "## 1.0.55 (in preparazione)", not 1.0.56`);
    expect(foldCustomerNotes(IT_BASE, [note("b.md", B), note("c.md", NONE)], { version: "1.0.55" })).toMatchObject({ text: IT_BASE, added: 0 });
  });
});

describe("the fold in a repository", () => {
  it("writes CHANGELOG.md and deletes the notes; a second run does nothing", () => {
    const root = repo(BASE, { "b-fix.md": B, "a-feat.md": A });
    const r = foldRepository(root);
    expect(r).toMatchObject({ problems: [], written: true, added: 5, version: "1.0.55" });
    expect(changelogOf(root)).toBe(foldChangelog(BASE, [note("a-feat.md", A), note("b-fix.md", B)]).text);
    expect(notesIn(root)).toEqual([]);
    const after = changelogOf(root);
    expect(foldRepository(root)).toMatchObject({ problems: [], notes: [], written: false });
    expect(changelogOf(root)).toBe(after);
  });

  it("after a run cut short (written but notes not deleted), adds nothing twice and deletes the notes", () => {
    const folded = foldChangelog(BASE, [note("a-feat.md", A), note("b-fix.md", B)]).text;
    const root = repo(folded, { "b-fix.md": B, "a-feat.md": A });
    expect(foldRepository(root)).toMatchObject({ problems: [], written: true, added: 0, skipped: 5 });
    expect(changelogOf(root)).toBe(folded);
    expect(notesIn(root)).toEqual([]);
  });

  it("in a dry run, and when a note has a problem, writes and deletes nothing", () => {
    const root = repo(BASE, { "b-fix.md": B, "a-feat.md": A });
    const dry = foldRepository(root, { dryRun: true });
    expect(dry).toMatchObject({ problems: [], written: false, added: 5 });
    expect(dry.text).toContain("## 1.0.55 (Unreleased)");
    expect(changelogOf(root)).toBe(BASE);
    expect(notesIn(root)).toEqual(["a-feat.md", "b-fix.md"]);

    const bad = repo(BASE, { "a-feat.md": A, "b-bad.md": "### New\n\n- \n" });
    expect(foldRepository(bad)).toMatchObject({ problems: ["changes/b-bad.md: line 3: empty bullet", "changes/b-bad.md: ### New has no bullets"], written: false });
    expect(changelogOf(bad)).toBe(BASE);
    expect(notesIn(bad)).toEqual(["a-feat.md", "b-bad.md"]);

    const twice = "# Changelog\n\n## 1.0.56 (Unreleased)\n\n## 1.0.55 (Unreleased)\n\n## 1.0.54\n";
    const broken = repo(twice, { "a-feat.md": A });
    expect(foldRepository(broken)).toMatchObject({ problems: [expect.stringMatching(/2 "\(Unreleased\)" sections/)], written: false });
    expect(changelogOf(broken)).toBe(twice);
    expect(notesIn(broken)).toEqual(["a-feat.md"]);
  });

  it("writes the customers' bullets into their notes under CHANGELOG.md's version, and leaves the file alone when there are none", () => {
    const root = repo(BASE, { "a.md": IT_A, "b.md": IT_B, "c.md": NONE }, { customers: IT_BASE });
    const r = foldRepository(root);
    expect(r).toMatchObject({ problems: [], warnings: [], written: true, version: "1.0.55", added: 6, customer: { version: "1.0.55", created: true, added: 3 } });
    expect(changelogOf(root)).toBe(foldChangelog(BASE, [note("a.md", A), note("b.md", B), note("c.md", C)]).text);
    expect(customersOf(root)).toBe(`${IT_EMPTY}\n${["## 1.0.55 (in preparazione)", "", "### Prima di aggiornare", "", "- **Prima.**", "", "### Novità", "", "- **A novità.**", "", "### Correzioni", "", "- **B correzione.**"].join("\n")}\n\n## 1.0.54\n\n### Correzioni\n\n- **Vecchia correzione.**\n`);
    expect(notesIn(root)).toEqual([]);

    const none = repo(BASE, { "b.md": B, "c.md": NONE }, { customers: IT_BASE });
    expect(foldRepository(none)).toMatchObject({ problems: [], written: true, customer: undefined });
    expect(customersOf(none)).toBe(IT_BASE);
  });

  it("writes nothing when the customers' notes are missing or cannot take the bullets", () => {
    const missing = repo(BASE, { "a.md": IT_A });
    expect(foldRepository(missing)).toMatchObject({ problems: [`${CUSTOMER_NOTES} is missing: the notes' bullets for customers go there`], written: false });
    expect(changelogOf(missing)).toBe(BASE);
    expect(notesIn(missing)).toEqual(["a.md"]);

    const other = "# Novità per i clienti\n\n## 1.0.56 (in preparazione)\n\n### Novità\n\n- **x**\n\n## 1.0.54\n";
    const stale = repo(BASE, { "a.md": IT_A }, { customers: other });
    expect(foldRepository(stale)).toMatchObject({ problems: [`${CUSTOMER_NOTES} already has "## 1.0.56 (in preparazione)", not 1.0.55`], written: false });
    expect(changelogOf(stale)).toBe(BASE);
    expect(customersOf(stale)).toBe(other);
    expect(notesIn(stale)).toEqual(["a.md"]);
  });

  it("from the command line: --dry-run shows, a run folds, a problem exits 1, a wrong option 2", () => {
    const run = (root: string, ...args: string[]) => spawnSync(process.execPath, [join(root, "scripts", "fold-changes.mjs"), ...args], { encoding: "utf8" });
    const root = repo(BASE, { "b-fix.md": B, "a-feat.md": A }, { script: true });
    const dry = run(root, "--dry-run");
    expect(dry.status).toBe(0);
    expect(dry.stderr).toContain("Warning: changes/a-feat.md: no «## Per i clienti»");
    expect(dry.stdout).toContain("changes/a-feat.md: Before you upgrade 1, New 1\nchanges/b-fix.md: New 1, Fixes 2\n");
    expect(dry.stdout).toContain("## 1.0.55 (Unreleased)\n\n### Before you upgrade\n");
    expect(dry.stdout).toContain('Dry run: nothing written. Without --dry-run, 5 bullets go into "## 1.0.55 (Unreleased)" (new) of CHANGELOG.md and 2 notes are deleted.');
    expect(changelogOf(root)).toBe(BASE);

    const done = run(root);
    expect(done.status).toBe(0);
    expect(done.stdout).toContain('5 bullets folded into "## 1.0.55 (Unreleased)" (new) of CHANGELOG.md; 2 notes deleted.');
    expect(changelogOf(root)).toContain("- **B fix two.**\n  More about it.\n\n## 1.0.54\n");
    expect(notesIn(root)).toEqual([]);
    expect(run(root).stdout).toContain("No notes in changes/: CHANGELOG.md is unchanged.");

    const cust = repo(BASE, { "b.md": IT_B }, { script: true, customers: IT_EMPTY });
    const itDry = run(cust, "--dry-run");
    expect(itDry.stderr).toBe("");
    expect(itDry.stdout).toContain("changes/b.md: New 1, Fixes 2; Per i clienti: Correzioni 1\n");
    expect(itDry.stdout).toContain("## 1.0.55 (in preparazione)\n\n### Correzioni\n\n- **B correzione.**\n");
    expect(itDry.stdout).toContain(
      'Dry run: nothing written. Without --dry-run, 3 bullets go into "## 1.0.55 (Unreleased)" (new) of CHANGELOG.md, 1 into "## 1.0.55 (in preparazione)" (new) of docs/guide/it/novita.md and 1 note is deleted.',
    );
    expect(run(cust).stdout).toContain('3 bullets folded into "## 1.0.55 (Unreleased)" (new) of CHANGELOG.md, 1 into "## 1.0.55 (in preparazione)" (new) of docs/guide/it/novita.md; 1 note deleted.');
    expect(customersOf(cust)).toContain("- **B correzione.**");

    const bad = repo(BASE, { "x.md": "### Added\n\n- x\n" }, { script: true });
    const refused = run(bad);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain("Fix these first; nothing was written or deleted:\n  changes/x.md: line 1: «### Added» is not a heading");
    expect(notesIn(bad)).toEqual(["x.md"]);

    expect(run(root, "--verbose").status).toBe(2);
    expect(run(root, "--version", "next").status).toBe(2);
    expect(run(root, "--help").stdout).toContain("Usage:\n  node scripts/fold-changes.mjs [--dry-run] [--version <x.y.z>]");
  });
});
