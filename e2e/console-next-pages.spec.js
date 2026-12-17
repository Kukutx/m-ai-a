// The new console's pages come from their own folders (apps/console/src/pages/registry.ts) and are downloaded when
// needed: every built page of the menu opens from it under its own title; a page whose code cannot be downloaded (a
// tab opened before an upgrade) says so under its title, passes axe, and opens after Reload.
import AxeBuilder from "@axe-core/playwright";
import { allowConsoleError, clearSignInLimits, consolePages, expect, seed, test } from "./helpers.js";
import { preview } from "./preview.js";

test.beforeEach(() => clearSignInLimits(preview.database));

/** Signs in with the seeded admin key on the sign-in shown now. */
async function withKey(page) {
  const field = page.locator("#signin-key");
  const keyWay = page.getByRole("button", { name: "Sign in with the admin key" });
  // A fresh database has no password yet: the admin key is the first way in; otherwise it is one click away.
  await expect(field.or(keyWay).first()).toBeVisible();
  if (!(await field.isVisible())) await keyWay.click();
  await field.fill(seed(preview.state).adminKey);
  await field.press("Enter");
}

test("every built page of the menu opens from it, under its own title", async ({ page }) => {
  await page.goto("/console/");
  await withKey(page);
  const menu = page.getByRole("navigation", { name: "Pages" });
  const built = consolePages().filter((p) => p.built && p.id !== "account");
  expect(built.length).toBeGreaterThanOrEqual(7);
  for (const { id } of built) {
    const link = menu.locator(`a[href="/console/${id}"]`);
    const title = (await link.textContent()).trim();
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/console/${id}(\\?|$)`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
    await expect(link).toHaveAttribute("aria-current", "page");
    await expect(page.getByText("This page could not be loaded")).toHaveCount(0);
  }
});

test("a page whose code cannot be downloaded says so under its title, and opens after Reload", async ({ page }) => {
  // The tab was opened before an upgrade: the Widgets page's file is gone from the server.
  const gone = /\/console\/assets\/WidgetsPage[-.][\w-]*\.js$/;
  await page.route(gone, (route) => route.fulfill({ status: 404, body: "" }));
  allowConsoleError(page, /status of 404|WidgetsPage|page widgets could not be loaded/);
  await page.goto("/console/overview");
  await withKey(page);
  await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();

  await page.getByRole("navigation", { name: "Pages" }).locator('a[href="/console/widgets"]').click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Widgets");
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("This page could not be loaded");
  await expect(alert).toContainText("Reload the page to try again.");
  await alert.getByText("Technical details").click();
  await expect(alert.locator("code")).toContainText("WidgetsPage");
  const { violations } = await new AxeBuilder({ page }).include("#main").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.map((n) => `${n.target.join(" ")} ${n.failureSummary}`).join(" | ")}`)).toEqual([]);

  // Back on the server: Reload opens the page (signing in again where the credential lived only in the page).
  await page.unroute(gone);
  await alert.getByRole("button", { name: "Reload the page" }).click();
  const heading = page.getByRole("heading", { level: 1, name: "Widgets" });
  await expect(heading.or(page.locator("#signin-key")).or(page.getByRole("button", { name: "Sign in with the admin key" })).first()).toBeVisible();
  if (!(await heading.isVisible())) await withKey(page);
  await expect(heading).toBeVisible();
  await expect(page).toHaveURL(/\/console\/widgets$/);
  await expect(page.getByText("This page could not be loaded")).toHaveCount(0);
});
