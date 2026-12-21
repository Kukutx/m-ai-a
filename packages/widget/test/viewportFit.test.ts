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
    expect(body.scrollTop).toBe(1000);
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
    expect(body.scrollTop).toBe(100);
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

  it("an offset Safari keeps after the keyboard has gone is not followed, and one larger than the room lost is cut to it", async () => {
    const panel = document.createElement("div");
    const stop = fitViewport(panel, () => conversation(700), () => true);
    vv.height = 420;
    vv.offsetTop = 500;
    vv.dispatchEvent(new Event("resize"));
    await frame();
    // 380px lost to the keyboard: the panel's top never goes lower than that, its bottom stays on the window's.
    expect(panel.style.getPropertyValue("--ga-vv-top")).toBe("380px");
    // The keyboard gone, the height back, the offset still reported: the panel is the window's again.
    vv.height = 800;
    vv.offsetTop = 24;
    panel.dispatchEvent(new Event("focusout"));
    await frame();
    expect(panel.classList.contains("ga-vv")).toBe(false);
    expect(panel.style.getPropertyValue("--ga-vv-top")).toBe("");
    stop();
  });

  it("the keyboard closing and a turned phone are looked at again without a viewport event", async () => {
    const panel = document.createElement("div");
    const stop = fitViewport(panel, () => null, () => true);
    vv.height = 420;
    vv.dispatchEvent(new Event("resize"));
    await frame();
    expect(panel.classList.contains("ga-vv")).toBe(true);
    // Turned: the window's own size changes, the viewport sends nothing.
    Object.defineProperty(window, "innerHeight", { value: 420, configurable: true });
    window.dispatchEvent(new Event("resize"));
    await frame();
    expect(panel.classList.contains("ga-vv")).toBe(false);
    stop();
    // Closed: neither is followed any more.
    Object.defineProperty(window, "innerHeight", { value: 800, configurable: true });
    window.dispatchEvent(new Event("resize"));
    panel.dispatchEvent(new Event("focusout"));
    await frame();
    expect(panel.classList.contains("ga-vv")).toBe(false);
  });

  it("a panel not full screen and a zoomed page keep their conversation where the visitor left it", async () => {
    const panel = document.createElement("div");
    // 5px above the end: close enough to count as read to the end, but nothing of the panel changes.
    const body = conversation(695);
    let full = false;
    const stop = fitViewport(panel, () => body, () => full);
    vv.height = 420;
    vv.dispatchEvent(new Event("resize"));
    await frame();
    await frame();
    expect(body.scrollTop).toBe(695);
    full = true;
    vv.scale = 2;
    vv.dispatchEvent(new Event("scroll"));
    await frame();
    await frame();
    expect(body.scrollTop).toBe(695);
    stop();
  });

  it("a conversation at its end is put back there once more after the layout has settled", async () => {
    const panel = document.createElement("div");
    const body = conversation(700);
    const stop = fitViewport(panel, () => body, () => true);
    vv.height = 420;
    vv.dispatchEvent(new Event("resize"));
    await frame();
    expect(body.scrollTop).toBe(1000);
    // Something grew after the first correction (the notice folding, a late reflow).
    Object.defineProperty(body, "scrollHeight", { value: 1200, configurable: true });
    await frame();
    expect(body.scrollTop).toBe(1200);
    stop();
  });

  it("with the keyboard open, an event that changes no height leaves the conversation where the visitor has it", async () => {
    const panel = document.createElement("div");
    const body = conversation(700);
    const stop = fitViewport(panel, () => body, () => true);
    vv.height = 420;
    vv.dispatchEvent(new Event("resize"));
    await frame();
    await frame();
    expect(body.scrollTop).toBe(1000);
    // 5px above the end: within what counts as the end, but nothing of the panel's height changes from here on.
    body.scrollTop = 995;
    // The page scrolled under the keyboard: only the offset moves, and the panel's top with it.
    vv.offsetTop = 30;
    vv.dispatchEvent(new Event("scroll"));
    await frame();
    await frame();
    expect(panel.style.getPropertyValue("--ga-vv-top")).toBe("30px");
    expect(body.scrollTop).toBe(995);
    // The check a moment after the focus left: the same height, the same place.
    panel.dispatchEvent(new Event("focusout"));
    await new Promise((r) => setTimeout(r, 450));
    await frame();
    await frame();
    expect(body.scrollTop).toBe(995);
    stop();
  });

  it("the second correction is dropped when the visitor scrolls up before it, or a newer measurement comes first", async () => {
    const panel = document.createElement("div");
    const body = conversation(700);
    const stop = fitViewport(panel, () => body, () => true);
    vv.height = 420;
    vv.dispatchEvent(new Event("resize"));
    await frame();
    expect(body.scrollTop).toBe(1000);
    // Before the next frame the visitor scrolls up to read the answer again.
    body.scrollTop = 600;
    await frame();
    expect(body.scrollTop).toBe(600);
    // A new height with the visitor at the end, then at once another event finding them away from it.
    body.scrollTop = 700;
    vv.height = 400;
    vv.dispatchEvent(new Event("resize"));
    await frame();
    expect(body.scrollTop).toBe(1000);
    body.scrollTop = 600;
    vv.height = 380;
    vv.dispatchEvent(new Event("resize"));
    await frame();
    await frame();
    expect(body.scrollTop).toBe(600);
    stop();
  });

  it("an event before the second correction drops it, kept in the order the browser runs frames; any scrolling up drops it", () => {
    // Frames run in the order they were asked for, as in a browser, when the test says so.
    const queue = new Map<number, FrameRequestCallback>();
    let next = 0;
    const ask = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => (queue.set(++next, cb), next));
    const drop = vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => void queue.delete(id));
    const run = () => {
      const now = [...queue.values()];
      queue.clear();
      for (const cb of now) cb(0);
    };
    try {
      const panel = document.createElement("div");
      const body = conversation(700);
      const stop = fitViewport(panel, () => body, () => true);
      vv.height = 420;
      vv.dispatchEvent(new Event("resize"));
      run();
      expect(body.scrollTop).toBe(1000);
      // The answer grows by 200 px, and the page scrolls under the keyboard before the next frame: the correction
      // asked for before that event runs first, and must not move the conversation.
      Object.defineProperty(body, "scrollHeight", { value: 1200, configurable: true });
      vv.offsetTop = 10;
      vv.dispatchEvent(new Event("scroll"));
      run();
      run();
      expect(body.scrollTop).toBe(1000);
      expect(panel.style.getPropertyValue("--ga-vv-top")).toBe("10px");
      // A new height with the visitor at the end, then 1 px up before the second correction: it stays there.
      vv.height = 400;
      vv.dispatchEvent(new Event("resize"));
      run();
      expect(body.scrollTop).toBe(1200);
      Object.defineProperty(body, "scrollHeight", { value: 1400, configurable: true });
      body.scrollTop = 1199;
      run();
      expect(body.scrollTop).toBe(1199);
      stop();
    } finally {
      ask.mockRestore();
      drop.mockRestore();
    }
  });

  it("a browser without visualViewport: nothing to follow", () => {
    Object.defineProperty(window, "visualViewport", { value: undefined, configurable: true });
    const panel = document.createElement("div");
    const stop = fitViewport(panel, () => null, () => true);
    expect(panel.classList.contains("ga-vv")).toBe(false);
    stop();
  });
});
