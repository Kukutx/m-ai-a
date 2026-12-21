// The new console (preview at /console/, e2e/preview.js) from a wide screen to a tablet upright: on every page built
// there, each card's row reaches the right edge of the page's content, so no card leaves an empty band beside it and no
// row of tiles ends in an empty cell (five figures, two to a row: the fifth alone in a row of two cells). The classic
// console's check: e2e/console-wide.spec.js.
import { clearSignInLimits, consolePages, expect, seed, settled, test } from "./helpers.js";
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

/** From the menu, as a person does (a new page load signs out): the drawer below the side menu's breakpoint. */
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

/** Each card (not one inside another, nor in a dialog) with the right edge of its row, and the content's right edge. */
const rows = (page) =>
  page.evaluate(() => {
    const content = document.querySelector("main#main > div");
    const gutter = content.getBoundingClientRect().right - parseFloat(getComputedStyle(content).paddingRight);
    const cards = [...content.querySelectorAll("[data-slot=card]")]
      .filter((c) => !c.parentElement.closest("[data-slot=card], [role=dialog]") && c.getClientRects().length)
      .map((c) => {
        const r = c.getBoundingClientRect();
        const name = (c.querySelector("h2, h3, [data-slot=card-title]")?.textContent ?? c.textContent).trim().replace(/\s+/g, " ").slice(0, 40);
        return { name, top: r.top, bottom: r.bottom, right: r.right };
      })
      .filter((c) => c.bottom - c.top > 8);
    return {
      gutter: Math.round(gutter),
      cards: cards.map((c) => ({
        name: c.name,
        rowRight: Math.round(Math.max(...cards.filter((o) => o.top < c.bottom && o.bottom > c.top).map((o) => o.right))),
      })),
    };
  });

test("every page's cards reach the right edge at every width: no empty band, no empty cell in a row of tiles", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 2576, height: 1354 });
  await signIn(page);
  const pages = consolePages()
    .filter((p) => p.built)
    .map((p) => p.id);
  const short = [];
  for (const [width, height] of [
    [2576, 1354],
    [1920, 1080],
    [1366, 768],
    [1024, 768],
    [768, 1024],
  ]) {
    await page.setViewportSize({ width, height });
    for (const id of pages) {
      await openFromMenu(page, id);
      const { gutter, cards } = await rows(page);
      for (const c of cards) if (gutter - c.rowRight > 48) short.push(`${width} px, ${id}: «${c.name}» ends ${gutter - c.rowRight} px before the edge`);
    }
  }
  expect(short).toEqual([]);
});

// One wide rule for both consoles (admin.css, AppShell): from 1600 px the content runs to the classic's 2400 px, not a
// 1152 px column with empty bands either side.
test("from 1600 px the content runs to the classic console's width", async ({ page }) => {
  await page.setViewportSize({ width: 2576, height: 1354 });
  await signIn(page);
  for (const [width, height] of [
    [2576, 1354],
    [1920, 1080],
    [1600, 900],
  ]) {
    await page.setViewportSize({ width, height });
    const { content, room } = await page.evaluate(() => {
      const main = document.querySelector("main#main");
      const cs = getComputedStyle(main);
      const inner = main.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      return { content: Math.round(main.querySelector(":scope > div").getBoundingClientRect().width), room: Math.round(Math.min(inner, 2400)) };
    });
    expect(content, `${width} px: the content is ${content} px of ${room}`).toBeGreaterThanOrEqual(room - 1);
  }
});
