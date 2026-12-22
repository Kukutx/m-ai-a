// The classic console's side menu (1.0.56): the pages, Help and the account in one piece. Beside a long page it moves with
// it, then stays, down to the window's bottom, with the frame on and off; nothing in it scrolls by itself unless the window
// is shorter than the menu, and then the whole of it does. The account card grows with a long name or role.
import { expect, expectAccessible, seed, signIn, signInAs, test, title } from "./helpers.js";
import { CLASSIC, asPersonAnswering, expectCardWhole, expectOnePiece, expectReachesCard, expectSameCardAway, expectScrollsWhole, expectStill, longPage } from "./menu-place.js";

const admin = (request, path, data) => request.fetch(`/v1/admin${path}`, { method: "PATCH", headers: { authorization: `Bearer ${seed().adminKey}` }, data });
async function setFrame(request, enabled) {
  const res = await admin(request, "/settings/console-frame", { enabled });
  expect(res.status(), await res.text()).toBe(200);
}
test.describe.configure({ mode: "serial" });
test.afterAll(async ({ playwright, baseURL }) => {
  const api = await playwright.request.newContext({ baseURL });
  await setFrame(api, false);
  await api.dispose();
});

for (const frame of [true, false]) {
  test(`with the frame ${frame ? "on" : "off"}, the menu is one piece beside a long page, and nothing in it moves by itself`, async ({ page, request }) => {
    await setFrame(request, frame);
    await signIn(page);
    await expect(page.locator(".cf-band")).toHaveCount(frame ? 1 : 0);
    await longPage(page, CLASSIC);
    for (const [width, height, fits] of [[1526, 780, true], [1366, 768, frame], [2061, 1030, true], [1093, 614, false]]) {
      await page.setViewportSize({ width, height });
      await expectOnePiece(page, CLASSIC, { fits, label: `${width}x${height}` });
      await expectStill(page, CLASSIC);
    }
    await page.setViewportSize({ width: 1366, height: 650 });
    await expectScrollsWhole(page, CLASSIC);
    await expectAccessible(page, { include: ".side" });
  });
}

test("a page's entry below a short window's edge comes into sight in the menu, and the page stays at its top", async ({ page, request }) => {
  await setFrame(request, true);
  await page.setViewportSize({ width: 1366, height: 600 });
  await signIn(page);
  await page.goto("/admin/#/settings");
  await expect(page.locator("section.page:not(.pending)")).toHaveAttribute("data-route", /^#\/settings/);
  await expect(title(page)).toBeVisible();
  const seen = await page.evaluate(() => {
    const entry = document.querySelector('.nav [aria-current="page"]').getBoundingClientRect();
    const side = document.querySelector(".side").getBoundingClientRect();
    return { page: scrollY, inMenu: entry.top >= side.top && entry.bottom <= side.bottom };
  });
  expect(seen).toEqual({ page: 0, inMenu: true });
});

for (const frame of [true, false]) {
  test(`with the frame ${frame ? "on" : "off"}, the account card shows a long name and role whole, and stays in sight with them`, async ({ page, request }) => {
    await setFrame(request, frame);
    await page.setViewportSize({ width: 1526, height: 780 });
    await signIn(page);
    await longPage(page, CLASSIC);
    await expectCardWhole(page, CLASSIC, { label: "1526x780" });
    // In the frame the blank above the first entry moves out too, and all of it is in sight; else the menu scrolls a little.
    for (const [width, height, fits] of [[1526, 780, frame], [1366, 768, false]]) {
      const label = `${width}x${height}, a long name and role`;
      await page.setViewportSize({ width, height });
      await expectOnePiece(page, CLASSIC, { fits, label });
      if (!fits) await expectReachesCard(page, CLASSIC, { label });
    }
    await page.setViewportSize({ width: 1093, height: 614 });
    await expectScrollsWhole(page, CLASSIC);
  });
}

for (const [role, name] of [["agent", "Operatore"], ["admin", "Amministratore"], ["owner", "Proprietario"]]) {
  test(`${name}: switching to away and back never changes the account card's height`, async ({ page, request }) => {
    await setFrame(request, false);
    const set = await asPersonAnswering(page, CLASSIC, role);
    await signIn(page);
    await expectSameCardAway(page, CLASSIC, { role: name, set });
  });
}

test("in the account's menu everything starts on one line down its side, and nothing goes past it", async ({ page, request }) => {
  await setFrame(request, false);
  await signInAs(page, "admin", { lang: "it" });
  await page.locator(CLASSIC.card).click();
  const menu = page.locator(".account-menu");
  await expect(menu).toBeVisible();
  const seen = await menu.evaluate((el) => {
    const [r, style] = [el.getBoundingClientRect(), getComputedStyle(el)];
    const right = r.right - parseFloat(style.paddingRight);
    const starts = [...el.querySelectorAll("label, .btn > .icon")].map((e) => e.getBoundingClientRect().left);
    const range = document.createRange();
    const past = [...el.querySelectorAll("label, .btn")].filter((e) => (range.selectNodeContents(e), range.getBoundingClientRect().right > right + 0.5));
    return { apart: Math.max(...starts) - Math.min(...starts), past: past.map((e) => e.textContent) };
  });
  expect(seen.apart).toBeLessThanOrEqual(1);
  expect(seen.past).toEqual([]);
  await expectAccessible(page, { include: ".side" });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

  test("the drawer shows the account card whole", async ({ page, request }) => {
    await setFrame(request, false);
    await signIn(page);
    await page.locator(".mobilebar .btn").first().click();
    await expect(page.locator(CLASSIC.card)).toBeVisible();
    await expectCardWhole(page, CLASSIC, { label: "phone" });
  });
});
