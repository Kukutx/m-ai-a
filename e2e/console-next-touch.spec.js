// The new console on a touch screen (React, preview at /console/, e2e/preview.js): no two tap areas meet. On a phone
// with a touch screen, at 100 % and 125 % text, the side menu's drawer, every page the menu opens in the new console,
// and the kit's gallery: a finger just inside the edge of a control reaches that control, never a neighbour (rows and
// segments are taller there, buttons answer a little outside their box: styles.css, touch-target), and just outside
// a button it reaches that button or nothing else that can be used.
import { clearSignInLimits, expect, seed, settled, test } from "./helpers.js";
import { preview } from "./preview.js";

test.beforeEach(() => clearSignInLimits(preview.database));
test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

async function signIn(page, path) {
  await page.goto(path);
  const field = page.locator("#signin-key");
  const keyWay = page.getByRole("button", { name: "Sign in with the admin key" });
  // A fresh database has no password yet: the admin key is the first way in; otherwise it is one click away.
  await expect(field.or(keyWay).first()).toBeVisible();
  if (!(await field.isVisible())) await keyWay.click();
  await field.fill(seed(preview.state).adminKey);
  await field.press("Enter");
  // The sign-in page has its own heading: the console's is the one once the sign-in has gone.
  await expect(field).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

/**
 * Where a finger lands near each control on screen, scrolled from top to bottom: the problems found (a control that
 * takes a tap meant for another). Controls under a fixed or sticky bar, disabled, hidden from use (under a modal) or
 * smaller than a finger can aim at on purpose (visually hidden ones) are left out.
 */
async function overlaps(page) {
  return page.evaluate(async () => {
    const CONTROLS = "a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=option], [role=checkbox], [role=radio], [role=switch]";
    const owner = (x, y) => document.elementFromPoint(x, y)?.closest(CONTROLS) ?? null;
    const related = (a, b) => !b || a === b || a.contains(b) || b.contains(a);
    const name = (el) => `${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 30)}"`;
    const problems = new Set();
    const scroller = document.scrollingElement;
    const check = () => {
      const bars = [...document.querySelectorAll("body *")]
        .filter((el) => ["fixed", "sticky"].includes(getComputedStyle(el).position))
        .map((el) => [el, el.getBoundingClientRect()]);
      for (const el of document.querySelectorAll(CONTROLS)) {
        if (el.closest("[aria-hidden=true], [inert]") || el.matches(":disabled, [aria-disabled=true]") || getComputedStyle(el).pointerEvents === "none") continue;
        const parts = el.getClientRects();
        if (parts.length !== 1) continue;
        const r = parts[0];
        if (r.width < 8 || r.height < 8 || r.top < 0 || r.left < 0 || r.bottom > innerHeight || r.right > innerWidth) continue;
        if (bars.some(([bar, b]) => !bar.contains(el) && b.left < r.right + 4 && r.left - 4 < b.right && b.top < r.bottom + 4 && r.top - 4 < b.bottom)) continue;
        const mx = r.left + r.width / 2;
        const my = r.top + r.height / 2;
        const inside = [[mx, r.top + 2], [mx, r.bottom - 2], [r.left + 2, my], [r.right - 2, my]];
        for (const [x, y] of inside) {
          const o = owner(x, y);
          if (o && !related(el, o)) problems.add(`${name(o)} takes a tap inside ${name(el)}`);
        }
        if (!el.classList.contains("touch-target")) continue;
        const outside = [[mx, r.top - 1], [mx, r.bottom + 1], [r.left - 1, my], [r.right + 1, my]];
        for (const [x, y] of outside) {
          const o = owner(x, y);
          if (o && !related(el, o)) problems.add(`${name(o)} takes a tap 1 px from ${name(el)}`);
        }
      }
    };
    for (let top = 0; ; top += innerHeight / 2) {
      scroller.scrollTo(0, top);
      await new Promise((go) => requestAnimationFrame(() => requestAnimationFrame(go)));
      check();
      if (top + innerHeight >= scroller.scrollHeight) break;
    }
    scroller.scrollTo(0, 0);
    return [...problems];
  });
}

for (const text of [1, 1.25]) {
  test(`no two tap areas meet, text at ${text * 100} %`, async ({ page, context }) => {
    test.setTimeout(120_000);
    if (text !== 1) await (await context.newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: Math.round(16 * text), fixed: Math.round(13 * text) } });
    await signIn(page, "/console/");
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);

    // The drawer, open: its entries, and the pages it opens here.
    const opener = page.getByRole("button", { name: "Open the menu" });
    await opener.tap();
    const drawer = page.getByRole("dialog");
    await expect(drawer.getByRole("link").first()).toBeVisible();
    await page.waitForTimeout(400);
    expect(await overlaps(page), "the drawer").toEqual([]);
    const here = await drawer.locator('nav a[href^="/console/"]').evaluateAll((links) => [...new Set(links.map((a) => a.getAttribute("href")))]);
    expect(here.length).toBeGreaterThan(0);
    await page.keyboard.press("Escape");

    // Each page is opened from the drawer, as a person does: a new page load would sign out (the sign-in is kept in
    // memory) and leave the sign-in page, with its own heading, to be checked in the page's place.
    for (const path of here) {
      await opener.tap();
      await settled(page, async () => {
        await drawer.locator(`nav a[href="${path}"]`).tap();
        await expect(page).toHaveURL(new RegExp(`${path}$`));
        await expect(drawer).toBeHidden();
        await expect(page.locator("#signin-key")).toHaveCount(0);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      });
      expect(await overlaps(page), path).toEqual([]);
    }
    // The gallery is outside the menu: opened by its address, so signed in again there.
    await signIn(page, "/console/gallery");
    await expect(page.locator("#signin-key")).toHaveCount(0);
    expect(await overlaps(page), "/console/gallery").toEqual([]);
  });
}
