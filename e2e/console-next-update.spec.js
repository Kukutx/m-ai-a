// A server upgraded while a tab of the new console is open (preview at /console/, e2e/preview.js): the tab notices the
// new version (GET /readyz) and offers a reload: in the frame, where nothing already there moves, and in a line on the sign-in's first step. It
// never reloads by itself; with changes that are not saved the browser asks first; «Later» puts it off for that version.
// Where the notice stands on a phone and on a laptop: console-next-second-look.spec.js.
// The upgrade is stood in for (upgrade.js). The classic console's: console-update.spec.js. The provider's pages: apps/console/test/platform-area.test.tsx.
import AxeBuilder from "@axe-core/playwright";
import { clearSignInLimits, expect, nextKeyField, seed, test } from "./helpers.js";
import { preview } from "./preview.js";
import { keptPage, upgradable } from "./upgrade.js";

const TEXT = "An updated version of the console is available.";

test.beforeEach(() => clearSignInLimits(preview.database));

async function withKey(page) {
  const field = await nextKeyField(page);
  await field.fill(seed(preview.state).adminKey);
  await field.press("Enter");
  await expect(field).toBeHidden();
  // The pointer stays where it opened the key's field, over the menu that comes there, and the icon waits for it to leave
  // (UpdateNotice.tsx, useQuiet): to the page.
  const { width, height } = page.viewportSize();
  await page.mouse.move(width * 0.6, height / 2);
}
const lineOf = (page) => page.locator("[data-slot=update][role=status]").filter({ hasText: TEXT });
/** The notice's button in the frame, and its panel once pressed. */
const notice = (page) => page.locator("[data-slot=update-button]").filter({ visible: true });
const panelOf = async (page) => {
  await notice(page).click();
  return page.getByRole("dialog", { name: TEXT });
};
const noSideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test("on a page: the frame offers Reload, never reloads by itself, and «Later» puts it off for that version", async ({ page }) => {
  const server = await upgradable(page);
  await page.goto("/console/overview");
  await withKey(page);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const line = lineOf(page);
  await expect(page.locator("[data-slot=update][role=status]")).toHaveCount(1);
  await server.later();
  await expect(line).toHaveCount(0);

  await page.evaluate(() => (window.__sameDocument = true));
  server.version = "99.0.0";
  await server.later();
  await expect(line).toHaveCount(1);
  const panel = await panelOf(page);
  expect((await new AxeBuilder({ page }).include("[role=dialog]").analyze()).violations).toEqual([]);
  await panel.getByRole("button", { name: "Later" }).press("Enter");
  await expect(line).toHaveCount(0);
  await expect(page.locator("main#main")).toBeFocused();
  await server.later();
  await expect(line).toHaveCount(0);

  // A later version, on a phone: the words and both buttons fit.
  await page.setViewportSize({ width: 360, height: 640 });
  server.version = "99.0.1";
  await server.later();
  await expect(line).toHaveCount(1);
  await panelOf(page);
  expect(await noSideScroll(page)).toBe(true);
  for (const name of ["Reload", "Later"]) await expect(panel.getByRole("button", { name })).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => window.__sameDocument)).toBe(true);

  // Reload loads the console again, still signed in, and the new version has no notice.
  await Promise.all([page.waitForEvent("load"), panel.getByRole("button", { name: "Reload" }).click()]);
  expect(await page.evaluate(() => window.__sameDocument)).toBeUndefined();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await server.later();
  await expect(line).toHaveCount(0);
});

test("with changes that are not saved the browser asks first, and staying keeps them", async ({ page }) => {
  const server = await upgradable(page);
  await page.goto("/console/overview");
  await withKey(page);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  server.version = "99.0.0";
  await server.later();
  const panel = await panelOf(page);
  // A form with typed text stands in: the kit's guard asks through the browser's own event (unsaved-changes.tsx).
  await page.evaluate(() => {
    window.__sameDocument = true;
    addEventListener("beforeunload", (e) => e.preventDefault());
  });
  // Answered as it opens: the click ends only once the browser's question is closed.
  const asked = page.waitForEvent("dialog").then(async (dialog) => {
    await dialog.dismiss();
    return dialog.type();
  });
  await panel.getByRole("button", { name: "Reload" }).click();
  expect(await asked).toBe("beforeunload");
  await expect(panel).toBeVisible();
  expect(await page.evaluate(() => window.__sameDocument)).toBe(true);
});

test("on the sign-in: the line stands above the form, without ×, and its Reload brings the new console", async ({ page }) => {
  const server = await upgradable(page);
  await page.goto("/console/overview");
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
  const card = page.locator(".signin-card");
  // In the form itself, not in the card that waits for it: only then does the card stay the same one.
  await expect(page.locator("main [data-slot=update][role=status]")).toHaveCount(1);
  const before = await card.boundingBox();
  server.version = "99.0.0";
  await server.later();
  const line = lineOf(page);
  await expect(line).toBeVisible();
  await expect(line.getByRole("button")).toHaveCount(1);
  expect(before.width).toBe((await card.boundingBox()).width);
  await Promise.all([page.waitForEvent("load"), line.getByRole("button", { name: "Reload" }).click()]);
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
  await server.later();
  await expect(line).toHaveCount(0);
  await withKey(page);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("a tab brought back older than the server offers Reload at once, on the sign-in and on a page", async ({ page }) => {
  await keptPage(page);
  await page.goto("/console/overview");
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
  await expect(lineOf(page)).toBeVisible();
  await withKey(page);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect((await panelOf(page)).getByRole("button", { name: "Later" })).toBeVisible();
});
