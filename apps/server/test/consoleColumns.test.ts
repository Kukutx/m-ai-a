// @vitest-environment happy-dom
/**
 * Where the classic console puts a page's cards on a wide screen (static/admin/lib/columns.js, 1.0.56): columns that end
 * close together, each in the page's order, the last card last, and never a long search however many cards there are.
 */
import { beforeAll, describe, expect, it } from "vitest";

/** The browser module (plain JavaScript, no types). */
let place: (heights: number[], n: number, gap?: number) => number[];

beforeAll(async () => {
  // @ts-expect-error plain browser module without types
  ({ place } = await import("../static/admin/lib/columns.js"));
});

const GAP = 20;
/** The columns' heights with their cards placed. */
const columns = (heights: number[], n: number) => {
  const tall = Array<number>(n).fill(-GAP);
  place(heights, n, GAP).forEach((column, i) => (tall[column]! += heights[i]! + GAP));
  return tall;
};
const uneven = (heights: number[], n: number) => Math.max(...columns(heights, n)) - Math.min(...columns(heights, n));

// The cards of Settings as an administrator and as an owner see them, at a column's width.
const SETTINGS = [
  [466, 209, 679, 212, 764, 649, 288, 1012, 152, 316, 226],
  [429, 209, 661, 250, 788, 659, 288, 1014, 152, 284, 223, 480, 260],
  [375, 208, 640, 212, 810, 650, 975, 150, 316, 223],
];

describe("the columns of a page's cards", () => {
  it("end close together with the cards of Settings, in two and in three columns", () => {
    for (const heights of SETTINGS) for (const n of [2, 3]) expect(uneven(heights, n), `${n} columns of ${heights}`).toBeLessThanOrEqual(80);
  });

  it("start with the first card and end with the last, and keep the page's order where the columns are even in it", () => {
    for (const heights of SETTINGS) {
      const at = place(heights, 3, GAP);
      expect(at[0]).toBe(0);
      expect(at.at(-1)).toBe(2);
    }
    expect(place([300, 300, 300, 300, 300, 300], 3, GAP)).toEqual([0, 0, 1, 1, 2, 2]);
    expect(place([600, 290, 290, 600], 3, GAP)).toEqual([0, 1, 1, 2]);
    expect(place([900], 1)).toEqual([0]);
  });

  it("leave no column empty, also with one card much taller than the others", () => {
    expect(new Set(place([2000, 100, 100, 100], 3, GAP)).size).toBe(3);
  });

  it("are found at once with many cards", () => {
    const heights = (count: number) => Array.from({ length: count }, (_, i) => 100 + ((i * 137) % 700));
    for (const count of [12, 13, 14, 30, 200]) {
      for (const n of [2, 3]) {
        const start = performance.now();
        const at = place(heights(count), n, GAP);
        expect(performance.now() - start, `${count} cards in ${n} columns, ms`).toBeLessThan(200);
        expect(at).toHaveLength(count);
        expect(uneven(heights(count), n), `${count} cards in ${n} columns`).toBeLessThan(800);
      }
    }
  });
});
