// A list's dates never break (Conversations' in a card under 39rem aside: table-fit.spec.js), at any width where the list is a table, and their column's name fits above them when it is
// no wider: the name column and the column of longer text give way instead (look.css). A long conversation title makes
// the table share its width.
import { expect, seed, signIn, test } from "./helpers.js";

async function go(page, view) {
  await page.evaluate((v) => (location.hash = `#/${v}`), view);
  await expect(page.locator("section.page:not(.pending)")).toHaveAttribute("data-route", new RegExp(`^#/${view}(?:[/?]|$)`));
  await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
  await expect(page.locator("section.page[aria-busy]")).toHaveCount(0);
}

/** The dates of the page's lists that take more than one line, and their column names that break while no wider. */
const broken = (page) =>
  page.evaluate(() => {
    const rects = (el) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      return [...r.getClientRects()].filter((x) => x.width > 0);
    };
    const lines = (el) => new Set(rects(el).map((x) => Math.round(x.top))).size;
    // The width of an element's text on one line.
    const oneLine = (el) => {
      const was = el.style.whiteSpace;
      el.style.whiteSpace = "nowrap";
      const w = rects(el).reduce((sum, x) => sum + x.width, 0);
      el.style.whiteSpace = was;
      return w;
    };
    const out = [];
    for (const table of document.querySelectorAll("section.page:not(.pending) table.fit")) {
      const wrap = Number(table.dataset.wrap);
      for (const td of table.querySelectorAll(":scope>tbody>tr>td.small")) {
        const col = td.cellIndex + 1;
        if (col === wrap || !td.textContent.trim()) continue;
        if (lines(td) > 1) out.push(`«${td.textContent.trim()}» on ${lines(td)} lines`);
        const th = table.querySelector(`:scope>thead>tr>th:nth-child(${col})`);
        if (th && lines(th) > 1 && oneLine(th) <= oneLine(td) + 1) out.push(`column «${th.textContent.trim()}» on ${lines(th)} lines`);
      }
    }
    return [...new Set(out)];
  });

for (const [width, height] of [
  [1366, 768],
  [1024, 768],
  [768, 1024],
]) {
  test.describe(`${width} px`, () => {
    test.use({ viewport: { width, height } });

    test("a list's dates keep one line, and their column's name when no wider", async ({ page }) => {
      await signIn(page);
      await page.evaluate(
        async ([widgetId, content]) => {
          const post = (path, body, token) =>
            fetch(path, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }).then((r) => r.json());
          const { token } = await post("/v1/sessions", { widgetId, anonymousId: `e2e-dates-visitor-${Date.now()}` });
          const conv = await post("/v1/conversations", {}, token);
          await post(`/v1/conversations/${conv.id}/runs`, { content }, token);
        },
        [seed().widgetId, `I received a waste tax notice with an amount that does not match what I paid last year for the same flat ${Date.now()}`],
      );
      const wrong = [];
      for (const view of ["conversations", "knowledge", "assistants"]) {
        await go(page, view);
        wrong.push(...(await broken(page)).map((w) => `${view}: ${w}`));
      }
      expect(wrong).toEqual([]);
    });
  });
}
