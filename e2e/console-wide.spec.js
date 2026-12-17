import { expect, menuViews, openPage, signIn, test } from "./helpers.js";

/**
 * The cards of a page, each with the right edge of the row it sits in: the furthest right among the cards beside it
 * (overlapping it from top to bottom), and the page's right gutter (its content's right edge). Cards inside other cards
 * and in dialogs are left out.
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

test.describe("a wide screen", () => {
  test.use({ viewport: { width: 2576, height: 1354 } });

  test("every page's cards reach the right gutter: no card leaves an empty band on its right", async ({ page }) => {
    test.setTimeout(120_000);
    await signIn(page);
    const short = [];
    for (const view of await menuViews(page)) {
      await openPage(page, view);
      const { gutter, cards } = await rows(page);
      for (const c of cards) if (gutter - c.rowRight > 48) short.push(`${view}: «${c.name}» ends ${gutter - c.rowRight} px before the gutter`);
    }
    expect(short).toEqual([]);
  });
});
