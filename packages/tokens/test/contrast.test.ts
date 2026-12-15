import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONSOLE_CSS_PATH, consoleCss } from "../src/generate.ts";
import { consoleDark, consoleLight, consoleShape, knownBelow, measureAll, measureTheme, THEME_NAMES } from "../src/index.ts";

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
