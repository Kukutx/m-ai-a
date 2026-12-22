// The new console's name in the menu and the phone bar at any length (1.0.52): an organization's name of 60 characters
// (the longest it can be) shows whole in the menu at 1366 × 768 with text at 125 %, and on a 390 px phone the bar keeps
// it on one line with the whole name as its tooltip while the menu shows it whole.
import { clearSignInLimits, expect, seed, test } from "./helpers.js";
import { preview } from "./preview.js";

const NAME = "Comune di Esempio della Val Lunga e delle Colline di Levante";
const LOGO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const admin = (request, method, path, data) => request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed(preview.state).adminKey}` }, data });

test.beforeEach(() => clearSignInLimits(preview.database));

/** Opens the console at 125 % text, signed in with the admin key. */
async function open(page, context) {
  await (await context.newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
  await page.goto("/console/");
  const field = page.locator("#signin-key");
  const keyWay = page.getByRole("button", { name: "Sign in with the admin key" });
  await expect(field.or(keyWay).first()).toBeVisible();
  if (!(await field.isVisible())) await keyWay.click();
  await field.fill(seed(preview.state).adminKey);
  await field.press("Enter");
  // The sign-in page has its own heading: the console's is the one once the sign-in has gone.
  await expect(field).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

/** How far the menu's mark is from the middle of the name's first line and the subtitle, in px (0: centred on them). */
const markOffset = (header) =>
  header.evaluate((el) => {
    const mark = el.querySelector("img");
    const [name, sub] = mark.nextElementSibling.children;
    const line = parseFloat(getComputedStyle(name).lineHeight);
    const top = name.getBoundingClientRect().top + parseFloat(getComputedStyle(name).paddingTop);
    const m = mark.getBoundingClientRect();
    return Math.abs((m.top + m.bottom) / 2 - (top + (line + sub.getBoundingClientRect().height) / 2));
  });

/** Whether all of an element's text is on screen: nothing cut at its edges, and inside the menu's width. */
const whole = (locator) =>
  locator.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const menu = el.closest("[data-sidebar=sidebar]")?.getBoundingClientRect();
    return el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight && (!menu || box.right <= menu.right);
  });

test.describe("a 60-character name", () => {
  test.beforeAll(async ({ request }) => {
    expect(NAME).toHaveLength(60);
    expect((await admin(request, "PATCH", "/settings", { brand: { name: NAME, logo: LOGO } })).status()).toBe(200);
  });
  test.afterAll(async ({ request }) => {
    expect((await admin(request, "PATCH", "/settings", { brand: { name: null, logo: null } })).status()).toBe(200);
  });

  test("shows whole in the menu on a laptop at 125 % text", async ({ page, context }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await open(page, context);
    const brand = page.locator("[data-sidebar=header]");
    const name = brand.getByText(NAME, { exact: true });
    await expect(name).toBeVisible();
    expect(await whole(name)).toBe(true);
    expect(await whole(brand.getByText("Admin console", { exact: true }))).toBe(true);
    // The mark stays beside the name's first line, centred on it and the subtitle, as a one-line name is.
    expect(await markOffset(brand)).toBeLessThan(1);
  });

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

    test("takes two lines at most in the bar with the whole name as its tooltip, and shows it whole in the menu", async ({ page, context }) => {
      await open(page, context);
      const bar = page.locator("header", { has: page.getByRole("button", { name: "Open the menu" }) });
      const name = bar.getByText(NAME, { exact: true });
      await expect(name).toHaveAttribute("title", NAME);
      // Two lines, inside the bar: more of the name than its first words, which many organizations share.
      expect(await name.evaluate((el) => Math.round(el.clientHeight / parseFloat(getComputedStyle(el).lineHeight)))).toBe(2);
      expect(await bar.evaluate((el, said) => el.contains(said) && said.getBoundingClientRect().bottom <= el.getBoundingClientRect().bottom, await name.elementHandle())).toBe(true);
      await bar.getByRole("button", { name: "Open the menu" }).click();
      const inMenu = page.locator("[data-sidebar=header]").getByText(NAME, { exact: true });
      await expect(inMenu).toBeVisible();
      expect(await whole(inMenu)).toBe(true);
    });
  });
});
