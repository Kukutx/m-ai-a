// @vitest-environment happy-dom
/**
 * Console: a row's «⋯» menu is placed by its button. Where neither its end nor its start fits on the screen (a phone),
 * it is placed from the start-aligned place and kept on screen, so it stays by its button instead of at the far edge.
 */
import { beforeAll, describe, expect, it } from "vitest";

let ui: any;

beforeAll(async () => {
  localStorage.setItem("m-ai-a-admin-lang", "en");
  ui = await import("../static/admin/lib/ui.js");
});

/** A menu of `width` × 200 px placed for a button at `left`–`right`, on a screen 390 px wide. */
function place(width: number, left: number, right: number, how = {}) {
  // The page's width is that of its own box (ui.js pageWidth), which this DOM does not lay out.
  document.documentElement.getBoundingClientRect = () => ({ width: 390, height: 844, left: 0, top: 0, right: 390, bottom: 844, x: 0, y: 0 }) as DOMRect;
  Object.defineProperty(window, "innerHeight", { value: 844, configurable: true });
  // The page's own width (lib/ui.js pageWidth), which happy-dom does not lay out.
  document.documentElement.getBoundingClientRect = () => ({ width: 390, height: 844, left: 0, top: 0, right: 390, bottom: 844, x: 0, y: 0 }) as DOMRect;
  const menu = ui.h("div", {});
  document.body.append(menu);
  menu.getBoundingClientRect = () => ({ width, height: 200, left: 0, top: 0, right: width, bottom: 200, x: 0, y: 0 });
  ui.placeMenu(menu, { left, right, top: 300, bottom: 340, width: right - left, height: 40 }, how);
  return parseFloat(menu.style.left);
}

describe("console: a row's menu by its button", () => {
  it("opens at its button's end, or its start, where that fits", () => {
    expect(place(200, 300, 340)).toBe(140);
    expect(place(200, 20, 60)).toBe(20);
  });

  it("begins where a button as wide as a field begins, when asked to", () => {
    expect(place(200, 20, 340, { start: true })).toBe(20);
    expect(place(200, 20, 340)).toBe(140);
    expect(place(200, 300, 340, { start: true })).toBe(140);
  });

  it("stays by its button where neither fits, on screen", () => {
    // A button in the middle of a phone: the menu starts as near its button as the screen allows, not at the left edge.
    expect(place(250, 150, 190)).toBe(390 - 8 - 250);
    expect(place(380, 150, 190)).toBe(8);
  });
});
