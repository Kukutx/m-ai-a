import { describe, expect, it } from "vitest";
import { consoleCss } from "../src/generate.ts";
import {
  BRAND_FONT_FILES,
  consolePairs,
  contrast,
  DEFAULT_THEME,
  FILL_VARS,
  gradientPairs,
  measureAll,
  THEME_ATTRIBUTE,
  THEME_NAMES,
  THEMES,
  themeColors,
  themeOf,
  themeShape,
  worstOnGradient,
  hexToOklch,
  luminance,
} from "../src/index.ts";

const remOf = (v: string) => Number(/^(\d*\.?\d+)rem$/.exec(v)?.[1] ?? NaN);

describe("the themes", () => {
  it("are complete: the same colours light and dark in every theme, each a colour", () => {
    const names = Object.keys(themeColors(DEFAULT_THEME, "light")).sort();
    for (const t of THEME_NAMES)
      for (const s of ["light", "dark"] as const) {
        const c = themeColors(t, s);
        expect(Object.keys(c).sort(), `${t} ${s}`).toEqual(names);
        expect(Object.entries(c).filter(([, v]) => !/^#[0-9a-f]{6}$|^rgba\(/.test(v)), `${t} ${s}`).toEqual([]);
      }
  });

  it("size text in rem, nothing under 11 px at the default size", () => {
    for (const t of THEME_NAMES)
      for (const [step, v] of Object.entries(THEMES[t].text)) {
        expect(remOf(v.size), `${t} ${step}`).toBeGreaterThanOrEqual(0.6875);
        expect(remOf(v.leading), `${t} ${step}`).toBeGreaterThanOrEqual(remOf(v.size));
      }
  });

  it("name an unknown or missing theme the default", () => {
    expect(themeOf(undefined)).toBe(DEFAULT_THEME);
    expect(themeOf("")).toBe(DEFAULT_THEME);
    expect(themeOf("toString")).toBe(DEFAULT_THEME);
    expect(themeOf("institutional")).toBe("institutional");
  });

  it("are written into the CSS: the default on :root, every other under its attribute, light and dark", () => {
    const css = consoleCss();
    for (const t of THEME_NAMES.filter((n) => n !== DEFAULT_THEME)) {
      const sel = `[${THEME_ATTRIBUTE}="${t}"]`;
      expect(css).toContain(`${sel} {`);
      expect(css).toContain(`${sel},\n${sel} .light {`);
      expect(css).toContain(`${sel}.dark,\n${sel} .dark {`);
      expect(css).toContain(`--primary: ${themeColors(t, "light").primary};`);
      expect(css).toContain(`--primary: ${themeColors(t, "dark").primary};`);
    }
    expect(css).not.toContain(`[${THEME_ATTRIBUTE}="${DEFAULT_THEME}"]`);
  });
});

describe("the fills", () => {
  // A variable that reads others is worked out where it is declared: declared on :root only, a .dark panel inside a
  // light page (the gallery) or an element given an organisation's colour would draw the page's fills.
  it("are declared with the colours of each scheme, in every theme, and nowhere else", () => {
    const blocks = [...consoleCss().matchAll(/([^{}]+)\{([^}]*)\}/g)].map((m) => ({ sel: m[1]!.trim(), body: m[2]! }));
    const schemes = blocks.filter((b) => /--background:/.test(b.body));
    expect(schemes.length).toBe(THEME_NAMES.length * 2);
    for (const b of schemes) for (const k of FILL_VARS) expect(b.body, `${b.sel} ${k}`).toContain(`--${k}:`);
    const others = blocks.filter((b) => !/--background:/.test(b.body));
    for (const b of others) for (const k of FILL_VARS) expect(b.body, `${b.sel} ${k}`).not.toMatch(new RegExp(`^\\s*--${k}:`, "m"));
  });
});

describe("the gradient", () => {
  it("is the designer's on the default theme: buttons #0A6A71 → #0B7F86 at 55 % → #0E7F62, decoration #0B6F7A → #0E8F86 → #22B27F, at 120°", () => {
    for (const s of ["light", "dark"] as const) {
      const c = themeColors("m-ai-a", s);
      expect([c["decor-from"], c["decor-via"], c["decor-to"]], s).toEqual(["#0b6f7a", "#0e8f86", "#22b27f"]);
      expect([c["button-via"], c["button-to"]], s).toEqual(["#0b7f86", "#0e7f62"]);
    }
    expect(themeColors("m-ai-a", "light")["button-from"]).toBe("#0a6a71");
    // She drew no dark page: on the dark card her darkest stop (2.6:1) is lifted just enough to stand apart, same hue.
    const dark = themeColors("m-ai-a", "dark");
    expect(dark["button-from"]).not.toBe("#0a6a71");
    expect(Math.abs(hexToOklch(dark["button-from"]).h - hexToOklch("#0a6a71").h)).toBeLessThan(3);
    expect(contrast(dark["button-from"], dark.card)).toBeGreaterThanOrEqual(3);
    expect(contrast(dark["button-from"], dark.card)).toBeLessThan(3.1);
    expect(THEMES["m-ai-a"].gradient).toMatchObject({ angle: 120, via: 55 });
  });

  it("stands a filled button apart from the card and the page (3:1), a dark organisation colour on a dark page too", () => {
    for (const name of THEME_NAMES)
      for (const s of ["light", "dark"] as const)
        for (const accent of [null, "#003366", "#06357a", "#1a237e", "#000000", "#ffeb3b", "#ffffff"]) {
          const c = themeColors(name, s, accent);
          for (const k of ["button-from", "button-via", "button-to"] as const)
            for (const surface of [c.card, c.background]) expect(contrast(c[k], surface), `${name} ${s} ${accent} ${k}`).toBeGreaterThanOrEqual(3);
        }
  });

  it("carries the main button's text at 4.5:1 at every point, at rest and under the pointer, and the chosen menu entry's on its tint, in every theme", () => {
    const worst = measureAll().filter((m) => m.bg.includes(">"));
    expect(worst.length).toBe(THEME_NAMES.length * 2 * 3);
    expect(worst.filter((m) => m.ratio < 4.5).map((m) => `${m.key}: ${m.ratio}`)).toEqual([]);
  });

  it("keeps an organisation's colour in its own family: its button runs from a darker shade into the colour itself", () => {
    // The designer's rule for customers: the second colour is optional and is the primary when not given.
    const hue = (hex: string) => hexToOklch(hex).h;
    const turn = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
    for (const accent of ["#b71c1c", "#0066cc", "#2e7d32", "#6a1b9a", "#e65100", "#c2185b"]) {
      const c = themeColors("m-ai-a", "light", accent);
      expect(c["button-via"], accent).toBe(c["button-to"]);
      expect(luminance(c["button-from"]), accent).toBeLessThan(luminance(c["button-via"]));
      // The decoration takes her lightness and chroma, not her turn from teal to green (a red would end in magenta).
      for (const k of ["decor-from", "decor-via", "decor-to"] as const) expect(turn(hue(c[k]), hue(accent)), `${accent} ${k}`).toBeLessThan(6);
    }
  });

  it("is derived from the accent, so another accent gives its own, as readable", () => {
    const red = themeColors("m-ai-a", "light", "#b71c1c");
    const teal = themeColors("m-ai-a", "light");
    expect(red["decor-via"]).not.toBe(teal["decor-via"]);
    expect(worstOnGradient(red["button-foreground"], red["button-from"], red["button-via"], red["button-to"], 55)).toBeGreaterThanOrEqual(4.5);
  });

  it("is off on a flat theme: buttons, decoration and the chosen menu entry are one colour", () => {
    for (const s of ["light", "dark"] as const) {
      const c = themeColors("institutional", s);
      expect(THEMES.institutional.gradient).toBeNull();
      expect(new Set([c["button-from"], c["button-via"], c["button-to"], c.primary]).size).toBe(1);
      expect(new Set([c["decor-from"], c["decor-via"], c["decor-to"]]).size).toBe(1);
      expect(c["tint-from"]).toBe(c["tint-to"]);
    }
    expect(consoleCss()).toMatch(/\[data-console-theme="institutional"\] \.light \{[^}]*--button-shadow: 0 0 #0000;/);
  });
});

describe("the decoration", () => {
  // The designer's own gradient (chart areas, the chosen menu entry's tint, avatar circles without text) is kept as
  // she drew it, so it is not held to text contrast: nothing may be written on it. The console's side of the rule
  // (only on aria-hidden elements without text) is apps/console/test/catalog.test.ts.
  it("is never under text: no text is measured on it and the buttons are not drawn with it", () => {
    expect(consolePairs.filter((p) => /decor/.test(p.bg) || /decor/.test(p.fg)).map((p) => `${p.fg} on ${p.bg}`)).toEqual([]);
    expect(gradientPairs.flatMap((p) => p.stops).filter((s) => /decor/.test(s))).toEqual([]);
    for (const t of THEME_NAMES) {
      const shape = themeShape(t);
      for (const k of ["button-fill", "button-fill-hover", "tint-fill"]) expect(shape[k], `${t} ${k}`).not.toMatch(/decor/);
    }
  });
});

describe("the institutional theme", () => {
  it("uses the platform's fonts, so no font file is downloaded, and smaller corners", () => {
    const fonts = Object.values(THEMES.institutional.fonts).join(",");
    for (const family of new Set(BRAND_FONT_FILES.map((f) => f.family))) expect(fonts).not.toContain(family);
    expect(remOf(THEMES.institutional.radius)).toBeLessThan(remOf(THEMES["m-ai-a"].radius));
  });
});
