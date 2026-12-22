// @vitest-environment happy-dom
/**
 * The console's built-in icons (lib/ui.js ICONS): every name its pages ask for has a drawing. An unknown one draws
 * nothing, and a row's action is only its icon on a small screen (rowAction): it would be an empty button there.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const DIR = join(import.meta.dirname, "..", "static", "admin");
let icon: (name: string) => SVGElement;

beforeAll(async () => {
  localStorage.setItem("m-ai-a-admin-lang", "en");
  icon = (await import("../static/admin/lib/ui.js" as string)).icon;
});

describe("the console's icons", () => {
  it("are drawn for every name a page asks for", () => {
    const asked = new Map<string, string>();
    for (const file of readdirSync(DIR, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".js"))) {
      const text = readFileSync(join(DIR, file), "utf8");
      for (const [, name] of text.matchAll(/\b(?:icon|rowAction|act|button)\("([a-z]+)"[,)]/g)) asked.set(name!, file);
      // Chosen by a condition: { glyph: a ? "mail" : "key", … }.
      for (const [, choice] of text.matchAll(/\bglyph: ([^,\n]+),/g)) for (const [, name] of choice!.matchAll(/"([a-z]+)"/g)) asked.set(name!, file);
    }
    expect(asked.size).toBeGreaterThan(20);
    expect(asked.has("copy")).toBe(true);
    expect([...asked].filter(([name]) => !icon(name).querySelector("path")?.getAttribute("d"))).toEqual([]);
  });

  it("come first in every call of rowAction, and of a page's own function around it, then the text", () => {
    // A glyph: one of the names above, one or the other, or the function's own parameter; a text: tx(…), or a variable
    // that holds one. Without the glyph the button would show the source of its click handler.
    const glyph = String.raw`\s*(?:"[a-z]+"|\w+ \? "[a-z]+" : "[a-z]+"|(?:\w+\.)?glyph)\s*,`;
    const text = String.raw`\s*(?:\w+ \? )?(?:tx\(|(?:\w+\.)?(?:label|text)\b)`;
    const right = new RegExp(`^${glyph}${text}`);
    const wrong: string[] = [];
    let calls = 0;
    for (const file of readdirSync(DIR, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".js"))) {
      const source = readFileSync(join(DIR, file), "utf8");
      const around = [...source.matchAll(/\bconst (\w+) = \((\w+)[^)]*\) =>.*?\browAction\(\2,/g)].map((m) => m[1]!);
      for (const call of source.matchAll(new RegExp(`(?<!function )\\b(?:${["rowAction", ...around].join("|")})\\(`, "g"))) {
        calls++;
        const args = source.slice(call.index + call[0].length, call.index + call[0].length + 200);
        if (!right.test(args)) wrong.push(`${file}:${source.slice(0, call.index).split("\n").length} ${call[0]}${args.split("\n")[0]!.slice(0, 80)}`);
      }
    }
    expect(calls).toBeGreaterThan(20);
    expect(wrong).toEqual([]);
  });
});
