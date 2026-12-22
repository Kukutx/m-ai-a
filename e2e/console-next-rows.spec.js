// The actions of a row in Conversations and Insights (the new console, preview at /console/, e2e/preview.js;
// shell/IconTip.tsx): one drawn as an icon says its name on hover and on keyboard focus and has it for a screen reader,
// is as tall as the button beside it, and has 44 px of its own for a finger, none of them a neighbour's. The main action
// keeps its word at every size, and Delete is a word at the end of its menu.
import { devices } from "@playwright/test";
import { clearSignInLimits, expect, seed, settled, test } from "./helpers.js";
import { preview } from "./preview.js";

const OPENER = /^(Open the menu|Apri il menu)$/;
const PAGES = /^(Pages|Pagine)$/;
const device = ({ defaultBrowserType: _browser, ...use }) => use;
const QUESTION = "Orari della biblioteca?";
const now = new Date().toISOString();

test.beforeEach(() => clearSignInLimits(preview.database));

/** One conversation and three gaps, whatever the database holds; the admin key's sign-in; then the page by its menu entry. */
async function open(page, request, baseURL, id) {
  const headers = { origin: baseURL };
  const { token } = await (await request.post("/v1/sessions", { headers, data: { widgetId: seed(preview.state).widgetId, anonymousId: `e2e-rows-${Date.now()}` } })).json();
  expect((await request.post("/v1/conversations", { headers: { ...headers, authorization: `Bearer ${token}` }, data: {} })).ok()).toBe(true);
  await page.route(/\/v1\/admin\/conversations\?/, async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    await route.fulfill({ response: res, json: { ...body, items: body.items.slice(0, 1).map((c) => ({ ...c, title: QUESTION })), nextCursor: null } });
  });
  await page.route("**/v1/admin/insights?*", async (route) => {
    const res = await route.fetch();
    const gap = (question, i) => ({ question, count: 3 - i, lastAskedAt: now });
    await route.fulfill({ response: res, json: { ...(await res.json()), quotesWithheld: undefined, knowledgeGaps: [QUESTION, "Come pago la mensa?", "Dove si buttano gli ingombranti?"].map(gap) } });
  });
  await page.addInitScript(() => localStorage.setItem("m-ai-a-console-lang", "it"));
  await page.goto("/console/overview");
  const field = page.locator("#signin-key");
  const keyWay = page.getByRole("button", { name: "Accedi con la chiave di amministrazione" });
  await expect(field.or(keyWay).first()).toBeVisible();
  if (!(await field.isVisible())) await keyWay.click();
  await field.fill(seed(preview.state).adminKey);
  await field.press("Enter");
  await expect(field).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  if (await page.getByRole("button", { name: OPENER }).isVisible()) await page.getByRole("button", { name: OPENER }).click();
  await settled(page, async () => {
    await page.getByRole("navigation", { name: PAGES }).locator(`a[href="/console/${id}"]`).click();
    await expect(page.getByRole("heading", { level: 1, name: { conversations: "Conversazioni", insights: "Analisi" }[id] })).toBeVisible();
  });
}

const shown = (page) => page.locator('[data-slot="tooltip-content"]');

/** The name shows under the mouse, goes with it, and shows again as the keyboard reaches the button. */
async function expectNamed(page, button, words) {
  await expect(button).toBeVisible();
  await expect(shown(page)).toHaveCount(0);
  await button.hover();
  await expect(shown(page)).toContainText(words);
  // In steps, as a hand moves it: the tooltip waits for a move outside the way from the button to it.
  await page.mouse.move(2, 2, { steps: 8 });
  await expect(shown(page)).toHaveCount(0);
  await button.focus();
  await page.keyboard.press("Tab");
  await expect(shown(page).filter({ hasText: words })).toHaveCount(0);
  await page.keyboard.press("Shift+Tab");
  await expect(button).toBeFocused();
  await expect(shown(page)).toContainText(words);
}

