// The new console's rows of figure tiles (shell/TileGrid.tsx), as the classic's: as many tiles to a row as fit at 11rem
// in the grid's own width (beside the side menu), at most eight, the rows as few and as even as they can be; the tiles
// of a row equally tall (Stripe's, Vercel's and Tremor's KPI rows) and their values starting on one line. From a phone
// to a wide screen.
import { clearSignInLimits, expect, seed, settled, test } from "./helpers.js";
import { preview } from "./preview.js";

const OPENER = /^(Open the menu|Apri il menu)$/;
const PAGES = /^(Pages|Pagine)$/;
// Insights' figures keep two to a row on a phone.
const LEAST = { insights: 2 };

test.beforeEach(() => clearSignInLimits(preview.database));

async function signIn(page) {
  await page.goto("/console/overview");
  const field = page.locator("#signin-key");
  const keyWay = page.getByRole("button", { name: /^(Sign in with the admin key|Accedi con la chiave di amministrazione)$/ });
  await expect(field.or(keyWay).first()).toBeVisible();
  if (!(await field.isVisible())) await keyWay.click();
  await field.fill(seed(preview.state).adminKey);
  await field.press("Enter");
  await expect(field).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

async function openFromMenu(page, id) {
  const drawer = await page.getByRole("button", { name: OPENER }).isVisible();
  if (drawer) await page.getByRole("button", { name: OPENER }).click();
  const link = page.getByRole("navigation", { name: PAGES }).locator(`a[href="/console/${id}"]`);
  await settled(page, async () => {
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/console/${id}$`));
    if (drawer) await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
  await expect(page.locator("main [role=status][aria-label]")).toHaveCount(0);
}

/** What is wrong with the page's rows of tiles: more rows than fit, uneven rows, unequal heights, values not level. */
const wrongRows = (page, least) =>
  page.evaluate((least) => {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const out = [];
    for (const grid of document.querySelectorAll("main .tile-grid")) {
      const tiles = [...grid.children].filter((t) => t.getBoundingClientRect().width > 0);
      if (tiles.length < 2) continue;
      const name = (t) => t.querySelector("[data-slot=card-description]")?.textContent.trim().slice(0, 24) ?? "?";
      const where = `«${name(tiles[0])}» …`;
      const rows = new Map();
      for (const t of tiles) {
        const top = Math.round(t.getBoundingClientRect().top);
        rows.set(top, [...(rows.get(top) ?? []), t]);
      }
      const sizes = [...rows.values()].map((r) => r.length);
      const gap = parseFloat(getComputedStyle(grid).columnGap) || 0;
      const fit = Math.max(1, least, Math.min(8, Math.floor((grid.clientWidth + gap) / (11 * rem + gap))));
      const want = Math.ceil(tiles.length / fit);
      if (sizes.length !== want) out.push(`${where}: rows of ${sizes.join(" + ")} in ${Math.round(grid.clientWidth)} px, ${want} fit`);
      if (Math.max(...sizes) - Math.min(...sizes) > 1) out.push(`${where}: rows of ${sizes.join(" + ")}`);
      for (const row of rows.values()) {
        const heights = row.map((t) => Math.round(t.getBoundingClientRect().height));
        const cards = row.map((t) => Math.round((t.querySelector("[data-slot=card]") ?? t).getBoundingClientRect().height));
        if (Math.max(...heights, ...cards) - Math.min(...heights, ...cards) > 1) out.push(`«${name(row[0])}» …: tiles ${heights.join("/")}, cards ${cards.join("/")} px tall`);
        const tops = row.map((t) => t.querySelector("[data-slot=card-title][data-variant^=figure]")).filter(Boolean).map((v) => Math.round(v.getBoundingClientRect().top));
        if (tops.length > 1 && Math.max(...tops) - Math.min(...tops) > 1) out.push(`«${name(row[0])}» …: values start at ${tops.join(", ")}`);
      }
    }
    return out;
  }, least);

for (const [width, height] of [
  [390, 844],
  [768, 1024],
  [1366, 768],
  [1920, 1080],
  [2576, 1354],
]) {
  test(`${width} px: a row of tiles holds as many as fit, its tiles equally tall and their values level`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height });
    await signIn(page);
    const wrong = [];
    for (const id of ["overview", "usage", "insights"]) {
      await openFromMenu(page, id);
      wrong.push(...(await wrongRows(page, LEAST[id] ?? 1)).map((w) => `${id}: ${w}`));
    }
    expect(wrong).toEqual([]);
  });
}
