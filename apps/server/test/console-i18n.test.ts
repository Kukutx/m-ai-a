import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The admin console is written in English; i18n/<lang>.json maps English UI texts to translations.
const dir = join(import.meta.dirname, "..", "static", "admin");
// Every console script: admin.js (the shell), lib/ and views/.
const scripts = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".js")).map((f) => join(dir, f));
const source = scripts.map((f) => readFileSync(f, "utf8")).join("\n");
const keys = new Set([...source.matchAll(/\btx\(("(?:[^"\\]|\\.)*")/g)].map((m) => JSON.parse(m[1]!) as string));
/** Texts that read the same in every language (examples of values to type). */
const SAME = new Set(["company.com, subsidiary.com", "public, users, staff"]);
const placeholders = (s: string) => [...s.matchAll(/\{\d+\}/g)].map((m) => m[0]).sort();
const catalogs = readdirSync(join(dir, "i18n")).filter((f) => f.endsWith(".json"));

describe("admin console translations", () => {
  it("finds the console texts", () => {
    expect(keys.size).toBeGreaterThan(500);
    expect(catalogs.length).toBeGreaterThan(0);
  });

  for (const file of catalogs) {
    it(`${file} is complete and current`, () => {
      const catalog = JSON.parse(readFileSync(join(dir, "i18n", file), "utf8")) as Record<string, string>;
      expect(Object.keys(catalog).filter((k) => !keys.has(k)), "translations of texts the console no longer has").toEqual([]);
      expect([...keys].filter((k) => !(k in catalog) && !SAME.has(k)), "texts without a translation").toEqual([]);
      for (const [k, v] of Object.entries(catalog)) expect(placeholders(v), `placeholders of "${k}"`).toEqual(placeholders(k));
    });
  }

  // A field that may be left empty says so in its label (docs/console-form-pattern.md rule 5). The browser tests read
  // the English labels: each language's marker is held to the English one here, both ways.
  const OPTIONAL: Record<string, RegExp> = { it: /\(facoltativ[oaie]\)/, zh: /（可选）/ };
  for (const file of catalogs.filter((f) => f.replace(".json", "") in OPTIONAL)) {
    it(`${file} marks optional fields as the English does`, () => {
      const catalog = JSON.parse(readFileSync(join(dir, "i18n", file), "utf8")) as Record<string, string>;
      const mark = OPTIONAL[file.replace(".json", "")]!;
      const off = Object.entries(catalog).filter(([k, v]) => /\(optional\)/.test(k) !== mark.test(v));
      expect(off.map(([k, v]) => `${k} → ${v}`), `«(optional)» and ${mark.source} disagree`).toEqual([]);
    });
  }

  it("ships console scripts that parse", () => {
    // The console has no build step: a syntax error would only show as a blank page in the browser.
    expect(scripts.length).toBeGreaterThan(10);
    for (const file of scripts) execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
  });

  it("lists every catalog in the language picker", () => {
    const langs = /const LANGS = \{([^}]*)\}/.exec(source)![1]!;
    for (const file of catalogs) expect(langs).toContain(`${file.replace(".json", "")}:`);
  });
});
