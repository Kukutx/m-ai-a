// The console's own name and pictures (1.0.52): the organization's, else the installation's mark (its sign-in page's
// logo and name), else the product's ("M-AI-A" and the built-in icon), in the menu, the tab title and the tab icon, a
// picture that does not load giving way to the built-in icon; the organization's own brand on the sign-in card beside
// the installation's mark; and the sign-in page in one language, in an Italian, an English and a Chinese browser, with
// texts in one language and with versions, set through Settings.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { allowConsoleError, expect, openPage, seed, signIn, test } from "./helpers.js";

/** The installation's mark: the server has no such picture (each installation hosts its own), so the test serves it. */
const MARK = "/immagini/marchio-e2e.png";
const MISSING = "/immagini/mancante-e2e.png";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const ORG_LOGO = `data:image/png;base64,${PNG.toString("base64")}`;
const catalog = (lang) => JSON.parse(readFileSync(join(import.meta.dirname, "..", "apps", "server", "static", "admin", "i18n", `${lang}.json`), "utf8"));
const IT = catalog("it");
const ZH = catalog("zh");
const BUILT_IN = { title: "Manage your digital assistant", text: "Sign in to set up the assistant and follow its work." };

const admin = (request, method, path, data) => request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed().adminKey}` }, data });
const serveMark = (page) => page.route(`**${MARK}`, (route) => route.fulfill({ contentType: "image/png", body: PNG }));
/** The tab icon's address as the console set it. */
/** How far the menu's mark is from the middle of the name's first line and the subtitle, in px (0: centred on them). */
const markOffset = (brand) =>
  brand.evaluate((el) => {
    const text = el.querySelector(".brand-text");
    const line = parseFloat(getComputedStyle(text).lineHeight);
    const top = text.getBoundingClientRect().top + parseFloat(getComputedStyle(text).paddingTop);
    const m = el.querySelector(".mark").getBoundingClientRect();
    return Math.abs((m.top + m.bottom) / 2 - (top + (line + text.querySelector("small").getBoundingClientRect().height) / 2));
  });
const tabIcon = (page) => page.locator("link[rel=icon]").getAttribute("href");

/** Answers /auth/brand (before signing in) or /v1/admin/me (after) with `brand` over what the server says. */
async function withBrand(page, path, brand) {
  await page.unroute(path);
  await page.route(path, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    const own = path.includes("/me") ? json.brand : json;
    const next = { ...own, ...brand, page: { ...own.page, ...brand.page } };
    await route.fulfill({ response, json: path.includes("/me") ? { ...json, brand: next } : next });
  });
}

test.describe("the console's name and icon where the organization set none", () => {
  test("the menu, the tab title and the tab icon: the organization's, else the installation's mark, else the product's", async ({ page }) => {
    allowConsoleError(page, /mancante-e2e|404/);
    await serveMark(page);
    await withBrand(page, "**/v1/admin/me", { name: null, logo: null, page: { logo: MARK, logoName: "Marchio E2E" } });
    await signIn(page);
    const side = page.locator(".side .brand");
    await expect(side.locator("img")).toHaveAttribute("src", MARK);
    await expect(side.locator(".brand-text")).toContainText("Marchio E2E");
    await expect(page).toHaveTitle(/ · Marchio E2E$/);
    await expect.poll(() => tabIcon(page)).toBe(MARK);

    // The organization's own name and logo win.
    await withBrand(page, "**/v1/admin/me", { name: "Comune di Esempio", logo: ORG_LOGO, page: { logo: MARK, logoName: "Marchio E2E" } });
    await page.reload();
    await expect(side.locator("img")).toHaveAttribute("src", ORG_LOGO);
    await expect(side.locator(".brand-text")).toContainText("Comune di Esempio");
    await expect(side.locator(".brand-text")).not.toContainText("Marchio E2E");
    await expect(page).toHaveTitle(/ · Comune di Esempio$/);
    await expect.poll(() => tabIcon(page)).toBe(ORG_LOGO);
    await expect(page.locator("link[rel=icon]")).toHaveAttribute("type", "image/png");

    // The organization's logo does not load: the menu tries the installation's mark next, as the tab does.
    await withBrand(page, "**/v1/admin/me", { name: "Comune di Esempio", logo: "data:image/png;base64,AAAA", page: { logo: MARK, logoName: "Marchio E2E" } });
    await page.reload();
    await expect(side.locator("img")).toHaveAttribute("src", MARK);
    await expect.poll(() => tabIcon(page)).toBe(MARK);

    // A mark that does not load: the built-in icon, in the menu and the tab; no mark's name: the product's, as it writes it.
    await withBrand(page, "**/v1/admin/me", { name: null, logo: null, page: { logo: MISSING, logoName: null } });
    await page.reload();
    await expect(side.locator("img")).toHaveCount(1);
    await expect(side.locator(".mark img")).toHaveAttribute("src", "./icon.svg");
    // Drawn, not only named: the picture loaded.
    await expect.poll(() => side.locator(".mark img").evaluate((el) => el.naturalWidth)).toBeGreaterThan(0);
    await expect(side.locator(".brand-text")).toContainText("M-AI-A");
    // The everyday header, "M-AI-A" over "Admin console": the mark centred on both lines.
    expect(await markOffset(side)).toBeLessThan(1);
    await expect(page).toHaveTitle(/ · M-AI-A$/);
    await expect.poll(() => tabIcon(page)).toBe("./icon.svg");
    await expect(page.locator("link[rel=icon]")).toHaveAttribute("type", "image/svg+xml");
  });

  test("the sign-in page keeps the installation's mark, the organization's name heads the card, and the tab follows", async ({ browser }) => {
    const context = await browser.newContext({ locale: "en-US" });
    const page = await context.newPage();
    await serveMark(page);
    await withBrand(page, "**/auth/brand", { name: null, logo: null, logoUrl: null, page: { logo: MARK, logoName: "Marchio E2E" } });
    await page.goto("/admin/");
    await expect(page.locator(".login-logo img")).toHaveAttribute("src", MARK);
    await expect(page.locator(".login-logo-name")).toHaveText("Marchio E2E");
    await expect(page.locator(".login-org")).toHaveCount(0);
    await expect(page).toHaveTitle("Sign in · Marchio E2E");
    await expect.poll(() => tabIcon(page)).toBe(MARK);

    await withBrand(page, "**/auth/brand", { name: "Comune di Esempio", page: { logo: MARK, logoName: "Marchio E2E" } });
    await page.reload();
    await expect(page.locator(".login-logo-name")).toHaveText("Marchio E2E");
    await expect(page.locator(".login-card .login-org")).toHaveText("Comune di Esempio");
    await expect(page).toHaveTitle("Sign in · Comune di Esempio");

    // A logo of the organization with no name beside it says whose it is.
    await withBrand(page, "**/auth/brand", { name: null, logo: ORG_LOGO, logoUrl: ORG_LOGO, page: { logo: MARK, logoName: "Marchio E2E" } });
    await page.reload();
    await expect(page.locator(".login-card .login-org img")).toHaveAttribute("alt", "Organization logo");

    // The mark does not load: the organization's brand takes its place, once (not also on the card).
    await withBrand(page, "**/auth/brand", { name: "Comune di Esempio", page: { logo: MISSING, logoName: "Marchio E2E" } });
    await page.reload();
    await expect(page.locator(".login-intro .brand-text")).toContainText("Comune di Esempio");
    await expect(page.locator(".login-org")).toHaveCount(0);
    await expect.poll(() => tabIcon(page)).toBe("./icon.svg");
    await context.close();
  });
});

test("the sign-in page shows one language: the installation's texts in theirs, the console's own in the others", async ({ browser, page, request }) => {
  const original = (await (await admin(request, "GET", "/settings/sign-in-page")).json()).page;
  /** The sign-in page as a first visit from a browser in `locale` sees it. */
  const expectPage = async (locale, { title, text, service }) => {
    const context = await browser.newContext({ locale });
    const p = await context.newPage();
    await p.goto("/admin/");
    await expect(p.locator(".login-title")).toHaveText(title);
    await expect(p.locator(".login-lead")).toHaveText(text);
    if (service) await expect(p.locator(".login-service")).toHaveText(service);
    else await expect(p.locator(".login-service")).toHaveCount(0);
    // A name is a name: the same in every language.
    await expect(p.locator(".login-intro .brand-text")).toContainText("M-AI-A");
    await context.close();
  };
  const italian = { title: "Benvenuti nella console", text: "Accedi per configurare M-AI-A.", service: "M-AI-A è un servizio di Esempio" };
  try {
    // Set as an admin does, in Settings: the texts in Italian, then a version in English.
    await signIn(page);
    await openPage(page, "settings");
    const form = page.locator("form:has(select[name=language])");
    await form.locator("input[name=title]").fill(italian.title);
    await form.locator("input[name=text]").fill(italian.text);
    await form.locator("input[name=serviceText]").fill(italian.service);
    await form.locator("input[name=logoName]").fill("M-AI-A");
    await form.locator("select[name=language]").selectOption("it");
    await expect(form.getByRole("tab", { name: "Italiano" })).toBeVisible();
    await form.getByRole("button", { name: "Save" }).click();
    await expect(form.getByRole("status").filter({ hasText: /^Saved at / })).toBeVisible();
    expect((await (await admin(request, "GET", "/settings/sign-in-page")).json()).page).toMatchObject({ title: italian.title, language: "it", texts: {} });

    await expectPage("it-IT", italian);
    await expectPage("en-US", { ...BUILT_IN, service: null });
    await expectPage("zh-CN", { title: ZH[BUILT_IN.title], text: ZH[BUILT_IN.text], service: null });

    await form.getByRole("button", { name: "+ Add a language" }).click();
    await form.getByRole("button", { name: "English", exact: true }).click();
    await form.locator('input[name="texts.en.title"]').fill("Welcome to the console");
    await form.locator('input[name="texts.en.serviceText"]').fill("M-AI-A is a service of Example");
    // The tab's count follows what is typed in the version too, and stays after saving: one main text is not in English yet.
    const english = form.getByRole("tab", { name: /^English\b/ });
    await expect(english).toHaveAccessibleName(/^English\W+1 main text not yet in this language$/);
    await form.getByRole("button", { name: "Save" }).click();
    await expect(form.getByRole("status").filter({ hasText: /^Saved at / })).toBeVisible();
    await expect(english).toHaveAccessibleName(/^English\W+1 main text not yet in this language$/);
    await expect.poll(async () => (await (await admin(request, "GET", "/settings/sign-in-page")).json()).page.texts).toEqual({ en: { title: "Welcome to the console", serviceText: "M-AI-A is a service of Example" } });
    // English has its own texts now: it is not offered for the main texts, whose version it would hide.
    await form.getByRole("tab", { name: "Italiano" }).click();
    await form.locator("select[name=language]").focus();
    await expect(form.locator("select[name=language] option[value=en]")).toBeDisabled();
    await expect(form.locator("select[name=language] option[value=zh]")).toBeEnabled();
    // Through the API too: a version in Chinese.
    await admin(request, "PATCH", "/settings/sign-in-page", { texts: { en: { title: "Welcome to the console", serviceText: "M-AI-A is a service of Example" }, zh: { title: "欢迎使用控制台", text: "登录以配置 M-AI-A。" } } });
    await expectPage("en-US", { title: "Welcome to the console", text: BUILT_IN.text, service: "M-AI-A is a service of Example" });
    await expectPage("zh-CN", { title: "欢迎使用控制台", text: "登录以配置 M-AI-A。", service: null });
    await expectPage("it-IT", italian);

    // Texts saved before 1.0.52 name no language: they are in the installation's (English on this server).
    await admin(request, "PATCH", "/settings/sign-in-page", { language: null, texts: null });
    await expectPage("en-US", italian);
    await expectPage("it-IT", { title: IT[BUILT_IN.title], text: IT[BUILT_IN.text], service: null });
  } finally {
    const texts = Object.keys(original.texts ?? {}).length ? original.texts : null;
    const res = await admin(request, "PATCH", "/settings/sign-in-page", { ...original, texts });
    expect(res.status()).toBe(200);
  }
});

test("Settings: the Console look's defaults follow the installation's mark, also one saved on the same page, and saving the look keeps it", async ({ page, request }) => {
  allowConsoleError(page, /marchio-e2e|404/);
  await serveMark(page);
  const original = (await (await admin(request, "GET", "/settings/sign-in-page")).json()).page;
  const brandBefore = (await (await admin(request, "GET", "/settings")).json()).brand;
  try {
    await admin(request, "PATCH", "/settings/sign-in-page", { logo: null, logoName: null });
    await signIn(page);
    await openPage(page, "settings");
    // The Console look's form (the frame's card has image buttons too).
    const look = page.locator('form:has(input[name="brand.name"])');
    const signInForm = page.locator("form:has(select[name=language])");
    // Nothing of the organization's, no mark: the product's name and the built-in icon.
    await expect(look.locator('input[name="brand.name"]')).toHaveAttribute("placeholder", "M-AI-A");
    // The built-in icon is the console's own mark in the box, with its name under the buttons.
    await expect(look.locator(".logo-box").getByRole("img", { name: "Built-in icon" })).toBeVisible();
    await expect(look.getByText("Built-in icon", { exact: true })).toBeVisible();
    // A mark saved in the sign-in page's form on the same page: the look's defaults and preview follow it at once.
    await signInForm.locator("input[name=logo]").fill(MARK);
    await signInForm.locator("input[name=logoName]").fill("Marchio E2E");
    await signInForm.getByRole("button", { name: "Save" }).click();
    await expect(signInForm.getByRole("status").filter({ hasText: /^Saved at / })).toBeVisible();
    await expect(look.locator('input[name="brand.name"]')).toHaveAttribute("placeholder", "Marchio E2E");
    await expect(look.locator(".logo-box img")).toHaveAttribute("src", MARK);
    await expect(look.getByText("Built-in icon", { exact: true })).toBeHidden();
    await expect(look.locator(".brand-preview .brand img")).toHaveAttribute("src", MARK);
    await expect(look.locator(".brand-preview .brand .brand-text")).toContainText("Marchio E2E");
    await look.locator('input[name="brand.subtitle"]').fill("Servizi digitali E2E");
    // Saving the look keeps the new mark in the menu (it put back the one the card was drawn with).
    await look.getByRole("button", { name: "Save" }).click();
    await expect(look.getByRole("status").filter({ hasText: /^Saved at / })).toBeVisible();
    await expect(page.locator(".side .brand img")).toHaveAttribute("src", MARK);
    await expect(page.locator(".side .brand .brand-text")).toContainText("Marchio E2E");
  } finally {
    await admin(request, "PATCH", "/settings", { brand: { subtitle: brandBefore.subtitle ?? null } });
    const texts = Object.keys(original.texts ?? {}).length ? original.texts : null;
    await admin(request, "PATCH", "/settings/sign-in-page", { ...original, texts });
  }
});

test("Settings: a sign-in page set by the operator is only shown: its title in each language reads as text, nothing to add, change or remove", async ({ page }) => {
  await page.route("**/v1/admin/settings/sign-in-page", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const json = await response.json();
    await route.fulfill({ response, json: { ...json, editable: false, page: { ...json.page, title: "Titolo", language: "it", texts: { en: { title: "Title" } } } } });
  });
  await signIn(page);
  await openPage(page, "settings");
  // The card as text (views/appearanceSettings.js signInReadout): each setting's name and value.
  const card = page.locator("section.set-signin");
  await expect(card).toContainText("Set by the operator of this server.");
  const value = (name) => card.locator("dl.readout > div", { has: page.locator("dt", { hasText: new RegExp(`^${name}$`) }) }).locator("dd");
  await expect(value("Language of these texts")).toHaveText("Italiano");
  await expect(value("Title")).toHaveText("Titolo");
  await expect(value("Texts in English")).toHaveText("Title");
  // Nothing to add, change or remove.
  await expect(card.locator("form, input, select, textarea")).toHaveCount(0);
  await expect(card.getByRole("button")).toHaveCount(0);
});
