// The Conversations toolbar of the new console measured in a browser (the review of 1.0.55): on an iPad upright and
// sideways, upright with the text at 125 % and on a phone sideways, the search fills the first row and the filters
// share the second, at most two rows, each across the toolbar (none half empty or ragged), in Italian and in English,
// with a filter on or none; «Azzera filtri» in line under them.
// On a phone with the text at 125 %, the search and an icon button beside it, named «Filtri (n)», with the count on a
// counter and filled while open; the folded filters each with their name above them; nothing wider than the screen.
// The rules without a browser: apps/console/test/console-filters.test.tsx.
import { devices } from "@playwright/test";
import { clearSignInLimits, expect, seed, settled, test } from "./helpers.js";
import { preview } from "./preview.js";

const OPENER = /^(Open the menu|Apri il menu)$/;
const PAGES = /^(Pages|Pagine)$/;
// A device's sizes and touch without its browser type (each project's own Chromium runs it).
const device = ({ defaultBrowserType: _browser, ...use }) => use;

test.beforeEach(() => clearSignInLimits(preview.database));

/** Once per run: at least two sites and two assistants, so the site and assistant filters are shown. */
let ready;
function setUp(request, origin) {
  ready ??= (async () => {
    const admin = { authorization: `Bearer ${seed(preview.state).adminKey}` };
    const list = async (path) => (await request.get(path, { headers: admin })).json();
    const post = async (path, data) => {
      const res = await request.post(path, { headers: { origin, ...admin }, data });
      expect(res.ok(), `${path}: ${res.status()} ${await res.text()}`).toBe(true);
      return res.json();
    };
    if ((await list("/v1/admin/widgets")).length > 1 && (await list("/v1/admin/assistants")).length > 1) return;
    const other = await post("/v1/admin/assistants", { name: "Registry office", greeting: "Good morning.", suggestions: [], mainLanguage: "en" });
    await post("/v1/admin/widgets", { name: "Registry office site", assistantId: other.id, allowedOrigins: [origin], defaultLocale: "en" });
  })();
  return ready;
}

