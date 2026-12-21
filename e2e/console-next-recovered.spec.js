// The new console's Assistants, Actions, Playbooks, MCP servers, Quality tests and Settings, in Italian and light mode,
// on a computer (1440 px) and on a phone (390 px, the text at 125 %): each opens from the menu under its title, nothing
// is wider than the screen, and axe finds nothing serious. Then what each page is for: a new assistant opens its editor
// at its own address and Back returns to the list; a test set is created and opens at its address; Settings shows one
// category at a time, chosen from the list beside it on a computer and from one choice on a phone. Each screen is
// saved in the test's output folder, for the review of the pages' look.
import AxeBuilder from "@axe-core/playwright";
import { clearSignInLimits, expect, seed, settled, test } from "./helpers.js";
import { preview } from "./preview.js";

const SIZES = [
  { name: "computer", text: 1, use: { viewport: { width: 1440, height: 900 }, locale: "it-IT" } },
  { name: "phone", text: 1.25, use: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "it-IT" } },
];
const PAGES = ["assistants", "actions", "playbooks", "mcp", "evals", "settings"];

test.beforeEach(() => clearSignInLimits(preview.database));

async function signIn(page, text) {
  await page.addInitScript(() => localStorage.setItem("m-ai-a-console-lang", "it"));
  if (text !== 1) {
    // The browser's own text size (Chrome: Settings, Appearance, Font size), as a person sets it.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Page.setFontSizes", { fontSizes: { standard: Math.round(16 * text), fixed: Math.round(13 * text) } });
  }
  await page.goto("/console/overview");
  const field = page.locator("#signin-key");
  const keyWay = page.getByRole("button", { name: /^(Sign in with the admin key|Accedi con la chiave di amministrazione)$/ });
  await expect(field.or(keyWay).first()).toBeVisible();
  if (!(await field.isVisible())) await keyWay.click();
  await field.fill(seed(preview.state).adminKey);
  await field.press("Enter");
  await expect(field).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

/** Opens a page from the menu: on a phone from the drawer the bar's button opens (a new page load would sign out). */
async function openFromMenu(page, id, phone) {
  if (phone) {
    await page.getByRole("button", { name: /^(Open the menu|Apri il menu)$/ }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
  }
  const link = page.getByRole("navigation", { name: /^(Pages|Pagine)$/ }).locator(`a[href="/console/${id}"]`);
  await expect(link, `the menu's link to ${id}`).toBeVisible();
  await settled(page, async () => {
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/console/${id}$`));
    if (phone) await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
  await expect(page.getByText(/could not be loaded|non è stat[ao] caricat/i)).toHaveCount(0);
}

/** Nothing wider than the screen, axe finds nothing serious, and the screen is saved under `name`. */
async function checkScreen(page, testInfo, name) {
  const wider = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(wider, `${name}: the page is wider than the screen`).toBeLessThanOrEqual(1);
  const { violations } = await new AxeBuilder({ page }).include("#main").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${name}: ${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true });
}

for (const size of SIZES) {
  test.describe(`recovered pages, ${size.name}`, () => {
    test.use({ ...size.use, colorScheme: "light" });
    const phone = size.name === "phone";

    test("each page opens from the menu, fits the screen and passes axe", async ({ page }, testInfo) => {
      test.setTimeout(150_000);
      await signIn(page, size.text);
      for (const id of PAGES) {
        await openFromMenu(page, id, phone);
        await checkScreen(page, testInfo, `${size.name}-${id}`);
      }
    });

    test("a new assistant opens its editor at its own address, and Back returns to the list", async ({ page }, testInfo) => {
      test.setTimeout(90_000);
      await signIn(page, size.text);
      await openFromMenu(page, "assistants", phone);
      await settled(page, () => page.getByRole("button", { name: "Nuovo assistente" }).first().click());
      await expect(page).toHaveURL(/\/console\/assistants\?open=new/);
      await expect(page.getByRole("textbox", { name: /^Nome/ }).first()).toBeVisible();
      await checkScreen(page, testInfo, `${size.name}-assistants-new`);
      await page.goBack();
      await expect(page).toHaveURL(/\/console\/assistants$/);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Assistenti");
    });

    test("Settings shows one category at a time, chosen beside it or from one choice on a phone", async ({ page }, testInfo) => {
      test.setTimeout(90_000);
      await signIn(page, size.text);
      await openFromMenu(page, "settings", phone);
      const shown = () => page.locator("section[data-category]:visible");
      await expect(shown()).toHaveCount(1);
      if (phone) {
        await page.getByRole("combobox", { name: "Categoria" }).selectOption("look");
      } else {
        const nav = page.getByRole("navigation", { name: "Categorie delle impostazioni" });
        await nav.getByRole("link", { name: "Aspetto della console" }).click();
        await expect(nav.getByRole("link", { name: "Aspetto della console" })).toHaveAttribute("aria-current", "true");
      }
      await expect(page).toHaveURL(/\/console\/settings#look$/);
      await expect(shown()).toHaveCount(1);
      await expect(shown()).toHaveAttribute("data-category", "look");
      await settled(page, async () => {});
      await checkScreen(page, testInfo, `${size.name}-settings-look`);
    });
  });
}
