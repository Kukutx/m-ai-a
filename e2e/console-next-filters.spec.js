// The Conversations toolbar of the new console measured in a browser (the review of 1.0.55): on an iPad upright and
// sideways, upright with the text at 125 % and on a phone sideways, the search fills the first row and the filters
// share the second, at most two rows, each across the toolbar (none half empty or ragged), in Italian and in English,
// with a filter on or none; «Azzera filtri» in line under them.
// On a computer one row: the search up to 48rem, the three filters at one width, however long a site's name.
// With one site and one assistant, the period alone beside the search, as wide as it needs.
// On a phone with the text at 125 %, the search and an icon button beside it (its count too), named «Filtri (n)», on
// the accent tone while open; the folded filters each with their name above them, a step from the search; folded,
// the filters on as chips that take them off; «Azzera filtri» a finger's target on a touch screen at the same look;
// nothing wider than the screen.
// The rules without a browser: apps/console/test/console-filters.test.tsx.
import { devices } from "@playwright/test";
import { clearSignInLimits, expect, nextKeyField, seed, settled, test } from "./helpers.js";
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
  const field = await nextKeyField(page);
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

/**
 * A finger's target on a touch screen: whether the page reads a coarse pointer, and whether a finger half of
 * --target-touch above or below the middle of `locator`, less a pixel, still reaches it.
 */
const finger = (locator) =>
  locator.evaluate((el) => {
    const probe = Object.assign(document.createElement("i"), { style: "position:absolute;height:var(--target-touch)" });
    document.body.append(probe);
    const size = probe.getBoundingClientRect().height;
    probe.remove();
    const r = el.getBoundingClientRect();
    const at = (dy) => document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2 + dy)?.closest("button") === el;
    return { coarse: matchMedia("(pointer: coarse)").matches, up: at(1 - size / 2), down: at(size / 2 - 1) };
  });

/** The toolbar's controls whose own edge (2 px inside it) a neighbour takes: none, with the larger targets. */
const edgesTaken = (page) =>
  page.locator('#main [class*="@container/filters"]').first().evaluate((bar) => {
    const CONTROLS = "input, select, button";
    const taken = [];
    for (const el of bar.querySelectorAll(CONTROLS)) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      for (const y of [r.top + 2, r.bottom - 2]) {
        const o = document.elementFromPoint(r.left + r.width / 2, y)?.closest(CONTROLS);
        if (o && o !== el && !o.contains(el) && !el.contains(o)) taken.push(`${o.textContent.trim() || o.getAttribute("aria-label")} over ${el.getAttribute("aria-label") ?? el.textContent.trim()}`);
      }
    }
    return taken;
  });

/**
 * Whether the search's placeholder is whole, as drawn: its last ink (on a screenshot of the field) where its text,
 * set in a span in the field's font, ends. Measured on pixels: what a field reserves inside its padding (a search
 * field's hidden clear button) cannot be read from a script.
 */
const placeholderWhole = async (search) => {
  const png = (await search.screenshot()).toString("base64");
  const found = await search.evaluate(async (input, png) => {
    const style = getComputedStyle(input);
    const px = (k) => parseFloat(style[k]);
    const probe = document.createElement("span");
    probe.textContent = input.placeholder;
    Object.assign(probe.style, { font: style.font, letterSpacing: style.letterSpacing, position: "absolute", whiteSpace: "pre", visibility: "hidden" });
    document.body.append(probe);
    const drawn = probe.getBoundingClientRect().width;
    probe.remove();
    const img = new Image();
    img.src = `data:image/png;base64,${png}`;
    await img.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height });
    const g = canvas.getContext("2d");
    g.drawImage(img, 0, 0);
    const { data } = g.getImageData(0, 0, img.width, img.height);
    const scale = img.width / input.getBoundingClientRect().width;
    const at = (x, y) => data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 3);
    // The field's own colour: inside its end border, at its middle.
    const ground = at(Math.round(img.width - (px("borderRightWidth") + 2) * scale), Math.round(img.height / 2));
    const start = px("borderLeftWidth") + px("paddingLeft");
    let last = 0;
    for (let x = Math.round(start * scale); x < Math.round(img.width - (px("borderRightWidth") + 1) * scale); x++) {
      for (let y = Math.round(img.height * 0.25); y < Math.round(img.height * 0.75); y++) {
        const c = at(x, y);
        if (Math.abs(c[0] - ground[0]) + Math.abs(c[1] - ground[1]) + Math.abs(c[2] - ground[2]) > 60) {
          last = x;
          break;
        }
      }
    }
    return { drawn, inked: last / scale - start };
  }, png);
  // The last glyph's ink ends within its side bearing of the text's end.
  return { ...found, whole: found.inked >= found.drawn - 3 };
};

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
        // A touch screen's finger reaches it over --target-touch at the same look, and takes no field's edge above it.
        expect(await finger(clear)).toEqual({ coarse: true, up: true, down: true });
        expect(await edgesTaken(page)).toEqual([]);
      });
    }
  });
}

for (const width of [1366, 1920, 2576])
  test(`Conversations at ${width} px: one row, the search no wider than 48rem, the filters at one width`, async ({ page, request, baseURL }) => {
    await page.setViewportSize({ width, height: 900 });
    await setUp(request, baseURL);
    await openConversations(page, "it");
    await expect(page.getByRole("combobox", { name: "Sito" })).toBeVisible();
    const found = await rows(page);
    expect(found.length, JSON.stringify(found)).toBe(1);
    const rem = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
    expect((await page.getByRole("searchbox").boundingBox()).width).toBeLessThanOrEqual(48 * rem + 1);
    const widths = await Promise.all(["Sito", "Assistente", "Ultima attività"].map(async (name) => (await page.getByRole("combobox", { name }).boundingBox()).width));
    expect(Math.max(...widths) - Math.min(...widths), JSON.stringify(widths)).toBeLessThanOrEqual(1);
  });

