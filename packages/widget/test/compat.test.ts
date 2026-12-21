import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { transformSync } from "esbuild";
import { describe, expect, it } from "vitest";
// A plain module shared with build.mjs.
import { CHECKED, newerApis, TARGETS, unsupportedApis } from "../compat.mjs";
import { hasOwn, last } from "../src/compat.js";

const SRC = join(import.meta.dirname, "..", "src");
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : n.endsWith(".ts") ? [join(dir, n)] : []));
type Found = { name: string; line: number; since: string };
/** As build.mjs checks it: through esbuild for the supported browsers, minified. */
const shipped = (code: string) => transformSync(code, { target: TARGETS, minify: true, format: "esm" }).code;

describe("only what the supported browsers have (Chrome 90, Firefox 90, Safari 15)", () => {
  it("no built-in newer than them in the widget's code (build.mjs checks the bundles too)", () => {
    const found = files(SRC).flatMap((f) =>
      (newerApis(transformSync(readFileSync(f, "utf8"), { loader: "ts", target: "esnext" }).code) as Found[]).map((x) => `${relative(SRC, f)}: ${x.name} (${x.since})`),
    );
    expect(found).toEqual([]);
  });

  it("finds each of them as esbuild ships it, however it is reached", () => {
    const samples = [
      "xs.at(-1)",
      'xs["at"](-1)',
      "xs.at?.(-1)",
      "xs?.at(-1)",
      "Object.hasOwn(o, k)",
      "const { hasOwn: owns } = Object; owns(o, k)",
      "const { findLast } = Array.prototype; findLast.call(xs, f)",
      "Array.prototype.findLast.call(xs, f)",
      "Array.prototype.at.apply(xs, [-1])",
      "xs.toSorted()",
      "Object.groupBy(xs, f)",
      "structuredClone(v)",
      "const copy = structuredClone; copy(v)",
      "globalThis.structuredClone(v)",
      "crypto.randomUUID()",
      "AbortSignal.timeout(5)",
      "AbortSignal?.timeout(5)",
      "new Intl.Segmenter()",
      "/(?<=a)b/.test(s)",
      "/a/v.test(s)",
      'new RegExp("[\\\\p{L}--a]", "v").test(s)',
      "d.showModal()",
    ];
    for (const sample of samples) {
      const code = shipped(`export const f = (xs, o, k, v, s, d, f) => {\n${sample};\n};`);
      expect(newerApis(code).length, `${sample} → ${code}`).toBeGreaterThan(0);
    }
  });

  it("does not count what only looks alike: strings, comments, fields of ours, older methods", () => {
    const samples = [
      'console.log("xs.at(-1)")',
      'const example = "AbortSignal.timeout(5)"',
      "const t = `structuredClone(${v})`",
      "// xs.at(-1)",
      "/* Object.hasOwn(o, k) */",
      "const range = { at: 3, len: 2 }; return range.at + range.len",
      "options.timeout + options.any",
      "Object.prototype.hasOwnProperty.call(o, k)",
      "xs.atom(1)",
      "/(?:a)b/.test(s)",
      "/(?<name>a)/.test(s)",
      "s.replaceAll(a, b)",
      "Promise.any(xs)",
    ];
    for (const sample of samples) {
      const code = shipped(`export const f = (xs, o, k, v, s, a, b, options) => {\n${sample};\n};`);
      expect(newerApis(code), `${sample} → ${code}`).toEqual([]);
    }
  });

  it("a method of our own sharing a name passes when listed, the others are still found", () => {
    const code = "customCollection.with(value); xs.with(0, 1);";
    expect((newerApis(code) as Found[]).map((f) => f.name)).toEqual(["Array .with()", "Array .with()"]);
    expect((newerApis(code, ["customCollection.with"]) as Found[]).map((f) => f.name)).toEqual(["Array .with()"]);
  });

  it("code it cannot read is a finding", () => {
    expect((newerApis("const = ;") as Found[])[0]?.name).toMatch(/^unreadable code/);
  });

  it("their stand-ins: the last element, and a property of its own", () => {
    expect([last([1, 2, 3]), last([])]).toEqual([3, undefined]);
    const o = Object.create({ inherited: 1 }) as Record<string, number>;
    o.own = 2;
    expect([hasOwn(o, "own"), hasOwn(o, "inherited"), hasOwn({}, "toString")]).toEqual([true, false, false]);
  });
});

describe("eslint-plugin-compat on the same browsers (1.0.55)", () => {
  type Lacking = { name: string; line: number };
  it("finds no Web or ES API they lack in the widget's code (build.mjs checks the bundles too)", () => {
    const found = files(SRC).flatMap((f) =>
      (unsupportedApis(transformSync(readFileSync(f, "utf8"), { loader: "ts", target: "esnext" }).code) as Lacking[]).map((x) => `${relative(SRC, f)}: ${x.name}`),
    );
    expect(found).toEqual([]);
  });

  it("finds the Web APIs Safari 15 and Firefox 90 lack, and new built-ins, as esbuild ships them", () => {
    const samples = [
      "new TextDecoderStream()",
      "new BroadcastChannel('a')",
      "navigator.locks.request('a', f)",
      "crypto.randomUUID()",
      "structuredClone(v)",
    ];
    for (const code of samples) expect((unsupportedApis(shipped(code), []) as Lacking[]).length, code).toBeGreaterThan(0);
    // What the supported browsers all have passes.
    expect(unsupportedApis(shipped("new TextDecoder().decode(b, { stream: true }); new ResizeObserver(f); Promise.allSettled(ps); fetch(u)"), [])).toEqual([]);
  });

  it("an API used only after checking for it passes once listed in CHECKED; the others are still found", () => {
    expect(CHECKED).toEqual(["BroadcastChannel", "navigator.locks"]);
    const code = shipped("if (typeof BroadcastChannel === 'function') new BroadcastChannel('a'); navigator.locks?.request('a', f); new TextDecoderStream()");
    expect((unsupportedApis(code) as Lacking[]).map((f) => f.name)).toEqual([expect.stringMatching(/^TextDecoderStream /)]);
  });

  it("code it cannot read is a finding", () => {
    expect((unsupportedApis("const = ;") as Lacking[])[0]?.name).toMatch(/^unreadable code/);
  });
});
