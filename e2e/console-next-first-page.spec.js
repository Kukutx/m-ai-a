// The first page after signing in, on a slow connection, in both consoles (the preview's server has the two of them): it is
// opened once, says at once which page it is and that it is loading, and is there once after a reload and after Back.
import { adminKeyForm, clearSignInLimits, expect, nextKeyField, seed, test, title } from "./helpers.js";
import { preview } from "./preview.js";

test.beforeEach(() => clearSignInLimits(preview.database));

/** The overview's figures come only with `arrive()`; `asked`: how many times the page asked for them. */
async function slowFigures(page) {
  const slow = { asked: 0, arrive: () => {} };
  let gate = new Promise((r) => (slow.arrive = r));
  slow.again = () => (gate = new Promise((r) => (slow.arrive = r)));
  await page.route(/\/v1\/admin\/overview(\?|$)/, async (route) => {
    slow.asked += 1;
    await gate;
    await route.continue().catch(() => {}); // the page asked for something else meanwhile
  });
  return slow;
}
const english = (page) => page.addInitScript(() => localStorage.getItem("m-ai-a-admin-lang") || localStorage.setItem("m-ai-a-admin-lang", "en"));

/** Exactly one page on screen, this one, and none waiting behind it. */
const once = async (page, name) => {
  await expect(page.locator("main .page")).toHaveCount(1);
  await expect(title(page)).toHaveText(name);
};
const loading = (page) => page.locator("main .page:not(.pending) .loading");

async function classicSignIn(page) {
  await english(page);
  await page.goto("/admin/");
  const form = await adminKeyForm(page);
  await form.locator("input").fill(seed(preview.state).adminKey);
  await form.locator('button[type="submit"]').click();
}

test("classic console: the first page is opened once and says that it is loading; a reload and Back show it once", async ({ page }) => {
  const slow = await slowFigures(page);
  await classicSignIn(page);
  await expect(loading(page)).toBeVisible();
  await once(page, "Overview");
  expect(slow.asked).toBe(1);
  slow.arrive();
  await expect(loading(page)).toHaveCount(0);
  await once(page, "Overview");
  expect(slow.asked).toBe(1);

  slow.again();
  await page.reload();
  await expect(loading(page)).toBeVisible();
  await once(page, "Overview");
  expect(slow.asked).toBe(2);
  slow.arrive();
  await expect(loading(page)).toHaveCount(0);

  await page.locator('.nav [data-view="conversations"]').click();
  await once(page, "Conversations");
  slow.again();
  await page.goBack();
  await expect(loading(page)).toBeVisible();
  await once(page, "Overview");
  expect(page.url()).toMatch(/\/admin\/#\/overview$/);
  slow.arrive();
  await expect(loading(page)).toHaveCount(0);
  await once(page, "Overview");
  await page.goForward();
  await once(page, "Conversations");
});

test("classic console: a page asked for twice before it is drawn still says that it is loading", async ({ page }) => {
  const slow = await slowFigures(page);
  slow.arrive();
  await classicSignIn(page);
  await expect(loading(page)).toHaveCount(0);
  await page.locator('.nav [data-view="conversations"]').click();
  await once(page, "Conversations");
  slow.again();
  await page.evaluate(() => {
    location.hash = "#/overview";
    addEventListener("hashchange", () => (location.hash = "#/overview?days=30"), { once: true });
  });
  await expect(loading(page)).toBeVisible();
  await once(page, "Overview");
  slow.arrive();
  await expect(loading(page)).toHaveCount(0);
  await once(page, "Overview");
});

test("new console: the first page is opened once and says that it is loading; a reload and Back show it once", async ({ page }) => {
  const slow = await slowFigures(page);
  const main = page.getByRole("main");
  const heading = main.getByRole("heading", { level: 1 });
  const waits = main.getByRole("status", { name: "Loading" });
  await english(page);
  await page.goto("/console/");
  const key = await nextKeyField(page);
  await key.fill(seed(preview.state).adminKey);
  await key.press("Enter");
  await expect(heading).toHaveText("Overview");
  await expect(waits).toBeVisible();
  expect(slow.asked).toBe(1);
  slow.arrive();
  await expect(waits).toHaveCount(0);
  await expect(heading).toHaveCount(1);
  expect(slow.asked).toBe(1);

  slow.again();
  await page.reload();
  await expect(heading).toHaveText("Overview");
  await expect(waits).toBeVisible();
  slow.arrive();
  await expect(waits).toHaveCount(0);
  expect(slow.asked).toBe(2);

  await page.getByRole("link", { name: "Usage", exact: true }).click();
  await expect(heading).toHaveText("Usage");
  await page.goBack();
  await expect(heading).toHaveText("Overview");
  await expect(heading).toHaveCount(1);
});
