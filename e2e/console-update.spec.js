// A server upgraded while a console tab is open: the tab notices the new version (GET /readyz) and offers a reload in a
// row at the foot of the side menu, or in an icon that opens a small panel where the menu has no room for the row (on a phone:
// classic-second-look-phone.spec.js); in the menu folded to its icons, in a badge on the account's picture and in its menu. Nothing on the page or in the menu moves for it. It never reloads by itself; Reload
// asks first about unsaved changes, as leaving a page does; × puts it off for that version. The upgrade is stood in for
// (upgrade.js). The menu's own rules: what the offer would move waits until the pointer has left the menu.
import { expect, openPage, signIn, signInAs, test } from "./helpers.js";
import { withLongNames } from "./menu-place.js";
import { dotOffTheArrows, keptPage, namedAsSeen, offerMovesNothing, OFFER as TEXT, upgradable } from "./upgrade.js";

const ASK = "Save your changes before leaving?";

test("an upgraded server: a row in the menu offers Reload, never reloads by itself, and asks first about unsaved changes", async ({ page }) => {
  const server = await upgradable(page);
  // A window with blank over the menu's foot.
  await page.setViewportSize({ width: 1366, height: 1000 });
  await signIn(page);
  const line = page.locator(".help-entry .update-row");
  const reload = line.getByRole("button", { name: `New version. ${TEXT} Reload.` });
  // The page names the version it is, before any check.
  expect(await page.evaluate(() => document.documentElement.dataset.consoleVersion)).toBe((await (await page.request.get("/readyz")).json()).version);
  await expect(line).toHaveCount(0);

  // The same version 5 minutes later: nothing.
  await server.later();
  await expect(line).toHaveCount(0);

  // Upgraded: the line shows at the next check, and the page stays as it was.
  await page.evaluate(() => (window.__sameDocument = true));
  server.version = "99.0.0";
  await server.later();
  await expect(reload).toBeVisible();
  await expect(reload).toHaveText("New version");
  await namedAsSeen(page, 1);
  await dotOffTheArrows(line);
  // Its × over the button that folds the menu.
  const middle = async (el) => (({ x, width }) => x + width / 2)(await el.boundingBox());
  expect(Math.abs((await middle(line.locator(".update-later"))) - (await middle(page.locator(".side .side-fold"))))).toBeLessThanOrEqual(0.5);
  await expect(page.getByRole("status").filter({ hasText: TEXT })).toHaveCount(1);

  // × puts it off for that version, also at the next checks; the focus goes to the page.
  await line.getByRole("button", { name: "Later" }).click();
  await expect(line).toHaveCount(0);
  await expect(page.locator("main#main")).toBeFocused();
  await server.later();
  await expect(line).toHaveCount(0);

  // A later version shows it again.
  server.version = "99.0.1";
  await server.later();
  await expect(line).toBeVisible();

  // An unsaved change: Reload asks first; staying keeps it and the line.
  await openPage(page, "team");
  const clientId = page.locator('section.page:not(.pending) input[name="clientId"]');
  const was = await clientId.inputValue();
  await clientId.fill(`${was}x`);
  await reload.click();
  const ask = page.locator("dialog[open]", { hasText: ASK });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Keep editing" }).click();
  await expect(clientId).toHaveValue(`${was}x`);
  await expect(line).toBeVisible();
  expect(await page.evaluate(() => window.__sameDocument)).toBe(true);

  // Leaving them reloads, once, without the browser's own question; the reloaded console runs the new version.
  await reload.click();
  await Promise.all([page.waitForEvent("load"), ask.getByRole("button", { name: "Leave without saving" }).click()]);
  expect(await page.evaluate(() => window.__sameDocument)).toBeUndefined();
  await server.later();
  await expect(line).toHaveCount(0);
});

test("a tab brought back older than the server offers Reload at once", async ({ page }) => {
  await keptPage(page);
  await page.setViewportSize({ width: 1366, height: 1000 });
  await signIn(page);
  await expect(page.locator(".help-entry .update-row")).toBeVisible();
});

