// The new console's Overview: the greeting is the page's own words, not a card, above Getting started and the
// figures (Shopify's admin home, Stripe's dashboard); Getting started's card is not mostly empty (on a wide page its
// steps sit side by side in even rows); and one gutter separates the page's blocks, as its tiles. Both with steps to
// do and with every step done (the card is then left out).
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
  await expect(page.locator("main [role=status][aria-label]")).toHaveCount(0);
}

/** Every step done: a real model and a live website, as a set-up installation (the other steps are done in the seed). */
async function allDone(page) {
  await page.route("**/v1/admin/models", async (route) => {
    const response = await route.fetch();
    const aliases = await response.json();
    const first = aliases.find((a) => a.deployments?.length) ?? aliases[0];
    first.deployments = [{ ...first.deployments?.[0], id: "test-deployment", provider: "openai", model: "gpt-test", available: true }, ...(first.deployments ?? [])];
    await route.fulfill({ response, json: aliases });
  });
  await page.route("**/v1/admin/widgets", async (route) => {
    const response = await route.fetch();
    const widgets = await response.json();
    await route.fulfill({ response, json: widgets.map((w) => ({ ...w, allowedOrigins: [...(w.allowedOrigins ?? []), "https://www.comune.example.it"] })) });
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
    // How much of a card's inside its words, badges and buttons leave empty.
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
      if (empty >= 0.4) wrong.push(`«${card.textContent.trim().slice(0, 30)}»: ${Math.round(empty * 100)} % empty`);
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
      if (done) await allDone(page);
      await signIn(page);
      await openFromMenu(page, "overview");
      const steps = page.getByRole("heading", { name: /Getting started|Primi passi/ });
      if (done) await expect(steps).toHaveCount(0);
      else await expect(steps).toBeVisible();
      await page.waitForTimeout(300);
      expect(await layout(page)).toEqual([]);
    });
  }
}
