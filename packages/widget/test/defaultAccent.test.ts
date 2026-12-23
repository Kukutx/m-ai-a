/**
 * The chat in the default colour (1.0.56: M-AI-A's teal): its text is readable and its outlines visible in every
 * preset, light and dark, and the values the stylesheet starts from are the ones the theme works out for that colour.
 */
import { describe, expect, it } from "vitest";
import { contrast, mix } from "../src/color.js";
import { PRESETS } from "../src/presets-full.js";
import { DEFAULT_Z_INDEX, DEFAULT_Z_INDEX_OPEN, type PresetName } from "../src/presets.js";
import { DEFAULT_ACCENT } from "../src/shared.js";
import { STYLES } from "../src/styles.js";
import { themeCss } from "../src/theme.js";

const LIGHT = ":host{";
const DARK = ":host([data-ga-scheme=dark]){";
/** The value a rule gives a token, spaces trimmed. */
const token = (css: string, rule: string, name: string) => {
  const body = css.slice(css.indexOf(rule) + rule.length).split("}")[0]!;
  return new RegExp(`(?:^|[;{\\s])${name}:([^;]+)`).exec(body)?.[1]?.trim();
};
const themed = (preset: PresetName) => themeCss({ preset, accent: DEFAULT_ACCENT, dark: false, zIndex: DEFAULT_Z_INDEX, zIndexOpen: DEFAULT_Z_INDEX_OPEN, textScale: 1 });

describe("the default accent", () => {
  it("is what the stylesheet starts from, with the link colour the theme works out for it", () => {
    expect(token(STYLES, LIGHT, "--ga-accent")).toBe(DEFAULT_ACCENT);
    expect(token(STYLES, LIGHT, "--ga-accent-link")).toBe(token(themed("default"), LIGHT, "--ga-accent-link"));
  });

  for (const preset of Object.keys(PRESETS) as PresetName[])
    for (const [scheme, rule] of [["light", LIGHT], ["dark", DARK]] as const)
      it(`reads at 4.5:1 and its outlines show at 3:1: ${preset}, ${scheme}`, () => {
        const css = themed(preset);
        const surface = (name: string) => {
          const own = token(css, rule, name) ?? (scheme === "light" ? undefined : token(STYLES, DARK, name)) ?? token(STYLES, LIGHT, name);
          expect(own, name).toMatch(/^#[0-9a-f]{6}$/);
          return own!;
        };
        const [bg, box] = [surface("--ga-bg"), surface("--ga-surface")];
        // The button, the visitor's messages, the header in the brand colour: white on it.
        expect(token(css, LIGHT, "--ga-accent")).toBe(DEFAULT_ACCENT);
        expect(token(css, LIGHT, "--ga-accent-text")).toBe("#ffffff");
        expect(contrast("#ffffff", DEFAULT_ACCENT)).toBeGreaterThanOrEqual(4.5);
        // Links, and the focus ring of the presets without one of their own: on the panel, on a boxed answer, on the tint.
        const link = token(css, rule, "--ga-accent-link")!;
        const tint = mix(DEFAULT_ACCENT, bg, scheme === "light" ? 0.09 : 0.14);
        for (const on of [bg, box, tint]) expect(contrast(link, on), `${link} on ${on}`).toBeGreaterThanOrEqual(4.5);
        // Outlines, dots, the field's border while writing.
        const ui = token(css, rule, "--ga-accent-ui")!;
        expect(contrast(ui, bg), `${ui} on ${bg}`).toBeGreaterThanOrEqual(3);
      });
});
