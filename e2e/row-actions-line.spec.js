// A row's actions sit on the line of its first text: each action's middle on the middle of the first line of the row's
// first cell (look.css), on a laptop and a wide screen, in the lists that have row actions; on a touch screen, where the
// buttons are taller, at least 6 px from the row's lines and otherwise on that line.
import { expect, signIn, test } from "./helpers.js";

async function go(page, view) {
  await page.evaluate((v) => (location.hash = `#/${v}`), view);
  await expect(page.locator("section.page:not(.pending)")).toHaveAttribute("data-route", new RegExp(`^#/${view}(?:[/?]|$)`));
  await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
  await expect(page.locator("section.page[aria-busy]")).toHaveCount(0);
}

/** For each row with actions: how far (px) each action's middle is from the middle of the row's first text line. */
const offsets = (page) =>
  page.evaluate(() => {
    const out = [];
    for (const tr of document.querySelectorAll("section.page:not(.pending) table>tbody>tr")) {
      const actions = tr.querySelector(":scope>td.row:last-child");
      const first = tr.querySelector(":scope>td:first-child");
      if (!actions || !first || !tr.checkVisibility()) continue;
      // The first line of text the row shows (a text node's first line, not a box around several lines).
      const walk = document.createTreeWalker(first, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.textContent.trim() && n.parentElement.checkVisibility() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP) });
      const text = walk.nextNode();
      if (!text) continue;
      const range = document.createRange();
      range.selectNodeContents(text);
      const line = [...range.getClientRects()].find((r) => r.width > 0 && r.height > 0);
      if (!line) continue;
      const mid = line.top + line.height / 2;
      const boxes = [...actions.querySelectorAll(":scope>*")]
        .map((a) => ({ a, box: (a.matches(".menu-box") ? a.querySelector("button") : a)?.getBoundingClientRect() }))
        .filter(({ box }) => box && box.height);
      // The actions on the cell's first line: in a narrow card the rest wrap under them.
      const top = Math.min(...boxes.map(({ box }) => box.top));
      for (const { a, box } of boxes.filter(({ box }) => box.top < top + 4)) {
        const name = a.matches(".menu-box") ? a.querySelector("button").getAttribute("aria-label") : a.textContent;
        const row = tr.getBoundingClientRect();
        out.push({
          row: first.textContent.trim().slice(0, 30),
          action: (name ?? "").trim().slice(0, 30),
          off: Math.round(box.top + box.height / 2 - mid),
          above: Math.round(box.top - row.top),
          below: Math.round(row.bottom - box.bottom),
        });
      }
    }
    return out;
  });

for (const [width, height] of [
  [1366, 768],
  [2576, 1354],
]) {
  test.describe(`${width} px`, () => {
    test.use({ viewport: { width, height } });

    test("a row's actions sit on the line of its first text", async ({ page }) => {
      await signIn(page);
      const wrong = [];
      let seen = 0;
      for (const view of ["knowledge", "widgets", "assistants"]) {
        await go(page, view);
        const all = await offsets(page);
        seen += all.length;
        wrong.push(...all.filter((o) => Math.abs(o.off) > 3).map((o) => `${view} «${o.row}» ${o.action}: ${o.off} px`));
      }
      expect(seen, "rows with actions were measured").toBeGreaterThan(2);
      expect(wrong).toEqual([]);
    });
  });
}

test.describe("a touch screen, 1024 px", () => {
  test.use({ viewport: { width: 1024, height: 768 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });

  test("a row's actions keep room from the row's lines, near the line of its first text", async ({ page }) => {
    await signIn(page);
    const wrong = [];
    let seen = 0;
    for (const view of ["conversations", "knowledge", "widgets", "assistants"]) {
      await go(page, view);
      const all = await offsets(page);
      seen += all.length;
      for (const o of all) {
        const what = `${view} «${o.row}» ${o.action}`;
        if (o.above < 6) wrong.push(`${what}: ${o.above} px from the line above`);
        if (o.below < 6) wrong.push(`${what}: ${o.below} px from the line below`);
        // On the line, or as close to it as the 6 px from the line above allows (a 44 px button on a 21 px line).
        if (Math.abs(o.off) > 3 && o.above > 7) wrong.push(`${what}: ${o.off} px from the first text line, ${o.above} px from the line above`);
      }
    }
    expect(seen, "rows with actions were measured").toBeGreaterThan(2);
    expect(wrong).toEqual([]);
  });
});
