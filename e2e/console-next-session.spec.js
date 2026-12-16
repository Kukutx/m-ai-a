// The new console when the session ends on its own (React, preview at /console/, e2e/preview.js): a dialog holds a
// typed note, the server refuses the next call as for an expired session, the sign-in covers the page, the same
// person signs in again, and the dialog is still open with the note; the focus is back in it. The sign-in over the
// page passes axe (WCAG 2.2 AA) and takes the keyboard.
import AxeBuilder from "@axe-core/playwright";
import { allowConsoleError, clearSignInLimits, expect, seed, test } from "./helpers.js";
import { preview } from "./preview.js";

test.beforeEach(() => clearSignInLimits(preview.database));

/** Signs in with the admin key on the sign-in shown now (the page, or the one over it). */
async function withKey(page) {
  const field = page.locator("#signin-key");
  const keyWay = page.getByRole("button", { name: "Sign in with the admin key" });
  // A fresh database has no password yet: the admin key is the first way in; otherwise it is one click away.
  await expect(field.or(keyWay).first()).toBeVisible();
  if (!(await field.isVisible())) await keyWay.click();
  await field.fill(seed(preview.state).adminKey);
  await field.press("Enter");
}

test("the session ends while a note is typed: signing in again keeps the dialog and the note", async ({ page }) => {
  await page.goto("/console/gallery");
  await withKey(page);
  await page.getByRole("button", { name: "Confirm…" }).first().click();
  const confirm = page.getByRole("dialog", { name: /^Confirm:/ });
  const note = confirm.getByLabel("Note (optional)");
  await note.fill("Checked with the front desk");

  // The next call is refused as a session the server no longer knows; the session itself stays valid for the key.
  allowConsoleError(page, /status of 401 .*\/readiness\/confirm/);
  await page.route("**/readiness/confirm", (route) => route.fulfill({ status: 401, json: { error: { code: "unauthenticated", message: "Sign in again." } } }), { times: 1 });
  await confirm.getByRole("button", { name: "Confirm", exact: true }).click();

  const again = page.getByRole("dialog", { name: "Sign in again" });
  await expect(again).toBeVisible();
  await expect(again.getByText("Your session ended. Sign in again to go on: what you typed is kept.").or(again.locator("#signin-key")).first()).toBeVisible();
  // The page under it is out of reach: inert (screen readers, pointer and keyboard, live regions included), and the
  // keyboard stays in the sign-in.
  await expect.poll(() => confirm.evaluate((el) => el.closest("[inert]") !== null)).toBe(true);
  await expect(again.evaluate((el) => el.closest("[inert]") !== null)).resolves.toBe(false);
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    await expect(again.locator(":focus")).toHaveCount(1);
  }
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);

  await withKey(page);
  await expect(again).toBeHidden();
  await expect(confirm).toBeVisible();
  await expect(note).toHaveValue("Checked with the front desk");
  // The focus is back in the dialog the person was using.
  await expect(confirm.locator(":focus")).toHaveCount(1);
});
