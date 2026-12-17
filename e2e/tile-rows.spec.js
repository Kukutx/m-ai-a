// The classic console's rows of figures are even, as the new console's TileGrid: rows differ by one tile at most (seven
// are four and three, never five and two), and the tiles of a row share its width equally (admin.css .grid).
import { expect, signIn, test } from "./helpers.js";

async function go(page, view) {
  await page.evaluate((v) => (location.hash = `#/${v}`), view);
  await expect(page.locator("section.page:not(.pending)")).toHaveAttribute("data-route", new RegExp(`^#/${view}(?:[/?]|$)`));
  await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
  await expect(page.locator("section.page[aria-busy]")).toHaveCount(0);
}

/** Each grid of the page: its tiles in rows (by their top), with their widths. */
const grids = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("section.page:not(.pending) .grid")]
      .filter((g) => g.checkVisibility())
      .map((g) => {
        const rows = new Map();
        for (const t of g.children) {
          const r = t.getBoundingClientRect();
          if (!r.width) continue;
          const top = Math.round(r.top);
          rows.set(top, [...(rows.get(top) ?? []), Math.round(r.width)]);
        }
        const name = g.closest(".card")?.querySelector("h2")?.textContent.trim() ?? g.children[0]?.textContent.trim().slice(0, 30);
        return { name, rows: [...rows.values()] };
      }),
  );

for (const [width, height] of [
  [2576, 1354],
  [1920, 1080],
  [1366, 768],
  [1024, 768],
  [768, 1024],
]) {
  test.describe(`${width} px`, () => {
    test.use({ viewport: { width, height } });

    test("rows of figures are even and their tiles share a row equally", async ({ page }) => {
      await signIn(page);
      const wrong = [];
      let seen = 0;
      for (const view of ["overview", "insights"]) {
        await go(page, view);
        for (const g of await grids(page)) {
          seen++;
          const counts = g.rows.map((r) => r.length);
          if (Math.max(...counts) - Math.min(...counts) > 1) wrong.push(`${view} «${g.name}»: rows of ${counts.join(" + ")}`);
          for (const r of g.rows) if (Math.max(...r) - Math.min(...r) > 2) wrong.push(`${view} «${g.name}»: a row's tiles ${r.join(", ")} px wide`);
        }
      }
      expect(seen, "grids were measured").toBeGreaterThan(1);
      expect(wrong).toEqual([]);
    });
  });
}