/** The menu's items, the offer's own left out: name, place and size; and where «Help» has its icon and word. */
const items = (page) =>
  page.locator(".side").evaluate((menu) =>
    [...menu.querySelectorAll(".brand,.nav-item,.account>.who,.who>.avatar,.help-open>*")]
      .filter((el) => !el.closest(".update-row,.update-open"))
      .map((el) => {
        const r = el.getBoundingClientRect();
        const [left, top, width, height] = [r.left, r.top, r.width, r.height].map((n) => Math.round(n * 10) / 10);
        return { what: `${el.tagName} ${el.className} ${el.dataset.view ?? ""}`.trim(), left, top, width, height };
      }),
  );
/** How tall the menu's content is: at this height of the window there is no blank over its foot. */
const needs = (page) =>
  page.locator(".side").evaluate((menu) => {
    const foot = menu.querySelector(".side-foot");
    const own = [...foot.children].reduce((sum, el) => sum + el.getBoundingClientRect().height, 0);
    return Math.ceil(menu.getBoundingClientRect().height - foot.getBoundingClientRect().height + own);
  });
const away = (page) => page.mouse.move(900, 300);
const onMenu = (page) => page.locator('.side [data-view="conversations"]').hover();

for (const [room, extra] of [
  ["with blank over its foot", null],
  ["just as tall as the window", 4],
  ["taller than the window", -150],
])
  for (const px of [16, 20])
    test(`the menu open, ${room}, ${px} px text: no item moves or changes under the pointer as the offer comes and goes`, async ({ page }) => {
      const server = await upgradable(page);
      await withLongNames(page);
      await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: px, fixed: 13 } });
      await page.setViewportSize({ width: 1366, height: 1300 });
      await signIn(page);
      await expect(page.locator(".side .brand-text")).toContainText("Comune di Esempio della Val Lunga");
      // (The rows are closer in a low window: measured again there.)
      if (extra !== null) for (let i = 0; i < 3; i++) await page.setViewportSize({ width: 1366, height: (await needs(page)) + extra });
      const [row, icon] = [page.locator(".help-entry .update-row"), page.locator(".help-entry .update-open")];
      const offer = extra === null ? row : icon;
      await onMenu(page);
      const before = await items(page);

      server.version = "99.0.0";
      await server.later();
      if (extra === null) await expect(offer).toBeVisible();
      else await expect(offer).toBeHidden();
      expect(await items(page), "as it comes, the pointer in the menu").toEqual(before);
      await away(page);
      await expect(offer).toBeVisible();
      await expect(offer === row ? icon : row).toBeHidden();
      const there = await items(page);
      // None moves or is smaller: «Help» gives only the blank after its word.
      const kept = (all) => all.map((x) => (/help-open/.test(x.what) ? { ...x, width: 0 } : x));
      expect(kept(there)).toEqual(kept(before));

      // Taken back: out of sight at once; its room closes up once nobody is at the menu.
      await onMenu(page);
      server.version = null;
      await server.later();
      await expect(page.locator(".update-now:visible,.update-open:visible")).toHaveCount(0);
      expect(await items(page), "as it goes, the pointer in the menu").toEqual(there);
      await away(page);
      await expect(page.locator(".help-entry[data-update]")).toHaveCount(0);
      await expect.poll(() => items(page)).toEqual(before);
    });

test("a wait for the pointer or a key ends when the key is let go, and when the tab is hidden; it is said once the tab is shown again", async ({ page }) => {
  const server = await upgradable(page);
  await page.setViewportSize({ width: 1366, height: 800 });
  await signIn(page);
  await page.setViewportSize({ width: 1366, height: (await needs(page)) + 4 });
  const icon = page.locator(".help-entry .update-open");
  await away(page);
  await page.keyboard.down("Shift");
  server.version = "99.0.0";
  await server.later();
  await expect(icon).toBeHidden();
  await page.keyboard.up("Shift");
  await expect(icon).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: TEXT })).toHaveCount(1);
  await icon.click();
  await page.locator(".update-panel").getByRole("button", { name: "Later" }).click();
  await expect(icon).toHaveCount(0);

  await onMenu(page);
  server.version = "99.0.1";
  await server.later();
  await expect(icon).toBeHidden();
  const tab = (state) =>
    page.evaluate((now) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => now });
      document.dispatchEvent(new Event("visibilitychange"));
    }, state);
  const said = page.getByRole("status").filter({ hasText: TEXT });
  await page.evaluate(() => document.querySelectorAll("[role=status]").forEach((el) => (el.textContent = "")));
  await tab("hidden");
  await expect(icon).toBeVisible();
  await page.clock.runFor(500);
  await expect(said).toHaveCount(0);
  await tab("visible");
  await expect(said).toHaveCount(1);
  await expect(icon).toBeVisible();
  // Once: not each time the tab comes back.
  await page.evaluate(() => document.querySelectorAll("[role=status]").forEach((el) => (el.textContent = "")));
  await tab("hidden");
  await tab("visible");
  await page.clock.runFor(500);
  await expect(said).toHaveCount(0);
});

