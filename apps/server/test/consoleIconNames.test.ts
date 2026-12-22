/**
 * Console: every icon a view or a helper names exists (1.0.56). lib/ui.js icon() draws nothing for a name it does not
 * know, without an error, so a row's action (rowAction) with a mistyped name would show an empty button below 90rem.
 * Reads the console's modules as text: each name given as a literal to icon(), rowAction(), a view's own `act()` or
 * `button()` wrapper of it, or as a `glyph:` to pass on, ternaries included, must be a key of ICONS; and in every call
 * of rowAction() the icon comes first.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const dir = join(import.meta.dirname, "..", "static", "admin");
const ui = readFileSync(join(dir, "lib", "ui.js"), "utf8");
const keysOf = (source: string, name: string) => [...(source.match(new RegExp(`const ${name} = \\{([\\s\\S]*?)\\n\\}\\s*;`))?.[1] ?? "").matchAll(/^\s+"?([\w-]+)"?:/gm)].map((m) => m[1]);
// ICONS holds the menu's own too (lib/tokens.js).
const icons = new Set([...keysOf(ui, "ICONS"), ...keysOf(readFileSync(join(dir, "lib", "tokens.js"), "utf8"), "MENU_ICONS")]);

/** The literal names in the first argument of each call to icon(), rowAction() or act(), by file. */
function namesUsed(): [string, string][] {
  const out: [string, string][] = [];
  for (const sub of ["views", "lib"]) {
    for (const file of readdirSync(join(dir, sub)).filter((f) => f.endsWith(".js"))) {
      const text = readFileSync(join(dir, sub, file), "utf8");
      for (const m of text.matchAll(/\b(?:icon|rowAction|act|button)\(\s*((?:[^,()"]|"[^"]*")+?)\s*,|\bicon\(\s*("[^"]*")\s*\)/g)) {
        // icon("") is an empty picture whose path is set after (lib/help.js): not a name.
        for (const lit of (m[1] ?? m[2]).matchAll(/"([^"]+)"/g)) out.push([`${sub}/${file}`, lit[1]]);
      }
      // Chosen by a condition and passed on: { glyph: a ? "mail" : "key", … } (Team).
      for (const [, choice] of text.matchAll(/\bglyph: ([^,\n]+),/g)) for (const lit of choice.matchAll(/"([a-z]+)"/g)) out.push([`${sub}/${file}`, lit[1]]);
    }
  }
  return out;
}

describe("console icons", () => {
  it("reads the icon names from lib/ui.js", () => {
    // The ones a row's actions use (lib/ui.js rowAction), so a change in how ICONS is written is noticed here.
    for (const name of ["edit", "view", "upload", "refresh", "document", "play", "send", "list", "plus", "power", "tools", "close"]) expect(icons, name).toContain(name);
  });

  it("names only icons that exist, in every view and helper", () => {
    const used = namesUsed();
    expect(used.length).toBeGreaterThan(20);
    expect(used.filter(([, name]) => !icons.has(name)).map(([file, name]) => `${file}: «${name}»`)).toEqual([]);
  });

  it("come first in every call of rowAction, and of a page's own function around it, then the text", () => {
    // A glyph: one of the names above, one or the other, or the function's own parameter; a text: tx(…), or a variable
    // that holds one. Without the glyph the button would show the source of its click handler (Insights, 1.0.56).
    const glyph = String.raw`\s*(?:"[a-z]+"|\w+ \? "[a-z]+" : "[a-z]+"|(?:\w+\.)?glyph)\s*,`;
    const text = String.raw`\s*(?:\w+ \? )?(?:tx\(|(?:\w+\.)?(?:label|text)\b)`;
    const right = new RegExp(`^${glyph}${text}`);
    const wrong: string[] = [];
    let calls = 0;
    for (const file of readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".js"))) {
      const source = readFileSync(join(dir, file), "utf8");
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
