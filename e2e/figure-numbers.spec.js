// A figure's value never breaks inside a number, nor its name inside a word: a tile too narrow for its longest number
// takes a row of its own (admin.css .stat). Panoramica's «Consumi e prestazioni» with a busy installation's 30-day
// token counts, in Italian, on a phone at 125 % text and on a tablet, a laptop and a wide screen.
import { adminKeyForm, expect, seed, test } from "./helpers.js";

const BUSY = { runs: 23_456, failedRuns: 1_234, inputTokens: 123_456_789, outputTokens: 9_876_543 };

/** The words and numbers of the figures' values and names that take more than one line, and values wider than their tile. */
const split = (page) =>
  page.evaluate(() => {
    const wrong = [];
    let seen = 0;
    for (const tile of document.querySelectorAll("section.page:not(.pending) .grid>.stat")) {
      if (!tile.checkVisibility()) continue;
      seen++;
      const box = tile.getBoundingClientRect();
      for (const el of tile.querySelectorAll(":scope .v, :scope .k")) {
        const text = el.firstChild;
        if (text?.nodeType !== Node.TEXT_NODE) continue;
        for (const m of text.data.matchAll(/\S+/g)) {
          const r = document.createRange();
          r.setStart(text, m.index);
          r.setEnd(text, m.index + m[0].length);
          const rects = [...r.getClientRects()].filter((x) => x.width);
          if (new Set(rects.map((x) => Math.round(x.top))).size > 1) wrong.push(`«${m[0]}» broken inside`);
          if (rects.some((x) => x.right > box.right + 0.5)) wrong.push(`«${m[0]}» past its tile`);
        }
      }
    }
    return { seen, wrong };
  });

for (const [width, height, phone] of [
  [390, 844, true],
  [768, 1024],
  [1024, 768],
  [1366, 768],
  [1920, 1080],
]) {
  test.describe(`${width} px${phone ? ", a phone at 125 % text" : ""}`, () => {
    test.use({ viewport: { width, height }, locale: "it-IT", ...(phone ? { isMobile: true, hasTouch: true, deviceScaleFactor: 3 } : {}) });

    test("a figure's number and words stay whole", async ({ page }) => {
      if (phone) await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
      await page.route(/\/v1\/admin\/usage\?days=\d+$/, async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, json: { ...(await response.json()), ...BUSY } });
      });
      await page.addInitScript(() => localStorage.setItem("m-ai-a-admin-lang", "it"));
      await page.goto("/admin/");
      const form = await adminKeyForm(page);
      await form.locator("input").fill(seed().adminKey);
      await form.locator('button[type="submit"]').click();
      await expect(page.locator("section.page:not(.pending) #page-title")).toBeVisible();
      await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
      const fold = page.locator("section.page:not(.pending) details.fold").filter({ has: page.getByRole("heading", { name: "Consumi e prestazioni" }) });
      await fold.locator("summary").click();
      await expect(fold.locator(".grid>.stat").first()).toBeVisible();
      await expect(fold.locator(".grid>.stat .v").filter({ hasText: "123.456.789" })).toBeVisible();
      const { seen, wrong } = await split(page);
      expect(seen, "figures were measured").toBeGreaterThan(4);
      expect(wrong).toEqual([]);
    });
  });
}
