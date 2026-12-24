import { describe, expect, it } from "vitest";
import { tilePlan, tilesThatFit } from "../src/shell/TileGrid";

const rows = (plan: number[]) => {
  const out: number[] = [];
  for (let i = 0; i < plan.length; i += plan[i]!) out.push(plan[i]!);
  return out.join(" + ");
};

describe("a row of tiles", () => {
  it("takes as few rows as fit, then rows differing by one tile at most, the fuller first", () => {
    // Five: one row when five fit, 3 + 2 when four fit (not 4 + 1), 2 + 2 + 1 when two fit.
    expect(rows(tilePlan(5, 6))).toBe("5");
    expect(rows(tilePlan(5, 4))).toBe("3 + 2");
    expect(rows(tilePlan(5, 2))).toBe("2 + 2 + 1");
    // Six: 3 + 3 where four or five fit; seven: 4 + 3 where four fit, 3 + 2 + 2 where three fit (not 3 + 3 + 1).
    expect(rows(tilePlan(6, 5))).toBe("3 + 3");
    expect(rows(tilePlan(7, 4))).toBe("4 + 3");
    expect(rows(tilePlan(7, 3))).toBe("3 + 2 + 2");
    // At most eight to a row, however wide.
    expect(rows(tilePlan(7, 12))).toBe("7");
    expect(rows(tilePlan(10, 12))).toBe("5 + 5");
    expect(tilePlan(0, 4)).toEqual([]);
    expect(tilePlan(3, 0)).toEqual([1, 1, 1]);
  });

  it("fits tiles by the grid's own width, at least `least`", () => {
    // 11rem tiles (176 px) with 16 px between them.
    expect(tilesThatFit(358, 176, 16)).toBe(1);
    expect(tilesThatFit(358, 176, 16, 2)).toBe(2);
    expect(tilesThatFit(368, 176, 16)).toBe(2);
    // Unless a long word would not fit: at 125 % text two to a row on a phone 390 wide, one on 360; one at 150 % and at
    // 200 % on 320.
    expect(tilesThatFit(350, 220, 20, 2)).toBe(2);
    expect(tilesThatFit(320, 220, 20, 2)).toBe(1);
    expect(tilesThatFit(312, 264, 24, 2)).toBe(1);
    expect(tilesThatFit(256, 352, 32, 2)).toBe(1);
    expect(tilesThatFit(1046, 176, 16)).toBe(5);
    expect(tilesThatFit(2256, 176, 16)).toBe(8);
    expect(tilesThatFit(0, 176, 16)).toBe(1);
  });
});
