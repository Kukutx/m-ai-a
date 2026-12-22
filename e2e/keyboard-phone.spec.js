import { handoffWidget, openChat } from "./handoff-widget.js";
import { allowConsoleError, answeringAssistant, expect, seed, test } from "./helpers.js";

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

/** Widgets with the AI notice always under the input box (theme.aiNotice, 1.0.56), as those saved before 1.0.56; removed after each test. */
const made = [];
const adminHeaders = () => ({ authorization: `Bearer ${seed().adminKey}` });
async function noticeUnderBox(request) {
  const headers = adminHeaders();
  const [assistant] = await (await request.get("/v1/admin/assistants", { headers })).json();
  const origin = `http://localhost:${process.env.E2E_PORT ?? 8788}`;
  const res = await request.post("/v1/admin/widgets", { headers, data: { name: "Notice under the box", assistantId: assistant.id, allowedOrigins: [origin], theme: { aiNotice: "always" } } });
  expect(res.status(), await res.text()).toBe(201);
  const { widget } = await res.json();
  made.push(widget.id);
  return widget;
}
test.afterEach(async ({ request }) => {
  for (const id of made.splice(0)) await request.delete(`/v1/admin/widgets/${id}`, { headers: adminHeaders() });
});

test("with the keyboard open the message box stays in view, the header too, and the AI notice folds while writing", async ({ page, request }) => {
  const widget = await noticeUnderBox(request);
  await page.addInitScript(fakeViewport);
  await page.goto(`/demo?widget=${widget.id}`);
  await page.getByRole("button", { name: "Virtual assistant" }).click();
  const panel = page.locator(".ga-panel");
  await expect(panel).toHaveClass(/ga-open/);
  const notice = panel.locator(".ga-disclaimer");
  const fold = panel.locator(".ga-notes-btn");
  // At rest: the notice, no (i) button.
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
  // Out of the box: the notice back.
  await panel.locator(".ga-header").click({ position: { x: 5, y: 5 } });
  await expect(notice).toBeVisible();
  await expect(fold).toBeHidden();
});

