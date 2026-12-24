// The new console in Italian (its longest words) on the screens people work on: a phone upright and held sideways, with
// the text at 100 % and 125 %, and a laptop's window. No word runs past the inner margin of what holds it, and a window on
// a low screen keeps its room for what it was opened for.
import { allowConsoleError, clearSignInLimits, expect, nextKeyField, seed, settled, test } from "./helpers.js";
import { preview } from "./preview.js";

test.beforeEach(() => clearSignInLimits(preview.database));

const at = (days) => new Date(Date.UTC(2026, 10, 28, 9, 41) - days * 86_400_000).toISOString();
const source = (id, over) => ({ id: `src_small_${id}`, name: "Sito del Comune", type: "website", description: null, url: "https://www.example.org/", access: ["public"], status: "succeeded", lastError: null, syncError: null, documentCount: 138, maxPages: 500, syncIntervalHours: 24, config: null, feed: null, shorterList: null, syncNotes: [], lastIngestedAt: at(id), revision: 1, createdAt: at(90), ...over });
const ANSWERS = "Risposte dell'anagrafe";
// Longer than any line, with nothing in them where a line may end.
const ADDRESS = "https://forms.example.org/registry/forms-and-documents/index.html";
const FILE = "Deliberazione_della_Giunta_comunale_numero_214_del_18_novembre_2026_approvazione_tariffe.pdf";

/** Signed in, in Italian, on `path` of the new console, with a site whose list became shorter, a source of verified answers and `more` ones. */
async function open(page, path, { width, height, text, more = [] }) {
  await page.setViewportSize({ width, height });
  if (text !== 1) await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: Math.round(16 * text), fixed: Math.round(13 * text) } });
  await page.addInitScript(() => localStorage.setItem("m-ai-a-console-lang", "it"));
  const shorterList = { id: "list_small", items: 12, lastComplete: 61, held: true, toRemove: 3, titles: ["Orari", FILE], listedBy: "sitemap" };
  const items = [source(0, { type: "sitemap", url: "https://www.example.org/sitemap.xml", shorterList }), source(1, { name: ANSWERS, type: "answers", url: null, syncIntervalHours: null, documentCount: 4 }), ...more];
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

/** A row's details, where the screen has no room for them beside its name. */
async function unfold(page, name) {
  const row = page.getByRole("row").or(page.getByRole("listitem")).filter({ hasText: name }).filter({ visible: true }).first();
  await expect(row).toBeVisible();
  const folded = row.locator("button[aria-labelledby][aria-expanded=false]");
  if (await folded.count()) await folded.click();
}

/** The window of the verified answers, from the row's own button or, where the row has no room for it, from its menu. */
async function openAnswers(page) {
  await unfold(page, ANSWERS);
  const row = page.getByRole("row").or(page.getByRole("listitem")).filter({ hasText: ANSWERS }).filter({ visible: true }).first();
  const button = row.getByRole("button", { name: /^Risposte: / });
  if (await button.isVisible()) await button.click();
  else {
    await row.getByRole("button", { name: /^Altre azioni/ }).click();
    await page.getByRole("menuitem", { name: "Risposte" }).click();
  }
  await expect(page.getByRole("dialog").getByRole("list", { name: "Risposte verificate" })).toBeVisible();
}

/** The Overview of a period with many conversations, a source without a name of its own that failed and many questions without an answer. */
const busyOverview = (page) =>
  page.route(/\/v1\/admin\/overview\?/, async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    const current = { ...body.current, conversations: 12_480, handoffs: 7_120 };
    const daily = body.daily.map((d, i) => ({ ...d, conversations: 380 + ((i * 97) % 160), handoffs: 90 + (i % 9) }));
    const attention = { ...body.attention, knowledgeGaps: 1_406, failedSources: [{ id: "src_small_9", name: ADDRESS, error: "getaddrinfo ENOTFOUND" }] };
    await route.fulfill({ response: res, json: { ...body, current, daily, attention } });
  });

/** The words of `area` that a line's end cuts in their middle: not where a line may end, after a sign (shell/LongText.tsx). */
const midWord = (area) =>
  area.evaluate((area) => {
    const out = [];
    const texts = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    while (texts.nextNode()) {
      const node = texts.currentNode;
      if (!node.data.trim() || node.parentElement.closest(".sr-only") || !node.parentElement.checkVisibility()) continue;
      for (const { 0: word, index } of node.data.matchAll(/[^\s/-]+/g)) {
        range.setStart(node, index);
        range.setEnd(node, index + word.length);
        if (new Set([...range.getClientRects()].filter((r) => r.width).map((r) => Math.round(r.top))).size > 1) out.push(word);
      }
    }
    return out;
  });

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

/** The words of `area` that run past its own inner edge, with how far. */
const beyond = (area) =>
  area.evaluate((area) => {
    const out = [];
    const style = getComputedStyle(area);
    const right = area.getBoundingClientRect().right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth);
    const texts = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    while (texts.nextNode()) {
      const node = texts.currentNode;
      if (!node.data.trim() || node.parentElement.closest(".sr-only") || !node.parentElement.checkVisibility()) continue;
      range.selectNodeContents(node);
      const over = Math.max(...[...range.getClientRects()].map((r) => r.right)) - right;
      if (over > 0.5) out.push(`«${node.data.trim()}» ${Math.round(over * 10) / 10} px past`);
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
  await openAnswers(page);
  const dialog = page.getByRole("dialog");
  const list = dialog.getByRole("list", { name: "Risposte verificate" });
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
  // The first answer's question and its first line, at least.
  const frame = await box(dialog);
  expect((await box(list)).y + 60).toBeLessThan(frame.y + frame.height);
});

