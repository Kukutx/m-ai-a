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
});
