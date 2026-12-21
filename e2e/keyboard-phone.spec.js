import { answeringAssistant, expect, seed, test } from "./helpers.js";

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

/** How far the conversation is from its end, in px. */
const fromEnd = (panel) => panel.locator(".ga-body").evaluate((b) => Math.round(b.scrollHeight - b.scrollTop - b.clientHeight));

test("a long conversation read to its end stays at its end while the keyboard opens and closes", async ({ page }) => {
  await page.addInitScript(fakeViewport);
  await page.goto(`/demo?widget=${seed().widgetId}`);
  await page.getByRole("button", { name: "Virtual assistant" }).click();
  const panel = page.locator(".ga-panel");
  await expect(panel).toHaveClass(/ga-open/);
  await panel.getByRole("textbox").last().click();
  // A conversation much longer than the screen, read to its end.
  await panel.locator(".ga-body").evaluate((b) => {
    for (let i = 0; i < 14; i++) {
      const line = document.createElement("p");
      line.style.cssText = "height:120px;margin:0";
      line.textContent = `Message ${i + 1}`;
      b.appendChild(line);
    }
    b.style.scrollBehavior = "auto";
    b.scrollTop = b.scrollHeight;
    b.style.scrollBehavior = "";
  });
  expect(await fromEnd(panel)).toBeLessThan(8);
  const height = await page.evaluate(() => innerHeight);
  await page.evaluate(([v]) => window.__keyboard(v, 0), [Math.round(height * 0.5)]);
  // Past any height animation (the panel's was 200 ms): the last message still in view.
  await page.waitForTimeout(500);
  expect(await panel.evaluate((p) => Math.round(p.getBoundingClientRect().height))).toBe(Math.round(height * 0.5));
  expect(await fromEnd(panel)).toBeLessThan(8);
  await page.evaluate(([h]) => window.__keyboard(h, 0), [height]);
  await page.waitForTimeout(500);
  expect(await panel.evaluate((p) => Math.round(p.getBoundingClientRect().height))).toBe(height);
  expect(await fromEnd(panel)).toBeLessThan(8);
});

test.describe("a landscape phone with its keyboard open", () => {
  let town;
  test.beforeAll(async ({ request }) => {
    town = await answeringAssistant(request);
  });
  test.afterAll(async ({ request }) => {
    await town?.remove(request);
  });

  for (const preset of ["default", "institutional"]) {
    test(`${preset}: a question of many lines, files and a hint leave the header and the send button in view at 160-240 px`, async ({ page }) => {
      const w = await town.widget(page.request, { preset });
      await page.addInitScript(fakeViewport);
      await page.setViewportSize({ width: 800, height: 400 });
      await page.goto(`/demo?widget=${w.id}`);
      await page.getByRole("button", { name: "Virtual assistant" }).click();
      const panel = page.locator(".ga-panel");
      await expect(panel).toHaveClass(/ga-open/);
      const input = panel.getByRole("textbox").last();
      await input.fill(Array.from({ length: 9 }, (_, i) => `Line ${i + 1} of a long question`).join("\n"));
      // Files waiting to be sent, the hint under them and an upload error, as the widget draws them (put in the page
      // here: the built-in answers take no files).
      await panel.evaluate((p) => {
        const tray = p.querySelector(".ga-tray");
        tray.hidden = false;
        for (let i = 0; i < 3; i++) {
          const item = document.createElement("div");
          item.className = "ga-tray-item";
          tray.appendChild(item);
        }
        const error = document.createElement("div");
        error.className = "ga-tray-error";
        error.textContent = "One file could not be sent.";
        tray.appendChild(error);
        const hint = p.querySelector(".ga-attach-hint");
        hint.hidden = false;
        hint.textContent = "Pictures and PDF files up to 10 MB.";
      });
      for (const visible of [160, 180, 200, 240]) {
        await page.evaluate(([v]) => window.__keyboard(v, 0), [visible]);
        await expect.poll(() => panel.evaluate((p) => Math.round(p.getBoundingClientRect().height))).toBe(visible);
        const fit = await panel.evaluate((p) => {
          const r = p.getBoundingClientRect();
          const send = p.querySelector(".ga-send").getBoundingClientRect();
          const head = p.querySelector(".ga-header").getBoundingClientRect();
          const field = p.querySelector(".ga-input").getBoundingClientRect();
          const footer = p.querySelector(".ga-footer");
          return {
            bottom: r.bottom,
            send: send.bottom,
            sendTop: send.top,
            head: head.bottom,
            field: field.height,
            footerFits: footer.scrollHeight <= footer.clientHeight + 1,
            footerScrolls: getComputedStyle(footer).overflowY === "auto" && footer.scrollHeight > footer.clientHeight,
          };
        });
        expect(fit.send, `${visible}px`).toBeLessThanOrEqual(fit.bottom + 0.5);
        expect(fit.sendTop, `${visible}px`).toBeGreaterThanOrEqual(fit.head);
        // The box still shows at least a line of what is being written.
        expect(fit.field, `${visible}px`).toBeGreaterThanOrEqual(24);
        // The files are not lost: their part of the footer scrolls.
        expect(fit.footerScrolls || fit.footerFits, `${visible}px`).toBe(true);
      }
    });
  }
});
