// The classic console's side menu (1.0.56): the pages, Help and the account in one piece. Beside a long page it moves with
// it, then stays, down to the window's bottom, with the frame on and off; nothing in it scrolls by itself unless the window
// is shorter than the menu, and then the whole of it does. The account card says in its menu what its two lines cut.
import { expect, expectAccessible, seed, signIn, signInAs, test, title } from "./helpers.js";
import { CLASSIC, expectOnePiece, expectScrollsWhole, expectStill, longPage } from "./menu-place.js";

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
    for (const [width, height, fits] of [[1526, 780, true], [1366, 768, true], [2061, 1030, true], [1093, 614, false]]) {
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

test("the account card keeps two lines, and its menu says the whole of them", async ({ page, request }) => {
  await setFrame(request, false);
  const organization = "Example office with a name longer than the card";
  const had = (await (await request.get("/v1/admin/settings", { headers: { authorization: `Bearer ${seed().adminKey}` } })).json()).brand?.name ?? null;
  await signInAs(page, "admin");
  const card = page.locator(CLASSIC.card);
  const who = page.locator(".account-who");
  await expect(card.locator(".name")).toHaveText("Admin Example");
  await expect(who).toBeHidden();
  // A role line longer than the card is cut there, on one line.
  await card.locator(".role").evaluate((el, text) => (el.textContent = `Administrator · ${text}`), organization);
  const role = await card.locator(".role").evaluate((el) => ({ cut: el.scrollWidth > el.clientWidth, lines: Math.round(el.clientHeight / parseFloat(getComputedStyle(el).lineHeight)) }));
  expect(role).toEqual({ cut: true, lines: 1 });
  await card.click();
  await expect(who).toBeVisible();
  await expect(who).toContainText("Admin Example");
  await expect(who).toContainText("Administrator");
  await expect(who).toContainText(/@example\.com/);
  // Everything in the menu starts on one line down its left side, and nothing is wider than it.
  const lines = await page.locator(".account-menu").evaluate((menu) => {
    const starts = [...menu.querySelectorAll(".account-who, label > span, .btn > .icon")].filter((el) => el.offsetParent !== null || el.tagName === "svg").map((el) => Math.round(el.getBoundingClientRect().left));
    return { apart: Math.max(...starts) - Math.min(...starts), wide: menu.scrollWidth > menu.clientWidth };
  });
  expect(lines.wide).toBe(false);
  expect(lines.apart).toBeLessThanOrEqual(3);
  await expectAccessible(page, { include: ".side" });
  expect(had).toBe(null);
});
