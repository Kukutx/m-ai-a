// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fitViewport, watchRoom } from "../src/viewport-fit.js";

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

/**
 * A panel of the widget's parts with the heights a browser would give them (no layout here): the header, the
 * conversation, the line of a request waiting for a person, the error's slot and the footer with the message box's row.
 * Folded (ga-short), the waiting line and the error take one line each. `heights` changes them.
 */
function panelOf(heights: { panel: number; header?: number; wait?: number; error?: number; row?: number; footer?: number }) {
  const h = { header: 64, wait: 0, error: 0, row: 68, footer: 120, ...heights };
  const panel = document.createElement("div");
  const part = (cls: string) => panel.appendChild(Object.assign(document.createElement("div"), { className: cls }));
  const header = part("ga-header");
  const body = part("ga-body");
  // Two lines of the conversation: 48 px.
  body.style.lineHeight = "24px";
  const wait = part("ga-wait");
  const slot = part("ga-banner-slot");
  const footer = part("ga-footer");
  const row = footer.appendChild(Object.assign(document.createElement("div"), { className: "ga-composer" }));
  const folded = () => panel.classList.contains("ga-short");
  const high = (el: HTMLElement, px: () => number) => Object.defineProperty(el, "offsetHeight", { get: px, configurable: true });
  high(panel, () => h.panel);
  Object.defineProperty(panel, "clientHeight", { get: () => h.panel, configurable: true });
  high(header, () => h.header);
  high(wait, () => (h.wait && folded() ? 40 : h.wait));
  high(slot, () => (h.error && folded() ? 40 : h.error));
  high(row, () => h.row);
  high(footer, () => h.footer);
  document.body.appendChild(panel);
  return { panel, body, footer, h, folded };
}

describe("the panel folds the lines above the message box when it is short of room (1.0.55)", () => {
  it("full screen above 320 px: a waiting line and an error that leave the conversation under two lines fold, measured at full size", () => {
    // 200 % text on a 390 px phone with its keyboard open: the waiting line 269 px, an error 94 px, 440 px in view.
    const p = panelOf({ panel: 440, wait: 269, error: 94 });
    const room = watchRoom(p.panel, () => p.body, () => true);
    expect(p.folded()).toBe(true);
    // Folded they would fit (64 + 40 + 40 + 68 + two lines): measured again at full size, they stay folded.
    room.check();
    expect(p.folded()).toBe(true);
    // The error gone: 64 + 269 + 68 + 48 = 449 px still more than 440.
    p.h.error = 0;
    room.check();
    expect(p.folded()).toBe(true);
    // A taller panel (the keyboard closed) holds them at full size.
    p.h.panel = 480;
    room.check();
    expect(p.folded()).toBe(false);
    // Under 320 px it is short whatever it holds.
    p.h.wait = 0;
    p.h.panel = 300;
    room.check();
    expect(p.folded()).toBe(true);
    room.stop();
    expect(p.folded()).toBe(false);
  });

  it("the floating panel too, with its footer counted whole (it does not scroll there until folded)", () => {
    const p = panelOf({ panel: 500, wait: 269, error: 94, footer: 160 });
    const room = watchRoom(p.panel, () => p.body, () => false);
    expect(p.folded()).toBe(true);
    // Only the footer: 64 + 160 + 48, room enough.
    p.h.wait = 0;
    p.h.error = 0;
    room.check();
    expect(p.folded()).toBe(false);
    // Not full screen, under 320 px but with room: left alone.
    p.h.panel = 300;
    room.check();
    expect(p.folded()).toBe(false);
    room.stop();
  });

  it("measuring at full size leaves the footer where it was scrolled", () => {
    const p = panelOf({ panel: 440, wait: 269, error: 94 });
    let top = 0;
    // A layout at full size moves the footer's scroll (its box is a different height there).
    Object.defineProperty(p.footer, "scrollTop", { get: () => top, set: (v: number) => (top = v), configurable: true });
    Object.defineProperty(p.panel.querySelector(".ga-header")!, "offsetHeight", {
      get: () => {
        if (!p.folded()) top = 0;
        return 64;
      },
      configurable: true,
    });
    const room = watchRoom(p.panel, () => p.body, () => true);
    expect(p.folded()).toBe(true);
    top = 30;
    room.check();
    expect(p.folded()).toBe(true);
    expect(top).toBe(30);
    room.stop();
  });

  it("a panel with no layout is left alone, and the keyboard's new height is measured once the panel has it", async () => {
    const p = panelOf({ panel: 0, wait: 269 });
    const room = watchRoom(p.panel, () => p.body, () => true);
    expect(p.folded()).toBe(false);
    const heights: string[] = [];
    const stop = fitViewport(p.panel, () => null, () => true, () => heights.push(p.panel.style.getPropertyValue("--ga-vv-height")));
    vv.height = 420;
    vv.dispatchEvent(new Event("resize"));
    await frame();
    expect(heights).toEqual(["420px"]);
    stop();
    room.stop();
  });
});
