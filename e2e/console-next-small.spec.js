// The new console in Italian (its longest words) on the screens people work on: a phone upright and held sideways, with
// the text at 100 % and 125 %, and a laptop's window. No word runs past the inner margin of what holds it, and a window on
// a low screen keeps its room for what it was opened for.
import { clearSignInLimits, expect, nextKeyField, seed, settled, test } from "./helpers.js";
import { preview } from "./preview.js";

test.beforeEach(() => clearSignInLimits(preview.database));

const at = (days) => new Date(Date.UTC(2026, 10, 28, 9, 41) - days * 86_400_000).toISOString();
const source = (id, over) => ({ id: `src_small_${id}`, name: "Sito del Comune", type: "website", description: null, url: "https://www.example.org/", access: ["public"], status: "succeeded", lastError: null, syncError: null, documentCount: 138, maxPages: 500, syncIntervalHours: 24, config: null, feed: null, shorterList: null, syncNotes: [], lastIngestedAt: at(id), revision: 1, createdAt: at(90), ...over });
const ANSWERS = "Risposte dell'anagrafe";

/** Signed in, in Italian, on `path` of the new console, with a site and a source of verified answers. */
async function open(page, path, { width, height, text }) {
  await page.setViewportSize({ width, height });
  if (text !== 1) await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: Math.round(16 * text), fixed: Math.round(13 * text) } });
  await page.addInitScript(() => localStorage.setItem("m-ai-a-console-lang", "it"));
  const items = [source(0, {}), source(1, { name: ANSWERS, type: "answers", url: null, syncIntervalHours: null, documentCount: 4 })];
  await page.route(/\/v1\/admin\/sources(\?|$)/, (route) => (route.request().method() === "GET" ? route.fulfill({ json: items }) : route.fallback()));
  const answers = ["Come si rinnova la carta d'identità?\nRinnovo CIE", "Quanto costa la mensa scolastica?", "Dove si paga la TARI?", "Quando apre la biblioteca?"];
  await page.route(/\/v1\/admin\/sources\/[^/]+\/answers(\?|$)/, (route) =>
    route.fulfill({ json: answers.map((question, i) => ({ id: `ans_small_${i}`, question, answer: "Si prenota un appuntamento allo sportello, con un documento e una foto recente.", revision: 1, updatedAt: at(i), updatedBy: "Ada Example" })) }),
  );
  await page.goto(path);
  const field = await nextKeyField(page);
  await field.fill(seed(preview.state).adminKey);
  await settled(page, async () => {
    await field.press("Enter");
    await expect(field).toBeHidden();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
}

/** The words of `area` that run past the inner edge of the block they stand in, with how far. */
const past = (area) =>
  area.evaluate((area) => {
    const out = [];
    const texts = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    while (texts.nextNode()) {
      const node = texts.currentNode;
      let block = node.parentElement;
      if (!node.data.trim() || block.closest(".sr-only") || !block.checkVisibility()) continue;
      while (getComputedStyle(block).display.startsWith("inline") && getComputedStyle(block).display !== "inline-block") block = block.parentElement;
      const style = getComputedStyle(block);
      const box = block.getBoundingClientRect();
      const [left, right] = [box.left + parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth), box.right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth)];
      for (const { 0: word, index } of node.data.matchAll(/\S+/g)) {
        range.setStart(node, index);
        range.setEnd(node, index + word.length);
        for (const r of range.getClientRects()) {
          const over = Math.max(r.right - right, left - r.left);
          if (over > 0.5) out.push(`«${word}» ${Math.round(over * 10) / 10} px past its edge`);
        }
      }
    }
    return out;
  });

for (const [width, height, text, across] of [
  [390, 844, 1, 2],
  [360, 780, 1, 2],
  [390, 844, 1.25, 1],
  [360, 780, 1.25, 1],
  [844, 390, 1.25, 2],
  [950, 700, 1, 2],
  [1366, 700, 1, 4],
  [1526, 780, 1, 4],
]) {
  test(`${width} × ${height}, text at ${text * 100} %: Knowledge's figures hold their words, ${across} to a row`, async ({ page }) => {
    await open(page, "/console/knowledge", { width, height, text });
    const figures = page.getByRole("list", { name: "Riepilogo" });
    await expect(figures.getByText("ultimo aggiornamento")).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(await past(figures)).toEqual([]);
    const boxes = await figures.getByRole("listitem").evaluateAll((items) => items.map((li) => li.getBoundingClientRect().toJSON()));
    expect(boxes.filter((b) => Math.abs(b.top - boxes[0].top) < 1)).toHaveLength(across);
    // One under the other they are lines, not tall cards: all four take little more than a phone's half.
    if (across === 1) expect(boxes.at(-1).bottom - boxes[0].top).toBeLessThan(480);
  });
}

test("844 × 390, text at 125 %: the answers' search and buttons share one line, and the list is in sight under them", async ({ page }) => {
  await open(page, "/console/knowledge", { width: 844, height: 390, text: 1.25 });
  await page.getByRole("row").filter({ hasText: ANSWERS }).or(page.getByRole("listitem").filter({ hasText: ANSWERS })).filter({ visible: true }).first().getByRole("button", { name: /^Risposte: / }).click();
  const dialog = page.getByRole("dialog");
  const list = dialog.getByRole("list", { name: "Risposte verificate" });
  await expect(list).toBeVisible();
  const box = async (at) => {
    const b = await at.boundingBox();
    return { ...b, middle: b.y + b.height / 2, right: b.x + b.width };
  };
  const search = await box(dialog.getByRole("searchbox"));
  const add = await box(dialog.getByRole("button", { name: "Aggiungi una risposta" }));
  const file = await box(dialog.getByRole("button", { name: "Esporta CSV" }));
  expect(Math.abs(search.middle - add.middle)).toBeLessThan(1.5);
  expect(Math.abs(search.middle - file.middle)).toBeLessThan(1.5);
  // A search of a dozen letters or more, and nothing over anything else.
  expect(search.width).toBeGreaterThan(220);
  expect(add.x).toBeGreaterThan(search.right + 4);
  expect(file.x).toBeGreaterThan(add.right + 4);
  const foot = await box(dialog.locator("[data-slot=dialog-footer]"));
  expect((await box(list)).y).toBeLessThan(foot.y);
});
