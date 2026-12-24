// The new console's Overview: the greeting is the page's own words, not a card, above Getting started and the
// figures (Shopify's admin home, Stripe's dashboard); Getting started's card is not mostly empty (on a wide page its
// steps sit side by side in even rows); and one gutter separates the page's blocks, as its tiles. Both with steps to
// do and with every step done (the card is then left out).
import { allowConsoleError, clearSignInLimits, expect, nextKeyField, seed, settled, test } from "./helpers.js";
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

/**
 * No Getting started card, as once every step is done: the card shows nothing until all its reads have answered, so one
 * read left unanswered gives the same page (the fresh test database has more steps to do than a real installation).
 */
async function allDone(page) {
  allowConsoleError(page, /usage\?days=30|Failed to load resource|Failed to fetch/);
  await page.route(/\/v1\/admin\/usage\?days=30$/, (route) => route.abort());
}

/** Getting started as on a new installation, every step to do with its line of words, whatever this database holds. */
async function nothingDone(page) {
  await page.route(/\/v1\/admin\/(models|sources|assistants|widgets|usage\?days=30)$/, async (route) => {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    const json = await response.json();
    const what = /admin\/(\w+)/.exec(route.request().url())[1];
    if (what === "models") for (const m of json) m.deployments = m.deployments.map((d) => ({ ...d, available: false }));
    else if (what === "usage") json.runs = 0;
    await route.fulfill({ response, json: what === "models" || what === "usage" ? json : [] });
  });
}

/** What is wrong with the page's blocks: the greeting in a card, a card mostly empty, gutters that differ. */
const layout = (page) =>
  page.evaluate(() => {
    const wrong = [];
    const greeting = document.querySelector("main h2");
    if (greeting.closest("[data-slot=card]")) wrong.push("the greeting is a card");
    // The page's blocks: the greeting's own block and the ones beside it.
    const blocks = [...greeting.parentElement.parentElement.parentElement.children].filter((el) => el.checkVisibility() && el.getBoundingClientRect().height);
    // How much of a card's inside its words, badges and buttons leave empty: mostly is more than half of it.
    for (const card of blocks.filter((el) => el.matches("[data-slot=card]"))) {
      const box = card.getBoundingClientRect();
      const cs = getComputedStyle(card);
      const inner = {
        left: box.left + parseFloat(cs.paddingLeft),
        right: box.right - parseFloat(cs.paddingRight),
        top: box.top + parseFloat(cs.paddingTop),
        bottom: box.bottom - parseFloat(cs.paddingBottom),
      };
      const parts = [];
      const walk = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        if (!n.data.trim()) continue;
        const r = document.createRange();
        r.selectNodeContents(n);
        parts.push(...[...r.getClientRects()].filter((x) => x.width));
      }
      for (const el of card.querySelectorAll("button, a, [data-slot=badge]")) parts.push(el.getBoundingClientRect());
      const used =
        (Math.max(...parts.map((x) => x.right)) - Math.min(...parts.map((x) => x.left))) *
        (Math.max(...parts.map((x) => x.bottom)) - Math.min(...parts.map((x) => x.top)));
      const empty = 1 - used / ((inner.right - inner.left) * (inner.bottom - inner.top));
      if (empty > 0.5) wrong.push(`«${card.textContent.trim().slice(0, 30)}»: ${Math.round(empty * 100)} % empty`);
    }
    // The gutters: between the blocks, between the cards of a row, between the tiles.
    const gutters = [];
    for (let i = 1; i < blocks.length; i++) gutters.push(Math.round(blocks[i].getBoundingClientRect().top - blocks[i - 1].getBoundingClientRect().bottom));
    for (const row of blocks.filter((el) => getComputedStyle(el).display === "grid")) {
      const [a, b] = [...row.children].map((el) => el.getBoundingClientRect());
      if (a && b && Math.abs(a.top - b.top) < 1) gutters.push(Math.round(b.left - a.right));
    }
    const tiles = document.querySelector("main .tile-grid");
    if (tiles) gutters.push(Math.round(parseFloat(getComputedStyle(tiles).columnGap)));
    if (Math.max(...gutters) - Math.min(...gutters) > 1) wrong.push(`gutters of ${[...new Set(gutters)].join(", ")} px`);
    return wrong;
  });

for (const [width, height] of [
  [2576, 1354],
  [1920, 1080],
  [1366, 768],
]) {
  for (const done of [false, true]) {
    test(`${width} px, ${done ? "every step done" : "steps to do"}: the greeting is page text, no card mostly empty, one gutter`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width, height });
      await (done ? allDone : nothingDone)(page);
      await signIn(page);
      await openFromMenu(page, "overview");
      const steps = page.getByRole("heading", { name: /Getting started|Primi passi/ });
      if (done) await expect(steps).toHaveCount(0);
      else await expect(steps).toHaveText(/0 (of|su) 5/);
      await page.waitForTimeout(300);
      expect(await layout(page)).toEqual([]);
    });
  }
}

/** Getting started with a step done and the last one to do, whatever this database holds. */
async function someDone(page) {
  await page.route(/\/v1\/admin\/(models|usage\?days=30)$/, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    if (Array.isArray(json)) json[0].deployments = [{ ...json[0].deployments[0], model: "example", available: true }];
    else json.runs = 0;
    await route.fulfill({ response, json });
  });
}

for (const [locale, words] of [
  ["it-IT", ["completato", "da fare"]],
  ["en-GB", ["done", "to do"]],
]) {
  test.describe(`Getting started, ${locale}`, () => {
    test.use({ locale });
    for (const [width, height, text, beside] of [
      [1366, 768, 1, true],
      [1093, 614, 1.25, true],
      [768, 1024, 1, true],
      [390, 844, 1.25, false],
    ]) {
      test(`${width} px, text at ${text * 100} %: each step's state is ${beside ? "beside its title, the lists' distance away" : "above its title"}`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        if (text !== 1) await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 16 * text, fixed: Math.round(13 * text) } });
        await someDone(page);
        await signIn(page);
        await openFromMenu(page, "overview");
        const steps = page.locator("main .setup-steps > li");
        await expect(steps).toHaveCount(5);
        for (const word of words) await expect(steps.getByText(word, { exact: true }).first()).toBeVisible();
        const rows = await steps.evaluateAll((all) =>
          all.map((li) => {
            const [state, title] = [li.querySelector("[data-slot=badge]"), li.querySelector("strong, a")].map((el) => el.getBoundingClientRect());
            return { across: title.left - state.right, below: title.top - state.bottom, left: title.left, cut: li.scrollWidth - li.clientWidth };
          }),
        );
        const rem = 16 * text;
        expect(new Set(rows.map((r) => Math.round(r.left))).size, "the titles start on one line").toBe(1);
        expect(Math.max(...rows.map((r) => r.cut)), "nothing leaves its row").toBeLessThanOrEqual(0);
        // The widest state is 0.75rem from the titles' column; the shorter ones leave a little more.
        if (beside) expect(Math.min(...rows.map((r) => r.across))).toBeCloseTo(0.75 * rem, 0);
        else expect(Math.min(...rows.map((r) => r.below)), "the title is under its state").toBeGreaterThanOrEqual(2);
      });
    }
  });
}
