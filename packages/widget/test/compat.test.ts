import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The widget runs on Safari 15 (build target). esbuild lowers new syntax but not these: a regular expression with
 * lookbehind stops the whole script before Safari 16.4, and a call to a function missing there throws when it runs.
 */
const MISSING_IN_SAFARI_15 = [
  { what: "regular expression lookbehind (Safari 16.4)", re: /\(\?<[=!]/ },
  { what: "Array/String at() (Safari 15.4)", re: /\.at\(/ },
  { what: "Object.hasOwn (Safari 15.4)", re: /Object\.hasOwn\(/ },
  { what: "findLast / findLastIndex (Safari 15.4)", re: /\.findLast(?:Index)?\(/ },
  { what: "structuredClone (Safari 15.4)", re: /\bstructuredClone\(/ },
  { what: "crypto.randomUUID (Safari 15.4)", re: /\.randomUUID\(/ },
  { what: "toSorted / toReversed / toSpliced (Safari 16)", re: /\.to(?:Sorted|Reversed|Spliced)\(/ },
  { what: "AbortSignal.timeout / any (Safari 16)", re: /AbortSignal\.(?:timeout|any)\(/ },
];

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.ts$/.test(e.name) ? [join(dir, e.name)] : []));

describe("the widget's code runs on its oldest browser, Safari 15", () => {
  const src = join(__dirname, "..", "src");
  it("uses no syntax or function missing there", () => {
    const found: string[] = [];
    for (const file of files(src)) {
      readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, i) => {
          // Comments may name them.
          const code = line.replace(/^\s*(?:\/\/|\*|\/\*).*$/, "");
          for (const { what, re } of MISSING_IN_SAFARI_15) if (re.test(code)) found.push(`${file.slice(src.length + 1)}:${i + 1} ${what}`);
        });
    }
    expect(found).toEqual([]);
  });
});
