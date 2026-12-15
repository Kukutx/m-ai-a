// An organisation's colour (brandVars): every 12-bit colour stays readable in both schemes of every theme, and a value that is not
// a colour never reaches a CSS variable (only a computed #rrggbb does). From the review of #165.
import { describe, expect, it } from "vitest";
import { brandVars, BRAND_VARS } from "../src/brand.ts";
import { contrast } from "../src/color.ts";
import { THEME_NAMES, THEMES, themeColors, worstOnGradient } from "../src/themes.ts";

const HEX6 = /^#[0-9a-f]{6}$/;
const NAMED = ["#ffeb3b", "#111111", "#808080", "#777777", "#767676", "#0f766e", "#ffffff", "#000000", "#ff0000", "#00ff00", "#0000ff", "#c8a2c8"];
/** #000000 … #ffffff in steps of 0x11: all 4096 short-hex colours. */
const SWEEP = Array.from({ length: 4096 }, (_, i) => `#${[...i.toString(16).padStart(3, "0")].map((c) => c + c).join("")}`);

describe("an organisation's colour", () => {
  for (const theme of THEME_NAMES)
    for (const scheme of ["light", "dark"] as const) {
      it(`reads on every surface in ${theme}, ${scheme}, whatever the colour`, () => {
        const t = themeColors(theme, scheme);
        const via = THEMES[theme].gradient?.via ?? 50;
        const fails: string[] = [];
        const need = (c: string, what: string, ratio: number, min = 4.5) => {
          if (ratio < min) fails.push(`${c}: ${what} ${ratio.toFixed(2)}`);
        };
        for (const c of [...NAMED, ...SWEEP]) {
          const v = brandVars(c, scheme, theme);
          const bad = Object.entries(v).filter(([, x]) => !HEX6.test(x));
          if (bad.length) {
            fails.push(`${c}: not a hex colour ${bad.map(([k, x]) => `${k}=${x}`).join(" ")}`);
            continue;
          }
          const x = (k: string) => v[`--${k}`]!;
          need(c, "text on primary", contrast(x("primary-foreground"), x("primary")));
          need(c, "text on primary under the pointer", contrast(x("primary-foreground"), x("primary-hover")));
          for (const s of [t.background, t.card, x("accent")]) need(c, `primary on ${s}`, contrast(x("primary"), s));
          need(c, "button", worstOnGradient(x("button-foreground"), x("button-from"), x("button-via"), x("button-to"), via));
          need(c, "button under the pointer", worstOnGradient(x("button-foreground"), x("button-hover-from"), x("button-hover-via"), x("button-hover-to"), via));
          for (const s of [t.sidebar, t["sidebar-accent"], x("tint-from"), x("tint-to")]) need(c, `menu entry on ${s}`, contrast(x("sidebar-primary"), s));
          need(c, "menu entry along its tint", worstOnGradient(x("sidebar-primary"), x("tint-from"), x("tint-from"), x("tint-to"), 0));
          for (const k of ["button-from", "button-via", "button-to"]) for (const s of [t.card, t.background]) need(c, `${k} apart from ${s}`, contrast(x(k), s), 3);
          need(c, "sidebar ring", contrast(x("sidebar-ring"), t.sidebar), 3);
          need(c, "chart line", contrast(x("chart-1"), t.card), 3);
        }
        expect(fails.slice(0, 20)).toEqual([]);
      }, 60_000); // 4096 colours: a few seconds on CI, more on a busy machine
    }

  it("follows the theme's rules: a flat theme stays flat, a gradient theme gets a gradient of the colour", () => {
    const flat = brandVars("#b71c1c", "light", "institutional");
    expect(new Set([flat["--button-from"], flat["--button-via"], flat["--button-to"]]).size).toBe(1);
    expect(flat["--button-from"]).toBe(flat["--primary"]);
    const grad = brandVars("#b71c1c", "light", "m-ai-a");
    expect(new Set([grad["--decor-from"], grad["--decor-via"], grad["--decor-to"]]).size).toBe(3);
    // Red stays red: every stop keeps a red hue, none of the theme's own teal.
    for (const k of ["--button-from", "--button-via", "--button-to", "--tint-from", "--accent"]) expect(grad[k], k).not.toBe(themeColors("m-ai-a", "light")[k.slice(2) as "accent"]);
  });

  for (const scheme of ["light", "dark"] as const) {
    it(`sets nothing for a value that is not a colour (${scheme})`, () => {
      const hostile = [
        "",
        "   ",
        "red",
        "transparent",
        "currentColor",
        "red; background:url(x)",
        "</style><script>alert(1)</script>",
        "#fff; color:red",
        "#ffeb3b;--x:1",
        "#ffeb3b\n;}",
        "url(x)",
        "#12345",
        "#1234567",
        "#ggg",
        "rgba(0,0,0,0)",
        "var(--x)",
        "expression(alert(1))",
        "hsl(0 100% 50%)",
        "oklch(0.5 0.2 30)",
      ];
      for (const b of hostile) expect(brandVars(b, scheme), JSON.stringify(b)).toEqual({});
      expect(brandVars(null, scheme)).toEqual({});
      expect(brandVars(undefined, scheme)).toEqual({});
    });

    it(`writes only computed #rrggbb values, never the input (${scheme})`, () => {
      for (const ok of ["#fff", "#FFEB3B", "  #0f766e  ", "rgb(15, 118, 110)", "rgb(300 0 0)", "rgba(15,118,110,0.5)"]) {
        const v = brandVars(ok, scheme);
        expect(Object.keys(v).sort(), ok).toEqual([...BRAND_VARS].sort());
        for (const val of Object.values(v)) expect(val, ok).toMatch(HEX6);
      }
    });
  }
});