// One site and one assistant (a single office's usual case): the period is the only filter. It keeps its own width
// beside the search, in one row (GitHub's and Linear's single filter), never a whole row of its own.
for (const [name, use] of [
  ["an iPad upright (768 px)", device(devices["iPad Mini"])],
  ["an iPad sideways (1024 px)", device(devices["iPad Mini landscape"])],
  ["a phone sideways (863 px)", device(devices["Pixel 7 landscape"])],
]) {
  test.describe(`Conversations with one site and one assistant, on ${name}`, () => {
    test.use(use);

    test("the period beside the search, as wide as it needs", async ({ page, request, baseURL }) => {
      await setUp(request, baseURL);
      // The run's database holds more: the console is shown the first of each.
      for (const path of ["**/v1/admin/widgets", "**/v1/admin/assistants"]) {
        await page.route(path, async (route) => {
          if (route.request().method() !== "GET") return route.fallback();
          const res = await route.fetch();
          await route.fulfill({ response: res, json: (await res.json()).slice(0, 1) });
        });
      }
      await openConversations(page, "it");
      const period = page.getByRole("combobox", { name: "Ultima attività" });
      await expect(period).toBeVisible();
      await expect(page.getByRole("combobox", { name: "Sito" })).toHaveCount(0);
      for (const on of [false, true]) {
        if (on) await period.selectOption({ index: 2 });
        const found = await rows(page);
        expect(found.length, JSON.stringify(found)).toBe(1);
        expect(found[0].filled, JSON.stringify(found)).toBeGreaterThanOrEqual(0.95);
        const rem = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
        expect((await period.boundingBox()).width).toBeLessThanOrEqual(14 * rem + 1);
      }
    });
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
    // The search's placeholder whole.
    expect(await placeholderWhole(search)).toMatchObject({ whole: true });

    // Open: on the accent tone, flat (no fill gradient, no shadow: quieter than the main action), each filter with its
    // name above it, across the page.
    const closedFill = await filters.evaluate((b) => getComputedStyle(b).backgroundColor);
    await filters.click();
    await expect(filters).toHaveAttribute("aria-expanded", "true");
    // Its colours as they are once they have changed: they change over a moment.
    const open = await filters.evaluate(async (b) => {
      await Promise.all(b.getAnimations().map((x) => x.finished.catch(() => {})));
      return { fill: getComputedStyle(b).backgroundColor, image: getComputedStyle(b).backgroundImage, shadow: getComputedStyle(b).boxShadow };
    });
    expect(open.fill).not.toBe(closedFill);
    expect(open.image).toBe("none");
    expect(open.shadow).toBe("none");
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
    // The first name a step from the search (16 px or more), no nearer than the fields are to each other: it reads
    // with its own field, not as the search's.
    const [field, siteName, siteField, nextName] = await Promise.all([
      search.boundingBox(),
      page.locator("#main label").filter({ hasText: /^Sito$/ }).boundingBox(),
      page.getByRole("combobox", { name: "Sito" }).boundingBox(),
      page.locator("#main label").filter({ hasText: /^Assistente$/ }).boundingBox(),
    ]);
    const above = siteName.y - (field.y + field.height);
    expect(above).toBeGreaterThanOrEqual(16);
    expect(above).toBeGreaterThanOrEqual(nextName.y - (siteField.y + siteField.height));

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
    // With its count it stays beside the search, on its line, and the placeholder stays whole.
    const [field2, counted] = await Promise.all([search.boundingBox(), on.boundingBox()]);
    expect(Math.abs(field2.y + field2.height / 2 - (counted.y + counted.height / 2))).toBeLessThanOrEqual(2);
    expect(counted.x).toBeGreaterThan(field2.x + field2.width);
    expect(await placeholderWhole(search)).toMatchObject({ whole: true });
    await on.click();
    await expect(on).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("combobox", { name: "Ultima attività" })).toBeHidden();
    // Folded, the filter on is a chip under the search, which takes it off.
    const chip = page.getByRole("list", { name: "Filtri attivi" }).getByRole("button", { name: "Rimuovi il filtro «Oggi»" });
    await expect(chip).toBeVisible();
    expect((await chip.boundingBox()).y).toBeGreaterThan(field2.y + field2.height);
    const clear = page.getByRole("button", { name: "Azzera filtri" });
    await expect(clear).toBeVisible();
    expect(await clearInLine(clear, box.x)).toBe(true);
    expect((await clear.boundingBox()).y).toBeGreaterThan((await chip.boundingBox()).y);
    // A finger reaches «Azzera filtri» over --target-touch at the same look, and takes no neighbour's edge.
    expect(await finger(clear)).toEqual({ coarse: true, up: true, down: true });
    expect(await edgesTaken(page)).toEqual([]);
    // No page wider than the screen.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await chip.click();
    await expect(page.getByRole("button", { name: "Filtri", exact: true })).toBeFocused();
    await expect(page.getByRole("list", { name: "Filtri attivi" })).toHaveCount(0);
    await expect(clear).toHaveCount(0);
  });
});
