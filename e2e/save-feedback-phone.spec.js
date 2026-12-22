// On a phone 390 px wide with the text at 125 % (1.0.55): a Team row says who, the state and the role, and opens the
// rest; every control there is big enough for a finger; nothing is wider than the screen; a long page form keeps Save at
// the bottom of the screen. The rows of every list: rows-phone.spec.js.
import { expect, seed, signIn, test } from "./helpers.js";
import { goTo } from "./dialog-actions.js";

const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const shown = (page) => page.locator("section.page:not(.pending)");

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
});

/** How far the page is wider than the screen. */
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
/** The visible buttons of `row` lower than a finger needs (44 px), by name. */
const small = (row) =>
  row.locator("button:visible").evaluateAll((els) => els.filter((el) => el.getBoundingClientRect().height < 44).map((el) => el.getAttribute("aria-label") ?? el.textContent));

test("a Team row on a phone: the name opens it, and every control is big enough for a finger", async ({ page }) => {
  const email = `phone-row-${Date.now()}@example.com`;
  const user = await (await page.request.post("/v1/admin/users", { headers: headers(), data: { email, name: "Phone row e2e", role: "viewer" } })).json();
  try {
    await signIn(page);
    await goTo(page, "team");
    const person = shown(page).getByRole("row").filter({ hasText: email });
    // Closed: who, the state and the role; the actions and the other values under them once it is open.
    const head = person.getByRole("button", { name: /^Phone row e2e/ });
    const signInCell = person.locator('td[data-label="Last sign-in"]');
    await expect(head).toHaveAttribute("aria-expanded", "false");
    await expect(head).toContainText("invited");
    await expect(head).toContainText("Viewer");
    await expect(signInCell).toBeHidden();
    await expect(person.getByRole("button", { name: "More actions for Phone row e2e" })).toBeHidden();
    expect(await small(person)).toEqual([]);
    await head.click();
    await expect(head).toHaveAttribute("aria-expanded", "true");
    await expect(signInCell).toBeVisible();
    await expect(person.getByRole("button", { name: /^(Send set-password link|Copy link)$/ })).toBeVisible();
    await expect(person.getByRole("button", { name: "More actions for Phone row e2e" })).toBeVisible();
    expect(await small(person)).toEqual([]);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await head.click();
    await expect(signInCell).toBeHidden();
  } finally {
    await page.request.delete(`/v1/admin/users/${user.id}`, { headers: headers() });
  }
});

test("a long page form on a phone keeps Save at the bottom of the screen once it has a change", async ({ page }) => {
  await signIn(page);
  await goTo(page, "settings");
  // The cards are closed at first (settings-phone.spec.js).
  for (const head of await shown(page).locator('.card-head[aria-expanded="false"]').all()) await head.click();
  const forms = shown(page).locator("form:has(.save-bar.sticky)");
  const heights = await forms.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
  const longest = forms.nth(heights.indexOf(Math.max(...heights)));
  expect(Math.max(...heights)).toBeGreaterThan(844);
  await longest.evaluate((el) => el.scrollIntoView({ block: "start" }));
  const save = longest.locator('.save-bar.sticky button[type="submit"]');
  await expect(save).not.toBeInViewport();
  const field = longest.locator("input:not([type=file], [type=color], [type=checkbox], [type=radio], [type=number]):not(:disabled):not([readonly])").first();
  await field.fill("Example");
  await longest.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await expect(save).toBeInViewport({ ratio: 1 });
  expect((await save.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});
