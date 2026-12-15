/**
 * An organisation's colour in the classic console (lib/brand.js): it replaces the theme's accent by the active
 * theme's own rules, light and dark, through the tokens' functions (consoleTheme.test.ts checks the copy of them and
 * the contrast of what they give on the console's surfaces).
 */
import * as tokens from "@m-ai-a/tokens";
import { beforeAll, describe, expect, it } from "vitest";

type Vars = Record<string, string>;
let accentTokens: (hex: string, theme?: string) => { light: Vars; dark: Vars };
let brandCss: (hex: string | null, theme?: string) => string;
let accentContrast: (hex: string, theme?: string) => { page: number; text: number };
let currentTheme: () => string;
let accentVars: (colors: Vars, names: readonly string[]) => Vars;
let attribute: string | null = null;

beforeAll(async () => {
  // The console modules are plain browser modules: give them the little they read when loaded, in English.
  const g = globalThis as Record<string, unknown>;
  g.document ??= { documentElement: { getAttribute: (name: string) => (name === "data-console-theme" ? attribute : null) } };
  Object.defineProperty(globalThis, "navigator", { value: { languages: ["en"], language: "en" }, configurable: true });
  // @ts-expect-error plain browser module without types
  ({ accentTokens, brandCss, accentContrast, currentTheme } = await import("../static/admin/lib/brand.js"));
  // @ts-expect-error plain browser module without types
  ({ accentVars } = await import("../static/admin/lib/themeVars.js"));
});

/** The declarations of the block `selector` in a stylesheet. */
function block(text: string, selector: string): Vars {
  const at = text.indexOf(`${selector}{`);
  if (at < 0) throw new Error(`no block ${selector}`);
  const body = text.slice(at + selector.length + 1, text.indexOf("}", at));
  return Object.fromEntries(body.split(";").filter(Boolean).map((d) => [d.slice(0, d.indexOf(":")), d.slice(d.indexOf(":") + 1)]));
}

describe("an organisation's colour in the classic console", () => {
  it("sets the accent's variables by the theme's rules, light, dark picked and dark from the system", () => {
    for (const theme of tokens.THEME_NAMES) {
      for (const hex of ["#8a1538", "#ffe600", "#2563eb"]) {
        const out = brandCss(hex, theme);
        const want = (scheme: "light" | "dark") => accentVars(tokens.themeColors(theme, scheme, hex), tokens.ACCENT_COLORS);
        expect(block(out, ":root"), `${theme} ${hex} light`).toEqual(want("light"));
        expect(block(out, ':root[data-theme="dark"]'), `${theme} ${hex} dark`).toEqual(want("dark"));
        expect(block(out, ':root:not([data-theme="light"])'), `${theme} ${hex} system dark`).toEqual(want("dark"));
        expect(accentTokens(hex, theme)).toEqual({ light: want("light"), dark: want("dark") });
      }
    }
  });

  it("follows the gradient of a theme that has one, and stays flat on one that has none", () => {
    const vars = (theme: string) => accentTokens("#8a1538", theme).light;
    // The designer's rule for an organisation: a darker shade of its colour into the colour itself.
    const maia = vars("m-ai-a");
    expect(maia["--fill-from"]).not.toBe(maia["--fill-via"]);
    expect(maia["--fill-via"]).toBe(maia["--fill-to"]);
    const flat = vars("institutional");
    expect(new Set([flat["--fill-from"], flat["--fill-via"], flat["--fill-to"]]).size).toBe(1);
  });

  it("uses the theme the server wrote on the page, and the default without one", () => {
    attribute = null;
    expect(currentTheme()).toBe(tokens.DEFAULT_THEME);
    attribute = "institutional";
    expect(currentTheme()).toBe("institutional");
    expect(brandCss("#8a1538")).toBe(brandCss("#8a1538", "institutional"));
    attribute = "no-such-theme";
    expect(currentTheme()).toBe(tokens.DEFAULT_THEME);
    attribute = null;
  });

  it("sets nothing without a colour or for one that is not a colour", () => {
    for (const v of [null, "", "red", "#12345", "#1234567", "#GGGGGG"]) expect(brandCss(v)).toBe("");
  });

  it("measures the colour as chosen against the theme's page and button text", () => {
    const light = tokens.themeColors(tokens.DEFAULT_THEME, "light", "#ffe600");
    const c = accentContrast("#ffe600", tokens.DEFAULT_THEME);
    expect(c.page).toBeCloseTo(Math.min(tokens.contrast("#ffe600", light.background), tokens.contrast("#ffe600", light.card)), 5);
    expect(c.page).toBeLessThan(4.5);
    expect(c.text).toBeCloseTo(tokens.contrast("#ffe600", light["primary-foreground"]), 5);
  });
});