test("text at 125 %: the lone «Chiudi» of a window to read stands at its end on a low screen, and at its foot on a tall one", async ({ page }) => {
  await open(page, "/console/knowledge", { width: 844, height: 390, text: 1.25 });
  const dialog = page.getByRole("dialog");
  const close = dialog.locator("[data-slot=dialog-footer]").getByRole("button", { name: "Chiudi", exact: true });
  await openAnswers(page);
  await expect(close).toBeAttached();
  await expect(close).not.toBeInViewport();
  await dialog.evaluate((d) => d.scrollTo(0, d.scrollHeight));
  await expect(close).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // The phone upright: the button is under the first rows all the while.
  await page.setViewportSize({ width: 390, height: 844 });
  await openAnswers(page);
  expect(await dialog.evaluate((d) => d.scrollHeight - d.clientHeight)).toBeGreaterThan(0);
  await expect(close).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // Two buttons are what the window is for: in view on the low screen too.
  await page.setViewportSize({ width: 844, height: 390 });
  await page.evaluate(() => history.pushState({}, "", "/console/overview"));
  await page.locator("main").getByRole("button", { name: "Esporta" }).first().click();
  const save = dialog.getByRole("button", { name: "Scarica" });
  await expect(save).toBeVisible();
  expect(await dialog.evaluate((d) => d.scrollHeight - d.clientHeight)).toBeGreaterThan(0);
  await expect(save).toBeInViewport({ ratio: 1 });
});

for (const [width, height, text] of [
  [360, 780, 1.25],
  [390, 844, 1.25],
  [844, 390, 1.25],
  [1366, 700, 1],
  [1526, 780, 1],
]) {
  test(`${width} × ${height}, text at ${text * 100} %: Overview's mini lines stay in their figures, what needs a look starts at one edge, and an address stays in its card`, async ({ page }) => {
    await busyOverview(page);
    await open(page, "/console/overview", { width, height, text });
    const figures = page.getByRole("region", { name: "I dati del periodo" });
    await expect(figures.getByText("12.480")).toBeVisible();
    // Each beside its number, drawn, and inside the card's own margin.
    const lines = await figures.locator("[data-slot=sparkline]").evaluateAll((all) =>
      all.map((svg) => {
        const head = svg.closest("[data-slot=card-header]");
        const r = svg.getBoundingClientRect();
        const value = head.querySelector("[data-slot=card-title]").getBoundingClientRect();
        return { left: Math.round(head.getBoundingClientRect().right - parseFloat(getComputedStyle(head).paddingRight) - r.right), after: Math.round(r.left - value.right), wide: Math.round(r.width), drawn: svg.querySelectorAll("path").length };
      }),
    );
    expect(lines).toHaveLength(2);
    for (const l of lines) {
      expect(l.left, JSON.stringify(lines)).toBeGreaterThanOrEqual(0);
      expect(l.after, JSON.stringify(lines)).toBeGreaterThan(0);
      expect(l.wide, JSON.stringify(lines)).toBeGreaterThanOrEqual(24);
      expect(l.drawn, JSON.stringify(lines)).toBeGreaterThan(1);
    }
    const failed = page.locator('li[data-kind="sources"]');
    await expect(failed).toContainText(ADDRESS);
    // Whatever the number before them, every line's words start at the same place, with room to be read.
    const rows = await page.locator("main li[data-kind]").evaluateAll((all) =>
      all.map((li) => {
        const [count, words] = li.children;
        const box = words.getBoundingClientRect();
        return { count: count.textContent, left: Math.round(box.left), share: box.width / li.getBoundingClientRect().width };
      }),
    );
    expect(rows.map((r) => r.count.length)).toEqual(expect.arrayContaining([1, 4]));
    expect(new Set(rows.map((r) => r.left)).size, JSON.stringify(rows)).toBe(1);
    expect(Math.min(...rows.map((r) => r.share)), JSON.stringify(rows)).toBeGreaterThan(2 / 3);
    expect(await past(failed)).toEqual([]);
    expect(await page.evaluate(() => document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth)).toBe(0);
  });
}

test("390 × 844, text at 125 %: the export of the figures and the widgets not ready take the whole screen, as the export of the conversations", async ({ page }) => {
  await open(page, "/console/overview", { width: 390, height: 844, text: 1.25 });
  for (const [path, opener] of [
    ["overview", "Esporta"],
    ["overview", /widget non pront/],
    ["usage", "Esporta"],
    ["conversations", "Esporta"],
  ]) {
    await page.evaluate((to) => history.pushState({}, "", to), `/console/${path}`);
    await page.locator("main").getByRole("button", { name: opener }).first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.evaluate((d) => Promise.all(d.getAnimations().map((a) => a.finished)));
    expect(await dialog.boundingBox(), `${path}, ${opener}`).toEqual({ x: 0, y: 0, width: 390, height: 844 });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  }
});

