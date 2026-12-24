// A server upgraded while a console tab is open: the tab notices the new version (GET /readyz) and offers a reload in a
// calm line at the top of the page. It never reloads by itself; Reload asks first about unsaved changes, as leaving a page
// does; × closes the line for that version. The upgrade is stood in for (upgrade.js).
import { expect, openPage, signIn, test } from "./helpers.js";
import { keptPage, upgradable } from "./upgrade.js";

const TEXT = "An updated version of the console is available.";
const ASK = "Save your changes before leaving?";

test("an upgraded server: a calm line offers Reload, never reloads by itself, and asks first about unsaved changes", async ({ page }) => {
  const server = await upgradable(page);
  await signIn(page);
  const line = page.locator("main .update-slot[role=status]").filter({ hasText: TEXT });
  await expect(page.locator("main .update-slot[role=status]")).toHaveCount(1);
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
  await expect(line).toBeVisible();
  await expect(line.getByRole("button", { name: "Reload" })).toBeVisible();

  // × closes it for that version, also at the next checks; the focus goes to the page.
  await line.getByRole("button", { name: "Close" }).click();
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
  await line.getByRole("button", { name: "Reload" }).click();
  const ask = page.locator("dialog[open]", { hasText: ASK });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Keep editing" }).click();
  await expect(clientId).toHaveValue(`${was}x`);
  await expect(line).toBeVisible();
  expect(await page.evaluate(() => window.__sameDocument)).toBe(true);

  // Leaving them reloads, once, without the browser's own question; the reloaded console runs the new version.
  await line.getByRole("button", { name: "Reload" }).click();
  await Promise.all([page.waitForEvent("load"), ask.getByRole("button", { name: "Leave without saving" }).click()]);
  expect(await page.evaluate(() => window.__sameDocument)).toBeUndefined();
  await expect(page.locator("main .update-slot[role=status]")).toHaveCount(1);
  await server.later();
  await expect(line).toHaveCount(0);
});

test("a tab brought back older than the server offers Reload at once", async ({ page }) => {
  await keptPage(page);
  await signIn(page);
  await expect(page.locator("main .update-slot[role=status]").filter({ hasText: TEXT })).toBeVisible();
});
