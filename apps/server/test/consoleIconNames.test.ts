/**
 * Console: every icon a view or a helper names exists (1.0.56). lib/ui.js icon() draws nothing for a name it does not
 * know, without an error, so a row's action (rowAction) with a mistyped name would show an empty button below 90rem.
 * Reads the console's modules as text: each name given as a literal to icon(), rowAction() or a view's own `act()`
 * wrapper of it, ternaries included, must be a key of ICONS.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const dir = join(import.meta.dirname, "..", "static", "admin");
const ui = readFileSync(join(dir, "lib", "ui.js"), "utf8");
const icons = new Set([...(ui.match(/const ICONS = \{([\s\S]*?)\n\};/)?.[1] ?? "").matchAll(/^\s+"?([\w-]+)"?:/gm)].map((m) => m[1]));

/** The literal names in the first argument of each call to icon(), rowAction() or act(), by file. */
function namesUsed(): [string, string][] {
  const out: [string, string][] = [];
  for (const sub of ["views", "lib"]) {
    for (const file of readdirSync(join(dir, sub)).filter((f) => f.endsWith(".js"))) {
      const text = readFileSync(join(dir, sub, file), "utf8");
      for (const m of text.matchAll(/\b(?:icon|rowAction|act)\(\s*((?:[^,()"]|"[^"]*")+?)\s*,|\bicon\(\s*("[^"]*")\s*\)/g)) {
        // icon("") is an empty picture whose path is set after (lib/help.js): not a name.
        for (const lit of (m[1] ?? m[2]).matchAll(/"([^"]+)"/g)) out.push([`${sub}/${file}`, lit[1]]);
      }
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
});
