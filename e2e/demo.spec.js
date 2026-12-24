import { allowConsoleError, answeringAssistant, bilingualWidget, expect, seed, test } from "./helpers.js";

// The demo page is served on the console's origin with a Content-Security-Policy of its own (1.0.46): the page and the
// widget it embeds work under it without a violation (the fixture fails on any console error, a refused script or
// style included), and no page can frame it.

test("the demo page and its widget work under the page's own policy", async ({ page }) => {
  await page.addInitScript(() => {
    window.violations = [];
    document.addEventListener("securitypolicyviolation", (e) => window.violations.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  const res = await page.goto(`/demo?widget=${seed().widgetId}`);
  const policy = res.headers()["content-security-policy"] ?? "";
  expect(policy).toContain("script-src 'self';");
  expect(policy).toContain("frame-ancestors 'none'");
  // The page's own script ran (it writes the headline), and the widget's loaded and is styled.
  await expect(page.locator("#headline")).toHaveText("A sample page with the assistant embedded");
  const launcher = page.getByRole("button", { name: "Virtual assistant" });
  await launcher.click();
  const input = page.getByRole("textbox").last();
  await input.fill("How do I add the assistant to my website?");
  await input.press("Enter");
  await expect(page.locator(".ga-msg-assistant").last()).toContainText(/script/i, { timeout: 15_000 });
  const box = await page.locator(".ga-msg-assistant").last().boundingBox();
  expect(box.width).toBeGreaterThan(100);
  expect(await launcher.evaluate((b) => getComputedStyle(b).borderRadius)).not.toBe("0px");
  // A suggested question of the page asks through the widget's API.
  await page.getByRole("button", { name: /Ask “How do I add the assistant to my website with one script tag\?”/ }).click();
  await expect(page.locator(".ga-msg-user").last()).toContainText("How do I add the assistant to my website with one script tag?");
  expect(await page.evaluate(() => window.violations)).toEqual([]);
});

test("one widget's page speaks the language its chat shows, with that language's questions (1.0.55)", async ({ page, request }) => {
  const town = await answeringAssistant(request);
  try {
    // An English widget: its own questions, not the page's.
    const en = await town.widget(request, {});
    await page.goto(`/demo?widget=${en.id}`);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("#headline")).toHaveText("A sample page with the assistant embedded");
    await expect(page.locator("#ask button")).toHaveText(["Ask “How do I renew my identity card?”", "Ask “When is the registry office open?”"]);
    // A widget in Italian by default whose assistant suggests questions in English only, in an English browser: page,
    // chat and questions in English, never an Italian page and chat beside English questions, nor no questions at all.
    const it = await town.widget(request, {}, { defaultLocale: "it" });
    await page.goto(`/demo?widget=${it.id}`);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("#headline")).toHaveText("A sample page with the assistant embedded");
    await expect(page.getByRole("button", { name: "Virtual assistant" })).toBeVisible();
    await expect(page.locator("#ask button")).toHaveText(["Ask “How do I renew my identity card?”", "Ask “When is the registry office open?”"]);
    // Italian asked for (?locale=it): page and chat in Italian, with no questions, as it has none of its own.
    await page.goto(`/demo?widget=${it.id}&locale=it`);
    await expect(page.locator("html")).toHaveAttribute("lang", "it");
    await expect(page.locator("#headline")).toHaveText("Una pagina di prova con l’assistente inserito");
    await expect(page.getByRole("button", { name: "Assistente virtuale" })).toBeVisible();
    await expect(page.locator("#ask button")).toHaveCount(0);
  } finally {
    await town.remove(request);
  }
});

test("one widget's page takes the browser's language as its chat does, also when only another language has questions (1.0.55)", async ({ browser, request }) => {
  const town = await answeringAssistant(request);
  // An Italian browser; the fixture's checks are for its own page.
  const context = await browser.newContext({ locale: "it-IT" });
  try {
    // English main texts with questions, an Italian version without: page and chat in Italian, with no questions, as
    // the chat on a site would be; never an English page because only English has questions.
    const widget = await town.widget(request, {}, { texts: { it: { subtitle: "Aiuto" } } });
    const page = await context.newPage();
    await page.goto(`/demo?widget=${widget.id}`);
    await expect(page.locator("html")).toHaveAttribute("lang", "it");
    await expect(page.locator("#headline")).toHaveText("Una pagina di prova con l’assistente inserito");
    await expect(page.getByRole("button", { name: "Assistente virtuale" })).toBeVisible();
    await expect(page.locator("#ask button")).toHaveCount(0);
  } finally {
    await context.close();
    await town.remove(request);
  }
});

test("one widget's page follows the chat's language: page and questions in the language chosen in its menu (1.0.55)", async ({ page, request }) => {
  const { widget, remove } = await bilingualWidget(request);
  try {
    // Texts in Italian (its default) and English, an English browser: page, chat and questions in English, in its colour.
    await page.goto(`/demo?widget=${widget.id}`);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("#ask button")).toHaveText(["Ask “How do I renew my identity card?”"]);
    expect(await page.evaluate(() => document.documentElement.style.getPropertyValue("--accent"))).toBe(widget.theme.accentColor);
    await page.getByRole("button", { name: "Virtual assistant" }).click();
    const panel = page.locator(".ga-panel");
    await expect(panel.locator(".ga-suggestion")).toHaveText(["How do I renew my identity card?"]);
    await panel.getByRole("button", { name: "More actions" }).click();
    await panel.getByRole("group", { name: "Language" }).getByRole("menuitemradio", { name: "Italiano" }).click();
    // Italiano in the chat: the page and its questions follow, never English questions beside an Italian chat.
    await expect(page.locator("html")).toHaveAttribute("lang", "it");
    await expect(page.locator("#headline")).toHaveText("Una pagina di prova con l’assistente inserito");
    await expect(page.locator("#ask button")).toHaveText(["Chiedi «Come si rinnova la carta d'identità?»"]);
    // On the next visit the chat starts in the language chosen, and the page with it.
    await page.reload();
    await expect(page.getByRole("button", { name: "Assistente virtuale" })).toBeVisible();
    await expect(page.locator("#ask button")).toHaveText(["Chiedi «Come si rinnova la carta d'identità?»"]);
  } finally {
    await remove();
  }
});