test("a window under 600 px high keeps the notice behind its button, and the button opens the whole text", async ({ page, request }) => {
  const widget = await noticeUnderBox(request);
  await page.setViewportSize({ width: 412, height: 560 });
  await page.goto(`/demo?widget=${widget.id}`);
  await page.getByRole("button", { name: "Virtual assistant" }).click();
  const panel = page.locator(".ga-panel");
  await expect(panel).toHaveClass(/ga-open/);
  await expect(panel.locator(".ga-disclaimer")).toBeHidden();
  const fold = panel.locator(".ga-notes-btn");
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await fold.click();
  await expect(fold).toHaveAttribute("aria-expanded", "true");
  await expect(panel.locator(".ga-disclaimer")).toBeVisible();
  await expect(panel.locator(".ga-full")).toBeVisible();
  await expect(panel.locator(".ga-brief")).toBeHidden();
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

/**
 * Whether the visitor can see and press `el` (window.__reach): the part of it inside every box that clips it and the
 * visible part of the page, and at the middle of that part, it is what a tap hits (nothing drawn over it).
 */
const reachable = () => {
  window.__reach = (el) => {
    const r = el.getBoundingClientRect();
    let box = { l: r.left, t: r.top, r: r.right, b: r.bottom };
    const cut = (c) => (box = { l: Math.max(box.l, c.left), t: Math.max(box.t, c.top), r: Math.min(box.r, c.right), b: Math.min(box.b, c.bottom) });
    for (let a = el.parentElement ?? el.getRootNode().host; a; a = a.parentElement ?? a.getRootNode().host) {
      const s = getComputedStyle(a);
      if (s.overflowX !== "visible" || s.overflowY !== "visible") cut(a.getBoundingClientRect());
    }
    const vv = window.visualViewport;
    cut({ left: 0, top: vv.offsetTop, right: innerWidth, bottom: vv.offsetTop + vv.height });
    const w = box.r - box.l;
    const h = box.b - box.t;
    if (w < 1 || h < 1) return { ok: false, why: `clipped to ${Math.round(w)}x${Math.round(h)}` };
    const hit = el.getRootNode().elementFromPoint((box.l + box.r) / 2, (box.t + box.b) / 2);
    return { ok: !!hit && (hit === el || el.contains(hit)), why: hit ? `under ${hit.className || hit.tagName}` : "nothing", h: Math.round(h), full: Math.round(r.height) };
  };
};

test.describe("a landscape phone with its keyboard open, at 200 % text, with everything the footer can hold", () => {
  for (const preset of ["default", "institutional"]) {
    test(`${preset}: the privacy question, files, a request waiting for a person and an error leave the message box usable at 160-240 px`, async ({ page, request }) => {
      test.setTimeout(120_000);
      const notice = `http://localhost:${process.env.E2E_PORT ?? 8788}/privacy-notice`;
      const w = await handoffWidget(request, {}, { theme: { preset, privacyUrl: notice, privacyAck: { enabled: true } } });
      try {
        await w.admin("PATCH", `/widgets/${w.widget.id}`, { features: { attachments: true } });
        // The built-in answers read no files: the chat is told they are taken, so it offers to attach one.
        await page.route(`**/v1/widgets/${w.widget.id}/config`, async (route) => {
          const res = await route.fetch();
          const cfg = await res.json();
          await route.fulfill({ response: res, json: { ...cfg, features: { ...cfg.features, files: true } } });
        });
        const cdp = await page.context().newCDPSession(page);
        await cdp.send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 13 } });
        await page.addInitScript(fakeViewport);
        await page.addInitScript(reachable);
        await page.setViewportSize({ width: 800, height: 400 });
        const { panel, person } = await openChat(page, w.widget.id);
        const input = panel.getByRole("textbox").last();
        const file = (name) => ({ name, mimeType: "text/plain", buffer: Buffer.from(`Contenuto di ${name}`) });
        // Refused until the notice is acknowledged: they wait in the tray.
        allowConsoleError(page, /status of (428|503) .*\/attachments/);
        await panel.locator("input[type=file]").setInputFiles([file("modulo-uno.txt"), file("modulo-due.txt")]);
        await expect(panel.locator(".ga-tray-item")).toHaveCount(2);
        await input.fill(Array.from({ length: 6 }, (_, i) => `Riga ${i + 1} di una domanda lunga`).join("\n"));

        /** At each height: the box and Send usable, and each control of the footer reached with Tab is in view. */
        const check = async (state) => {
          for (const visible of [160, 200, 240]) {
            const at = `${state}, ${visible}px`;
            await page.evaluate(([v]) => window.__keyboard(v, 0), [visible]);
            await expect.poll(() => panel.evaluate((p) => Math.round(p.getBoundingClientRect().height)), at).toBe(visible);
            await expect(panel).toHaveClass(/ga-short/);
            for (const sel of [".ga-input", ".ga-send"]) {
              const r = await panel.locator(sel).evaluate((el) => window.__reach(el));
              expect(r, `${at}: ${sel}: ${r.why}`).toMatchObject({ ok: true });
            }
            if (process.env.WG_LAYOUT) console.log("LAYOUT", at, JSON.stringify(await panel.evaluate((p) => [...p.children].map((c) => [c.className.split(" ")[0] || c.tagName, Math.round(c.getBoundingClientRect().height)]).concat([["row", Math.round(p.querySelector(".ga-composer").getBoundingClientRect().height)], ["min", p.querySelector(".ga-footer").style.getPropertyValue("--ga-footer-min")]]))));
            // Backwards from the box through the footer and the lines above it.
            await input.focus();
            const seen = [];
            for (let i = 0; i < 16; i++) {
              await page.keyboard.press("Shift+Tab");
              const step = await panel.evaluate((p) => {
                let a = document.activeElement;
                while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
                if (!a || !p.contains(a)) return { done: true };
                const where = a.closest(".ga-footer,.ga-wait,.ga-banner");
                if (!where) return { done: true };
                return { name: `${where.className.split(" ")[0]} ${a.getAttribute("aria-label") || a.textContent.trim().slice(0, 24) || a.className}`, ...window.__reach(a) };
              });
              if (step.done) break;
              seen.push(step.name);
              expect(step, `${at}: ${step.name}: ${step.why}`).toMatchObject({ ok: true });
            }
            expect(seen.length, `${at}: controls reached`).toBeGreaterThan(0);
            for (const sel of [".ga-input", ".ga-send"]) {
              const r = await panel.locator(sel).evaluate((el) => window.__reach(el));
              expect(r, `${at}, after Tab: ${sel}: ${r.why}`).toMatchObject({ ok: true });
            }
          }
        };

        // The privacy question in the footer, with the files.
        const block = panel.getByRole("group", { name: /informativa/i });
        await expect(block).toBeVisible();
        await check("privacy question");

        // Acknowledged; a person asked for: the request waits, with its cancel button. (The question set aside meanwhile:
        // at 200 % text its lines and the files leave the conversation no room for the card's buttons.)
        await page.evaluate(([v]) => window.__keyboard(v, 0), [400]);
        const question = await input.inputValue();
        await input.fill("");
        await block.getByRole("button", { name: "Confermo" }).press("Enter");
        await expect(block).toBeHidden();
        const card = panel.getByRole("group", { name: "Parlare con un operatore?" });
        if (!(await card.isVisible())) await person.click();
        // The card takes the focus a frame after it is drawn: an Enter before that would go to it, not to the button.
        await expect(card).toBeFocused();
        await card.getByRole("button", { name: "Sì, parlare con un operatore" }).press("Enter");
        const cancel = panel.locator(".ga-wait").getByRole("button", { name: "Annulla la richiesta" });
        await expect(cancel).toBeVisible();
        // A file the server cannot take now (a Retry beside it), and a question that cannot be sent (an error line).
        await page.route((url) => url.pathname.endsWith("/attachments"), (route) => route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "Unavailable" } } }));
        await panel.locator("input[type=file]").setInputFiles([file("modulo-tre.txt")]);
        await expect(panel.locator(".ga-tray-retry").first()).toBeVisible();
        await page.route((url) => url.pathname.endsWith("/messages"), (route) => (route.request().method() === "POST" ? route.abort() : route.fallback()));
        allowConsoleError(page, /Failed to load resource|ERR_FAILED/);
        await input.fill("Una domanda che non parte");
        await input.press("Enter");
        await expect(panel.locator(".ga-banner")).toBeVisible();
        await input.fill(question);
        await check("waiting, error, files");
        // The cancel button on its one line, beside the waiting text, and the error in view where there is room.
        for (const visible of [200, 240]) {
          await page.evaluate(([v]) => window.__keyboard(v, 0), [visible]);
          await expect.poll(() => panel.evaluate((p) => Math.round(p.getBoundingClientRect().height))).toBe(visible);
          const r = await cancel.evaluate((el) => window.__reach(el));
          expect(r, `cancel at ${visible}px: ${r.why}`).toMatchObject({ ok: true });
          // Most of it in view, not a sliver.
          expect(r.h, `cancel at ${visible}px`).toBeGreaterThanOrEqual(Math.min(r.full, 24));
          if (visible === 240) expect(await panel.locator(".ga-banner-slot").evaluate((el) => el.getBoundingClientRect().height), "the error at 240px").toBeGreaterThanOrEqual(24);
        }
      } finally {
        await w.remove();
      }
    });
  }
});