test("a line that comes late under «Help» takes the row's room: the offer becomes its icon", async ({ page }) => {
  const server = await upgradable(page);
  await page.setViewportSize({ width: 1366, height: 800 });
  await signIn(page);
  await away(page);
  // Room for the row, not for another line as well.
  const line = (await page.locator(".side .help-open").boundingBox()).height;
  await page.setViewportSize({ width: 1366, height: Math.ceil((await needs(page)) + line) + 4 });
  const [row, icon] = [page.locator(".help-entry .update-row"), page.locator(".help-entry .update-open")];
  server.version = "99.0.0";
  await server.later();
  await expect(row).toBeVisible();
  await page.locator(".help-entry").evaluate((foot) => {
    const late = foot.querySelector(".help-open").cloneNode(true);
    late.className = "nav-item";
    foot.append(late);
  });
  await expect(icon).toBeVisible();
  await expect(row).toBeHidden();
  await namedAsSeen(page, 0);
  await dotOffTheArrows(icon);
});

test("the row's × leaves everything in its place; in a window made taller or lower the right form shows, and the icon's panel gives the focus back", async ({ page }) => {
  const server = await upgradable(page);
  await page.setViewportSize({ width: 1366, height: 1000 });
  await signIn(page);
  await away(page);
  const offer = async (version) => {
    server.version = version;
    await server.later();
  };
  const [row, icon] = [page.locator(".help-entry .update-row"), page.locator(".help-entry .update-open")];
  await offerMovesNothing(page, () => offer("99.0.0"), page.locator(".help-entry .update-now"));
  await expect(icon).toBeHidden();
  const there = await items(page);
  await row.getByRole("button", { name: "Later" }).click();
  await expect(row).toHaveCount(0);
  expect(await items(page)).toEqual(there);

  await away(page);
  await page.setViewportSize({ width: 1366, height: 800 });
  await page.setViewportSize({ width: 1366, height: (await needs(page)) + 4 });
  await offerMovesNothing(page, () => offer("99.0.1"), icon);
  await expect(row).toBeHidden();
  // Tab reaches it where it is seen: after «Help», before the button that folds.
  await page.locator(".side .help-open").focus();
  for (const next of [icon, page.locator(".side .side-fold")]) {
    await page.keyboard.press("Tab");
    await expect(next).toBeFocused();
  }
  // Its panel stands beside the menu. Escape and a press elsewhere close it and put nothing off; the focus is on the icon.
  const panel = page.getByRole("dialog", { name: TEXT });
  for (const close of [() => page.keyboard.press("Escape"), () => page.mouse.click(900, 400)]) {
    await icon.click();
    await expect(panel).toBeVisible();
    await expect(panel.getByRole("button", { name: "Reload" })).toBeFocused();
    await expect(icon).toHaveAttribute("aria-expanded", "true");
    expect((await panel.boundingBox()).x).toBeGreaterThanOrEqual((await page.locator(".side").boundingBox()).width);
    await close();
    await expect(panel).toBeHidden();
    await expect(icon).toBeFocused();
    await expect(icon).toHaveAttribute("aria-expanded", "false");
  }
  await away(page);
  await page.setViewportSize({ width: 1366, height: 1000 });
  await expect(row).toBeVisible();
  await expect(icon).toBeHidden();
  await row.getByRole("button", { name: "Later" }).click();
  await expect(page.locator("main#main")).toBeFocused();
  await server.later();
  await expect(row).toHaveCount(0);
});

// Folded to its icons the menu has no room to spare: at 1526 x 780 it just fits. The offer takes none: a badge on the
// account's picture, its words in the account's name and tip, and the first entry of its menu.
const badge = (page) => page.locator(".side .avatar .update-badge");
const card = (page) => page.locator(".side .account>.who");
const inTheFoot = (page) => page.locator(".update-row:visible,.update-open:visible");
const turn = async (page, name) => {
  await page.getByRole("button", { name }).click();
  await expect(page.locator(".layout[data-resize]")).toHaveCount(0);
};
const AWAY = { answers: true, away: true, awaySince: "2026-01-01T09:00:00.000Z" };