async function openConversations(page, lang) {
  await page.addInitScript((l) => localStorage.setItem("m-ai-a-console-lang", l), lang);
  await page.goto("/console/overview");
  const field = page.locator("#signin-key");
  const keyWay = page.getByRole("button", { name: /^(Sign in with the admin key|Accedi con la chiave di amministrazione)$/ });
  await expect(field.or(keyWay).first()).toBeVisible();
  if (!(await field.isVisible())) await keyWay.click();
  await field.fill(seed(preview.state).adminKey);
  await field.press("Enter");
  await expect(field).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  if (await page.getByRole("button", { name: OPENER }).isVisible()) await page.getByRole("button", { name: OPENER }).click();
  await settled(page, async () => {
    await page.getByRole("navigation", { name: PAGES }).locator('a[href="/console/conversations"]').click();
    await expect(page).toHaveURL(/\/console\/conversations(\?.*)?$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
}

/** The toolbar's controls in rows (by their top), each row with how much of the toolbar's width its controls fill. */
const rows = (page) =>
  page.locator('#main [class*="@container/filters"]').first().evaluate((bar) => {
    const width = bar.getBoundingClientRect().width;
    const controls = [...bar.querySelectorAll("input, select, button")]
      .filter((c) => c.getClientRects().length && !c.closest('[class*="basis-full"]'))
      .map((c) => (c.closest('[data-slot="input-group"], [data-slot="native-select-wrapper"]') ?? c).getBoundingClientRect());
    const lines = [];
    for (const box of controls.sort((a, b) => a.top - b.top || a.left - b.left)) {
      const line = lines.find((l) => Math.abs(l.top - box.top) <= 4);
      if (line) line.boxes.push(box);
      else lines.push({ top: box.top, boxes: [box] });
    }
    return lines.map((l) => ({ controls: l.boxes.length, filled: l.boxes.reduce((sum, b) => sum + b.width, 0) / width }));
  });

/**
 * Whether «Clear filters» reads in line: its first letter where the fields start (its line's first item), or right after
 * the status sentence's last line, on that line.
 */
const clearInLine = (locator, column) =>
  locator.evaluate((button, column) => {
    const range = document.createRange();
    range.selectNodeContents(button);
    const text = range.getClientRects()[0];
    if (Math.abs(text.left - column) <= 2) return true;
    const status = button.parentElement.querySelector('[role="status"]');
    if (!status?.getClientRects().length) return false;
    range.selectNodeContents(status);
    const last = [...range.getClientRects()].at(-1);
    return Math.abs(last.top + last.height / 2 - (text.top + text.height / 2)) <= 6 && text.left > last.right;
  }, column);

for (const [name, use, large] of [
  ["an iPad upright (768 px)", device(devices["iPad Mini"])],
  ["an iPad sideways (1024 px)", device(devices["iPad Mini landscape"])],
  // The text at 125 %: the middle width's narrow end, still two rows.
  ["an iPad upright, the text at 125 %", device(devices["iPad Mini"]), true],
  // The middle width's wide end (a 799 px toolbar): filters each up to 14rem left a sixth of their row empty.
  ["a phone sideways (863 px)", device(devices["Pixel 7 landscape"])],
]) {
  test.describe(`Conversations on ${name}`, () => {
    test.use(use);

    for (const lang of ["it", "en"]) {
      test(`in ${lang}: at most two rows, each across the toolbar`, async ({ page, request, baseURL }) => {
        await setUp(request, baseURL);
        if (large) await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
        await openConversations(page, lang);
        const site = lang === "it" ? "Sito" : "Site";
        const period = page.getByRole("combobox", { name: lang === "it" ? "Ultima attività" : "Last activity" });
        await expect(page.getByRole("combobox", { name: site })).toBeVisible();
        for (const on of [false, true]) {
          if (on) await period.selectOption({ index: 2 });
          const found = await rows(page);
          expect(found.length, JSON.stringify(found)).toBeLessThanOrEqual(2);
          // No row half empty, nor ragged: each row's controls run across the toolbar, the gaps between them aside.
          for (const row of found) expect(row.filled, JSON.stringify(found)).toBeGreaterThanOrEqual(0.95);
        }
        // «Azzera filtri» under the filters, in line: where the fields start, or after what is shown.
        const clear = page.getByRole("button", { name: lang === "it" ? "Azzera filtri" : "Clear filters" });
        const search = await page.getByRole("searchbox").boundingBox();
        expect(await clearInLine(clear, search.x)).toBe(true);
        expect((await clear.boundingBox()).y).toBeGreaterThan((await period.boundingBox()).y);
      });
    }
  });
}

test.describe("Conversations on a phone, the text at 125 %", () => {
  test.use({ ...device(devices["Pixel 7"]), viewport: { width: 390, height: 844 }, screen: { width: 390, height: 844 } });

  test("the search, an icon button «Filtri» beside it with the count, the folded filters with their names", async ({ page, request, baseURL }) => {
    await setUp(request, baseURL);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
    await openConversations(page, "it");
    const search = page.getByRole("searchbox");
    const filters = page.getByRole("button", { name: "Filtri", exact: true });
    await expect(filters).toHaveAttribute("aria-expanded", "false");
    // Beside the search, on its line, with no word of its own.
    const [box, button] = await Promise.all([search.boundingBox(), filters.boundingBox()]);
    expect(Math.abs(box.y + box.height / 2 - (button.y + button.height / 2))).toBeLessThanOrEqual(2);
    expect(button.x).toBeGreaterThan(box.x + box.width);
    await expect(filters).toHaveText("");
    // The search's placeholder whole: its width as drawn (a span in the input's font; a canvas may measure with a
    // fallback font) within the input's content box (an input's clientWidth already leaves out its padding in Chromium).
    const placeholder = await search.evaluate((input) => {
      const style = getComputedStyle(input);
      const probe = document.createElement("span");
      probe.textContent = input.placeholder;
      Object.assign(probe.style, { font: style.font, letterSpacing: style.letterSpacing, position: "absolute", whiteSpace: "pre", visibility: "hidden" });
      document.body.append(probe);
      const drawn = probe.getBoundingClientRect().width;
      probe.remove();
      const edges = ["borderLeftWidth", "borderRightWidth", "paddingLeft", "paddingRight"].reduce((sum, k) => sum + parseFloat(style[k]), 0);
      return { drawn, room: input.getBoundingClientRect().width - edges };
    });
    expect(placeholder.drawn, JSON.stringify(placeholder)).toBeLessThanOrEqual(placeholder.room);

    // Open: filled, each filter with its name above it, across the page.
    const closedFill = await filters.evaluate((b) => getComputedStyle(b).backgroundImage + getComputedStyle(b).backgroundColor);
    await filters.click();
    await expect(filters).toHaveAttribute("aria-expanded", "true");
    expect(await filters.evaluate((b) => getComputedStyle(b).backgroundImage + getComputedStyle(b).backgroundColor)).not.toBe(closedFill);
    const content = await page.locator("main#main > div").evaluate((c) => c.getBoundingClientRect().width - parseFloat(getComputedStyle(c).paddingLeft) - parseFloat(getComputedStyle(c).paddingRight));
    for (const name of ["Sito", "Assistente", "Ultima attività"]) {
      const select = page.getByRole("combobox", { name });
      const label = page.locator("#main label").filter({ hasText: new RegExp(`^${name}$`) });
      await expect(label).toBeVisible();
      const [l, s] = await Promise.all([label.boundingBox(), select.boundingBox()]);
      expect(l.y + l.height).toBeLessThanOrEqual(s.y);
      expect(Math.abs(l.x - s.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(s.width - content)).toBeLessThanOrEqual(1);
    }

    // A filter on: the name and the counter say it; «Azzera filtri» stays in sight with the panel closed, in line.
    await page.getByRole("combobox", { name: "Ultima attività" }).selectOption({ index: 1 });
    const on = page.getByRole("button", { name: "Filtri (1)" });
    const tally = on.locator('[data-slot="badge"]');
    await expect(tally).toHaveText("1");
    // A count that informs, not the red of people waiting; inside the button's box, not over the screen's edge.
    await expect(tally).toHaveAttribute("data-variant", "tally");
    const [b, c] = await Promise.all([on.boundingBox(), tally.boundingBox()]);
    expect(c.x).toBeGreaterThanOrEqual(b.x);
    expect(c.y).toBeGreaterThanOrEqual(b.y);
    expect(c.x + c.width).toBeLessThanOrEqual(b.x + b.width);
    expect(c.y + c.height).toBeLessThanOrEqual(b.y + b.height);
    await on.click();
    await expect(on).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("combobox", { name: "Ultima attività" })).toBeHidden();
    const clear = page.getByRole("button", { name: "Azzera filtri" });
    await expect(clear).toBeVisible();
    expect(await clearInLine(clear, box.x)).toBe(true);
    // No page wider than the screen (the counter at the button's corner included).
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });
});
