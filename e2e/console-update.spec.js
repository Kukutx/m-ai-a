// A server upgraded while a console tab is open: the tab notices the new version (GET /readyz) and offers a reload in a
// row at the foot of the side menu, or in an icon that opens a small panel where the menu has no room for the row (on a phone:
// classic-second-look-phone.spec.js). Nothing on the page or in the menu moves for it. It never reloads by itself; Reload
// asks first about unsaved changes, as leaving a page does; × puts it off for that version. The upgrade is stood in for
// (upgrade.js).
import { expect, openPage, signIn, test } from "./helpers.js";
import { keptPage, offerMovesNothing, OFFER as TEXT, upgradable } from "./upgrade.js";

const ASK = "Save your changes before leaving?";

test("an upgraded server: a row in the menu offers Reload, never reloads by itself, and asks first about unsaved changes", async ({ page }) => {
  const server = await upgradable(page);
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
  await signIn(page);
  await expect(page.locator(".help-entry .update-row")).toBeVisible();
});

test("the offer moves nothing: a row where the menu has room over «Help», else an icon on its line; folded, an icon over it", async ({ page }) => {
  const server = await upgradable(page);
  await page.setViewportSize({ width: 1366, height: 1000 });
  await signIn(page);
  const offer = async (version) => {
    server.version = version;
    await server.later();
  };
  const [row, icon] = [page.locator(".help-entry .update-row"), page.locator(".help-entry .update-open")];
  await offerMovesNothing(page, () => offer("99.0.0"), page.locator(".help-entry .update-now"));
  await expect(icon).toBeHidden();
  await row.getByRole("button", { name: "Later" }).click();

  // A window as tall as the menu's own content (whose rows are closer in a low window): no room for a row.
  await page.setViewportSize({ width: 1366, height: 800 });
  const needs = await page.locator(".side").evaluate((menu) => Math.ceil(menu.getBoundingClientRect().height - menu.querySelector(".side-foot").getBoundingClientRect().height + [...menu.querySelectorAll(".side-foot>*")].reduce((sum, el) => sum + el.getBoundingClientRect().height, 0)));
  await page.setViewportSize({ width: 1366, height: needs + 4 });
  await offerMovesNothing(page, () => offer("99.0.1"), icon);
  await expect(row).toBeHidden();
  // With room again it is the row again, and the other way round.
  await page.setViewportSize({ width: 1366, height: 1000 });
  await expect(row).toBeVisible();
  await expect(icon).toBeHidden();
  await row.getByRole("button", { name: "Later" }).click();

  await page.getByRole("button", { name: "Collapse the menu" }).click();
  await expect(page.locator(".layout[data-resize]")).toHaveCount(0);
  await offerMovesNothing(page, () => offer("99.0.2"), icon);
  await expect(row).toBeHidden();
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
  await icon.click();
  await panel.getByRole("button", { name: "Later" }).click();
  await expect(icon).toHaveCount(0);
  await expect(page.locator("main#main")).toBeFocused();
  await server.later();
  await expect(icon).toHaveCount(0);
});
