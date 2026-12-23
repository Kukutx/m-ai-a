import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONSOLE_CSS_PATH, consoleCss } from "../src/generate.ts";
import { consoleDark, consoleLight, consoleShape, contrast, FLOAT, FLOAT_BACKDROPS, filtered, floatColors, floatContrast, floatOver, knownBelow, measureAll, measureTheme, THEME_NAMES, THEMES } from "../src/index.ts";

describe("contrast (WCAG 2.2 AA)", () => {
  const all = measureAll();

  it("measures every pair", () => {
    expect(all.length).toBeGreaterThan(80);
  });

  it("holds for every pair, apart from the known defects, which do not get worse", () => {
    const failures: string[] = [];
    for (const m of all) {
      const known = knownBelow[m.key];
      if (known !== undefined) {
        if (m.ratio < known) failures.push(`${m.key}: ${m.ratio} is worse than the known ${known}`);
      } else if (m.ratio < m.min) failures.push(`${m.key}: ${m.ratio} < ${m.min}`);
    }
    expect(failures).toEqual([]);
  });

  it("lists no known defect that is fixed or gone", () => {
    const below = new Set(all.filter((m) => m.ratio < m.min).map((m) => m.key));
    expect(Object.keys(knownBelow).filter((k) => !below.has(k))).toEqual([]);
  });

  it("holds the console theme to AA with no known defect", () => {
    expect(all.filter((m) => m.key.startsWith("console/") && m.ratio < m.min)).toEqual([]);
  });

  it("holds every console pair with an organisation's colour in place of the accent, in every theme and scheme", () => {
    const failures: string[] = [];
    for (const accent of ["#b71c1c", "#ffeb3b", "#1a5fb4", "#2e7d32", "#6a1b9a", "#777777", "#000000", "#ffffff", "#00ffff"])
      for (const name of THEME_NAMES)
        for (const scheme of ["light", "dark"] as const)
          for (const m of measureTheme(name, scheme, accent)) if (m.ratio < m.min) failures.push(`${m.key}: ${m.ratio} < ${m.min}`);
    expect(failures).toEqual([]);
  });

  it("has the same colour names in light and dark", () => {
    expect(Object.keys(consoleDark).sort()).toEqual(Object.keys(consoleLight).sort());
  });
});

describe("what floats over the page", () => {
  const schemes = THEME_NAMES.flatMap((name) => (["light", "dark"] as const).map((scheme) => ({ name, scheme, c: THEMES[name][scheme], own: floatColors(name, scheme) })));

  it("reads at 4.5:1 over any colour behind it, in every theme and scheme: a tooltip's words, a menu's, its quiet and its dangerous ones", () => {
    expect(FLOAT_BACKDROPS).toContain("#000000");
    expect(FLOAT_BACKDROPS).toContain("#ffffff");
    const texts = measureAll().filter((m) => /\|(tooltip|menu)$/.test(m.key));
    expect(texts.length).toBe(schemes.length * 4);
    expect(texts.filter((m) => m.ratio < 4.5).map((m) => `${m.key}: ${m.ratio}`)).toEqual([]);
  });

  it("moves a colour of the theme only where its own would not read there", () => {
    for (const { name, scheme, c, own } of schemes)
      for (const [moved, from] of [["popover-muted", "muted-foreground"], ["popover-destructive", "destructive"]] as const)
        expect(own[moved] === c[from], `${name} ${scheme} ${moved}`).toBe(floatContrast(c[from], c.popover, "menu", scheme) >= 4.5);
    // Without the move some would fail: the measure sees them.
    expect(schemes.some(({ c, scheme }) => floatContrast(c["muted-foreground"], c.popover, "menu", scheme) < 4.5)).toBe(true);
    expect(schemes.some(({ c, scheme }) => floatContrast(c.destructive, c.popover, "menu", scheme) < 4.5)).toBe(true);
  });

  it("lets the page show through, more in a tooltip than in a menu, and softens it first", () => {
    for (const { name, scheme, c } of schemes) {
      const spread = (kind: "tooltip" | "menu") => contrast(floatOver(c.popover, "#ffffff", kind, scheme), floatOver(c.popover, "#000000", kind, scheme));
      expect(spread("tooltip"), `${name} ${scheme}`).toBeGreaterThan(spread("menu"));
      expect(spread("menu"), `${name} ${scheme}`).toBeGreaterThan(1.1);
    }
    // contrast(0.4) brings black and white to 30 % and 70 %, then each scheme's brightness() to its own tones (in the
    // light one 42 % and 98 %, in the dark one 13.5 % and 31.5 %); saturate() leaves a grey as it is.
    for (const [scheme, from, to] of [["light", "#000000", "#6b6b6b"], ["light", "#ffffff", "#fafafa"], ["dark", "#000000", "#222222"], ["dark", "#ffffff", "#505050"]] as const)
      expect(contrast(filtered(from, scheme), to), `${scheme} ${from}`).toBeLessThan(1.02);
    for (const { name, scheme, own } of schemes)
      expect(own["float-filter"], `${name} ${scheme}`).toBe(`blur(${FLOAT.blur}px) contrast(${FLOAT.contrast}) brightness(${FLOAT.brightness[scheme]}) saturate(${FLOAT.saturate})`);
  });
});

describe("generated/console.css", () => {
  it("is what the data gives", () => {
    expect(readFileSync(CONSOLE_CSS_PATH, "utf8").replace(/\r\n/g, "\n")).toBe(consoleCss());
  });
});

describe("the console's shape", () => {
  it("sizes text, space and corners in rem, so they follow the person's text size", () => {
    const sizes = [
      consoleShape.radius,
      consoleShape.radiusPill,
      consoleShape.spacing,
      consoleShape.targetMin,
      ...Object.values(consoleShape.sidebar),
      ...Object.values(consoleShape.text).flatMap((t) => [t.size, t.leading]),
    ];
    expect(sizes.filter((v) => !/^\d*\.?\d+rem$/.test(v))).toEqual([]);
  });

  it("puts every shape token in the generated theme", () => {
    const css = consoleCss();
    for (const k of Object.keys(consoleShape.text)) expect(css).toContain(`--text-${k}:`);
    for (const k of Object.keys(consoleShape.shadow)) expect(css).toContain(`--shadow-${k}:`);
    for (const k of ["--spacing:", "--focus-width:", "--focus-offset:", "--focus-halo:", "--tracking-code:", "--radius-xs:", "--radius-pill:", "--pill-radius:", "--target-min:", "--sidebar-width:", "--sidebar-width-icon:", "--sidebar-width-mobile:"])
      expect(css).toContain(k);
  });
});
