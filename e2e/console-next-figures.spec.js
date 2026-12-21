// The new console's rows of figures line up (shell/TileGrid.tsx evenTiles): in a row the values share one size and start
// on one line, whatever the length of the names above them; a value is smaller than the figure's own size only when one
// of its row does not fit at it. On a tablet upright, a laptop and a wide screen.
import { clearSignInLimits, expect, seed, settled, test } from "./helpers.js";
import { preview } from "./preview.js";

const OPENER = /^(Open the menu|Apri il menu)$/;
const PAGES = /^(Pages|Pagine)$/;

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
}

/** Per row of tiles with two or more: the values' sizes and tops, and whether a smaller value was needed. */
const figureRows = (page) =>
  page.evaluate(() => {
    const oneLine = (el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const lines = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size;
      const card = el.closest("[data-slot=card]").getBoundingClientRect();
      return lines <= 1 && el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= card.right + 0.5;
    };
    const out = [];
    for (const grid of document.querySelectorAll("main .tile-grid")) {
      const rows = new Map();
      for (const tile of grid.children) {
        const v = tile.querySelector("[data-slot=card-title][data-variant^=figure]");
        if (!v) continue;
        const top = Math.round(tile.getBoundingClientRect().top);
        rows.set(top, [...(rows.get(top) ?? []), v]);
      }
      for (const values of rows.values()) {
        if (values.length < 2) continue;
        const stepped = values.some((v) => v.dataset.fit);
        let needed = true;
        if (stepped) {
          const kept = values.map((v) => v.dataset.fit);
          values.forEach((v) => v.removeAttribute("data-fit"));
          needed = !values.every(oneLine);
          values.forEach((v, i) => kept[i] && v.setAttribute("data-fit", kept[i]));
        }
        out.push({
          names: values.map((v) => v.closest("[data-slot=card]").querySelector("[data-slot=card-description]")?.textContent.trim().slice(0, 30)),
          sizes: values.map((v) => getComputedStyle(v).fontSize),
          tops: values.map((v) => Math.round(v.getBoundingClientRect().top)),
          stepped,
          needed,
        });
      }
    }
    return out;
  });

for (const [width, height] of [
  [768, 1024],
  [1366, 768],
  [2576, 1354],
]) {
  test(`${width} px: a row's figures share one size and start on one line`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height });
    await signIn(page);
    const wrong = [];
    let rows = 0;
    for (const id of ["overview", "usage", "insights"]) {
      await openFromMenu(page, id);
      for (const r of await figureRows(page)) {
        rows++;
        const what = `${id}: ${r.names.map((n) => `«${n}»`).join(", ")}`;
        if (new Set(r.sizes).size > 1) wrong.push(`${what}: values in sizes ${r.sizes.join(", ")}`);
        if (Math.max(...r.tops) - Math.min(...r.tops) > 1) wrong.push(`${what}: values start at ${r.tops.join(", ")}`);
        if (r.stepped && !r.needed) wrong.push(`${what}: smaller than the figure's size though they fit at it`);
      }
    }
    expect(rows, "rows of figures were measured").toBeGreaterThan(0);
    expect(wrong).toEqual([]);
  });
}
