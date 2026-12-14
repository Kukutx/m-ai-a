import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONSOLE_CSS_PATH, consoleCss } from "../src/generate.ts";
import { consoleDark, consoleLight, knownBelow, measureAll } from "../src/index.ts";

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

  it("has the same colour names in light and dark", () => {
    expect(Object.keys(consoleDark).sort()).toEqual(Object.keys(consoleLight).sort());
  });
});

describe("generated/console.css", () => {
  it("is what the data gives", () => {
    expect(readFileSync(CONSOLE_CSS_PATH, "utf8").replace(/\r\n/g, "\n")).toBe(consoleCss());
  });
});
