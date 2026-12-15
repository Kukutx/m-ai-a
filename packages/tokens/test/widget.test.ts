// The token data equals the widget's own values today, value for value (design §4.5 rule 1).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { STYLES } from "../../widget/src/styles.ts";
import { DEFAULT_Z_INDEX_OPEN, PRESET_BASE, SYSTEM_FONT as WIDGET_FONT } from "../../widget/src/presets.ts";
import { PRESETS } from "../../widget/src/presets-full.ts";
import { DEFAULT_ACCENT, SYSTEM_FONT, WIDGET_Z_INDEX_OPEN, widgetDark, widgetLight, widgetProfiles } from "../src/index.ts";

/** The declarations of the first rule whose selector is exactly `selector`, as a map. */
function block(css: string, selector: string): Record<string, string> {
  const start = css.indexOf(selector + "{");
  if (start < 0) throw new Error(`no rule ${selector}`);
  const body = css.slice(start + selector.length + 1, css.indexOf("}", start));
  const out: Record<string, string> = {};
  for (const decl of body.replace(/\/\*[\s\S]*?\*\//g, "").split(";")) {
    const i = decl.indexOf(":");
    if (i < 0) continue;
    const name = decl.slice(0, i).trim();
    if (name.startsWith("--")) out[name] = decl.slice(i + 1).trim();
  }
  return out;
}

describe("widget tokens", () => {
  it("equal the widget's defaults on :host, light", () => {
    expect(widgetLight).toEqual(block(STYLES, ":host"));
  });

  it("equal the widget's dark set", () => {
    expect(widgetDark).toEqual(block(STYLES, ":host([data-ga-scheme=dark])"));
  });

  it("equal the widget's presets, light and dark", () => {
    for (const name of Object.keys(PRESETS) as (keyof typeof PRESETS)[]) {
      expect(widgetProfiles[name].light, name).toEqual(PRESETS[name].tokens ?? {});
      expect(widgetProfiles[name].dark, name).toEqual(PRESETS[name].dark ?? {});
      // The loader's part of each preset is a subset of the full one.
      for (const [k, v] of Object.entries(PRESET_BASE[name].tokens ?? {})) expect(widgetProfiles[name].light[k], `${name} ${k}`).toBe(v);
    }
  });

  it("share the widget's constants", () => {
    expect(SYSTEM_FONT).toBe(WIDGET_FONT);
    // shared.ts pulls in the protocol's build, so its constant is read as text.
    const shared = readFileSync(new URL("../../widget/src/shared.ts", import.meta.url), "utf8");
    expect(/export const DEFAULT_ACCENT = "(#[0-9a-f]{6})"/.exec(shared)?.[1]).toBe(DEFAULT_ACCENT);
    expect(WIDGET_Z_INDEX_OPEN).toBe(DEFAULT_Z_INDEX_OPEN);
  });

  it("keep the colour functions identical to the widget's", () => {
    const body = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n").replace(/^\/\*\*[\s\S]*?\*\/\n/, "");
    expect(body("../src/color.ts")).toBe(body("../../widget/src/color.ts"));
  });
});
