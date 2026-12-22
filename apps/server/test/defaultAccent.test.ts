/**
 * One default colour (1.0.56): M-AI-A's teal, `DEFAULT_ACCENT` in packages/tokens. What cannot read it there holds a
 * copy (the protocol, the widget's bundles, the pictures, the demo page, the classic console's form, the docs): each
 * copy is compared with it here, so the default cannot change in one place alone.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_ACCENT_COLOR, WidgetInput, WidgetPatch, WidgetTheme } from "@m-ai-a/protocol";
import { DEFAULT_ACCENT, DEFAULT_THEME, THEMES } from "@m-ai-a/tokens";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..", "..", "..");
/** Every colour a file gives where `at` finds one. */
const colours = (file: string, at: RegExp) => [...readFileSync(join(ROOT, file), "utf8").matchAll(at)].map((m) => m[1]);

describe("the default accent colour", () => {
  it("is the accent of the product's own console theme", () => {
    expect(DEFAULT_ACCENT).toBe(THEMES[DEFAULT_THEME].accent);
  });

  it("is what a widget saved without a colour gets, and never replaces one it has", () => {
    const widget = { assistantId: "asst_1", name: "Site" };
    expect(DEFAULT_ACCENT_COLOR).toBe(DEFAULT_ACCENT);
    expect(WidgetInput.parse(widget).theme.accentColor).toBe(DEFAULT_ACCENT);
    expect(WidgetInput.parse({ ...widget, theme: {} }).theme.accentColor).toBe(DEFAULT_ACCENT);
    expect(WidgetPatch.parse({ theme: { mode: "dark" } }).theme?.accentColor).toBe(DEFAULT_ACCENT);
    expect(WidgetTheme.parse({}).accentColor).toBe(DEFAULT_ACCENT);
    // The blue that was the default until 1.0.55, saved with every widget made then, stays.
    const blue = "#2563eb";
    expect(WidgetInput.parse({ ...widget, theme: { accentColor: blue } }).theme.accentColor).toBe(blue);
    expect(WidgetPatch.parse({ name: "Site" }).theme).toBeUndefined();
    expect(WidgetTheme.parse({ accentColor: blue }).accentColor).toBe(blue);
  });

  for (const [what, file, at] of [
    ["the widget", "packages/widget/src/shared.ts", /export const DEFAULT_ACCENT = "(#\w+)"/g],
    ["the chat's stylesheet", "packages/widget/src/styles/tokens.ts", /--ga-accent:(#\w+);/g],
    ["the classic console's widget form", "apps/server/static/admin/views/widgets.js", /accentColor \?\? "(#\w+)"/g],
    ["the classic console's tab icon", "apps/server/static/admin/icon.svg", /<rect [^>]*fill="(#\w+)"/g],
    ["the console's tab icon", "apps/console/public/icon.svg", /<rect [^>]*fill="(#\w+)"/g],
    ["the demo page", "apps/server/static/demo.html", /--accent:(#\w+);/g],
    ["the configuration table", "docs/configuration.md", /then M-AI-A's teal `(#\w+)`/g],
    ["the theming guide", "docs/theming.md", /the default, M-AI-A's teal `(#\w+)`/g],
  ] as const) {
    it(`is the one of ${what}`, () => {
      expect(colours(file, at), file).toEqual([DEFAULT_ACCENT]);
    });
  }
});