for (const [width, height] of [
  [1526, 780],
  [1280, 800],
])
  test(`the menu folded at ${width} x ${height}: a badge on the account's picture, in sight, beside «Away», and nothing moves as it comes and goes`, async ({ page }) => {
    const server = await upgradable(page);
    await page.route("**/v1/admin/me/presence", (route) => route.fulfill({ json: AWAY }));
    await page.setViewportSize({ width, height });
    await signInAs(page, "admin");
    await expect(page.locator(".side .who-away")).toHaveText(/Away/);
    await turn(page, "Collapse the menu");
    // The pointer in the menu: there is nothing to wait for.
    await onMenu(page);
    const before = await items(page);
    server.version = "99.0.0";
    await server.later();
    await expect(badge(page)).toBeVisible();
    await expect(inTheFoot(page)).toHaveCount(0);
    expect(await items(page)).toEqual(before);
    expect(await page.evaluate(() => scrollY)).toBe(0);
    const [at, picture] = [await badge(page).boundingBox(), await page.locator(".side .avatar").boundingBox()];
    expect(at.y).toBeGreaterThanOrEqual(0);
    expect(at.y + at.height).toBeLessThanOrEqual(height);
    // At the picture's upper end corner, whole within the menu; the dot of «Away» is the lower corner's.
    expect(at.x + at.width).toBeGreaterThan(picture.x + picture.width);
    expect(at.x + at.width).toBeLessThanOrEqual((await page.locator(".side").boundingBox()).width);
    const dot = await page.locator(".side .avatar").evaluate((el) => (({ content, height, bottom }) => ({ content, top: el.getBoundingClientRect().bottom - parseFloat(bottom) - parseFloat(height) }))(getComputedStyle(el, "::after")));
    expect(dot.content).toBe('""');
    expect(at.y + at.height).toBeLessThan(dot.top);
    await expect(page.getByRole("status").filter({ hasText: TEXT })).toHaveCount(1);

    // The account's button goes on with it, for a screen reader and in its tip.
    const cdp = await page.context().newCDPSession(page);
    const { result } = await cdp.send("Runtime.evaluate", { expression: 'document.querySelector(".side .account>.who")' });
    const { nodes } = await cdp.send("Accessibility.getPartialAXTree", { objectId: result.objectId, fetchRelatives: false });
    expect(nodes[0].name.value).toMatch(/Away.*New version$/);
    await card(page).hover();
    await expect(page.locator(".tip")).toBeVisible();
    expect(await page.locator(".tip").evaluate((el) => el.textContent)).toMatch(/Away\nNew version$/);
    // Under the pointer the button has a tint: the rings of both marks have it too, no paler bite in it.
    const rings = await card(page).evaluate((who) => {
      const pen = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
      const seen = (...colours) => {
        for (const c of colours) {
          pen.fillStyle = c;
          pen.fillRect(0, 0, 1, 1);
        }
        return [...pen.getImageData(0, 0, 1, 1).data];
      };
      const picture = who.querySelector(".avatar");
      const ring = (s) => seen("#fff", s.boxShadow.split(/ (?=-?[\d.]+px)/)[0]);
      // The tint is the button's own ground, or drawn around the picture.
      const own = getComputedStyle(who).backgroundColor;
      const around = getComputedStyle(picture).boxShadow.split(/ (?=-?[\d.]+px)/)[0];
      const [ground, tint] = [getComputedStyle(who.closest(".side")).backgroundColor, own === "rgba(0, 0, 0, 0)" && around !== "none" ? around : own];
      return { ground: seen(ground), tile: seen(ground, tint), badge: ring(getComputedStyle(picture.querySelector(".update-badge"))), away: ring(getComputedStyle(picture, "::after")) };
    });
    expect(rings.tile).not.toEqual(rings.ground);
    for (const mark of ["badge", "away"]) expect(Math.max(...rings[mark].map((v, i) => Math.abs(v - rings.tile[i]))), `${mark}: ${JSON.stringify(rings)}`).toBeLessThanOrEqual(1);

    // Taken back.
    await onMenu(page);
    server.version = null;
    await server.later();
    await expect(badge(page)).toHaveCount(0);
    await expect(page.locator(".update-entry,.update-words")).toHaveCount(0);
    expect(await items(page)).toEqual(before);
  });

