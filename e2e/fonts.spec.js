import { answeringAssistant, expect, openCategory, openPage, seed, signIn, test } from "./helpers.js";

// The font settings of 1.0.49: chosen in the console's widget form, saved, and applied by the widget on the demo page:
// another font, the page's own font, the text size, and the visitor's own browser text size, which the chat follows.
// A widget of its own, so the seeded one stays as the other tests expect it.

let town;
test.beforeAll(async ({ request }) => {
  town = await answeringAssistant(request);
});
test.afterAll(async ({ request }) => {
  await town?.remove(request);
});

/** The controls, by their place in the API: their labels hold their hints too, which name each other. */
const FONT = '[name="theme.font"]';
const NAMES = '[name="theme.fontStack"]';
const SIZE = '[name="theme.textSize"]';
/** The demo page with a style of the site's own added to its head, before the widget starts. */
const withSiteStyle = (page, css) =>
  page.route("**/demo?*", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, body: (await res.text()).replace("</head>", `<style>${css}</style></head>`) });
  });
const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
/** The panel's font and text size, as the browser draws them. */
const drawn = (page) =>
  page.locator(".ga-panel").evaluate((el) => {
    const cs = getComputedStyle(el);
    return { family: cs.fontFamily, size: parseFloat(cs.fontSize) };
  });
const open = async (page, id) => {
  await page.goto(`/demo?widget=${id}`);
  await page.locator(".ga-launcher").click();
  await expect(page.locator(".ga-panel")).toBeVisible();
};

test("the console saves another font and a text size; the chat draws them, and the font names show only for other fonts", async ({ page, request }, info) => {
  const w = await town.widget(request, {}, { name: "Fonts e2e" });
  const theme = async () => (await (await request.get(`/v1/admin/widgets/${w.id}`, { headers: headers() })).json()).theme;
  await signIn(page);
  await openPage(page, "widgets");
  await page.locator("tr", { hasText: "Fonts e2e" }).getByRole("button", { name: "Edit" }).click();
  const form = page.locator("dialog[open]").last();
  await openCategory(page, "Appearance");
  await form.locator("summary:visible", { hasText: "Advanced settings" }).click();
  const names = form.locator(NAMES);
  await expect(names).toBeHidden();
  await form.locator(FONT).selectOption({ label: "Other fonts" });
  await expect(names).toBeVisible();
  await names.fill("Georgia, serif");
  await form.locator(SIZE).selectOption({ label: "Large" });
  await form.locator(FONT).screenshot({ path: info.outputPath("console-font.png") });
  await form.getByRole("button", { name: "Save" }).click();
  await expect.poll(theme).toMatchObject({ font: "custom", fontStack: "Georgia, serif", textSize: "large" });

  await open(page, w.id);
  const d = await drawn(page);
  expect(d.family.startsWith("Georgia, serif")).toBe(true);
  // 14.5px × 1.125, the size of the Default style with Large text.
  expect(d.size).toBeCloseTo(16.31, 1);
  await page.screenshot({ path: info.outputPath("chat-large.png") });

  // Back to the style's font and the normal size: left out of the saved theme, the chat as before.
  await page.goto("/admin/");
  await openPage(page, "widgets");
  await page.locator("tr", { hasText: "Fonts e2e" }).getByRole("button", { name: "Edit" }).click();
  const again = page.locator("dialog[open]").last();
  await openCategory(page, "Appearance");
  await again.locator("summary:visible", { hasText: "Advanced settings" }).click();
  await again.locator(FONT).selectOption({ label: "As in the style" });
  await again.locator(SIZE).selectOption({ label: "Normal" });
  await again.getByRole("button", { name: "Save" }).click();
  await expect.poll(async () => Object.keys(await theme()).filter((k) => ["font", "fontStack", "textSize"].includes(k))).toEqual([]);
});

test("the page's own font, and the visitor's browser text size, apply to the chat; it fits a 320px screen at the largest size", async ({ page, request }) => {
  const w = await town.widget(request, { font: "site", textSize: "xlarge" }, { name: "Fonts e2e site" });
  // The site's font, before the widget starts.
  await withSiteStyle(page, "body{font-family:Georgia,serif!important}");
  await open(page, w.id);
  let d = await drawn(page);
  expect(d.family.startsWith("Georgia, serif")).toBe(true);
  expect(d.size).toBeCloseTo(14.5 * 1.25, 1);

  // A visitor whose browser shows text at 20px instead of 16px: everything 1.25 times larger again.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
  await open(page, w.id);
  d = await drawn(page);
  expect(d.size).toBeCloseTo(14.5 * 1.25 * 1.25, 1);
  // A page that sets its own root text size (html{font-size:62.5%}) changes nothing of that.
  await page.unrouteAll();
  await withSiteStyle(page, "body{font-family:Georgia,serif!important}html{font-size:62.5%}");
  await open(page, w.id);
  expect((await drawn(page)).size).toBeCloseTo(14.5 * 1.25 * 1.25, 1);

  // A narrow phone at the largest size: nothing wider than the panel, the panel within the screen.
  await page.setViewportSize({ width: 320, height: 640 });
  await open(page, w.id);
  const fit = await page.locator(".ga-panel").evaluate((el) => {
    const r = el.getBoundingClientRect();
    const wide = [...el.querySelectorAll("*")].filter((c) => c.getBoundingClientRect().right > r.right + 1 && getComputedStyle(c).position !== "fixed").map((c) => c.className);
    return { left: r.left, right: r.right, wide };
  });
  expect(fit.left).toBeGreaterThanOrEqual(0);
  expect(fit.right).toBeLessThanOrEqual(320);
  expect(fit.wide).toEqual([]);
});