test.describe("an upright phone with its keyboard open, at 200 % text (1.0.56)", () => {
  for (const preset of ["default", "institutional"]) {
    test(`${preset}: beside the AI tag a long name takes three lines, and two once the conversation needs the room`, async ({ page, request }) => {
      const w = await handoffWidget(request, {}, { theme: { preset, aiNotice: "off" } });
      try {
        await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 13 } });
        await page.addInitScript(fakeViewport);
        await page.addInitScript(reachable);
        await page.setViewportSize({ width: 320, height: 568 });
        const { panel, person } = await openChat(page, w.widget.id);
        const name = panel.locator(".ga-title h2[data-ai=IA]");
        const lines = () => name.evaluate((n) => Math.round(n.getBoundingClientRect().height / parseFloat(getComputedStyle(n).lineHeight)));
        await expect(panel).not.toHaveClass(/ga-short/);
        await expect.poll(lines).toBe(3);
        // A request that waits, and the keyboard.
        await person.click();
        const card = panel.getByRole("group", { name: "Parlare con un operatore?" });
        await expect(card).toBeFocused();
        await card.getByRole("button", { name: "Sì, parlare con un operatore" }).press("Enter");
        const cancel = panel.locator(".ga-wait").getByRole("button", { name: "Annulla la richiesta" });
        await expect(cancel).toBeVisible();
        await page.evaluate(() => window.__keyboard(290, 0));
        await expect.poll(() => panel.evaluate((p) => Math.round(p.getBoundingClientRect().height))).toBe(290);
        await expect(panel).toHaveClass(/ga-short/);
        await expect.poll(lines).toBe(2);
        // The conversation keeps a line of text in view, and the button its whole height.
        expect(await panel.locator(".ga-body").evaluate((b) => b.clientHeight)).toBeGreaterThanOrEqual(24);
        for (const el of [name, cancel]) {
          const r = await el.evaluate((x) => window.__reach(x));
          expect(r.ok && r.h >= r.full - 1, JSON.stringify(r)).toBe(true);
        }
      } finally {
        await w.remove();
      }
    });
  }
});