test("the menu folded: the account's menu begins with the new version, which reloads, and asks first about unsaved changes", async ({ page }) => {
  const server = await upgradable(page);
  await page.setViewportSize({ width: 1526, height: 780 });
  await signIn(page);
  await openPage(page, "team");
  await turn(page, "Collapse the menu");
  server.version = "99.0.0";
  await server.later();
  await expect(badge(page)).toBeVisible();
  const menu = page.locator(".side .account-menu");
  const entry = menu.getByRole("button", { name: `New version. Reload. ${TEXT}` });
  // With the keyboard: the first of its entries; Escape closes the menu, the focus back on its button.
  await card(page).focus();
  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(entry).toBeFocused();
  await expect(entry.locator("span")).toHaveText(["New version", "Reload"]);
  await namedAsSeen(page, 1);
  // «Reload» ends where the fields under it end.
  const end = async (el) => (({ x, width }) => x + width)(await el.boundingBox());
  expect(Math.abs((await end(entry.locator("span").last())) - (await end(menu.locator("select").first())))).toBeLessThanOrEqual(0.5);
  // Its focus ring is inside the menu, off the menu's own border.
  const ring = await entry.evaluate((el) => {
    const [b, m, s] = [el.getBoundingClientRect(), el.closest(".account-menu").getBoundingClientRect(), getComputedStyle(el)];
    const by = parseFloat(s.outlineWidth) + parseFloat(s.outlineOffset);
    return { style: s.outlineStyle, start: b.left - by - m.left, end: m.right - b.right - by };
  });
  expect(ring.style).toBe("solid");
  expect(Math.min(ring.start, ring.end)).toBeGreaterThanOrEqual(1);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(card(page)).toBeFocused();

  await page.evaluate(() => (window.__sameDocument = true));
  const clientId = page.locator('section.page:not(.pending) input[name="clientId"]');
  const was = await clientId.inputValue();
  await clientId.fill(`${was}x`);
  await card(page).click();
  await entry.click();
  const ask = page.locator("dialog[open]", { hasText: ASK });
  await expect(ask).toBeVisible();
  await expect(menu).toBeHidden();
  await ask.getByRole("button", { name: "Keep editing" }).click();
  await expect(clientId).toHaveValue(`${was}x`);
  await expect(card(page)).toBeFocused();
  await expect(badge(page)).toBeVisible();
  expect(await page.evaluate(() => window.__sameDocument)).toBe(true);

  await card(page).click();
  await entry.click();
  await Promise.all([page.waitForEvent("load"), ask.getByRole("button", { name: "Leave without saving" }).click()]);
  expect(await page.evaluate(() => window.__sameDocument)).toBeUndefined();
  await server.later();
  await expect(badge(page)).toHaveCount(0);
});

for (const [room, height] of [
  ["with room for the row", 1000],
  ["without room for it", null],
])
  test(`folded and opened while it is offered, ${room}: badge and row change places, nothing else moves, and × puts both off`, async ({ page }) => {
    const server = await upgradable(page);
    await page.setViewportSize({ width: 1366, height: height ?? 800 });
    await signIn(page);
    if (!height) await page.setViewportSize({ width: 1366, height: (await needs(page)) + 4 });
    const [row, icon] = [page.locator(".help-entry .update-row"), page.locator(".help-entry .update-open")];
    const open = await items(page);
    await turn(page, "Collapse the menu");
    const folded = await items(page);
    server.version = "99.0.0";
    await server.later();
    await expect(badge(page)).toBeVisible();
    // Opened, the pointer on the button that did it: what would move something waits.
    await turn(page, "Expand the menu");
    await expect(badge(page)).toBeHidden();
    if (height) await expect(row).toBeVisible();
    else await expect(inTheFoot(page)).toHaveCount(0);
    expect(await items(page)).toEqual(open);
    await expect(page.locator(".side .update-entry")).toBeHidden();
    await away(page);
    await expect(height ? row : icon).toBeVisible();
    await turn(page, "Collapse the menu");
    await expect(badge(page)).toBeVisible();
    await expect(inTheFoot(page)).toHaveCount(0);
    expect(await items(page)).toEqual(folded);
    await turn(page, "Expand the menu");
    await away(page);
    if (height) await row.getByRole("button", { name: "Later" }).click();
    else {
      await icon.click();
      await page.locator(".update-panel").getByRole("button", { name: "Later" }).click();
    }
    await away(page);
    await expect(page.locator(".help-entry[data-update]")).toHaveCount(0);
    await turn(page, "Collapse the menu");
    await expect(badge(page)).toHaveCount(0);
  });

