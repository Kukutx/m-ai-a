import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
// A plain module shared with build.mjs.
import { NEWER, newerApis } from "../compat.mjs";
import { hasOwn, last } from "../src/compat.js";

const SRC = join(import.meta.dirname, "..", "src");
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : n.endsWith(".ts") ? [join(dir, n)] : []));
/** The code without its comments, lines kept: a comment may name a method the code must not call. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");

describe("only what the supported browsers have (Chrome 90, Firefox 90, Safari 15)", () => {
  it("no built-in newer than them in the widget's code (build.mjs checks the bundles too)", () => {
    const found = files(SRC).flatMap((f) => newerApis(code(readFileSync(f, "utf8"))).map((x: { name: string; line: number; since: string }) => `${relative(SRC, f)}:${x.line} ${x.name} (${x.since})`));
    expect(found).toEqual([]);
  });

  it("finds each of them, and not what only looks alike", () => {
    for (const sample of ["xs.at(-1)", "Object.hasOwn(o, k)", "xs.findLast(f)", "xs.toSorted()", "structuredClone(v)", "crypto.randomUUID()", "AbortSignal.timeout(5)", "/(?<=a)b/", "d.showModal()"])
      expect(newerApis(sample), sample).toHaveLength(1);
    for (const sample of ["// xs.at(-1)", "const at = 1;", "x.atom(1)", "Object.hasOwnProperty.call(o, k)", "chat(", "/(?:a)b/", "/(?<name>a)/"]) expect(newerApis(code(sample)), sample).toEqual([]);
    expect(NEWER.length).toBeGreaterThan(10);
  });

  it("their stand-ins: the last element, and a property of its own", () => {
    expect([last([1, 2, 3]), last([])]).toEqual([3, undefined]);
    const o = Object.create({ inherited: 1 }) as Record<string, number>;
    o.own = 2;
    expect([hasOwn(o, "own"), hasOwn(o, "inherited"), hasOwn({}, "toString")]).toEqual([true, false, false]);
  });
});