test("844 × 390, text at 125 %: a window opens at its start, its title in sight", async ({ page }) => {
  await open(page, "/console/overview", { width: 844, height: 390, text: 1.25 });
  for (const [path, opener, title] of [
    ["overview", "Esporta", "Esporta"],
    ["overview", /widget non pront/, "Widget non pronti"],
    ["knowledge", /^Accetta l'elenco/, "Conferma l'operazione"],
  ]) {
    await page.evaluate((to) => history.pushState({}, "", to), `/console/${path}`);
    if (path === "knowledge") await unfold(page, "Sito del Comune");
    await page.locator("main").getByRole("button", { name: opener }).filter({ visible: true }).first().click();
    const dialog = page.getByRole("dialog", { name: title });
    await expect(dialog).toBeVisible();
    await dialog.evaluate((d) => Promise.all(d.getAnimations().map((a) => a.finished)));
    const seen = await dialog.evaluate((d) => ({ from: d.scrollTop, title: d.querySelector("[data-slot=dialog-title]").getBoundingClientRect().top > d.getBoundingClientRect().top }));
    expect(seen, title).toEqual({ from: 0, title: true });
    expect(await dialog.evaluate((d) => d.contains(document.activeElement)), `${title}: the focus is in it`).toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  }
});

for (const [width, height, text, under] of [
  [390, 844, 1.25, true],
  [950, 700, 1, false],
])
  test(`${width} × ${height}, text at ${text * 100} %: with nothing to check in Overview, the words stand ${under ? "under «tutto a posto», none alone on the last line" : "beside «tutto a posto»"}`, async ({ page }) => {
    await page.route(/\/v1\/admin\/overview\?/, async (route) => {
      const res = await route.fetch();
      const body = await res.json();
      const attention = Object.fromEntries(Object.entries(body.attention).map(([k, v]) => [k, Array.isArray(v) ? [] : typeof v === "number" ? 0 : typeof v === "boolean" ? false : v]));
      await route.fulfill({ response: res, json: { ...body, attention } });
    });
    await page.route(/\/v1\/admin\/readiness\?/, (route) => route.fulfill({ json: { items: [] } }));
    await open(page, "/console/overview", { width, height, text });
    // The greeting above says the same words.
    const words = page.locator("main p").filter({ has: page.locator("[data-slot=badge]"), hasText: "Al momento non c'è nulla che richieda un intervento." });
    await expect(words).toBeVisible();
    const at = await words.evaluate((p) => {
      const badge = p.querySelector("[data-slot=badge]").getBoundingClientRect();
      const node = [...p.childNodes].findLast((n) => n.nodeType === Node.TEXT_NODE);
      const range = document.createRange();
      const tops = [...node.data.matchAll(/\S+/g)].map((m) => {
        range.setStart(node, m.index);
        range.setEnd(node, m.index + m[0].length);
        return Math.round(range.getBoundingClientRect().top);
      });
      range.selectNodeContents(node);
      const text = range.getBoundingClientRect();
      return { under: text.top >= badge.bottom, start: Math.abs(text.left - badge.left) < 1.5, lines: new Set(tops).size, last: tops.filter((top) => top === tops.at(-1)).length };
    });
    expect(at).toMatchObject(under ? { under: true, start: true } : { under: false, start: false, lines: 1 });
    expect(at.last, "words on the last line").toBeGreaterThan(1);
  });

for (const [width, height] of [
  [390, 844],
  [844, 390],
])
  test(`${width} × ${height}, text at 125 %: a file's long name goes on under itself in the window that asks before removing it`, async ({ page }) => {
    await open(page, "/console/knowledge", { width, height, text: 1.25 });
    await unfold(page, "Sito del Comune");
    await page.getByRole("button", { name: /^Accetta l'elenco più corto/ }).filter({ visible: true }).first().click();
    const dialog = page.getByRole("dialog", { name: "Conferma l'operazione" });
    await expect(dialog.getByRole("listitem").filter({ hasText: FILE })).toBeVisible();
    expect(await past(dialog.getByRole("list", { name: "Documenti da rimuovere" }))).toEqual([]);
    // Its bullet stands by the name's first line: an empty word put at the item's start is where the bullet is.
    const bullet = await dialog.getByRole("listitem").filter({ hasText: FILE }).evaluate((item) => {
      const range = document.createRange();
      range.selectNodeContents(item);
      const lines = [...range.getClientRects()].filter((r) => r.width > 20).map((r) => Math.round(r.top));
      const mark = document.createElement("span");
      mark.textContent = "\u2060";
      item.prepend(mark);
      const at = mark.getBoundingClientRect().top - Math.min(...lines);
      mark.remove();
      return { lines: new Set(lines).size, at };
    });
    expect(bullet.lines).toBeGreaterThan(1);
    expect(Math.abs(bullet.at), "px between the bullet's line and the name's first line").toBeLessThan(3);
    expect(await dialog.evaluate((d) => d.scrollWidth - d.clientWidth)).toBe(0);
  });

for (const [width, height, text] of [
  [390, 844, 1.25],
  [844, 390, 1.25],
  [1526, 780, 1],
])
  test(`${width} × ${height}, text at ${text * 100} %: in every window the × is on the title's first line and ends where the content ends, as the words under the title do`, async ({ page }) => {
    await open(page, "/console/overview", { width, height, text });
    for (const [path, opener, title] of [
      ["overview", "Esporta", "Esporta"],
      ["overview", /widget non pront/, "Widget non pronti"],
      // Its header is in a fragment: the window shows the question or, after it, what happened.
      ["knowledge", /^Accetta l'elenco/, "Conferma l'operazione"],
    ]) {
      await page.evaluate((to) => history.pushState({}, "", to), `/console/${path}`);
      if (path === "knowledge") await unfold(page, "Sito del Comune");
      await page.locator("main").getByRole("button", { name: opener }).filter({ visible: true }).first().click();
      const dialog = page.getByRole("dialog", { name: title });
      await expect(dialog).toBeVisible();
      await dialog.evaluate((d) => Promise.all(d.getAnimations().map((a) => a.finished)));
      await expect(dialog.locator("[data-slot=dialog-close]:has(> svg)")).toHaveCount(1);
      const at = await dialog.evaluate((d) => {
        const style = getComputedStyle(d);
        const range = document.createRange();
        range.selectNodeContents(d.querySelector("[data-slot=dialog-title]"));
        const [line, cross] = [range.getClientRects()[0], d.querySelector("[data-slot=dialog-close] > svg").getBoundingClientRect()];
        const end = d.getBoundingClientRect().left + d.clientLeft + d.clientWidth - parseFloat(style.paddingRight);
        const under = d.querySelector("[data-slot=dialog-description]").getBoundingClientRect();
        return { above: line.top + line.height / 2 - cross.top - cross.height / 2, short: end - cross.right, narrow: end - under.right, apart: under.top - cross.bottom };
      });
      expect(Math.abs(at.above), `${title}: px above the title's line`).toBeLessThan(2);
      expect(Math.abs(at.short), `${title}: px from where the content ends`).toBeLessThan(1);
      expect(Math.abs(at.narrow), `${title}: px the words under it end before the content`).toBeLessThan(1);
      expect(at.apart, `${title}: px between the × and the words under it`).toBeGreaterThan(2);
      // A title of several lines goes on beside the ×, never under it; with no words under it, what follows is clear of it.
      const long = await dialog.evaluate((d) => {
        const [title, under, close] = ["dialog-title", "dialog-description", "dialog-close"].map((slot) => d.querySelector(`[data-slot=${slot}]`));
        title.textContent = "Regolamento comunale per la concessione di contributi alle associazioni del territorio. ".repeat(3);
        const range = document.createRange();
        range.selectNodeContents(title);
        const [lines, cross] = [[...range.getClientRects()], close.getBoundingClientRect()];
        const all = { lines: lines.length, beside: cross.left - title.getBoundingClientRect().right, clear: under.getBoundingClientRect().top - lines.at(-1).bottom };
        title.textContent = "Regolamento";
        under.hidden = true;
        return { ...all, alone: d.querySelector("[data-slot=dialog-header]").nextElementSibling.getBoundingClientRect().top - close.querySelector("svg").getBoundingClientRect().bottom };
      });
      expect(long.lines, title).toBeGreaterThan(1);
      expect(long.beside, `${title}: px between a long title and the ×`).toBeGreaterThanOrEqual(0);
      expect(long.clear, `${title}: px between a long title and the words under it`).toBeGreaterThan(0);
      expect(long.alone, `${title}: px between the × and what follows a lone title`).toBeGreaterThan(4);
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    }
  });

for (const [width, height, text] of [
  [390, 844, 1.25],
  [844, 390, 1.25],
  [1366, 700, 1],
])
  test(`${width} × ${height}, text at ${text * 100} %: a long name or address goes on under itself after one of its signs, and is copied and read as it is`, async ({ page }) => {
    await busyOverview(page);
    await open(page, "/console/overview", { width, height, text, more: [source(2, { name: ADDRESS, url: ADDRESS })] });
    const failed = page.locator('li[data-kind="sources"]');
    await expect(failed).toContainText(ADDRESS);
    expect([...(await midWord(failed)), ...(await past(failed))]).toEqual([]);
    const cdp = await page.context().newCDPSession(page);
    const { root } = await cdp.send("DOM.getDocument");
    const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: 'li[data-kind="sources"]' });
    const { nodes } = await cdp.send("Accessibility.queryAXTree", { nodeId, role: "link" });
    expect(nodes[0].name.value, "as a screen reader has it").toContain(ADDRESS);

    await page.evaluate(() => history.pushState({}, "", "/console/knowledge"));
    const row = page.getByRole("row").or(page.getByRole("listitem")).filter({ hasText: ADDRESS }).filter({ visible: true }).first();
    await expect(row).toBeVisible();
    expect([...(await midWord(row)), ...(await past(row))]).toEqual([]);

    await unfold(page, "Sito del Comune");
    // A short one that does not fit beside the words before it is whole on the next line.
    const short = page.getByText("www.example.org/sitemap.xml", { exact: true }).filter({ visible: true }).first();
    expect(await short.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight))), "lines").toBe(1);
    const accept = page.getByRole("button", { name: /^Accetta l'elenco più corto/ }).filter({ visible: true }).first();
    if (height === 390) {
      // The words about the state stand under its row, on lines of their own: what follows keeps a distance from their button.
      const air = await accept.evaluate((el) => Math.round(el.closest("[data-slot=row-words], dl > div").nextElementSibling.getBoundingClientRect().top - el.getBoundingClientRect().bottom));
      expect(air).toBeGreaterThanOrEqual(10);
    }
    await accept.click();
    const file = page.getByRole("dialog").getByRole("listitem").filter({ hasText: FILE });
    await expect(file).toBeVisible();
    expect([...(await midWord(file)), ...(await past(file))]).toEqual([]);
    const copied = await file.evaluate((li) => {
      getSelection().selectAllChildren(li);
      return String(getSelection());
    });
    expect(copied).toBe(FILE);
  });

for (const [width, height, text] of [
  [360, 780, 1.25],
  [390, 844, 1.25],
  [1366, 700, 1],
])
  test(`${width} × ${height}, text at ${text * 100} %: a conversation with a file of a long name stands whole in its window, which does not scroll sideways`, async ({ page }) => {
    const talk = { id: "conv_small", assistantId: "ast_small", widgetId: "wgt_small", subjectId: "ada.lovelace.of.the.registry@comune.example.org", subjectKind: "user", title: `Il modulo ${ADDRESS} non si apre`, messageCount: 2, handoffRequestedAt: null, handoffReason: null, handoffResolvedAt: null, waitingSince: null, mode: "assistant", assignee: null, team: null, privacyAcknowledgedAt: null, createdAt: at(1), updatedAt: at(0) };
    const say = (id, role, content, over) => ({ id: `msg_small_${id}`, conversationId: talk.id, role, content, citations: [], status: "complete", feedback: null, createdAt: at(1), ...over });
    const attached = (id, name) => ({ id: `att_small_${id}`, mediaType: "application/pdf", name, size: 482_133 });
    const messages = [
      say(0, "user", `Ho mandato il modulo ${ADDRESS} con la delibera`, { attachments: [attached(0, FILE), attached(1, "orari.pdf")] }),
      say(1, "assistant", `Il modulo è qui: ${ADDRESS}`, { citations: [{ index: 1, documentId: "doc_small_1", title: FILE, url: ADDRESS, snippet: "" }] }),
    ];
    await page.route(/\/v1\/admin\/conversations\?/, (route) => route.fulfill({ json: { items: [talk], nextCursor: null } }));
    await page.route(/\/v1\/admin\/conversations\/conv_small\/messages/, (route) => route.fulfill({ json: { items: messages, nextCursor: null } }));
    await page.route(/\/v1\/admin\/conversations\/conv_small\/runs/, (route) => route.fulfill({ json: { items: [] } }));
    const note = { id: "note_small", author: { id: "usr_small", name: "Ada Lovelace" }, content: `Manca una firma: vedi ${ADDRESS}`, mentions: [], deletable: false, createdAt: at(1) };
    await page.route(/\/v1\/admin\/conversations\/conv_small\/notes/, (route) => route.fulfill({ json: [note] }));
    await open(page, "/console/conversations", { width, height, text });
    await page.locator("main").getByRole("button", { name: /^Il modulo https/ }).filter({ visible: true }).first().click();
    const dialog = page.getByRole("dialog");
    const file = dialog.getByRole("button", { name: `Scarica ${FILE}` });
    await expect(file).toBeVisible();
    await expect(dialog.getByRole("listitem").filter({ hasText: "Nota interna" })).toContainText(ADDRESS);
    await dialog.evaluate((d) => Promise.all(d.getAnimations().map((a) => a.finished)));
    expect(await dialog.evaluate((d) => d.scrollWidth - d.clientWidth), "px the window scrolls sideways").toBe(0);
    expect([...(await midWord(dialog)), ...(await past(dialog))]).toEqual([]);
    const seen = await file.evaluate((b) => {
      const range = document.createRange();
      range.selectNodeContents(b);
      const words = [...range.getClientRects()].filter((r) => r.width > 5);
      const [box, icon] = [b.getBoundingClientRect(), b.querySelector("svg").getBoundingClientRect()];
      const name = b.querySelector(".wrap-anywhere");
      const at = name.getBoundingClientRect();
      const lines = Math.round(at.height / parseFloat(getComputedStyle(name).lineHeight));
      const cut = [...b.querySelectorAll("*")].filter((e) => !e.closest(".sr-only") && getComputedStyle(e).overflowX === "hidden" && e.scrollWidth > e.clientWidth);
      return { cut: cut.length, lines, air: [at.top - box.top, box.bottom - at.bottom], below: box.bottom - Math.max(...words.map((r) => r.bottom)), above: icon.top - box.top };
    });
    expect(seen.cut, "parts of the file's name out of sight").toBe(0);
    expect(seen.below, "px from its last line to the button's edge").toBeGreaterThan(2);
    expect(seen.above, "px from the button's edge to its icon, by the first line").toBeLessThan(text * 16);
    if (width < 400) expect(seen.lines).toBeGreaterThan(2);
    // From three lines on, as much room above and below as at the sides; a short name's button is as low as before.
    if (seen.lines > 2) for (const px of seen.air) expect(px, JSON.stringify(seen)).toBeGreaterThanOrEqual(text * 10);
    expect((await dialog.getByRole("button", { name: "Scarica orari.pdf" }).boundingBox()).height).toBeLessThan(text * 28 + 2);
  });

/** A name's lines of words, its sign («opens in a new tab») where it is a link and, in its row, the action at the end. */
const linkAt = (link) =>
  link.evaluate((a) => {
    const range = document.createRange();
    const lines = [];
    const texts = document.createTreeWalker(a, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      if (texts.currentNode.parentElement.closest(".sr-only")) continue;
      range.selectNodeContents(texts.currentNode);
      lines.push(...range.getClientRects());
    }
    const last = Math.max(...lines.map((l) => l.bottom));
    const end = Math.max(...lines.filter((l) => l.bottom > last - 2).map((l) => l.right));
    const height = Math.max(...lines.map((l) => l.height));
    const sign = a.querySelector("svg")?.getBoundingClientRect();
    const action = a.closest("li").querySelector("[data-slot=row-actions] button")?.getBoundingClientRect();
    return {
      lines: new Set(lines.map((l) => Math.round(l.top))).size,
      after: sign ? sign.left - end : null,
      above: sign ? last - height / 2 - (sign.top + sign.height / 2) : null,
      under: action ? Math.min(...lines.map((l) => l.top)) - action.bottom : null,
      underlined: getComputedStyle(a.querySelector(".long-word") ?? a).textDecorationLine,
    };
  });

const TITLES = ["Regolamento comunale per la concessione di contributi, sussidi e altri vantaggi economici alle associazioni del territorio", FILE];
const UPLOADED = "Verbale_della_commissione_comunale_per_la_mensa_scolastica_numero_31_del_9_ottobre_2026.pdf";
// Two pages with an address, and a file someone uploaded, which has none.
const documents = [...TITLES, UPLOADED].map((title, i) => ({ id: `doc_small_${i}`, externalId: `doc-${i}`, title, url: title === UPLOADED ? null : `https://www.example.org/${i}`, access: ["public"], chunkCount: 12 + i, updatedAt: at(i) }));

for (const [width, height] of [
  [390, 844],
  [844, 390],
])
  test(`${width} × ${height}, text at 125 %: a page's name starts beside its row's bin, and its sign stands after its last word, in the documents and in a search`, async ({ page }) => {
    await page.route(/\/v1\/admin\/sources\/[^/]+\/documents\?/, (route) => route.fulfill({ json: documents }));
    await page.route(/\/v1\/admin\/assistants\/[^/]+\/search\?/, (route) => route.fulfill({ json: { results: documents.map((d) => ({ title: d.title, url: d.url, snippet: "Le domande si presentano entro il 30 aprile." })) } }));
    await open(page, "/console/knowledge", { width, height, text: 1.25 });
    await unfold(page, "Sito del Comune");
    const row = page.getByRole("row").or(page.getByRole("listitem")).filter({ hasText: "Sito del Comune" }).filter({ visible: true }).first();
    await row.getByRole("button", { name: /^Altre azioni/ }).click();
    await page.getByRole("menuitem", { name: "Documenti" }).click();
    const dialog = page.getByRole("dialog");
    const links = dialog.getByRole("listitem").getByRole("link");
    const names = dialog.getByRole("listitem").locator("a[target=_blank], span.font-medium.wrap-anywhere");
    /** Every name, broken only after its signs. */
    const whole = async () => {
      await expect(names).toHaveText(documents.map((d) => new RegExp(`^${d.title}`)));
      const all = [];
      for (const name of await names.all()) {
        all.push(await linkAt(name));
        expect(await midWord(name)).toEqual([]);
      }
      return all;
    };
    const inDocuments = await whole();
    for (const x of inDocuments) expect(x.under, `px a name starts under its bin: ${JSON.stringify(x)}`).toBeLessThan(0);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await page.locator("main").getByRole("button", { name: "Prova la ricerca" }).click();
    await dialog.getByLabel("Domanda").fill("contributi");
    await dialog.getByRole("button", { name: "Cerca" }).click();
    for (const x of [...inDocuments, ...(await whole())].filter((x) => x.after !== null)) {
      expect(x.after, JSON.stringify(x)).toBeGreaterThan(0);
      expect(x.after, JSON.stringify(x)).toBeLessThan(10);
      expect(Math.abs(x.above), JSON.stringify(x)).toBeLessThan(6);
    }
    if (width === 390) for (const x of inDocuments) expect(x.lines).toBeGreaterThan(1);
    // Under the mouse a name of one long word is underlined as every other link is.
    await links.last().hover();
    expect((await linkAt(links.last())).underlined).toBe("underline");
    await links.first().hover();
    expect((await linkAt(links.last())).underlined).toBe("none");
  });

test("360 × 780, text at 125 %: a long name in a window's title, in its question and in what it found breaks after a sign", async ({ page }) => {
  await page.route(/\/v1\/admin\/assistants\/[^/]+\/search\?/, (route) => route.fulfill({ json: { results: [{ title: "Orari", url: null, snippet: `Il modulo si scarica da ${ADDRESS} e si consegna allo sportello.` }] } }));
  await page.route(/\/v1\/admin\/sources\/[^/]+\/files$/, (route) => route.fulfill({ json: { results: [{ name: "delibera.pdf", title: FILE, changed: true }] } }));
  await open(page, "/console/knowledge", { width: 360, height: 780, text: 1.25, more: [source(2, { name: ADDRESS, url: ADDRESS }), source(3, { name: UPLOADED, type: "manual", url: null, syncIntervalHours: null })] });
  await page.route(/\/v1\/admin\/sources\/[^/]+\/answers(\?|$)/, (route) => route.fulfill({ json: [{ id: "ans_small", question: `Dove si scarica ${FILE}?`, answer: "Dal sito.", revision: 1, updatedAt: at(0), updatedBy: "Ada Example" }] }));
  const dialog = page.getByRole("dialog");
  const right = async (part, words) => {
    await expect(part).toContainText(words);
    expect([...(await midWord(part)), ...(await past(part))], words).toEqual([]);
  };
  const fromMenu = async (name, item) => {
    await unfold(page, name);
    await page.locator("main").getByRole("button", { name: `Altre azioni per ${name}` }).filter({ visible: true }).click();
    await page.getByRole("menuitem", { name: item }).click();
  };
  await fromMenu(ADDRESS, "Modifica");
  await right(dialog.locator("[data-slot=dialog-title]"), `Modifica ${ADDRESS}`);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  await fromMenu(UPLOADED, "Carica file");
  await right(dialog.locator("[data-slot=dialog-title]"), `Carica in ${UPLOADED}`);
  await dialog.locator("input[type=file]").setInputFiles({ name: "delibera.pdf", mimeType: "application/pdf", buffer: Buffer.from("example") });
  await dialog.getByRole("button", { name: "Carica", exact: true }).click();
  await right(dialog.getByRole("list", { name: "Risultato" }), FILE);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  await page.locator("main").getByRole("button", { name: "Prova la ricerca" }).click();
  await dialog.getByLabel("Domanda").fill("modulo");
  await dialog.getByRole("button", { name: "Cerca" }).click();
  await right(dialog.getByRole("listitem"), ADDRESS);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  await openAnswers(page);
  await dialog.getByRole("button", { name: /^Altre azioni per / }).click();
  await page.getByRole("menuitem", { name: "Elimina" }).click();
  await right(page.getByRole("dialog", { name: "Conferma l'operazione" }).locator("[data-slot=dialog-description]"), FILE);
});

for (const [width, height] of [
  [390, 844],
  [844, 390],
])
  test(`${width} × ${height}, text at 125 %: the export of Usage opens with the row chosen in sight, «Ora», «Giorno» and «Mese» side by side`, async ({ page }) => {
    await open(page, "/console/usage", { width, height, text: 1.25 });
    await page.locator("main").getByRole("button", { name: "Esporta" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Esporta" });
    await expect(dialog).toBeVisible();
    await dialog.evaluate((d) => Promise.all(d.getAnimations().map((a) => a.finished)));
    const rows = dialog.getByRole("group", { name: "Una riga per" });
    const seen = await rows.getByRole("radio").evaluateAll((all) => all.map((r) => ({ top: Math.round(r.getBoundingClientRect().top), left: r.getBoundingClientRect().left })));
    expect(seen).toHaveLength(3);
    expect(new Set(seen.map((r) => r.top)).size, JSON.stringify(seen)).toBe(1);
    const chosen = await rows.getByRole("radio", { checked: true }).boundingBox();
    const foot = await dialog.locator("[data-slot=dialog-footer]").boundingBox();
    expect(chosen.y).toBeGreaterThan((await dialog.boundingBox()).y);
    expect(chosen.y + chosen.height).toBeLessThan(foot.y);
  });

test("360 × 780, text at 125 %: the period of Overview and Usage stays inside the page, a list of choices where its buttons do not fit", async ({ page }) => {
  await busyOverview(page);
  await open(page, "/console/overview", { width: 360, height: 780, text: 1.25 });
  const list = page.locator("main").getByRole("combobox", { name: "Periodo" });
  const buttons = page.locator("main").getByRole("radio", { name: "30 giorni" });
  for (const [path, title] of [["overview", "Panoramica"], ["usage", "Consumi"]]) {
    await page.evaluate((to) => history.pushState({}, "", to), `/console/${path}`);
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    await expect(list).toBeVisible();
    await expect(buttons).toBeHidden();
    const [box, all] = [await list.boundingBox(), await page.locator("main [data-slot=card]").first().boundingBox()];
    expect(box.x + box.width, path).toBeLessThanOrEqual(all.x + all.width + 0.5);
    await list.selectOption({ label: "Ultimi 90 giorni" });
    await expect(page).toHaveURL(new RegExp(`/${path}\\?days=90$`));
    await expect(list).toHaveValue("90");
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(buttons).toBeVisible();
  await expect(list).toBeHidden();
});

for (const width of [360, 390])
  test(`${width} px, text at 125 %: the chart's name and its period stay inside the card`, async ({ page }) => {
    await busyOverview(page);
    await open(page, "/console/overview", { width, height: 800, text: 1.25 });
    const header = page.locator("main [data-slot=card-header]").filter({ has: page.getByRole("heading", { name: "Conversazioni al giorno" }) });
    await expect(header.locator("[data-slot=badge]")).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(await beyond(header)).toEqual([]);
    // One under the other, all from the same edge.
    const lefts = await header.evaluate((h) => [...h.children].map((c) => Math.round(c.getBoundingClientRect().left)));
    expect(new Set(lefts).size, JSON.stringify(lefts)).toBe(1);
  });

test("360 × 780, text at 125 %: a widget's address stays inside its card and breaks after a sign", async ({ page }) => {
  const widget = (id, name, origins) => ({ id, name, assistantId: "ast_small", allowedOrigins: origins, access: "public", paused: false });
  await page.route(/\/v1\/admin\/widgets(\?|$)/, (route) => (route.request().method() === "GET" ? route.fulfill({ json: [widget("wgt_small", "Sportello telematico dell'edilizia privata", ["https://sportello-telematico.comune.example.it", "https://www.example.org"])] }) : route.fallback()));
  await open(page, "/console/widgets", { width: 360, height: 780, text: 1.25 });
  const card = page.getByRole("list", { name: "Widget" }).getByRole("listitem").first();
  await expect(card).toContainText("sportello-telematico.comune.example.it");
  await page.evaluate(() => document.fonts.ready);
  expect(await beyond(card)).toEqual([]);
  expect(await midWord(card)).toEqual([]);
});

test("360 × 780, text at 125 %: Insights' figures hold their words", async ({ page }) => {
  await open(page, "/console/insights", { width: 360, height: 780, text: 1.25 });
  const figures = page.getByRole("region", { name: "I dati del periodo" });
  await expect(figures.getByText("Valutazioni positive")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const tiles = await figures.locator("[data-slot=card-header]").all();
  expect(tiles).toHaveLength(6);
  for (const tile of tiles) expect(await beyond(tile)).toEqual([]);
});

for (const [width, height] of [
  [950, 700],
  [1526, 780],
])
  test(`${width} px, text at 125 %: Insights' period and its one filter are as wide as each other`, async ({ page }) => {
    const widget = (id, name) => ({ id, name, assistantId: "ast_small", allowedOrigins: [], access: "public", paused: false });
    await page.route(/\/v1\/admin\/widgets(\?|$)/, (route) => (route.request().method() === "GET" ? route.fulfill({ json: [widget("wgt_small_1", "Sito istituzionale"), widget("wgt_small_2", "Sportello telematico")] }) : route.fallback()));
    await page.route(/\/v1\/admin\/assistants(\?|$)/, (route) => (route.request().method() === "GET" ? route.fulfill({ json: [{ id: "ast_small", name: "Assistente" }] }) : route.fallback()));
    await open(page, "/console/insights", { width, height, text: 1.25 });
    const site = page.getByRole("combobox", { name: "Sito" });
    await expect(site).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Assistente" })).toHaveCount(0);
    const [a, b] = [await page.getByRole("combobox", { name: "Periodo" }).boundingBox(), await site.boundingBox()];
    expect(Math.abs(a.y - b.y)).toBeLessThan(1);
    expect(Math.abs(a.width - b.width), `${a.width} and ${b.width}`).toBeLessThan(1);
  });

for (const [width, height] of [
  [844, 390],
  [1366, 700],
])
  test(`${width} px, text at 125 %: an address among a topic's questions breaks after a sign`, async ({ page }) => {
    await page.route(/\/v1\/admin\/insights\/topics$/, (route) => {
      const topic = { name: "Moduli", questions: 17, conversations: 15, unanswered: 3, downvoted: 2, handoffs: 1, problemRate: 0.4, examples: [`Il modulo ${ADDRESS} non si apre`], relatedDocuments: [{ id: "doc_small", title: ADDRESS }], suggestion: { action: "create", title: "Guida ai moduli", outline: [`Dire che ${ADDRESS} si apre dal sito`] } };
      return route.fulfill({ json: { items: [{ id: "rep_small", assistantId: null, days: 30, from: at(30), to: at(0), status: "completed", trigger: "manual", method: "model", questionCount: 17, topics: [topic], summary: null, error: null, createdAt: at(0), completedAt: at(0) }] } });
    });
    await open(page, "/console/insights", { width, height, text: 1.25 });
    const topics = page.getByRole("table", { name: "Argomenti" });
    await expect(topics).toContainText("Guida ai moduli");
    await page.evaluate(() => document.fonts.ready);
    expect(await midWord(topics)).toEqual([]);
  });

/** The colour behind the two lines of a source's row. */
const lit = (row) => row.evaluate(async (first) => {
  await Promise.all([first, first.nextElementSibling].flatMap((tr) => tr.getAnimations()).map((a) => a.finished));
  return [first, first.nextElementSibling].map((tr) => getComputedStyle(tr).backgroundColor);
});

test("844 × 390: a row's two lines are lit together under the mouse", async ({ page }) => {
  await open(page, "/console/knowledge", { width: 844, height: 390, text: 1 });
  const row = page.getByRole("row").filter({ hasText: ANSWERS });
  const [none] = await lit(row);
  for (const line of [row, row.locator("xpath=following-sibling::tr[1]")]) {
    await line.getByRole("cell").first().hover();
    await expect.poll(async () => (await lit(row)).filter((c) => c !== none).length).toBe(2);
    expect(new Set(await lit(row)).size).toBe(1);
  }
});

/** The read of Overview's first steps waits for `answer()`; every step is still to do, whatever this database holds. */
async function lateStep(page) {
  const late = { asked: 0 };
  const answered = new Promise((done) => (late.answer = done));
  await page.route("**/v1/admin/setup", async (route) => {
    late.asked++;
    await answered;
    const response = await route.fetch();
    const setup = await response.json();
    await route.fulfill({ response, json: { ...setup, inUse: false, steps: setup.steps.map((s) => ({ ...s, done: false })) } });
  });
  return late;
}

test("Overview's figures come with the first steps above them, which never push them down", async ({ page }) => {
  const late = await lateStep(page);
  let figures;
  const ready = new Promise((done) => (figures = done));
  await page.route(/\/v1\/admin\/overview\?/, async (route) => {
    await ready;
    await route.fallback();
  });
  await open(page, "/console/knowledge", { width: 1366, height: 700, text: 1 });
  await page.evaluate(() => history.pushState({}, "", "/console/overview"));
  await expect.poll(() => late.asked).toBe(1);
  // The headings on the page the moment its figures are drawn.
  const drawn = page.evaluate(
    () =>
      new Promise((done) => {
        const look = () => (document.querySelector('[aria-label="I dati del periodo"]') ? done([...document.querySelectorAll("h2, [role=heading]")].map((h) => h.textContent)) : requestAnimationFrame(look));
        look();
      }),
  );
  const read = page.waitForResponse(/\/v1\/admin\/overview\?/);
  figures();
  await (await read).finished();
  // Time to draw them alone, were they not held.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)))));
  late.answer();
  expect(await drawn).toContainEqual(expect.stringMatching(/^Primi passi/));
});

test("Overview's figures do not wait for a read of the first steps that gives no answer; the steps come when it does", async ({ page }) => {
  const late = await lateStep(page);
  await open(page, "/console/overview", { width: 1366, height: 700, text: 1 });
  await expect(page.getByRole("region", { name: "I dati del periodo" })).toBeVisible();
  const steps = page.getByRole("heading", { name: /^Primi passi/ });
  expect(late.asked).toBe(1);
  await expect(steps).toHaveCount(0);
  late.answer();
  await expect(steps).toBeVisible();
});

for (const [id, read, title] of [
  ["usage", /\/v1\/admin\/usage\?/, "Non è stato possibile caricare i consumi"],
  ["widgets", /\/v1\/admin\/widgets(\?|$)/, "Non è stato possibile caricare i widget"],
  ["settings", /\/v1\/admin\/settings(\?|$)/, "Non è stato possibile caricare le impostazioni"],
])
  test(`${id}: a page that cannot be read says why as the others do, with the server's words folded`, async ({ page }) => {
    allowConsoleError(page, /status of 503/);
    await page.route(read, (route) => (route.request().method() === "GET" ? route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "database is starting" } } }) : route.fallback()));
    await open(page, `/console/${id}`, { width: 1366, height: 700, text: 1 });
    const alert = page.getByRole("alert").filter({ hasText: title });
    await expect(alert).toContainText("(errore 503)", { timeout: 15_000 });
    await expect(alert.getByRole("button", { name: "Riprova" })).toBeVisible();
    await alert.getByText("Dettagli tecnici").click();
    await expect(alert.getByText("database is starting")).toBeVisible();
  });

test.describe("a finger", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("what folds a part away and stands alone answers over 44 px, however tall its words", async ({ page }) => {
    await open(page, "/console/overview", { width: 390, height: 844, text: 1 });
    /** How many pixels, up and down from its middle, answer for it. */
    const tall = (summary) =>
      summary.evaluate((el) => {
        el.scrollIntoView({ block: "center" });
        const r = el.getBoundingClientRect();
        const [x, y] = [r.left + Math.min(r.width, 60) / 2, r.top + r.height / 2];
        const mine = (dy) => el.contains(document.elementFromPoint(x, y + dy));
        let [up, down] = [0, 0];
        while (up < 40 && mine(-up - 1)) up++;
        while (down < 40 && mine(down + 1)) down++;
        return up + down + 1;
      });
    const types = page.locator("summary").filter({ hasText: "Tipi di modello" });
    await expect(types).toBeVisible();
    expect(await tall(types)).toBeGreaterThanOrEqual(43);
    await page.evaluate(() => history.pushState({}, "", "/console/knowledge"));
    await page.getByRole("button", { name: "Aggiungi una fonte" }).first().tap();
    const more = page.getByRole("dialog").locator("summary").filter({ hasText: "Impostazioni avanzate" });
    await expect(more).toBeVisible();
    expect(await tall(more)).toBeGreaterThanOrEqual(43);
  });

  test("a row that was tapped is not left with one of its two lines lit", async ({ page }) => {
    await open(page, "/console/knowledge", { width: 844, height: 390, text: 1 });
    const row = page.getByRole("row").filter({ hasText: ANSWERS });
    const before = await lit(row);
    for (const line of [row, row.locator("xpath=following-sibling::tr[1]")]) {
      await line.getByRole("cell").first().tap();
      // Tapped: a finger leaves the page's pointer where it was.
      await expect.poll(() => line.evaluate((tr) => tr.matches(":hover"))).toBe(true);
      expect(await lit(row)).toEqual(before);
    }
    // What a row opens is a button's: the tap that opens its menu keeps both lines lit while it is open.
    const lines = await row.elementHandle();
    await row.getByRole("button", { name: /^Altre azioni/ }).tap();
    await expect(page.getByRole("menuitem", { name: "Modifica" })).toBeVisible();
    await expect.poll(async () => (await lit(lines)).filter((c, i) => c !== before[i]).length).toBe(2);
  });

  test("a long name's link is no more underlined after a tap than the others", async ({ page }) => {
    await page.route(/\/v1\/admin\/sources\/[^/]+\/documents\?/, (route) => route.fulfill({ json: documents }));
    await open(page, "/console/knowledge", { width: 390, height: 844, text: 1 });
    await unfold(page, "Sito del Comune");
    await page.getByRole("listitem").filter({ hasText: "Sito del Comune" }).filter({ visible: true }).first().getByRole("button", { name: /^Altre azioni/ }).tap();
    await page.getByRole("menuitem", { name: "Documenti" }).tap();
    const name = page.getByRole("dialog").getByRole("listitem").getByRole("link").last();
    await page.context().route("https://www.example.org/**", (route) => route.fulfill({ contentType: "text/html", body: "<title>Example</title>" }));
    const opened = page.waitForEvent("popup");
    await name.tap();
    const tab = await opened;
    await expect(tab).toHaveURL(documents[1].url);
    await tab.close();
    // The finger's pointer stays where it tapped: here on the link itself, once the list has settled under it.
    await expect(async () => {
      await name.hover();
      expect(await name.evaluate((a) => a.matches(":hover"))).toBe(true);
    }).toPass();
    expect((await linkAt(name)).underlined).toBe("none");
  });
});