test.describe("a landscape phone with its keyboard open, at 200 % text (1.0.56)", () => {
  for (const preset of ["default", "institutional"]) {
    test(`${preset}: the person card shows its question at 200 px; the line of a request left is read and its cancel button pressed at 170 px`, async ({ page, request }) => {
      test.setTimeout(120_000);
      const w = await handoffWidget(request, {}, { theme: { preset, subtitle: "Assistente virtuale" } });
      try {
        await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 13 } });
        await page.addInitScript(fakeViewport);
        await page.addInitScript(reachable);
        await page.setViewportSize({ width: 844, height: 390 });
        const { panel, person } = await openChat(page, w.widget.id);
        const keyboard = async (visible) => {
          await page.evaluate(([v]) => window.__keyboard(v, 0), [visible]);
          await expect.poll(() => panel.evaluate((p) => Math.round(p.getBoundingClientRect().height))).toBe(visible);
        };
        /** In view from its top to its bottom, not a part of it, and what a tap at its middle hits. */
        const whole = async (el, at) => {
          await expect.poll(async () => {
            const r = await el.evaluate((x) => window.__reach(x));
            return r.ok && r.h >= r.full - 1 ? "whole" : JSON.stringify(r);
          }, at).toBe("whole");
        };
        await keyboard(200);
        await person.click();
        const card = panel.getByRole("group", { name: "Parlare con un operatore?" });
        await expect(card).toBeFocused();
        await whole(card.locator(".ga-propose-q"), "the card's question at 200px");

        await card.getByRole("button", { name: "Sì, parlare con un operatore" }).press("Enter");
        const cancel = panel.locator(".ga-wait").getByRole("button", { name: "Annulla la richiesta" });
        await expect(cancel).toBeVisible();
        for (const visible of [240, 200, 170]) {
          await keyboard(visible);
          await whole(panel.locator(".ga-title h2"), `the name at ${visible}px`);
          await whole(panel.locator(".ga-wait-text"), `the waiting line at ${visible}px`);
          await whole(cancel, `the cancel button at ${visible}px`);
          for (const sel of [".ga-input", ".ga-send"]) await whole(panel.locator(sel), `${sel} at ${visible}px`);
          // Scrolled back, with more below: the button to the newest content is there while it has room, never under the
          // header (behind Close, which stays what a tap hits).
          const below = await panel.locator(".ga-body").evaluate((b) => {
            b.style.scrollBehavior = "auto";
            b.scrollTop = 0;
            return b.scrollHeight - b.clientHeight;
          });
          expect(below).toBeGreaterThan(80);
          await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
          const toLatest = panel.locator(".ga-to-latest");
          if (visible === 240) await expect(toLatest).toBeVisible();
          const under = await toLatest.evaluate((b) => !b.hidden && b.closest(".ga-panel").querySelector(".ga-header").getBoundingClientRect().bottom - b.getBoundingClientRect().top);
          expect(under === false || under <= 0, `the button to the newest content at ${visible}px: ${under}px under the header`).toBe(true);
          await whole(panel.locator(".ga-header").getByRole("button", { name: "Chiudi la chat" }), `Close at ${visible}px`);
        }
        await cancel.click();
        await expect(panel.locator(".ga-wait")).toBeHidden();
        await expect(panel.getByRole("log").getByText("Richiesta annullata.")).toBeVisible();
      } finally {
        await w.remove();
      }
    });
  }
});

/** ResizeObserver loop errors the page's window receives (window.__loops), as a host page's error log would. */
const loops = () => {
  window.__loops = [];
  window.addEventListener("error", (e) => /ResizeObserver loop/.test(e.message) && window.__loops.push(e.message));
};

/**
 * At 200 % text (the browser's default font 32 px), a request for a person waiting and an error: the panel opened in
 * Italian with both lines above the message box. Returns its panel and message box.
 */