test("Conversations at 1366 px: the ⋯ says its name on hover and focus; Delete is the menu's last word", async ({ page, request, baseURL }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await open(page, request, baseURL, "conversations");
  const more = page.getByRole("table", { name: "Conversazioni" }).getByRole("button", { name: `Altre azioni per ${QUESTION}`, exact: true });
  await expectNamed(page, more, `Altre azioni per ${QUESTION}`);
  await page.keyboard.press("Enter");
  const items = page.getByRole("menu").getByRole("menuitem");
  await expect(items).toHaveText(["Apri", "Elimina"]);
  // The name does not stay over the open menu.
  await expect(shown(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();
});

test("Insights: words from 40rem up; in a window as narrow as a phone the second action is an icon with its name", async ({ page, request, baseURL }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await open(page, request, baseURL, "insights");
  const write = page.getByRole("button", { name: `Scrivi la risposta: ${QUESTION}`, exact: true });
  const suite = page.getByRole("button", { name: `Aggiungi a una serie di test: ${QUESTION}`, exact: true });
  await expect(write).toHaveText("Scrivi la risposta");
  await expect(suite).toHaveText("Aggiungi a una serie di test");
  await page.setViewportSize({ width: 600, height: 860 });
  await expect(write).toHaveText("Scrivi la risposta");
  await expect(suite).toHaveText("");
  await expectNamed(page, suite, "Aggiungi a una serie di test");
  const [a, b] = await Promise.all([write.boundingBox(), suite.boundingBox()]);
  expect(Math.abs(a.y - b.y)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(a.height - b.height)).toBeLessThanOrEqual(0.5);
});

for (const text of [1, 1.25]) {
  test.describe(`a phone, the text at ${text * 100} %`, () => {
    test.use({ ...device(devices["Pixel 7"]), viewport: { width: 390, height: 844 }, screen: { width: 390, height: 844 } });

    for (const [id, name] of [
      ["conversations", `Altre azioni per ${QUESTION}`],
      ["insights", `Aggiungi a una serie di test: ${QUESTION}`],
    ])
      test(`${id}: the icon has 44 px of its own for a finger, and the button beside it keeps its edge`, async ({ page, request, baseURL }) => {
        if (text !== 1) await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 16 * text, fixed: Math.round(13 * text) } });
        await open(page, request, baseURL, id);
        // A conversation's row holds its menu: a tap on the row opens it.
        if (id === "conversations") await page.getByRole("list", { name: "Conversazioni" }).locator("button[aria-labelledby][aria-expanded]").click();
        const icon = page.getByRole("button", { name, exact: true });
        await icon.scrollIntoViewIfNeeded();
        await expect(icon).toHaveText("");
        const own = await icon.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
          const reach = (dx, dy) => {
            let n = 0;
            while (el.contains(document.elementFromPoint(x + dx * (n + 1), y + dy * (n + 1)))) n++;
            return n;
          };
          return { across: reach(-1, 0) + reach(1, 0) + 1, down: reach(0, -1) + reach(0, 1) + 1 };
        });
        expect(own.across, JSON.stringify(own)).toBeGreaterThanOrEqual(43);
        expect(own.down, JSON.stringify(own)).toBeGreaterThanOrEqual(43);
        const beside = await icon.evaluate((el) =>
          [...(el.parentElement?.querySelectorAll("button") ?? [])]
            .filter((b) => b !== el)
            .map((b) => {
              const r = b.getBoundingClientRect();
              const [mx, my] = [r.left + r.width / 2, r.top + r.height / 2];
              // Half a pixel outside: a button answers one pixel outside its line (touch-target, from inside the line).
              const sides = { left: [r.left - 0.5, my], right: [r.right + 0.5, my], top: [mx, r.top - 0.5], bottom: [mx, r.bottom + 0.5] };
              return Object.entries(sides)
                .filter(([, [x, y]]) => !b.contains(document.elementFromPoint(x, y)))
                .map(([side, [x, y]]) => `${b.textContent}, ${side} (${x.toFixed(2)}, ${y.toFixed(2)}): ${document.elementFromPoint(x, y)?.outerHTML.slice(0, 120)}`);
            }),
        );
        expect(beside.flat()).toEqual([]);
      });
  });
}
