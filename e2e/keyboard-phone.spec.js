import { expect, seed, test } from "./helpers.js";

// A phone's keyboard (1.0.55). Chromium here cannot open a real one: it is played by a visual viewport the test shrinks
// (what Safari on iOS and Chrome on Android do), and by a shorter window. Not a real device.

/** A visual viewport the test controls, in place of the browser's: `window.__keyboard(height, top)` opens a keyboard. */
const fakeViewport = () => {
  const vv = new EventTarget();
  let h = null;
  let top = 0;
  Object.defineProperties(vv, {
    height: { get: () => h ?? innerHeight },
    width: { get: () => innerWidth },
    offsetTop: { get: () => top },
    offsetLeft: { value: 0 },
    pageTop: { get: () => scrollY + top },
    pageLeft: { value: 0 },
    scale: { value: 1 },
  });
  Object.defineProperty(window, "visualViewport", { value: vv, configurable: true });
  window.__keyboard = (height, offset = 0) => {
    h = height;
    top = offset;
    vv.dispatchEvent(new Event("resize"));
  };
};

test("with the keyboard open the message box stays in view, the header too, and the AI notice folds while writing", async ({ page }) => {
  await page.addInitScript(fakeViewport);
  await page.goto(`/demo?widget=${seed().widgetId}`);
  await page.getByRole("button", { name: "Virtual assistant" }).click();
  const panel = page.locator(".ga-panel");
  await expect(panel).toHaveClass(/ga-open/);
  const notice = panel.locator(".ga-disclaimer");
  const fold = panel.locator(".ga-notes-btn");
  // At rest: the notice in full, no (i) button.
  await expect(notice).toBeVisible();
  await expect(fold).toBeHidden();
  const input = panel.getByRole("textbox").last();
  await input.click();
  // Writing: the notice behind the (i) button, which opens it.
  await expect(notice).toBeHidden();
  await expect(fold).toBeVisible();
  const height = await page.evaluate(() => innerHeight);
  // The keyboard takes 45 % of the screen, and the browser scrolled the page by 40 px to show the field.
  const visible = Math.round(height * 0.55);
  await page.evaluate(([v]) => window.__keyboard(v, 40), [visible]);
  await expect.poll(() => panel.evaluate((p) => Math.round(p.getBoundingClientRect().height))).toBe(visible);
  const box = await panel.evaluate((p) => {
    const r = p.getBoundingClientRect();
    const field = p.querySelector(".ga-composer").getBoundingClientRect();
    const head = p.querySelector(".ga-header").getBoundingClientRect();
    return { top: Math.round(r.top), field: Math.round(field.bottom), head: Math.round(head.top) };
  });
  expect(box.top).toBe(40);
  expect(box.head).toBe(40);
  expect(box.field).toBeLessThanOrEqual(40 + visible);
  // The conversation keeps some room: at least a third of what is visible.
  const room = await panel.locator(".ga-body").evaluate((b) => b.getBoundingClientRect().height);
  expect(room).toBeGreaterThan(visible / 3);
  // The keyboard closed: the panel fills the screen again.
  await page.evaluate(([h]) => window.__keyboard(h, 0), [height]);
  await expect.poll(() => panel.evaluate((p) => Math.round(p.getBoundingClientRect().height))).toBe(height);
  // Out of the box: the notice back in full.
  await panel.locator(".ga-header").click({ position: { x: 5, y: 5 } });
  await expect(notice).toBeVisible();
  await expect(fold).toBeHidden();
});

test("a window under 600 px high keeps the notice behind its button, and the button opens it", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 560 });
  await page.goto(`/demo?widget=${seed().widgetId}`);
  await page.getByRole("button", { name: "Virtual assistant" }).click();
  const panel = page.locator(".ga-panel");
  await expect(panel).toHaveClass(/ga-open/);
  await expect(panel.locator(".ga-disclaimer")).toBeHidden();
  const fold = panel.locator(".ga-notes-btn");
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await fold.click();
  await expect(fold).toHaveAttribute("aria-expanded", "true");
  await expect(panel.locator(".ga-disclaimer")).toBeVisible();
});
