// The classic console's side menu (1.0.56): the pages, Help and the account in one piece. Beside a long page it moves with
// it, then stays, with the frame on and off: scrolling down until its foot is at the window's bottom, scrolling up until its
// first entry is at the top. Nothing in it scrolls by itself, however short the window is. The account card grows with a
// long name or role.
import { expect, expectAccessible, seed, signIn, signInAs, test, title } from "./helpers.js";
import { CLASSIC, asPersonAnswering, expectCardWhole, expectFocusInSight, expectHelpAtEnd, expectMovesWithPage, expectNothingMoves, expectOnePiece, expectSameCardAway, expectShortPageHoldsMenu, expectStill, longPage } from "./menu-place.js";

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
    test.slow();
    await setFrame(request, frame);
    await signIn(page);
    await expect(page.locator(".cf-band")).toHaveCount(frame ? 1 : 0);
    await longPage(page, CLASSIC);
    for (const [width, height, fits] of [[1526, 780, true], [1366, 768, frame], [2061, 1030, true], [1093, 614, false]]) {
      const label = `${width}x${height}`;
      await page.setViewportSize({ width, height });
      await expectOnePiece(page, CLASSIC, { fits, atTop: height > 1000, label });
      await expectStill(page, CLASSIC);
      if (!fits) await expectMovesWithPage(page, CLASSIC, { label });
    }
    await expectFocusInSight(page, CLASSIC, { label: "1093x614" });
    await expectShortPageHoldsMenu(page, CLASSIC);
    await expectAccessible(page, { include: ".side" });
  });
}

test("a page opened from far down in the menu starts at its top, and the menu with it", async ({ page, request }) => {
  await setFrame(request, true);
  await page.setViewportSize({ width: 1366, height: 600 });
  await signIn(page);
  await longPage(page, CLASSIC);
  await page.evaluate(() => scrollTo(0, 900));
  await page.locator('.side [data-view="settings"]').click();
  await expect(page.locator("section.page:not(.pending)")).toHaveAttribute("data-route", /^#\/settings/);
  await expect(title(page)).toBeInViewport();
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await expect(page.locator(CLASSIC.entries).first()).toBeInViewport({ ratio: 1 });
});

for (const frame of [true, false]) {
  test(`with the frame ${frame ? "on" : "off"}, going from page to page moves nothing in the menu and nothing in the band`, async ({ page, request }) => {
    test.slow();
    await setFrame(request, frame);
    await page.addInitScript(() => localStorage.setItem("m-ai-a-admin-lang", "it"));
    await signIn(page);
    const drawn = (hash) => expect(page.locator("section.page:not(.pending):not([aria-busy])")).toHaveAttribute("data-route", new RegExp(`^${hash}`));
    const views = await page.locator(".side .nav [data-view]").evaluateAll((els) => els.map((el) => el.dataset.view));
    expect(views.length).toBeGreaterThan(8);
    const pages = [
      ...views.map((view) => [view, async () => (await page.locator(`.side .nav [data-view="${view}"]`).click(), await drawn(`#/${view}`))]),
      // Pages without an entry of their own.
      ...["replies", "account", "overview"].map((view) => [view, async () => (await page.evaluate((v) => (location.hash = `#/${v}`), view), await drawn(`#/${view}`))]),
    ];
    for (const [width, height] of [[1526, 780], [1366, 768], [2576, 1300]]) {
      await page.setViewportSize({ width, height });
      await expectNothingMoves(page, CLASSIC, pages, { label: `${width}x${height}` });
    }
  });
}

test("the Inbox's entry is as tall with a number as without, and says «99+» at most", async ({ page, request }) => {
  await setFrame(request, false);
  let waiting = 0;
  await page.route(/\/v1\/admin\/conversations\?handoff=waiting/, async (route) => {
    const res = await route.fetch();
    const items = Array.from({ length: waiting }, (_, i) => ({ id: `cnv_E2E${i}`, handoff: { status: "waiting" } }));
    await route.fulfill({ response: res, json: { ...(await res.json()), items, nextCursor: null } });
  });
  await page.setViewportSize({ width: 1526, height: 780 });
  await signInAs(page, "owner", { lang: "it" });
  const entry = page.locator('.side .nav [data-view="inbox"]');
  const heights = [];
  for (const [n, said] of [[0, null], [3, "3"], [12, "12"], [150, "99+"]]) {
    waiting = n;
    await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("m-ai-a-admin-waiting")).forEach((k) => localStorage.removeItem(k)));
    await page.reload();
    if (said) await expect(entry.locator(".nav-count > [aria-hidden]")).toHaveText(said);
    else await expect(page.locator("section.page:not(.pending) #page-title")).toBeVisible();
    for (const view of ["overview", "inbox"]) {
      await page.locator(`.side .nav [data-view="${view}"]`).click();
      await expect(page.locator(`.side .nav [data-view="${view}"]`)).toHaveAttribute("aria-current", "page");
      heights.push((await entry.boundingBox()).height);
    }
  }
  expect(Math.max(...heights) - Math.min(...heights), heights.join(" ")).toBe(0);
});

for (const frame of [true, false]) {
  test(`with the frame ${frame ? "on" : "off"}, the account card shows a long name and role whole, and stays in sight with them`, async ({ page, request }) => {
    test.slow();
    await setFrame(request, frame);
    await page.setViewportSize({ width: 1526, height: 780 });
    await signIn(page);
    await longPage(page, CLASSIC);
    await expectCardWhole(page, CLASSIC, { label: "1526x780" });
    // In the frame the blank above the first entry stays out, and all of it is in sight; else the menu moves with the page.
    for (const [width, height, fits] of [[1526, 780, frame], [1366, 768, false], [1093, 614, false]]) {
      const label = `${width}x${height}, a long name and role`;
      await page.setViewportSize({ width, height });
      await expectOnePiece(page, CLASSIC, { fits, atTop: height > 1000, label });
      if (!fits) await expectMovesWithPage(page, CLASSIC, { label });
    }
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
    // (A hidden button, as the new console's where it is not offered, starts nowhere.)
    const starts = [...el.querySelectorAll("label, .btn > .icon")].filter((e) => e.getClientRects().length).map((e) => e.getBoundingClientRect().left);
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

  for (const frame of [true, false]) {
    test(`with the frame ${frame ? "on" : "off"}, Help stands at the end of the bar at the top`, async ({ page, request }) => {
      await setFrame(request, frame);
      await signIn(page);
      await expect(page.locator(".mobilebar .help-open")).toBeVisible();
      await expectHelpAtEnd(page.locator(".mobilebar"), { label: "phone" });
    });
  }

  test("the drawer shows the account card whole", async ({ page, request }) => {
    await setFrame(request, false);
    await signIn(page);
    await page.locator(".mobilebar .btn").first().click();
    await expect(page.locator(CLASSIC.card)).toBeVisible();
    await expectCardWhole(page, CLASSIC, { label: "phone" });
  });
});
