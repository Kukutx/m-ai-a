// Touch reach: a control's area grows to the size wanted where it is alone, and where two would meet each keeps to
// its half of the gap, so a tap there goes to the nearer control and never lands in another's box.
import { describe, expect, it } from "vitest";
import { type Box, type Reach, reaches } from "../src/lib/touch-reach";

const box = (left: number, top: number, w: number, h: number): Box => ({ left, top, right: left + w, bottom: top + h });
const area = (b: Box, r: Reach): Box => ({ left: b.left - r.left, top: b.top - r.top, right: b.right + r.right, bottom: b.bottom + r.bottom });
const meet = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const inside = (b: Box, x: number, y: number) => x >= b.left && x < b.right && y >= b.top && y < b.bottom;

describe("touch reach", () => {
  it("reaches 44 px across around a lone small control, and nothing past a side that is wide enough", () => {
    expect(reaches([box(0, 0, 28, 28)], [], 44)).toEqual([{ top: 8, right: 8, bottom: 8, left: 8 }]);
    expect(reaches([box(0, 0, 120, 34)], [], 44)).toEqual([{ top: 5, right: 0, bottom: 5, left: 0 }]);
  });

  it("splits the gap between menu rows 32 px tall and 36 px apart: a tap goes to the nearer row", () => {
    const rows = [box(0, 0, 240, 32), box(0, 36, 240, 32), box(0, 72, 240, 32)];
    const r = reaches(rows, [], 44);
    expect(r[0]).toEqual({ top: 6, right: 0, bottom: 2, left: 0 });
    expect(r[1]).toEqual({ top: 2, right: 0, bottom: 2, left: 0 });
    expect(r[2]).toEqual({ top: 2, right: 0, bottom: 6, left: 0 });
    const areas = rows.map((b, k) => area(b, r[k]!));
    // 1 px under the first row: the first; 1 px above the second: the second; never two at once.
    expect(areas.map((a) => inside(a, 100, 33))).toEqual([true, false, false]);
    expect(areas.map((a) => inside(a, 100, 35))).toEqual([false, true, false]);
  });

  it("keeps clear of links and fields that have no area of their own, by half the gap", () => {
    const [r] = reaches([box(0, 0, 32, 32)], [box(0, 38, 200, 20), box(36, 0, 80, 32)], 44);
    expect(r).toEqual({ top: 6, right: 2, bottom: 3, left: 6 });
  });

  it("shares a corner on the axis with the more room", () => {
    // Side by side but one row lower: 4 px apart across, 10 px apart down.
    const r = reaches([box(0, 0, 32, 32), box(36, 42, 32, 32)], [], 44);
    expect(r[0]!.bottom).toBe(5);
    expect(r[1]!.top).toBe(5);
    expect(r[0]!.right).toBe(6);
  });

  it("never lets an area into another control's box or area, in any layout", () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let n = 0; n < 200; n++) {
      // A row or a column of small controls, some gaps tight, some wide, plus a few links.
      const targets: Box[] = [];
      let at = 0;
      for (let k = 0; k < 6; k++) {
        const w = 20 + rand() * 40;
        const h = 20 + rand() * 20;
        targets.push(n % 2 ? box(at, rand() * 6, w, h) : box(rand() * 6, at, w, h));
        at += (n % 2 ? w : h) + rand() * 14;
      }
      const others = [box(rand() * 100, at + rand() * 10, 60, 18)];
      const found = reaches(targets, others, 44);
      const areas = targets.map((b, k) => area(b, found[k]!));
      for (let i = 0; i < areas.length; i++) {
        for (let j = 0; j < areas.length; j++) if (i !== j) expect(meet(areas[i]!, areas[j]!)).toBe(false);
        for (const o of others) expect(meet(areas[i]!, o)).toBe(false);
      }
    }
  });
});
