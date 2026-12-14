// The catalogue check (design §5): every text the code shows has its Italian, no entry is stale, a key lives in one
// file, placeholders match. And the design rule that keeps the look in one place (design §4.5 rule 6): no colour,
// radius or font value written in a component of the console or the kit.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FILES } from "../src/i18n";

const SRC = join(import.meta.dirname, "..", "src");
const KIT = join(import.meta.dirname, "..", "..", "..", "packages", "ui", "src");

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(f) ? [p] : [];
  });

const STR = String.raw`"((?:[^"\\]|\\.)*)"`;
function usedKeys(): Set<string> {
  const keys = new Set<string>();
  for (const f of files(KIT)) for (const m of readFileSync(f, "utf8").matchAll(new RegExp(String.raw`\bkitText\(\s*` + STR, "g"))) keys.add(m[1]!);
  for (const f of files(SRC)) {
    const s = readFileSync(f, "utf8");
    for (const re of [new RegExp(String.raw`\bt\(\s*` + STR, "g"), new RegExp(String.raw`\bmsg\(\s*` + STR, "g")]) for (const m of s.matchAll(re)) keys.add(m[1]!);
    for (const m of s.matchAll(new RegExp(String.raw`\bplural\([^,]+,\s*` + STR + String.raw`,\s*` + STR, "g"))) {
      keys.add(m[1]!);
      keys.add(m[2]!);
    }
  }
  return keys;
}

const placeholders = (s: string) => [...s.matchAll(/\{\d+\}/g)].map((m) => m[0]).sort();

describe("catalogue", () => {
  const used = usedKeys();
  const it_ = Object.entries(FILES).filter(([name]) => name.endsWith("it.json") || name.startsWith("it/"));

  it("finds the texts in the code", () => {
    expect(used.size).toBeGreaterThan(100);
  });

  it("has the Italian of every text the code shows", () => {
    const all = new Set(it_.flatMap(([, c]) => Object.keys(c)));
    expect([...used].filter((k) => !all.has(k))).toEqual([]);
  });

  it("has no stale entry and no key in two files", () => {
    const seen = new Map<string, string>();
    const twice: string[] = [];
    for (const [name, c] of it_) {
      for (const k of Object.keys(c)) {
        if (seen.has(k)) twice.push(`${k} (${seen.get(k)}, ${name})`);
        seen.set(k, name);
      }
    }
    expect(twice).toEqual([]);
    expect([...seen.keys()].filter((k) => !used.has(k))).toEqual([]);
  });

  it("keeps the placeholders of each text", () => {
    const wrong = it_.flatMap(([, c]) => Object.entries(c).filter(([k, v]) => placeholders(k).join() !== placeholders(v).join()).map(([k]) => k));
    expect(wrong).toEqual([]);
  });
});

describe("the look lives in the tokens", () => {
  it("writes no colour, radius or font value in a component", () => {
    const colour = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\boklch\(|\b(?:bg|text|border|ring|fill|stroke|from|to|via)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b|\b(?:bg|text|border)-\[#/;
    // shadcn's own components keep their few fixed radii as they come (checkbox, tooltip arrow).
    const shape = /rounded-\[|font-\['/;
    const offenders: string[] = [];
    for (const f of [...files(SRC), ...files(KIT)]) {
      const upstream = /[\\/]components[\\/]ui[\\/]/.test(f);
      readFileSync(f, "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (colour.test(line) || (!upstream && shape.test(line))) offenders.push(`${f.slice(f.indexOf("src"))}:${i + 1}: ${line.trim().slice(0, 100)}`);
        });
    }
    expect(offenders).toEqual([]);
  });
});
