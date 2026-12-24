// The new console on a touch screen (React, preview at /console/, e2e/preview.js): no two tap areas meet. On a phone
// with a touch screen, at 100 % and 125 % text, the side menu's drawer, every page the menu opens in the new console,
// and the kit's gallery: a finger just inside the edge of a control reaches that control, never a neighbour (rows and
// segments are taller there, buttons answer a little outside their box: styles.css, touch-target), and just outside
// a button it reaches that button or nothing else that can be used. And each control answers over 44 px (Apple's 44 pt),
// its box or what the kit adds round it: a tick box or a radio with its label's row, an icon round its middle.
import { clearSignInLimits, expect, nextKeyField, seed, settled, test } from "./helpers.js";
import { preview } from "./preview.js";

test.beforeEach(() => clearSignInLimits(preview.database));
test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

async function signIn(page, path) {
  await page.goto(path);
  const field = await nextKeyField(page);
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
async function overlaps(page, window = null) {
  return page.evaluate(async (window) => {
    const CONTROLS = "a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=option], [role=checkbox], [role=radio], [role=switch]";
    const owner = (x, y) => document.elementFromPoint(x, y)?.closest(CONTROLS) ?? null;
    const related = (a, b) => !b || a === b || a.contains(b) || b.contains(a);
    const name = (el) => `${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 30)}"`;
    const problems = new Set();
    const scroller = window ? document.querySelector(window) : document.scrollingElement;
    const check = () => {
      const bars = [...document.querySelectorAll("body *")]
        .filter((el) => ["fixed", "sticky"].includes(getComputedStyle(el).position))
        .map((el) => [el, el.getBoundingClientRect()]);
      for (const el of document.querySelectorAll(CONTROLS)) {
        // What a folded part holds has a place, but is not there.
        if (el.closest("[aria-hidden=true], [inert]") || el.matches(":disabled, [aria-disabled=true]") || !el.checkVisibility() || getComputedStyle(el).pointerEvents === "none") continue;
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
  }, window);
}

/** A finger's target (--target-touch), as the page computes it. */
const fingerSize = (page) =>
  page.evaluate(() => {
    const probe = Object.assign(document.createElement("i"), { style: "position:absolute;height:var(--target-touch)" });
    document.body.append(probe);
    const { height } = probe.getBoundingClientRect();
    probe.remove();
    return height;
  });

/**
 * The controls a finger has less than --target-touch for, across or down, counted from their middle on the screen. Left
 * out: links and buttons written in a line of text (WCAG 2.5.8's exception); a line that is a link of its own is not.
 */
async function tooSmall(page, window = null) {
  const need = (await fingerSize(page)) - 1;
  return page.evaluate(([window, need]) => {
    const CONTROLS = "a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [role=menuitem], [role=checkbox], [role=radio], [role=switch]";
    const inText = (el) => el.matches('[data-size="inline"]') || (el.matches("a:not([data-slot], [data-sidebar])") && getComputedStyle(el).display === "inline");
    const small = [];
    for (const el of (window ? document.querySelector(window) : document).querySelectorAll(CONTROLS)) {
      if (el.closest("[aria-hidden=true], [inert]") || el.matches(":disabled") || inText(el) || !el.checkVisibility()) continue;
      el.scrollIntoView({ block: "center", inline: "nearest" });
      const r = el.getBoundingClientRect();
      const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
      const mine = (x, y) => {
        const at = document.elementFromPoint(x, y);
        const owner = at?.closest(CONTROLS) ?? at?.closest("label")?.control;
        return Boolean(owner) && (owner === el || el.contains(owner));
      };
      // Read by a screen reader only.
      if (r.width < 2 || !mine(x, y)) continue;
      const reach = (dx, dy) => {
        let n = 0;
        while (n < need && mine(x + dx * (n + 1), y + dy * (n + 1))) n++;
        return n;
      };
      const [across, down] = [reach(-1, 0) + reach(1, 0) + 1, reach(0, -1) + reach(0, 1) + 1];
      if (across < need || down < need) small.push(`${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") ?? el.textContent ?? el.id).trim().slice(0, 40)}": ${across} × ${down}`);
    }
    return small;
  }, [window, need]);
}

for (const text of [1, 1.25]) {
  test(`each control has 44 px for a finger and no two tap areas meet, text at ${text * 100} %`, async ({ page, context }) => {
    test.setTimeout(120_000);
    if (text !== 1) await (await context.newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: Math.round(16 * text), fixed: Math.round(13 * text) } });
    await signIn(page, "/console/");
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
    // A finger does not grow with the text: 44 px, or the control's own 2.25rem where that is more.
    expect(await fingerSize(page)).toBe(Math.max(44, 36 * text));

    // The drawer, open: its entries, and the pages it opens here.
    const opener = page.getByRole("button", { name: "Open the menu" });
    await opener.tap();
    const drawer = page.getByRole("dialog");
    await expect(drawer.getByRole("link").first()).toBeVisible();
    await page.waitForTimeout(400);
    expect(await overlaps(page), "the drawer").toEqual([]);
    expect(await tooSmall(page, '[role="dialog"]'), "the drawer").toEqual([]);
    const here = await drawer.locator('nav a[href^="/console/"]').evaluateAll((links) => [...new Set(links.map((a) => a.getAttribute("href")))]);
    expect(here.length).toBeGreaterThan(0);
    await page.keyboard.press("Escape");

    // Each page is opened from the drawer, as a person does.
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
      expect(await tooSmall(page), path).toEqual([]);
      // The windows with a form: a select, radios, a file, tick boxes with their «?».
      const opens = { "/console/conversations": "Export", "/console/knowledge": "Add knowledge" }[path];
      if (!opens) continue;
      await page.getByRole("button", { name: opens }).first().tap();
      const window = page.getByRole("dialog");
      await expect(window.getByRole("radio").or(window.getByRole("combobox")).first()).toBeVisible();
      for (const folded of await window.locator("details:not([open]) > summary").all()) await folded.tap();
      expect(await overlaps(page, '[role="dialog"]'), `${path}, ${opens}`).toEqual([]);
      expect(await tooSmall(page, '[role="dialog"]'), `${path}, ${opens}`).toEqual([]);
      await page.keyboard.press("Escape");
      await expect(window).toBeHidden();
    }
    // The gallery is outside the menu: opened by its address, still signed in.
    await page.goto("/console/gallery");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator("#signin-key")).toHaveCount(0);
    expect(await overlaps(page), "/console/gallery").toEqual([]);
    expect(await tooSmall(page), "/console/gallery").toEqual([]);
    // A field with a button inside it («Show»), on the sign-in step of the gallery.
    await page.goto("/console/gallery/sign-in?screen=signin&poweredByName=Gallery");
    // Said by the gallery only: without a session the page at this address is the sign-in itself.
    await expect(page.locator(".signin-powered", { hasText: "Gallery" })).toBeVisible();
    const field = '[data-slot="input-group"]:has(#signin-password)';
    await expect(page.locator(field).getByRole("button", { name: "Show password" })).toBeVisible();
    expect(await tooSmall(page, field), "a button inside a field").toEqual([]);
    expect(await overlaps(page), "a button inside a field").toEqual([]);
  });
}
