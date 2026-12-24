import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { transformSync } from "esbuild";
import { describe, expect, it } from "vitest";
// A plain module shared with build.mjs.
import { ALLOW, CHECKED, newerApis, shippedProblems, shippedScripts, TARGETS, unsupportedApis } from "../compat.mjs";
import { hasOwn, last } from "../src/compat.js";

const SRC = join(import.meta.dirname, "..", "src");
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : n.endsWith(".ts") ? [join(dir, n)] : []));
type Found = { name: string; line: number; since: string; kind: string; key: string };
/** As build.mjs checks it: through esbuild for the supported browsers, minified. */
const shipped = (code: string) => transformSync(code, { target: TARGETS, minify: true, format: "esm" }).code;
/**
 * A sample's findings as build.mjs checks the bundles and as the source test checks the sources (as written: minifying
 * folds `if (!c) return a; return b` into `c ? b : a`, so only this form reaches the early-exit rule).
 */
const both = (code: string) => {
  const bundle = shipped(code);
  const source = transformSync(code, { target: "esnext", format: "esm" }).code;
  return [
    { form: bundle, found: newerApis(bundle) as Found[] },
    { form: source, found: newerApis(source, { ecmaVersion: "latest" }) as Found[] },
  ];
};
/** Reading every source file takes seconds on a busy machine (the first test also loads ESLint). */
const ALL_SOURCES = 60_000;

