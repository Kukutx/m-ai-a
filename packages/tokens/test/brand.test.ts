// An organisation's colour (brandVars): every 12-bit colour stays readable in both schemes, and a value that is not
// a colour never reaches a CSS variable (only a computed #rrggbb does). From the review of #165.
import { describe, expect, it } from "vitest";
import { HOVER_ALPHA } from "../src/accent.ts";
import { brandVars, BRAND_VARS } from "../src/brand.ts";
import { contrast, mix } from "../src/color.ts";
import { consoleDark, consoleLight } from "../src/console.ts";

const HEX6 = /^#[0-9a-f]{6}$/;
const NAMED = ["#ffeb3b", "#111111", "#808080", "#777777", "#767676", "#0f766e", "#ffffff", "#000000", "#ff0000", "#00ff00", "#0000ff", "#c8a2c8"];
/** #000000 … #ffffff in steps of 0x11: all 4096 short-hex colours. */
const SWEEP = Array.from({ length: 4096 }, (_, i) => `#${[...i.toString(16).padStart(3, "0")].map((c) => c + c).join("")}`);

describe("an organisation's colour", () => {
  for (const scheme of ["light", "dark"] as const) {
    it(`reads on every surface in ${scheme}, whatever the colour`, () => {
      const t = scheme === "dark" ? consoleDark : consoleLight;
      const fails: string[] = [];
      for (const c of [...NAMED, ...SWEEP]) {
        const v = brandVars(c, scheme);
        const p = v["--primary"]!;
        const fg = v["--primary-foreground"]!;
        if (!HEX6.test(p) || !HEX6.test(fg)) {
          fails.push(`${c}: not a hex colour ${p} ${fg}`);
          continue;
        }
        if (contrast(fg, p) < 4.5) fails.push(`${c}: text on primary ${contrast(fg, p).toFixed(2)}`);
        for (const s of [t.background, t.card]) {
          if (contrast(p, s) < 4.5) fails.push(`${c}: primary on ${s} ${contrast(p, s).toFixed(2)}`);
          const hovered = mix(p, s, HOVER_ALPHA);
          if (contrast(fg, hovered) < 4.5) fails.push(`${c}: hovered on ${s} ${contrast(fg, hovered).toFixed(2)}`);
        }
        if (contrast(v["--sidebar-ring"]!, t.sidebar) < 3) fails.push(`${c}: sidebar ring ${contrast(v["--sidebar-ring"]!, t.sidebar).toFixed(2)}`);
      }
      expect(fails.slice(0, 20)).toEqual([]);
    });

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