test("folded with the row in sight and opened again, «Help» goes from where it is to its place, without a jump on any frame", async ({ page }) => {
  const server = await upgradable(page);
  await page.setViewportSize({ width: 1366, height: 1000 });
  await signIn(page);
  await expect(page.locator(".loading")).toHaveCount(0);
  await away(page);
  server.version = "99.0.0";
  await server.later();
  await expect(page.locator(".help-entry")).toHaveAttribute("data-update", "row");
  for (const turned of ["folded", "opened again"]) {
    // Every 10 ms of the way, whatever frames a busy computer would draw: the movements are held and put at each time.
    const way = await page.evaluate(() => {
      const top = () => document.querySelector(".side .help-open").getBoundingClientRect().top;
      const tops = [top()];
      document.querySelector(".side .side-fold").click();
      top();
      // Those of the clock: the line under the page's head follows the scroll, and has no time to be put at.
      const moves = document.querySelector(".layout").getAnimations({ subtree: true }).filter((m) => m.timeline === document.timeline);
      for (const m of moves) m.pause();
      for (let t = 0; t <= 180; t += 10) {
        for (const m of moves) m.currentTime = t;
        tops.push(top());
      }
      for (const m of moves) m.finish();
      return tops;
    });
    await expect(page.locator(".layout[data-resize]")).toHaveCount(0);
    const rest = await page.locator(".side .help-open").evaluate((el) => el.getBoundingClientRect().top);
    const [steps, whole] = [way.slice(1).map((y, i) => y - way[i]), Math.abs(rest - way[0])];
    expect(whole, `${turned}, it has some way to go`).toBeGreaterThan(5);
    expect(Math.abs(steps[0]), `${turned}, it sets out from where it was: ${way}`).toBeLessThanOrEqual(1);
    expect(Math.max(...steps.map(Math.abs)), `${turned}, no jump: ${way}`).toBeLessThanOrEqual(whole / 5);
    expect(steps.filter((by) => by * Math.sign(rest - way[0]) < -1), `${turned}, never the other way: ${way}`).toEqual([]);
    expect(Math.abs(way.at(-1) - rest), `${turned}, its place at rest is ${rest}: ${way}`).toBeLessThanOrEqual(1);
  }
});

/** The menu's parts on every frame from now on, with what the menu and the offer are then. */
const watch = (page) =>
  page.evaluate(() => {
    const seen = (window.seen = []);
    const parts = { menu: ".side", last: ".side .nav-group:last-child .nav-item:last-child", help: ".side .help-open", fold: ".side .side-fold", card: ".side .account>.who" };
    // The menu's own way: its width, its groups' names, its entries. (On a busy computer the last px come late.)
    const own = () =>
      [document.querySelector(".layout"), ...document.querySelectorAll(".side :is(.nav-label,.nav-item,.brand,.who,.help-entry)")]
        .filter((el) => !el.closest(".update-row,.update-open"))
        .some((el) => el.getAnimations().some((a) => a.transitionProperty !== "background-color"));
    const look = () => {
      if (window.seen !== seen) return;
      const at = Object.entries(parts).map(([part, q]) => [part, document.querySelector(q).getBoundingClientRect()]);
      // («Help» gives the blank after its word to the icon.)
      const places = at.flatMap(([part, r]) => [[`${part} left`, r.left], [`${part} top`, r.top], [`${part} height`, r.height], ...(part === "help" ? [] : [[`${part} width`, r.width]])]);
      seen.push({ at: performance.now(), moves: document.querySelector(".layout").hasAttribute("data-resize") || own(), places: Object.fromEntries(places) });
      requestAnimationFrame(look);
    };
    look();
  });
