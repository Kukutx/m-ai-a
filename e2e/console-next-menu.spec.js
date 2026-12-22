// The new console's side menu (preview at /console/, 1.0.56): one piece as the classic console's, with the same pages in the
// same places; a landmark of its own whose lists have their group's name; names that wrap; a drawer that opens on the page
// open now.
import AxeBuilder from "@axe-core/playwright";
import { clearSignInLimits, expect, expectAccessible, seed, test } from "./helpers.js";
import { APP, CLASSIC, asPersonAnswering, entryPlaces, expectCardWhole, expectOnePiece, expectReachesCard, expectSameCardAway, expectScrollsWhole, expectStill, longPage } from "./menu-place.js";
import { preview } from "./preview.js";

const origin = `http://localhost:${preview.port}`;
const key = () => seed(preview.state).adminKey;
async function setFrame(request, enabled) {
  const res = await request.fetch(`${origin}/v1/admin/settings/console-frame`, { method: "PATCH", headers: { authorization: `Bearer ${key()}`, origin }, data: { enabled } });
  expect(res.status(), await res.text()).toBe(200);
}
async function signIn(page) {
  await page.goto(`${origin}/console/overview`);
  const field = page.locator("#signin-key");
  const keyWay = page.getByRole("button", { name: /^(Sign in with the admin key|Accedi con la chiave di amministrazione)$/ });
  await expect(field.or(keyWay).first()).toBeVisible();
  if (!(await field.isVisible())) await keyWay.click();
  await field.fill(key());
  await field.press("Enter");
  await expect(field).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

test.beforeEach(() => clearSignInLimits(preview.database));
test.afterAll(async ({ playwright }) => {
  const api = await playwright.request.newContext();
  await setFrame(api, false);
  await api.dispose();
});

for (const frame of [true, false]) {
  test(`with the frame ${frame ? "on" : "off"}, the menu is one piece beside a long page, and nothing in it moves by itself`, async ({ page, request }) => {
    await setFrame(request, frame);
    await signIn(page);
    await expect(page.locator(".cf-band")).toHaveCount(frame ? 1 : 0);
    await longPage(page, APP);
    for (const [width, height, fits] of [[1526, 780, true], [1366, 768, frame], [2061, 1030, true], [1093, 614, false]]) {
      await page.setViewportSize({ width, height });
      await expectOnePiece(page, APP, { fits, label: `${width}x${height}` });
      await expectStill(page, APP);
    }
    await page.setViewportSize({ width: 1366, height: 650 });
    await expectScrollsWhole(page, APP);
    await expectAccessible(page, { include: '[data-slot="sidebar"]' });
  });
}

for (const frame of [true, false]) {
  test(`with the frame ${frame ? "on" : "off"}, the account card shows a long name and role whole, and stays in sight with them`, async ({ page, request }) => {
    await setFrame(request, frame);
    await page.setViewportSize({ width: 1526, height: 780 });
    await signIn(page);
    await longPage(page, APP);
    await expectCardWhole(page, APP, { label: "1526x780" });
    // In the frame the blank above the first entry moves out too, and all of it is in sight; else the menu scrolls a little.
    for (const [width, height, fits] of [[1526, 780, frame], [1366, 768, false]]) {
      const label = `${width}x${height}, a long name and role`;
      await page.setViewportSize({ width, height });
      await expectOnePiece(page, APP, { fits, label });
      if (!fits) await expectReachesCard(page, APP, { label });
    }
    await page.setViewportSize({ width: 1093, height: 614 });
    await expectScrollsWhole(page, APP);
  });
}

for (const [role, name] of [["agent", "Operatore"], ["admin", "Amministratore"], ["owner", "Proprietario"]]) {
  test(`${name}: switching to away and back never changes the account card's height`, async ({ page, request }) => {
    await setFrame(request, false);
    const set = await asPersonAnswering(page, APP, role);
    await signIn(page);
    await expectSameCardAway(page, APP, { role: name, set });
  });
}

test("both consoles have one menu: the same pages, in the same places", async ({ page, request }) => {
  await setFrame(request, false);
  const heights = [780, 1030];
  const places = async (where) => {
    const at = [];
    for (const height of heights) {
      await page.setViewportSize({ width: 1526, height });
      at.push(await entryPlaces(page, where));
    }
    return at;
  };
  await signIn(page);
  const app = await places(APP);
  // The classic console of the same server.
  await page.goto(`${origin}/admin/`);
  await page.evaluate((k) => sessionStorage.setItem("m-ai-a-admin-key", k), key());
  await page.reload();
  await expect(page.locator("#page-title")).toBeVisible();
  const classic = await places(CLASSIC);
  for (const [n, height] of heights.entries()) {
    // Usage is a page of the new console alone: the entries after it start one row lower.
    const usage = app[n].findIndex(([name]) => name === "Usage");
    expect(usage).toBeGreaterThan(0);
    const shared = app[n].filter((_, i) => i !== usage);
    expect(shared.map(([name]) => name)).toEqual(classic[n].map(([name]) => name));
    for (let i = 0; i < usage; i++) expect(Math.abs(shared[i][1] - classic[n][i][1]), `${height} px high, ${shared[i][0]}`).toBeLessThanOrEqual(2);
  }
});

test("the menu is a landmark of its own, and each list has its group's name", async ({ page, request }) => {
  await setFrame(request, false);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const menu = page.getByRole("complementary", { name: "Main menu" });
  await expect(menu).toBeVisible();
  for (const group of ["Activity", "Build", "Deploy", "Administration"]) await expect(menu.getByRole("list", { name: group, exact: true })).toBeVisible();
  // The account card is in the menu's landmark, not outside every one.
  await expect(menu.locator('[data-slot="sidebar-footer"] button')).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).withRules(["region", "landmark-unique", "landmark-complementary-is-top-level"]).analyze();
  expect(violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html}`))).toEqual([]);
});

test("with a person's own text spacing a long name goes on to a second line, whole", async ({ page, request }) => {
  await setFrame(request, false);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  // WCAG 1.4.12's spacing, on the longest word a name has here.
  await page.addStyleTag({ content: "* { letter-spacing: 0.12em !important; word-spacing: 0.16em !important; line-height: 1.5 !important; }" });
  const names = page.locator(`${APP.entries} > span`);
  await names.first().evaluate((el) => (el.textContent = "Knowledge base of the example office"));
  const seen = await names.evaluateAll((els) =>
    els.map((el) => {
      const row = el.closest("a").getBoundingClientRect();
      const r = el.getBoundingClientRect();
      return { name: el.textContent, whole: el.scrollWidth <= el.clientWidth + 1 && r.right <= row.right && r.top >= row.top && r.bottom <= row.bottom, tall: r.height };
    }),
  );
  expect(seen.filter((s) => !s.whole)).toEqual([]);
  expect(seen[0].tall).toBeGreaterThan(seen[1].tall * 1.5);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

  test("the menu opens with the focus on the page open now, and its rows are tall enough for a finger", async ({ page, request }) => {
    await setFrame(request, false);
    await signIn(page);
    await page.getByRole("button", { name: "Open the menu" }).click();
    const drawer = page.getByRole("dialog");
    await expect(drawer.getByRole("link", { name: "Overview" })).toBeFocused();
    const rows = await drawer.locator('[data-slot="sidebar-menu-button"]').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
    expect(Math.min(...rows)).toBeGreaterThanOrEqual(44);
    await expectCardWhole(page, { ...APP, card: `[role="dialog"] ${APP.card}` }, { label: "phone" });
    await expectAccessible(page, { include: '[role="dialog"]' });
  });
});
