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
  // Every component of the kit, every page and the gallery: a new page cannot slip.
  const sources = () => [...files(SRC), ...files(KIT), join(KIT, "styles.css")];
  const where = (f: string, i: number, line: string) => `${f.slice(f.lastIndexOf("src"))}:${i + 1}: ${line.trim().slice(0, 110)}`;
  const scan = (test: (line: string, file: string) => boolean) => {
    const offenders: string[] = [];
    for (const f of sources())
      readFileSync(f, "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (!/^\s*(\/\/|\/?\*)/.test(line) && test(line, f)) offenders.push(where(f, i, line));
        });
    return offenders;
  };

  it("writes no colour in a component or a page", () => {
    const colour =
      /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\boklch\(|\b(?:bg|text|border|ring|fill|stroke|outline|from|to|via|shadow|decoration|caret|divide|placeholder)-(?:white|black|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)\b|-\[#/;
    // A QR code is read by a camera on white, whatever the theme.
    const qr = (line: string, f: string) => /TotpEnrolment\.tsx$/.test(f) && /\bbg-white\b/.test(line) && !colour.test(line.replace(/\bbg-white\b/, ""));
    expect(scan((line, f) => colour.test(line) && !qr(line, f))).toEqual([]);
  });

  it("writes no pixel size: sizes come from the tokens, in rem", () => {
    expect(scan((line) => /\b\d+(?:\.\d+)?px\b/.test(line))).toEqual([]);
  });

  it("writes no radius, font, text size, line height, letter spacing or shadow of its own", () => {
    expect(scan((line) => /\b(?:rounded|font|shadow|leading|tracking)-\[|\btext-\[(?:length:)?[\d.]/.test(line))).toEqual([]);
  });

  it("gives a kit component in a page only layout: its look comes from its variants", () => {
    // Placement, size and alignment; the rest (colour, padding, type, borders, corners, shadows) is the component's.
    const layout =
      /^(?:-?m[trblxyse]?-|(?:min-|max-)?[wh]-|size-|(?:shrink|grow|basis|order|col|row|self|justify|items|place|content|top|right|bottom|left|inset|z)-|flex-|(?:flex|grid|inline|inline-flex|block|hidden|contents|shrink-0|grow|absolute|relative|sticky|fixed|static|sr-only|truncate)$|text-(?:left|center|right|start|end)$)/;
    const offenders: string[] = [];
    for (const f of files(SRC)) {
      const src = readFileSync(f, "utf8");
      const kit = new Set([...src.matchAll(/import\s*\{([^}]*)\}\s*from\s*"@m-ai-a\/ui\/components\/[^"]+"/g)].flatMap((m) => m[1]!.split(",").map((n) => n.trim()).filter(Boolean)));
      for (const m of src.matchAll(/<([A-Z]\w*)\s(?:[^<>]|=>)*?className="([^"]*)"/g)) {
        if (!kit.has(m[1]!)) continue;
        const bad = m[2]!.split(/\s+/).filter((c) => c && (c.includes("[&") || !layout.test(c.slice(c.lastIndexOf(":") + 1))));
        if (bad.length) offenders.push(`${f.slice(f.lastIndexOf("src"))}: <${m[1]}> ${bad.join(" ")}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