test("no page can frame the demo page", async ({ page, baseURL }) => {
  // The browser says why it refused the frame.
  allowConsoleError(page, /frame-ancestors/);
  const loaded = [];
  page.on("request", (r) => loaded.push(new URL(r.url()).pathname));
  const shown = page.waitForResponse((r) => new URL(r.url()).pathname === "/demo");
  await page.setContent(`<iframe title="demo" src="${baseURL}/demo?widget=${seed().widgetId}"></iframe>`);
  expect((await shown).status()).toBe(200);
  // Refused by the browser: the page's script and the widget are never loaded in the frame.
  await page.waitForTimeout(1500);
  expect(loaded.filter((p) => p === "/demo/demo.js" || p.startsWith("/widget/"))).toEqual([]);
});

test("without parameters the page shows the example sites the server has, each at a short address", async ({ page }) => {
  await page.addInitScript(() => {
    window.violations = [];
    document.addEventListener("securitypolicyviolation", (e) => window.violations.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  // This server has no gallery (e2e/start-server.mjs): the page says how to get one.
  await page.goto("/demo");
  await expect(page.locator("#headline")).toHaveText("A sample page with the assistant embedded");
  await expect(page.locator("#warn")).toBeVisible();
  await expect(page.locator("#gallery")).toBeHidden();

  // A server with three of the example sites installed (each with the seeded widget here).
  await page.route("**/demo/sites.json", async (route) => {
    const response = await route.fetch();
    const sites = await response.json();
    expect(sites.every((s) => s.widgetId === null)).toBe(true);
    await route.fulfill({ response, json: sites.map((s, i) => ({ ...s, widgetId: i < 3 ? seed().widgetId : null })) });
  });
  await page.goto("/demo");
  const tabs = page.locator("#tabs a");
  await expect(tabs).toHaveCount(3);
  await expect(page.locator("#warn")).toBeHidden();
  await expect(tabs.first()).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("button", { name: "Virtual assistant" })).toBeVisible();
  await tabs.nth(1).click();
  await expect(page).toHaveURL(/\/demo\?site=online-store$/);
  await expect(page.locator("#nav .logo")).toHaveText("Pebble & Pine");
  await expect(page.locator("#tabs a[aria-current=page]")).toContainText("Pebble & Pine");
  await expect(page.getByRole("button", { name: "Virtual assistant" })).toBeVisible();

  // An address that names its sites and widgets works as before, and keeps them when switching.
  await page.goto(`/demo?gallery=education:${seed().widgetId},customer-support:${seed().widgetId}&site=education`);
  await expect(tabs).toHaveCount(2);
  await expect(page.locator("#tabs a[aria-current=page]")).toContainText("Westlake College");
  expect(await tabs.first().getAttribute("href")).toContain("gallery=education");
  // A single widget shows the generic page, gallery installed or not.
  await page.goto(`/demo?widget=${seed().widgetId}`);
  await expect(page.locator("#headline")).toHaveText("A sample page with the assistant embedded");
  await expect(page.locator("#gallery")).toBeHidden();
  expect(await page.evaluate(() => window.violations)).toEqual([]);
});

test("Italian sites appear only once and keep their own widget", async ({ page }) => {
  await page.route("**/demo/sites.json", async (route) => {
    const response = await route.fetch();
    const sites = await response.json();
    await route.fulfill({ response, json: sites.map((s) => ({ ...s, widgetId: s.lang === "it" ? seed().widgetId : "wgt_other" })) });
  });
  await page.goto("/demo?lang=it");
  await expect(page.locator("#tabs a")).toHaveCount(7);
  await expect(page.locator("html")).toHaveAttribute("lang", "it");
  await expect(page.locator("#ask button").first()).toContainText("Chiedi");
  await expect(page.locator("script[data-widget-id]")).toHaveAttribute("data-widget-id", seed().widgetId);
  await page.locator("#tabs a").nth(1).click();
  await expect(page.locator("#tabs a").nth(1)).toHaveAttribute("aria-current", "page");
});

test("a partial installation keeps the requested industry when falling back to English", async ({ page }) => {
  await page.route("**/demo/sites.json", async (route) => {
    const response = await route.fetch();
    const sites = await response.json();
    await route.fulfill({ response, json: sites.map((s) => ({
      ...s, widgetId: s.lang === "en" || s.template === "customer-support" ? seed().widgetId : null,
    })) });
  });
  await page.goto("/demo?lang=it&site=education");
  await expect(page.locator("#nav .logo")).toHaveText("Westlake College");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  // Its tabs stay in that language: none leads to the Italian sites.
  await expect(page.locator("#tabs a")).toHaveCount(7);
  for (const href of await page.locator("#tabs a").evaluateAll((as) => as.map((a) => a.getAttribute("href")))) expect(href).toContain("lang=en");
});

test.describe("in an Italian browser", () => {
  test.use({ locale: "it-IT" });

  test("plain /demo opens the Italian sites, and ?lang=en the English ones, never a mix", async ({ page }) => {
    await page.route("**/demo/sites.json", async (route) => {
      const response = await route.fetch();
      const sites = await response.json();
      await route.fulfill({ response, json: sites.map((s) => ({ ...s, widgetId: seed().widgetId })) });
    });
    await page.goto("/demo");
    await expect(page.locator("html")).toHaveAttribute("lang", "it");
    await expect(page.locator("#nav .logo")).toHaveText("Nembo Cloud");
    await expect(page.locator("#tabs strong")).toHaveText("Lo stesso assistente, siti di ogni tipo:");
    await expect(page.locator("#tabs a")).toHaveCount(7);
    await expect(page.locator("#tabs a").nth(5)).toContainText("Comune di Valfiorita");
    await expect(page.locator("#ask button").first()).toHaveText("Chiedi «Quanto costa il piano Team?»");
    await expect(page.locator("#footer")).toContainText("sito fittizio");
    // (The seeded widget here speaks English whatever the page; the gallery's Italian widgets speak Italian: gallery.test.ts.)
    await expect(page.locator("script[data-widget-id]")).toHaveAttribute("data-widget-id", seed().widgetId);
    await page.locator("#tabs a").nth(1).click();
    await expect(page).toHaveURL(/\/demo\?site=online-store$/);
    await expect(page.locator("#nav .logo")).toHaveText("Ulivo & Lino");

    await page.goto("/demo?lang=en");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("#nav .logo")).toHaveText("Acme Cloud");
    await expect(page.locator("#tabs strong")).toHaveText("One widget, many kinds of site:");
    await expect(page.locator("#ask button").first()).toContainText("Ask “");
    await expect(page.getByRole("button", { name: "Virtual assistant" })).toBeVisible();
    expect(await page.locator("#tabs a").nth(1).getAttribute("href")).toBe("?lang=en&site=online-store");
  });

  test("a server with the English sites only shows them, in English, until the Italian ones are added", async ({ page }) => {
    await page.route("**/demo/sites.json", async (route) => {
      const response = await route.fetch();
      const sites = await response.json();
      await route.fulfill({ response, json: sites.map((s) => ({ ...s, widgetId: s.lang === "en" ? seed().widgetId : null })) });
    });
    await page.goto("/demo");
    await expect(page.locator("#nav .logo")).toHaveText("Acme Cloud");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("button", { name: "Virtual assistant" })).toBeVisible();
  });
});
