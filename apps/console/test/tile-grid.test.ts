import { describe, expect, it } from "vitest";
import { tileClasses, tileColumns } from "../src/shell/TileGrid";

describe("a row of tiles", () => {
  it("takes as few rows as the width allows, then rows as even as they can be", () => {
    // Five tiles: one row when five fit, 3 + 2 when four fit (not 4 + 1), 2 + 2 + 1 when two fit.
    expect(tileColumns(5, 6)).toBe(5);
    expect(tileColumns(5, 4)).toBe(3);
    expect(tileColumns(5, 3)).toBe(3);
    expect(tileColumns(5, 2)).toBe(2);
    // Three tiles: one row from three columns (not 3 of 4).
    expect(tileColumns(3, 4)).toBe(3);
    expect(tileColumns(3, 2)).toBe(2);
    expect(tileColumns(6, 4)).toBe(3);
    expect(tileColumns(4, 3)).toBe(2);
    expect(tileColumns(1, 6)).toBe(1);
    expect(tileColumns(0, 6)).toBe(1);
  });

  it("sets the columns at each width from the number of tiles", () => {
    // Overview's five figures: one column on a phone, then 2, 3, 3 and 5.
    expect(tileClasses(5).split(" ")).toEqual(["[--cols:1]", "sm:[--cols:2]", "md:[--cols:3]", "lg:[--cols:3]", "xl:[--cols:5]"]);
    // Usage's three: 2 on a small tablet (the third across the row), three from 768 px.
    expect(tileClasses(3).split(" ")).toEqual(["[--cols:1]", "sm:[--cols:2]", "md:[--cols:3]", "lg:[--cols:3]", "xl:[--cols:3]"]);
    // Insights keeps two to a row on a phone.
    expect(tileClasses(6, { base: 2 }).split(" ")).toEqual(["[--cols:2]", "sm:[--cols:2]", "md:[--cols:3]", "lg:[--cols:3]", "xl:[--cols:6]"]);
  });
});
