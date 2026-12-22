// Settings on a wide screen (1.0.56, lib/columns.js): its cards in columns that end together, whatever their heights, so
// no column runs on beside empty ones; each card right under the one before; what Tab reaches follows the columns; a card
// that grows moves none to another column, and nothing moves once the page has settled. One column on a narrower screen.
import { allowConsoleError, expect, signIn, test } from "./helpers.js";

/** The cards in the page's own order (views/settings.js), by class. */
const ORDER = ["set-data", "set-sector", "set-brand", "set-theme", "set-signin", "set-vendor", "set-installation", "set-frame", "set-updates", "set-keys", "set-erase"];
const PAGE = "section.page:not(.pending)";

/** Two API keys, as an installation in use has. */
const twoKeys = (page) =>
  page.route("**/v1/admin/keys", (route) =>
    route.request().method() === "GET"
      ? route.fulfill({
          json: ["Website", "Reports"].map((name, i) => ({ id: `0000000${i}`, name, prefix: `key_${i}`, scopes: ["chat:write"], access: ["public"], createdAt: "2026-12-01T08:00:00Z", lastUsedAt: i ? null : "2026-12-20T08:00:00Z" })),
        })
      : route.continue());

async function settings(page) {
  await twoKeys(page);
  await signIn(page);
  await page.evaluate(() => (location.hash = "#/settings"));
  await expect(page.locator(PAGE)).toHaveAttribute("data-route", /^#\/settings/);
  await expect(page.locator("section.page[aria-busy]")).toHaveCount(0);
  await expect(page.locator(`${PAGE} .set-keys tbody>tr`)).toHaveCount(2);
  // Every card is filled and in its place (not «no request left»: a live stream may stay open).
  await expect.poll(() => layouts(page), { timeout: 15_000 }).toBe(1);
}

/** The cards shown, as the document has them: name, box, and the height each would have on its own. */
const cards = (page) =>
  page.evaluate((sel) => {
    const all = [...document.querySelectorAll(`${sel} .content .card`)].filter((c) => c.offsetHeight);
    const box = all.map((c) => c.getBoundingClientRect());
    const own = document.head.appendChild(document.createElement("style"));
    own.textContent = ".card-col>.card.card{flex:none}";
    const heights = all.map((c) => c.getBoundingClientRect().height);
    own.remove();
    return all.map((c, i) => ({ name: [...c.classList].find((x) => x.startsWith("set-")) ?? c.id, left: Math.round(box[i].left), top: box[i].top + scrollY, bottom: box[i].bottom + scrollY, stretched: Math.round(box[i].height - heights[i]) }));
  }, PAGE);
const byColumn = (list) => [...Map.groupBy(list, (c) => c.left).entries()].sort(([a], [b]) => a - b).map(([, column]) => column);
const names = (list) => list.map((c) => c.name);
const inOrder = (list) => names(list).filter((n) => ORDER.includes(n));

/** How many different layouts the cards and the save bars show over 60 frames: one when nothing moves. */
const layouts = (page) =>
  page.evaluate(() => new Promise((done) => {
    const seen = [];
    const frame = () => {
      seen.push([...document.querySelectorAll("section.page .card, .save-bar")].map((e) => Object.values(e.getBoundingClientRect().toJSON()).map((v) => v.toFixed(1)).join()).join(" "));
      if (seen.length < 60) requestAnimationFrame(frame);
      else done(new Set(seen).size);
    };
    requestAnimationFrame(frame);
  }));

for (const [width, height, count] of [
  [2576, 1300, 3],
  [1920, 1080, 2],
]) {
  test.describe(`${width} px`, () => {
    test.use({ viewport: { width, height } });

    test(`the cards fill ${count} columns that end together, in the order Tab follows, and none changes column`, async ({ page }) => {
      // Where each card is seen, frame by frame, from the first time it is painted.
      await page.addInitScript((sel) => {
        window.columnsSeen = {};
        const note = () => {
          for (const c of document.querySelectorAll(`${sel}[data-route^="#/settings"] .content .card`)) if (c.offsetHeight) (window.columnsSeen[[...c.classList].find((x) => x.startsWith("set-")) ?? c.id] ??= new Set()).add(Math.round(c.getBoundingClientRect().left));
        };
        // A resize observer is told after the frame's own work and before it is painted.
        const frame = () => {
          const painted = new ResizeObserver(() => {
            painted.disconnect();
            note();
            requestAnimationFrame(frame);
          });
          painted.observe(document.documentElement);
        };
        requestAnimationFrame(frame);
      }, PAGE);
      await settings(page);
      const all = await cards(page);
      const columns = byColumn(all);
      expect(columns).toHaveLength(count);
      expect(names(all)).toEqual(expect.arrayContaining(["set-frame", "set-keys", "set-erase"]));
      // They end together, and no card hides a hole in itself to do so.
      const ends = columns.map((column) => Math.max(...column.map((c) => c.bottom)));
      expect(Math.max(...ends) - Math.min(...ends), `the columns end at ${ends.map(Math.round)}`).toBeLessThanOrEqual(2);
      expect(all.filter((c) => c.stretched > 100)).toEqual([]);
      for (const column of columns) {
        // Each right under the one before, all from the same line.
        expect(column[0].top).toBeCloseTo(columns[0][0].top, 0);
        column.slice(1).forEach((c, i) => expect(Math.round(c.top - column[i].bottom), `${column[i].name} to ${c.name}`).toBe(20));
        // In the page's order.
        expect(inOrder(column)).toEqual(ORDER.filter((n) => names(column).includes(n)));
      }
      // The document, so Tab and a screen reader, goes down each column in turn.
      expect(names(all)).toEqual(names(columns.flat()));
      expect(names(all).at(0)).toBe("set-data");
      expect(names(all).at(-1)).toBe("set-erase");
      expect(await layouts(page)).toBe(1);
      const seen = await page.evaluate(() => Object.fromEntries(Object.entries(window.columnsSeen).map(([k, v]) => [k, v.size])));
      expect(Object.entries(seen).filter(([, places]) => places !== 1), "cards painted in more than one column").toEqual([]);

      // Every advanced part opened: the cards under it go down, none to another column.
      const more = page.locator(`${PAGE} .content .card details.fm-more:not(.fm-more-inline)>summary`);
      expect(await more.count()).toBeGreaterThan(0);
      for (const summary of await more.all()) if (await summary.isVisible()) await summary.click();
      expect(await layouts(page)).toBe(1);
      const grown = await cards(page);
      expect(grown.map((c) => [c.name, c.left])).toEqual(all.map((c) => [c.name, c.left]));
      expect(grown.filter((c) => c.stretched > 100)).toEqual([]);
    });
  });
}

test.describe("a window that changes width", () => {
  test.use({ viewport: { width: 1920, height: 1080 } });

  test("goes to one column in the page's order under 1600 px and back, keeping what is typed and where the focus is", async ({ page }) => {
    await settings(page);
    const name = page.locator(`${PAGE} .set-brand input[type="text"], ${PAGE} .set-brand input:not([type])`).first();
    await name.fill("Example console");
    await expect(name).toBeFocused();
    for (const [width, count] of [[1599, 1], [2200, 3], [1601, 2], [1366, 1]]) {
      await page.setViewportSize({ width, height: 1080 });
      await expect.poll(async () => byColumn(await cards(page)).length, { message: `${width} px` }).toBe(count);
      const all = await cards(page);
      if (count === 1) expect(inOrder(all)).toEqual(ORDER.filter((n) => names(all).includes(n)));
      expect(await layouts(page), `${width} px`).toBe(1);
      await expect(name).toHaveValue("Example console");
      await expect(name).toBeFocused();
    }
  });
});

test.describe("a card that reads its own data", () => {
  test.use({ viewport: { width: 2576, height: 1290 } });

  test("comes with the page however late its answer is: no card changes place after the page shows", async ({ page }) => {
    // Refused after a while, so the support access card shows whatever this server's mode is.
    allowConsoleError(page, /status of 500 .*\/v1\/admin\/support$/);
    await page.route(/\/v1\/admin\/support$/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      await route.fulfill({ status: 500, json: { error: { code: "internal", message: "Example failure" } } });
    });
    await twoKeys(page);
    await signIn(page);
    await page.evaluate(() => (location.hash = "#/settings"));
    await expect(page.locator(`${PAGE} .set-data`)).toBeVisible();
    const places = () => page.locator(`${PAGE} .content .card:visible`).evaluateAll((all) => all.map((c) => [c.id || c.className, ...["left", "top"].map((k) => Math.round(c.getBoundingClientRect()[k]))].join(" ")));
    const first = await places();
    expect(first.join("\n")).toContain("support-access");
    await page.waitForTimeout(2000);
    expect(await places()).toEqual(first);
  });
});
