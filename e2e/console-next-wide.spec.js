// The new console (preview at /console/, e2e/preview.js) from a wide screen to a tablet upright: on every page built
// there, each card's row reaches the right edge of the page's content, so no card leaves an empty band beside it and no
// row of tiles ends in an empty cell (five figures, two to a row: the fifth alone in a row of two cells). The classic
// console's check: e2e/console-wide.spec.js.
import { clearSignInLimits, consolePages, expect, nextKeyField, seed, settled, test } from "./helpers.js";
import { preview } from "./preview.js";

const OPENER = /^(Open the menu|Apri il menu)$/;
const PAGES = /^(Pages|Pagine)$/;

test.beforeEach(() => clearSignInLimits(preview.database));

async function signIn(page) {
  await page.goto("/console/overview");
  const field = await nextKeyField(page);
  await field.fill(seed(preview.state).adminKey);
  await field.press("Enter");
  await expect(field).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

/** From the menu, as a person does: the drawer below the side menu's breakpoint. */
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

/**
 * Each card (not one inside another, nor in a dialog) with the right edge of its row, and the content's right edge. Beside a
 * long «Needs attention» Overview is one block of two columns, each as long as its own content (DESIGN.md): the block has to
 * reach the edge, not each card of the longer column.
 */
const rows = (page) =>
  page.evaluate(() => {
    const content = document.querySelector("main#main > div");
    const gutter = content.getBoundingClientRect().right - parseFloat(getComputedStyle(content).paddingRight);
    const cards = [...content.querySelectorAll("[data-slot=card]")]
      .filter((c) => !c.parentElement.closest("[data-slot=card], [role=dialog]") && c.getClientRects().length)
      .map((c) => {
        const r = c.getBoundingClientRect();
        const name = (c.querySelector("h2, h3, [data-slot=card-title]")?.textContent ?? c.textContent).trim().replace(/\s+/g, " ").slice(0, 40);
        return { name, top: r.top, bottom: r.bottom, right: r.right, block: c.closest("[data-long]") };
      })
      .filter((c) => c.bottom - c.top > 8);
    return {
      gutter: Math.round(gutter),
      cards: cards.map((c) => ({
        name: c.name,
        rowRight: Math.round(Math.max(...cards.filter((o) => (o.top < c.bottom && o.bottom > c.top) || (c.block && o.block === c.block)).map((o) => o.right))),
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

// Whatever this database holds: a source that does not update puts a line in the list and a card in the report.
test("beside a long list Overview is one block of two columns that reaches the right edge", async ({ page }) => {
  const answered = (url, change) =>
    page.route(url, async (route) => {
      const response = await route.fetch();
      await route.fulfill(response.ok() ? { response, json: change(await response.json()) } : { response });
    });
  await answered(/\/v1\/admin\/overview\?/, (o) => ({ ...o, attention: { ...o.attention, waitingHandoffs: 3, knowledgeGaps: 41, downvoted: 23, failedAnswers: 12, nobodyAlerted: true } }));
  const target = (i) => ({ type: "source", id: `src_wide_${i}`, name: `A page that does not answer ${i}` });
  await answered(/\/v1\/admin\/capacity\?/, (c) => ({ ...c, alerts: [1, 2, 3, 4, 5, 6].map((i) => ({ code: "source_sync_failed", severity: "warning", params: { source: target(i).name, documents: 3 }, target: target(i) })) }));
  await page.setViewportSize({ width: 1366, height: 768 });
  await signIn(page);
  const report = page.getByRole("region", { name: "Health and forecast" });
  await expect(report.getByText("A page that does not answer 6")).toBeVisible();
  await expect(page.locator("[data-long]")).toHaveCount(1);
  const { gutter, cards } = await rows(page);
  expect(cards.filter((c) => gutter - c.rowRight > 48)).toEqual([]);
  // The report is the longer column: nothing stands beside its last card.
  const [last, list] = [await report.locator("[data-slot=card]").last().boundingBox(), await page.locator("[data-slot=card]").filter({ has: page.getByRole("heading", { name: "Needs attention" }) }).boundingBox()];
  expect(last.y).toBeGreaterThan(list.y + list.height);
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
