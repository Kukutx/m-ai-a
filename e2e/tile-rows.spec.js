// The classic console's rows of figures are even, as the new console's TileGrid: as few rows as fit at 170 px a tile, at
// most eight to a row, the rows differing by one tile at most (seven are four and three, never five and two), and the
// tiles of a row share its width equally (admin.css .grid).
import { expect, signIn, test } from "./helpers.js";

async function go(page, view) {
  await page.evaluate((v) => (location.hash = `#/${v}`), view);
  await expect(page.locator("section.page:not(.pending)")).toHaveAttribute("data-route", new RegExp(`^#/${view}(?:[/?]|$)`));
  await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
  await expect(page.locator("section.page[aria-busy]")).toHaveCount(0);
}

/** Each grid of the page: its tiles in rows (by their top), with their widths. */
const grids = (page, selector = ".grid") =>
  page.evaluate((sel) =>
    [...document.querySelectorAll(`section.page:not(.pending) ${sel}`)]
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
        const gap = parseFloat(getComputedStyle(g).columnGap) || 0;
        return { name, rows: [...rows.values()], width: g.clientWidth, gap };
      }),
    selector,
  );

for (const [width, height] of [
  [2576, 1354],
  [1920, 1080],
  [1366, 768],
  [1024, 768],
  [768, 1024],
  [390, 844],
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
          const n = counts.reduce((a, b) => a + b, 0);
          // Two to a row from 320 px (a phone), then as many 170 px tiles as fit.
          const fit = Math.max(g.width >= 320 ? 2 : 1, Math.min(8, Math.floor((g.width + g.gap) / (170 + g.gap))));
          if (counts.length !== Math.ceil(n / fit)) wrong.push(`${view} «${g.name}»: rows of ${counts.join(" + ")} in ${g.width} px, where ${fit} fit to a row`);
          if (Math.max(...counts) - Math.min(...counts) > 1) wrong.push(`${view} «${g.name}»: rows of ${counts.join(" + ")}`);
          for (const r of g.rows) if (Math.max(...r) - Math.min(...r) > 2) wrong.push(`${view} «${g.name}»: a row's tiles ${r.join(", ")} px wide`);
        }
      }
      expect(seen, "grids were measured").toBeGreaterThan(1);
      expect(wrong).toEqual([]);
    });
  });
}

// From 1600 px Overview's «Getting started» puts its steps side by side in even rows (look.css), not five bands across.
for (const [width, height] of [
  [2576, 1354],
  [1920, 1080],
]) {
  test.describe(`${width} px`, () => {
    test.use({ viewport: { width, height } });

    test("Getting started's steps are side by side in even rows", async ({ page }) => {
      await signIn(page);
      await go(page, "overview");
      const [steps] = await grids(page, ".steps");
      test.skip(!steps, "every step is done: the list is not shown");
      const counts = steps.rows.map((r) => r.length);
      expect(counts.length, `rows of ${counts.join(" + ")}`).toBeLessThan(steps.rows.flat().length);
      expect(Math.max(...counts) - Math.min(...counts), `rows of ${counts.join(" + ")}`).toBeLessThanOrEqual(1);
      for (const r of steps.rows) expect(Math.max(...r) - Math.min(...r), `a row's steps ${r.join(", ")} px wide`).toBeLessThanOrEqual(2);
    });
  });
}