describe("only what the supported browsers have (Chrome 90, Firefox 90, Safari 15)", () => {
  it("no built-in newer than them in the widget's code (build.mjs checks the bundles too)", () => {
    const found = files(SRC).flatMap((f) =>
      // Their syntax as written: esbuild lowers it for the bundles, which build.mjs parses as ES2020.
      (newerApis(transformSync(readFileSync(f, "utf8"), { loader: "ts", target: "esnext" }).code, { ecmaVersion: "latest" }) as Found[]).map((x) => `${relative(SRC, f)}: ${x.name} (${x.since})`),
    );
    expect(found).toEqual([]);
  }, ALL_SOURCES);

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
      // Reached through the global object, a constant, or taken out of a built-in or a value (1.0.55).
      "globalThis.AbortSignal.timeout(5)",
      "new window.Intl.Segmenter()",
      "self.AbortSignal.any([])",
      "const { Segmenter } = Intl; return new Segmenter()",
      "const { timeout } = AbortSignal; return timeout(5)",
      "const { Intl: { Segmenter } } = window; return new Segmenter()",
      "const P = Array.prototype; const { findLast } = P; return findLast.call(xs, f)",
      "const { at } = xs; return at.call(xs, -1)",
      // Stream decoders: Firefox 105.
      "return new TextDecoderStream()",
      "return xs.pipeThrough(new globalThis.TextDecoderStream())",
      "const { TextDecoderStream: T } = window; return new T()",
      "return new TextEncoderStream()",
      // Regular expression syntax esbuild leaves as written, which Safari 15 cannot parse: modifiers, a group name twice.
      "/(?i:a)b/.test(s)",
      "/(?<y>a)|(?<y>b)/.test(s)",
      'new RegExp("(?i:a)b").test(s)',
      'new RegExp("(?<y>a)|(?<y>b)").test(s)',
      // A pattern put together from pieces: a constant, String.raw, a template, a choice, another pattern's source.
      'const B = "(?<=a)b"; new RegExp(B).test(s)',
      "const B = String.raw`(?<!\\p{L})b`; new RegExp(/a/.source + B, \"u\").test(s)",
      "new RegExp(`${o.a}(?<=a)b`).test(s)",
      'const B = "|(?<=a)b"; new RegExp(k ? /a/.source + B : /a/.source, "g").test(s)',
      'new RegExp("(?i:" + k + ")").test(s)',
      // A lookbehind in any string, however it reaches the regular expression, or none that can be seen.
      'const B = { edge: "(?<=a)b" }; new RegExp(B.edge).test(s)',
      'new RegExp(["(?<=a)", k].join("")).test(s)',
      'const word = (p) => new RegExp(p, "u"); word("(?<!a)b").test(s)',
      'new RegExp("a".concat("(?<=a)b", k)).test(s)',
      's.match("(?<=a)b")',
      "s.search(`(?<!${k})b`)",
      'k("(?<=a)b")',
      // A check of something else, or the wrong way round, guards nothing: another receiver's field of the same name,
      // a check that the built-in is missing, an early exit when it is there.
      "return o.at && xs.at(-1)",
      "return o.at ? xs.at(-1) : null",
      'return typeof o.at === "string" ? xs.at(-1) : null',
      'return typeof structuredClone !== "function" ? structuredClone(v) : v',
      "if (xs.findLast) return 1; return xs.findLast(Boolean)",
      "if (xs.findLast) return null; const y = xs.findLast(Boolean); for (const z of y) s(z)",
      "return xs.at || xs.at(-1)",
      "return xs.at === undefined ? xs.at(-1) : 0",
      // A check of the same name on another owner, or of another name.
      'return typeof o.structuredClone === "function" ? structuredClone(v) : v',
      'return typeof k === "function" ? structuredClone(v) : v',
      '"timeout" in o ? AbortSignal.timeout(5) : 0',
      "return o.timeout ? AbortSignal.timeout(5) : 0",
      // A missing built-in is undefined, not null: a strict comparison with null checks nothing.
      "return xs.at !== null && xs.at(-1)",
      "return xs.at === null ? null : xs.at(-1)",
      // A function declaration is hoisted: it may run before an early exit written above it.
      "const r = g(); if (!xs.at) return null; function g() { return xs.at(-1); } return r",
    ];
    for (const sample of samples) {
      for (const { form, found } of both(`export const f = (xs, o, k, v, s, d, f) => {\n${sample};\n};`)) {
        expect(found.length, `${sample} → ${form}`).toBeGreaterThan(0);
      }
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
      "/(?<name>a)|(?<other>b)/.test(s)",
      'new RegExp("a/b", "gu").test(s)',
      // Pieces that hold nothing newer, a named group among them, and pieces known only at run time.
      'const B = "(?<name>a)"; new RegExp(`^${B}(?:b|(?=c)|(?!d))$`).test(s)',
      "new RegExp(k + v).test(s)",
      'k("(?<name>a) < (b) (?=c) (?!d) (?:e)")',
      "/a/d.exec(s)",
    ];
    for (const sample of samples) {
      for (const { form, found } of both(`export const f = (xs, o, k, v, s, a, b, options) => {\n${sample};\n};`)) expect(found, `${sample} → ${form}`).toEqual([]);
    }
  });

  it("passes a use the code checks for first, and a polyfill", () => {
    const samples = [
      'return typeof structuredClone === "function" ? structuredClone(v) : JSON.parse(JSON.stringify(v))',
      '"hasOwn" in Object ? Object.hasOwn(o, k) : Object.prototype.hasOwnProperty.call(o, k)',
      "return Object.hasOwn ? Object.hasOwn(o, k) : k in o",
      "Array.prototype.at || (Array.prototype.at = function (i) { return this[i < 0 ? this.length + i : i]; })",
      'if (typeof AbortSignal.timeout !== "function") return fetch(s); return fetch(s, { signal: AbortSignal.timeout(5) })',
      'if (!("at" in Array.prototype)) return xs[xs.length - 1]; return xs.at(-1)',
      'return typeof TextDecoderStream === "function" ? xs.pipeThrough(new TextDecoderStream()) : read(xs)',
      // The same receiver checked, also the other way round, and a check on the prototype.
      "return xs.at ? xs.at(-1) : xs[xs.length - 1]",
      "if (!xs.findLast) return null; return xs.findLast(Boolean)",
      "if (!xs.findLast) return null; const y = xs.findLast(Boolean); for (const z of y) s(z)",
      'if (typeof structuredClone === "undefined") return v; return structuredClone(v)',
      "return Array.prototype.at && xs.at(-1)",
      // Compared with what a missing one equals: undefined, or null loosely.
      "return xs.at == null ? null : xs.at(-1)",
      "return xs.at !== undefined && xs.at(-1)",
    ];
    for (const sample of samples) {
      for (const { form, found } of both(`export const f = (xs, o, k, v, s, read) => {\n${sample};\n};`)) expect(found, `${sample} → ${form}`).toEqual([]);
    }
    // The check alone guards: the same call elsewhere is still found.
    expect(newerApis(shipped('export const f = (o, k) => { if (typeof structuredClone === "function") log(); return structuredClone(o); };')).length).toBe(1);
  });

  it("a name listed in ALLOW is left alone in the sources and the bundles alike, the others are still found", () => {
    expect(ALLOW).toEqual([]);
    const source = "export function f(xs) { const customCollection = make(); customCollection.with(1); return xs.at(-1); }";
    const bundle = shipped(source);
    for (const code of [source, bundle]) {
      expect((newerApis(code) as Found[]).map((f) => f.key), code).toEqual(["with", "at"]);
      expect((newerApis(code, { allow: [{ name: "with", kind: "method" }] }) as Found[]).map((f) => f.key), code).toEqual(["at"]);
    }
    // Matched by name and kind: an entry written as the text around a use is refused, not silently ignored.
    expect(() => newerApis(source, { allow: ["customCollection.with"] })).toThrow(/name, kind/);
  });

  it("parses the bundles as ES2020: newer syntax esbuild left as written is a finding", () => {
    for (const code of ["class A { static { } }", "o.k ??= 1", "class B { #p; static is(o) { return #p in o; } }"]) {
      expect((newerApis(code) as Found[]).map((f) => f.key), code).toEqual(["es"]);
      // The sources are parsed as written (esbuild lowers their syntax).
      expect(newerApis(code, { ecmaVersion: "latest" }), code).toEqual([]);
    }
    // A regular expression is found by itself, with its line, in both.
    expect((newerApis("const a = 1;\nconst r = /(?i:a)b/;") as Found[]).map((f) => [f.key, f.line])).toEqual([["regex", 2]]);
    expect((newerApis("const r = /(?i:a)b/;", { ecmaVersion: "latest" }) as Found[]).map((f) => f.key)).toEqual(["regex"]);
  });

  it("reads every script of the build's folder, whatever wrote it", () => {
    const dir = mkdtempSync(join(tmpdir(), "m-ai-a-bundles-"));
    try {
      expect(() => shippedScripts(dir)).toThrow(/no script to check/);
      const app = "export const a = 1;";
      writeFileSync(join(dir, "assistant.0123.js"), app);
      writeFileSync(join(dir, "assistant.js"), app);
      writeFileSync(join(dir, "manifest.json"), "{}");
      writeFileSync(join(dir, "m-ai-a.d.ts"), "export {};");
      // The same script under two names is read once.
      expect(shippedScripts(dir)).toEqual([["assistant.js", app]]);
      expect(shippedProblems(dir)).toEqual([]);
      // A chunk nobody listed, also in a folder of its own.
      writeFileSync(join(dir, "access.4567.js"), "export const f = (s) => /(?<=a)b/.test(s);");
      mkdirSync(join(dir, "extra"));
      writeFileSync(join(dir, "extra", "new.mjs"), "export class A { static { } }");
      expect(shippedProblems(dir)).toEqual([
        expect.stringMatching(/^access\.4567\.js uses regular expression lookbehind \(Chrome 62, Firefox 78, Safari 16\.4\)/),
        expect.stringMatching(/^access\.4567\.js: Lookbehind is not supported in Safari 15/),
        expect.stringMatching(/^extra\/new\.mjs uses syntax/),
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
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
  }, ALL_SOURCES);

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
    expect(CHECKED).toEqual(["BroadcastChannel", "navigator.locks", "ClipboardItem"]);
    const code = shipped("if (typeof BroadcastChannel === 'function') new BroadcastChannel('a'); navigator.locks?.request('a', f); new TextDecoderStream()");
    expect((unsupportedApis(code) as Lacking[]).map((f) => f.name)).toEqual([expect.stringMatching(/^TextDecoderStream /)]);
  });

  it("code it cannot read is a finding", () => {
    expect((unsupportedApis("const = ;") as Lacking[])[0]?.name).toMatch(/^unreadable code/);
  });
});
