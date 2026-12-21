// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fitViewport } from "../src/viewport-fit.js";

/** A visual viewport the test moves: a phone's keyboard opening shrinks it, a pinch zoom scales it. */
class FakeViewport extends EventTarget {
  height = 800;
  offsetTop = 0;
  scale = 1;
}

let vv: FakeViewport;
const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));

beforeEach(() => {
  vv = new FakeViewport();
  Object.defineProperty(window, "visualViewport", { value: vv, configurable: true });
  Object.defineProperty(window, "innerHeight", { value: 800, configurable: true });
});
afterEach(() => {
  Object.defineProperty(window, "visualViewport", { value: undefined, configurable: true });
});

/** A conversation 1,000 px long in a box 300 px high, scrolled to `top`. */
function conversation(top: number) {
  const b = document.createElement("div");
  Object.defineProperty(b, "scrollHeight", { value: 1000, configurable: true });
  Object.defineProperty(b, "clientHeight", { value: 300, configurable: true });
  Object.defineProperty(b, "scrollTop", { value: top, writable: true, configurable: true });
  b.scrollTo = vi.fn() as never;
  return b;
}

describe("the full-screen panel follows the visible part of the page (1.0.55)", () => {
  it("a keyboard opening: the panel takes the visible height and top, a conversation read to its end stays there", async () => {
    const panel = document.createElement("div");
    const body = conversation(700);
    const stop = fitViewport(panel, () => body, () => true);
    // Nothing shrunk yet: no inline size.
    expect(panel.classList.contains("ga-vv")).toBe(false);
    vv.height = 420;
    vv.offsetTop = 30;
    vv.dispatchEvent(new Event("resize"));
    await frame();
    expect(panel.classList.contains("ga-vv")).toBe(true);
    expect(panel.style.getPropertyValue("--ga-vv-height")).toBe("420px");
    expect(panel.style.getPropertyValue("--ga-vv-top")).toBe("30px");
    expect(body.scrollTo).toHaveBeenCalledWith({ top: 1000, behavior: "instant" });
    // The keyboard closing gives the window's height back.
    vv.height = 800;
    vv.offsetTop = 0;
    vv.dispatchEvent(new Event("scroll"));
    await frame();
    expect(panel.classList.contains("ga-vv")).toBe(false);
    expect(panel.style.getPropertyValue("--ga-vv-height")).toBe("");
    stop();
  });

  it("a conversation scrolled up stays where it is", async () => {
    const panel = document.createElement("div");
    const body = conversation(100);
    const stop = fitViewport(panel, () => body, () => true);
    vv.height = 420;
    vv.dispatchEvent(new Event("resize"));
    await frame();
    expect(panel.classList.contains("ga-vv")).toBe(true);
    expect(body.scrollTo).not.toHaveBeenCalled();
    stop();
  });

  it("a zoomed page, a panel not full screen and a closed panel are left alone", async () => {
    const panel = document.createElement("div");
    let full = true;
    const stop = fitViewport(panel, () => null, () => full);
    vv.height = 400;
    vv.scale = 2;
    vv.dispatchEvent(new Event("resize"));
    await frame();
    expect(panel.classList.contains("ga-vv")).toBe(false);
    vv.scale = 1;
    full = false;
    vv.dispatchEvent(new Event("resize"));
    await frame();
    expect(panel.classList.contains("ga-vv")).toBe(false);
    full = true;
    vv.dispatchEvent(new Event("resize"));
    await frame();
    expect(panel.classList.contains("ga-vv")).toBe(true);
    // Closed: the size goes and later changes are not followed.
    stop();
    expect(panel.classList.contains("ga-vv")).toBe(false);
    expect(panel.style.getPropertyValue("--ga-vv-top")).toBe("");
    vv.height = 300;
    vv.dispatchEvent(new Event("resize"));
    await frame();
    expect(panel.classList.contains("ga-vv")).toBe(false);
  });

  it("a browser without visualViewport: nothing to follow", () => {
    Object.defineProperty(window, "visualViewport", { value: undefined, configurable: true });
    const panel = document.createElement("div");
    const stop = fitViewport(panel, () => null, () => true);
    expect(panel.classList.contains("ga-vv")).toBe(false);
    stop();
  });
});
