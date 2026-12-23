// A server upgraded while a console tab is open: the tab notices the new version (GET /readyz) and offers a reload in a
// row at the foot of the side menu, or in an icon that opens a small panel where the menu has no room for the row (on a phone:
// classic-second-look-phone.spec.js). Nothing on the page or in the menu moves for it. It never reloads by itself; Reload
// asks first about unsaved changes, as leaving a page does; × puts it off for that version. The upgrade is stood in for
// (upgrade.js). The menu's own rules: what the offer would move waits until the pointer has left the menu.
import { expect, openPage, signIn, test } from "./helpers.js";
import { withLongNames } from "./menu-place.js";
import { keptPage, offerMovesNothing, OFFER as TEXT, upgradable } from "./upgrade.js";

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
    [...menu.querySelectorAll(".brand,.nav-item,.account>.who,.help-open>*")]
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

for (const folded of [false, true])
  for (const [room, extra] of [
    ["with blank over its foot", null],
    ["just as tall as the window", 4],
    ["taller than the window", -150],
  ])
    for (const px of [16, 20])
      test(`the menu ${folded ? "folded" : "open"}, ${room}, ${px} px text: no item moves or changes under the pointer as the offer comes and goes`, async ({ page }) => {
        const server = await upgradable(page);
        await withLongNames(page);
        await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: px, fixed: 13 } });
        await page.setViewportSize({ width: 1366, height: 1300 });
        await signIn(page);
        await expect(page.locator(".side .brand-text")).toContainText("Comune di Esempio della Val Lunga");
        if (folded) await page.getByRole("button", { name: "Collapse the menu" }).click();
        await expect(page.locator(".layout[data-resize]")).toHaveCount(0);
        // (The rows are closer in a low window: measured again there.)
        if (extra !== null) for (let i = 0; i < 3; i++) await page.setViewportSize({ width: 1366, height: (await needs(page)) + extra });
        const [row, icon] = [page.locator(".help-entry .update-row"), page.locator(".help-entry .update-open")];
        const offer = extra === null && !folded ? row : icon;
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
        // No item smaller or nearer to the next one. Open, none moves either, and «Help» gives only the blank after its word.
        const shape = (all) => all.filter((x) => !/help-open/.test(x.what)).map(({ what, left, width, height }) => ({ what, left, width, height }));
        expect(shape(there)).toEqual(shape(before));
        const pages = (all) => all.filter((x) => /data-view|nav-item/.test(x.what) && !/help-open|side-fold/.test(x.what)).map((x, i, list) => (i ? Math.round((x.top - list[i - 1].top) * 10) / 10 : 0));
        expect(pages(there)).toEqual(pages(before));
        if (!folded) expect(there.map((x) => (/help-open/.test(x.what) ? { ...x, width: 0 } : x))).toEqual(before.map((x) => (/help-open/.test(x.what) ? { ...x, width: 0 } : x)));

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
});

test("the row's × leaves everything in its place; folded and open again, and a window made taller or lower, show the right form", async ({ page }) => {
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
  // As tall as «Help»: folded, its icon is one of the menu's.
  expect((await row.boundingBox()).height).toBeCloseTo((await page.locator(".side .help-open").boundingBox()).height, 0);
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
  const [help, fold] = [page.locator(".side .help-open"), page.locator(".side .side-fold")];
  await help.focus();
  for (const next of [icon, fold]) {
    await page.keyboard.press("Tab");
    await expect(next).toBeFocused();
  }
  await page.setViewportSize({ width: 1366, height: 1000 });
  await expect(row).toBeVisible();
  await expect(icon).toBeHidden();
  await row.getByRole("button", { name: "Later" }).click();

  await page.getByRole("button", { name: "Collapse the menu" }).click();
  await expect(page.locator(".layout[data-resize]")).toHaveCount(0);
  await away(page);
  await offerMovesNothing(page, () => offer("99.0.2"), icon);
  await expect(row).toBeHidden();
  // Folded it stands over «Help», and comes before it.
  await icon.focus();
  await page.keyboard.press("Tab");
  await expect(help).toBeFocused();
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
  // Opened: the icon by the fold button, which stays under the pointer; once it has left the menu, the row.
  await page.getByRole("button", { name: "Expand the menu" }).click();
  await expect(page.locator(".layout[data-resize]")).toHaveCount(0);
  await expect(icon).toBeVisible();
  await away(page);
  await expect(row).toBeVisible();
  await expect(icon).toBeHidden();
  await row.getByRole("button", { name: "Later" }).click();
  await expect(page.locator("main#main")).toBeFocused();
  await server.later();
  await expect(row).toHaveCount(0);
});