/** How far each part went after the menu came to rest, until 300 ms after `offer` was in sight; those that stayed left out. */
const wentAfterRest = async (page, offer) => {
  await page.waitForFunction(() => window.seen.some((f) => f.moves) && !window.seen.at(-1).moves);
  await away(page);
  await expect(offer).toBeVisible();
  const then = await page.evaluate(() => performance.now());
  await page.waitForFunction((t) => window.seen.at(-1).at > t + 300, then);
  return page.evaluate(() => {
    const rest = window.seen.slice(window.seen.findLastIndex((f) => f.moves) + 1);
    window.seen = null;
    const far = Object.keys(rest[0].places).map((k) => [k, Math.max(...rest.map((f) => Math.abs(f.places[k] - rest[0].places[k])))]);
    return Object.fromEntries(far.filter(([, by]) => by > 1));
  });
};
const OPENS = {
  "by its button": (page) => page.getByRole("button", { name: "Expand the menu" }).click(),
  "by its edge, pulled": async (page) => {
    await page.mouse.move((await page.locator(".side-col").boundingBox()).width - 1, 330);
    await page.mouse.down();
    await page.mouse.move(247, 330, { steps: 8 });
    await page.mouse.up();
  },
  "with Enter on its edge": (page) => page.getByRole("separator", { name: "Menu width" }).press("Enter"),
};
for (const [width, height, form] of [
  [1366, 1000, "row"],
  [1526, 790, null],
  [1280, 720, "icon"],
])
  for (const [how, open] of Object.entries(OPENS))
    test(`a newer version came while the menu was folded: opened ${how} at ${width} x ${height}, nothing but the offer comes once the menu is at rest`, async ({ page }) => {
      const server = await upgradable(page);
      await page.setViewportSize({ width, height });
      await signIn(page);
      await expect(page.locator(".loading")).toHaveCount(0);
      await turn(page, "Collapse the menu");
      await away(page);
      server.version = "99.0.0";
      await server.later();
      await expect(badge(page)).toBeVisible();
      // The second time it was there before the menu was folded.
      for (const time of ["first", "second"]) {
        await watch(page);
        await open(page);
        expect(await wentAfterRest(page, inTheFoot(page)), `${time} time`).toEqual({});
        if (form) await expect(page.locator(".help-entry")).toHaveAttribute("data-update", form);
        await turn(page, "Collapse the menu");
        await away(page);
      }
    });

test("with larger text the badge and the dot of «Away» cover no more of the account's picture, which does not grow, and × stays over the fold button", async ({ page }) => {
  const server = await upgradable(page);
  await page.route("**/v1/admin/me/presence", (route) => route.fulfill({ json: AWAY }));
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 24, fixed: 16 } });
  await page.setViewportSize({ width: 1526, height: 1000 });
  await signInAs(page, "admin");
  await turn(page, "Collapse the menu");
  server.version = "99.0.0";
  await server.later();
  await expect(badge(page)).toBeVisible();
  const [at, picture] = [await badge(page).boundingBox(), await page.locator(".side .avatar").boundingBox()];
  expect(at.width).toBeLessThanOrEqual(picture.width / 2 + 0.5);
  expect(at.height).toBeLessThanOrEqual(picture.height / 2 + 0.5);
  const dot = await page.locator(".side .avatar").evaluate((el) => (({ width, height }) => [width, height])(getComputedStyle(el, "::after")));
  expect(dot).toEqual(["10px", "10px"]);
  await page.setViewportSize({ width: 1526, height: 1400 });
  await turn(page, "Expand the menu");
  await away(page);
  await expect(page.locator(".update-row")).toBeVisible();
  const [later, fold] = await Promise.all([".update-later", ".side-fold"].map((q) => page.locator(`.side ${q}`).boundingBox()));
  expect(Math.abs(later.x + later.width / 2 - fold.x - fold.width / 2)).toBeLessThanOrEqual(0.5);
});

test("in a contrast theme the badge stands out from the picture, with a ring of the ground around it", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  const server = await upgradable(page);
  await page.setViewportSize({ width: 1526, height: 780 });
  await signIn(page);
  await turn(page, "Collapse the menu");
  server.version = "99.0.0";
  await server.later();
  const seen = await badge(page).evaluate((el) => {
    const probe = document.body.appendChild(document.createElement("i"));
    probe.style.forcedColorAdjust = "none";
    const read = (name) => ((probe.style.color = name), getComputedStyle(probe).color);
    const [words, ground] = [read("CanvasText"), read("Canvas")];
    probe.remove();
    const s = getComputedStyle(el);
    return { fill: s.backgroundColor === words, sign: s.color === ground, ring: s.boxShadow.includes(ground) };
  });
  expect(seen).toEqual({ fill: true, sign: true, ring: true });
});
