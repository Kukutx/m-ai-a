import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BRAND_FONT_FILES, HEADING_FONT, TEXT_FONT } from "../src/index.ts";

const dir = (name: string) => fileURLToPath(new URL(`../fonts/${name}`, import.meta.url));
const css = readFileSync(dir("fonts.css"), "utf8");

describe("the brand's fonts", () => {
  it("are served from this package only", () => {
    const urls = [...css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map((m) => m[1]);
    expect(urls.length).toBe(BRAND_FONT_FILES.length);
    expect(urls.filter((u) => !/^\.\/[a-z0-9-]+\.woff2$/.test(u!))).toEqual([]);
    expect(css).not.toMatch(/https?:|\/\/|local\(/);
  });

  it("declares every file once, with its family and weight, and each file is WOFF2", () => {
    for (const f of BRAND_FONT_FILES) {
      const face = css.split("@font-face").find((b) => b.includes(`./${f.file}"`));
      expect(face, f.file).toBeDefined();
      expect(face).toContain(`font-family: "${f.family}";`);
      expect(face).toContain(`font-weight: ${f.weight};`);
      expect(face).toContain("font-display: swap;");
      expect(readFileSync(dir(f.file)).subarray(0, 4).toString("latin1"), f.file).toBe("wOF2");
    }
  });

  it("come with their licence", () => {
    expect(existsSync(dir("OFL.txt"))).toBe(true);
    const ofl = readFileSync(dir("OFL.txt"), "utf8");
    expect(ofl).toContain("SIL OPEN FONT LICENSE Version 1.1");
    for (const family of new Set(BRAND_FONT_FILES.map((f) => f.family))) expect(ofl).toContain(`The ${family} Project Authors`);
  });

  it("name the families the stacks start with, and fall back to the platform's font", () => {
    expect(TEXT_FONT.startsWith('"Poppins",')).toBe(true);
    expect(HEADING_FONT.startsWith('"Outfit",')).toBe(true);
    for (const stack of [TEXT_FONT, HEADING_FONT]) expect(stack.endsWith("sans-serif")).toBe(true);
  });
});