async function waitingWithError(page, widgetId) {
  const { panel, person } = await openChat(page, widgetId);
  const card = panel.getByRole("group", { name: "Parlare con un operatore?" });
  if (!(await card.isVisible())) await person.click();
  await card.getByRole("button", { name: "Sì, parlare con un operatore" }).click();
  // The request goes to the server first: with the other files running, that can take more than the default 5 s.
  await expect(panel.locator(".ga-wait").getByRole("button", { name: "Annulla la richiesta" })).toBeVisible({ timeout: 15_000 });
  // The network error, as the widget draws it (app.ts, showBanner): while a request waits with no one on duty, a
  // question goes to the assistant, so no request of this test can fail into a banner by itself.
  await panel.evaluate((p) => {
    const banner = document.createElement("div");
    banner.className = "ga-banner";
    banner.setAttribute("role", "alert");
    const text = document.createElement("span");
    text.className = "ga-banner-text";
    text.textContent = "Problema di rete: verificare la connessione a internet e riprovare.";
    const close = document.createElement("button");
    close.className = "ga-icon-btn";
    close.type = "button";
    close.setAttribute("aria-label", "Chiudi");
    close.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2"/></svg>';
    banner.append(text, close);
    p.querySelector(".ga-banner-slot").replaceChildren(banner);
  });
  await expect(panel.locator(".ga-banner")).toBeVisible();
  return { panel, input: panel.getByRole("textbox").last() };
}

/** The message box and Send can be seen and pressed, and the box shows a whole line of its own text. */
async function usable(panel, at) {
  for (const sel of [".ga-input", ".ga-send"]) {
    const r = await panel.locator(sel).evaluate((el) => window.__reach(el));
    expect(r, `${at}: ${sel}: ${r.why}`).toMatchObject({ ok: true });
  }
  const box = await panel.locator(".ga-input").evaluate((el) => {
    const s = getComputedStyle(el);
    return { high: el.getBoundingClientRect().height, line: parseFloat(s.lineHeight) + parseFloat(s.paddingTop) + parseFloat(s.paddingBottom) };
  });
  expect(box.high, `${at}: the message box's height against one line of its text`).toBeGreaterThanOrEqual(box.line - 0.5);
}

test.describe("at 200 % text, a request waiting for a person and an error above the message box", () => {
  test("a 390 px phone with its keyboard open keeps the message box and Send usable at 300-540 px", async ({ page, request }) => {
    test.setTimeout(120_000);
    const w = await handoffWidget(request);
    try {
      await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 13 } });
      await page.addInitScript(fakeViewport);
      await page.addInitScript(reachable);
      await page.addInitScript(loops);
      await page.setViewportSize({ width: 390, height: 844 });
      const { panel, input } = await waitingWithError(page, w.widget.id);
      for (const visible of [540, 440, 360, 300]) {
        const at = `${visible}px`;
        await page.evaluate(([v]) => window.__keyboard(v, 0), [visible]);
        await expect.poll(() => panel.evaluate((p) => Math.round(p.getBoundingClientRect().height)), at).toBe(visible);
        // Lines typed one by one: the box grows while the footer is at its smallest.
        await input.fill("");
        await input.focus();
        for (let i = 0; i < 3; i++) {
          if (i) await page.keyboard.press("Shift+Enter");
          await page.keyboard.type(`Riga ${i + 1}`);
        }
        await page.waitForTimeout(100);
        await usable(panel, at);
        const cancel = await panel.locator(".ga-wait .ga-link-btn").evaluate((el) => window.__reach(el));
        expect(cancel, `${at}: cancel: ${cancel.why}`).toMatchObject({ ok: true });
      }
      expect(await page.evaluate(() => window.__loops), "ResizeObserver loops").toEqual([]);
    } finally {
      await w.remove();
    }
  });

  test("the floating panel of a computer's window 560 px high keeps them usable too", async ({ page, request }) => {
    test.setTimeout(120_000);
    const w = await handoffWidget(request);
    try {
      await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 13 } });
      await page.addInitScript(reachable);
      await page.addInitScript(loops);
      await page.setViewportSize({ width: 1000, height: 560 });
      const { panel, input } = await waitingWithError(page, w.widget.id);
      // Not full screen: the window is wider than 640 px and higher than 500 px.
      expect(await panel.evaluate((p) => Math.round(p.getBoundingClientRect().width))).toBeLessThan(1000);
      await input.fill("Una domanda");
      await usable(panel, "floating");
      expect(await page.evaluate(() => window.__loops), "ResizeObserver loops").toEqual([]);
    } finally {
      await w.remove();
    }
  });
});
