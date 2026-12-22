// A server upgraded while a console tab is open: the tab notices the new version (GET /readyz) and offers a reload in a
// calm line at the top of the page. It never reloads by itself; Reload asks first about unsaved changes, as leaving a page
// does; × closes the line for that version. The upgrade is stood in for: /readyz names another version once the page
// has loaded.
import { expect, openPage, signIn, test } from "./helpers.js";

const TEXT = "An updated version of the console is available.";
const ASK = "Save your changes before leaving?";

test("an upgraded server: a calm line offers Reload, never reloads by itself, and asks first about unsaved changes", async ({ page }) => {
  // Time runs as usual, and can jump ahead.
  await page.clock.install();
  // null: the server's own answer.
  let version = null;
  let answered = 0;
  await page.route("**/readyz", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    await route.fulfill({ response, json: version ? { ...json, version } : json });
    answered++;
  });
  /**
   * Five minutes later, with the next check answered and taken in. A jump made while a check waits for its answer would
   * also pass the time the page gives a request that hangs.
   */
  const fiveMinutesLater = async () => {
    const before = answered;
    await page.clock.fastForward("05:00");
    await expect.poll(() => answered).toBeGreaterThan(before);
    await page.waitForTimeout(200);
  };
  await signIn(page);
  const line = page.locator("main .update-slot[role=status]").filter({ hasText: TEXT });
  await expect(page.locator("main .update-slot[role=status]")).toHaveCount(1);
  await expect.poll(() => answered).toBeGreaterThan(0);
  await expect(line).toHaveCount(0);

  // The same version 5 minutes later: nothing.
  await fiveMinutesLater();
  await expect(line).toHaveCount(0);

  // Upgraded: the line shows at the next check, and the page stays as it was.
  await page.evaluate(() => (window.__sameDocument = true));
  version = "99.0.0";
  await fiveMinutesLater();
  await expect(line).toBeVisible();
  await expect(line.getByRole("button", { name: "Reload" })).toBeVisible();

  // × closes it for that version, also at the next checks; the focus goes to the page.
  await line.getByRole("button", { name: "Close" }).click();
  await expect(line).toHaveCount(0);
  await expect(page.locator("main#main")).toBeFocused();
  await fiveMinutesLater();
  await expect(line).toHaveCount(0);

  // A later version shows it again.
  version = "99.0.1";
  await fiveMinutesLater();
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
  await expect(line).toHaveCount(0);
});
