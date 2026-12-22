import { describe, expect, it } from "vitest";
import { consoleAccent, HOVER_ALPHA } from "../src/accent.ts";
import { contrast, mix } from "../src/color.ts";
import { consoleDark, consoleLight } from "../src/console.ts";

const SCHEMES = {
  light: [consoleLight.background, consoleLight.card],
  dark: [consoleDark.background, consoleDark.card],
};
// Organisations' colours of every kind: pale, mid, dark, saturated, grey.
const ACCENTS = ["#0b7f86", "#2563eb", "#d4a017", "#ffeb3b", "#008080", "#e7000b", "#1d4ed8", "#0b1530", "#777777", "#ffffff", "#000000", "#c8a2c8"];

describe("an organisation's accent in the console", () => {
  for (const [scheme, surfaces] of Object.entries(SCHEMES)) {
    it(`stays readable as text, button and hovered button (${scheme})`, () => {
      for (const accent of ACCENTS) {
        const { primary, foreground } = consoleAccent(accent, surfaces);
        expect(contrast(foreground, primary), accent).toBeGreaterThanOrEqual(4.5);
        for (const s of surfaces) {
          expect(contrast(primary, s), `${accent} on ${s}`).toBeGreaterThanOrEqual(4.5);
          expect(contrast(foreground, mix(primary, s, HOVER_ALPHA)), `${accent} hovered on ${s}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    });
  }

  it("is kept as it is when it already reads well", () => {
    expect(consoleAccent("#1d4ed8", SCHEMES.light).primary).toBe("#1d4ed8");
    expect(consoleAccent("#d4a017", SCHEMES.dark).primary).toBe("#d4a017");
  });
});
