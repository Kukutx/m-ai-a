import { expect, menuViews, signIn, test } from "./helpers.js";

/**
 * The cards of a page, each with the right edge of the row it sits in: the furthest right among the cards beside it
 * (overlapping it from top to bottom), and the page's right gutter (its content's right edge). Cards inside other cards
 * and in dialogs are left out. A card whose row stops short of the gutter leaves an empty band, or an empty cell in a
 * row of tiles (seven tiles, six to a row: the seventh alone in a row of six cells).
 */
const rows = (page) =>
  page.evaluate(() => {
    const pg = document.querySelector("section.page:not(.pending)");
    const cs = getComputedStyle(pg);
    const gutter = pg.getBoundingClientRect().right - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth);
    const cards = [...pg.querySelectorAll(".card")]
      .filter((c) => !c.parentElement.closest(".card, dialog") && c.getClientRects().length && getComputedStyle(c).visibility !== "hidden")
      .map((c) => {
        const r = c.getBoundingClientRect();
        const name = c.querySelector("h2, h3, legend, .k")?.textContent.trim().slice(0, 40) ?? c.className;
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

/** Opens a page by its address: below the side menu's breakpoint the menu is a drawer. */
async function go(page, view) {
  await page.evaluate((v) => (location.hash = `#/${v}`), view);
  await expect(page.locator("section.page:not(.pending)")).toHaveAttribute("data-route", new RegExp(`^#/${view}(?:[/?]|$)`));
  await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
  await expect(page.locator("section.page[aria-busy]")).toHaveCount(0);
}

// Wide screens (2576 and 1920 px), a laptop, a tablet held sideways and upright; a phone shows one card to a row.
for (const [width, height] of [
  [2576, 1354],
  [1920, 1080],
  [1366, 768],
  [1024, 768],
  [768, 1024],
]) {
  test.describe(`${width} px`, () => {
    test.use({ viewport: { width, height } });

    test("every page's cards reach the right gutter: no empty band beside a card, no empty cell in a row of tiles", async ({ page }) => {
      test.setTimeout(120_000);
      await signIn(page);
      const short = [];
      for (const view of [...(await menuViews(page)), "account"]) {
        await go(page, view);
        const { gutter, cards } = await rows(page);
        for (const c of cards) if (gutter - c.rowRight > 48) short.push(`${view}: «${c.name}» ends ${gutter - c.rowRight} px before the gutter`);
      }
      expect(short).toEqual([]);
    });
  });
}
