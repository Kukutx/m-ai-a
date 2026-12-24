// The new console in Italian, with a busy organisation's figures: how a page shares out its room. No card is half empty
// beside a longer one, no figure or explanation is squeezed in a corner of a wide page, and what opens or arrives does
// not push the rest away. The server's answers are given.
import { allowConsoleError, clearSignInLimits, expect, nextKeyField, seed, settled, test } from "./helpers.js";
import { preview } from "./preview.js";

test.beforeEach(() => clearSignInLimits(preview.database));

/** Signed in, in Italian, on `path` of the new console. */
async function open(page, path, { width, height, text = 1 }) {
  await page.setViewportSize({ width, height });
  if (text !== 1) await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: Math.round(16 * text), fixed: Math.round(13 * text) } });
  await page.addInitScript(() => localStorage.setItem("m-ai-a-console-lang", "it"));
  await page.goto(path);
  const field = await nextKeyField(page);
  await field.fill(seed(preview.state).adminKey);
  await settled(page, async () => {
    await field.press("Enter");
    await expect(field).toBeHidden();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
}

/** The server's answer to `url` with some of it changed. */
const answered = (page, url, change) =>
  page.route(url, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    await route.fulfill({ response, json: change(await response.json()) });
  });

/** What needs a person, much of it (`busy`) or nothing. */
const overview = (page, busy) =>
  answered(page, /\/v1\/admin\/overview\?/, (o) => ({
    ...o,
    daily: o.daily.map((d, i) => ({ ...d, conversations: 380 + ((i * 97) % 160), handoffs: 90 + (i % 9) })),
    attention: {
      ...Object.fromEntries(Object.entries(o.attention).map(([k, v]) => [k, Array.isArray(v) ? [] : typeof v === "number" ? 0 : typeof v === "boolean" ? false : v])),
      ...(busy
        ? {
            waitingHandoffs: 3,
            knowledgeGaps: 1_406,
            downvoted: 238,
            failedAnswers: 12,
            nobodyAlerted: true,
            failedSources: [{ id: "src_room", name: "Deliberazioni e determinazioni dell'amministrazione", error: "getaddrinfo ENOTFOUND" }],
            failedMcpServers: [{ id: "mcp_room", name: "Prenotazione degli appuntamenti allo sportello", error: "connect ECONNREFUSED" }],
          }
        : {}),
    },
  }));
const health = (page) => answered(page, /\/v1\/admin\/capacity\?/, (c) => ({ ...c, alerts: [] }));
/** One widget with something to do: a line of what needs attention that is a button. */
const notReady = (page) =>
  page.route(/\/v1\/admin\/readiness\?/, (route) =>
    route.fulfill({
      json: { items: [{ widgetId: "wgt_room", widgetName: "Sito del Comune", assistantId: "ast_room", assistantName: "Assistente", ready: false, open: { blocking: 1, advice: 0 }, items: [], checkedAt: "2026-12-15T10:00:00Z" }] },
    }),
  );
const ready = (page) => page.route(/\/v1\/admin\/readiness\?/, (route) => route.fulfill({ json: { items: [] } }));

const box = (locator) =>
  locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top + scrollY), bottom: Math.round(r.bottom + scrollY) };
  });
const card = (page, name) => page.locator("[data-slot=card]").filter({ has: page.getByRole("heading", { name, exact: true }) });
/** The empty room of a card under its last part, over the margin it has above the first. */
const empty = (locator) =>
  locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const [first, last] = [el.firstElementChild.getBoundingClientRect(), el.lastElementChild.getBoundingClientRect()];
    return Math.round(r.bottom - last.bottom - (first.top - r.top));
  });

test.describe("Overview on a laptop", () => {
  const LAPTOP = { width: 1526, height: 780 };

  test("beside a long «Da controllare» the chart's card ends with the chart, and the health report comes up under it", async ({ page }) => {
    await overview(page, true);
    await health(page);
    await open(page, "/console/overview", LAPTOP);
    const [chart, list, report] = [card(page, "Conversazioni al giorno"), card(page, "Da controllare"), page.getByRole("region", { name: "Stato e previsioni" })];
    await expect(list.getByRole("listitem")).not.toHaveCount(0);
    await expect(report).toContainText("tutto a posto");
    expect(await empty(chart), "px of empty card under the chart").toBeLessThanOrEqual(1);
    expect(await empty(list), "px of empty card under the list").toBeLessThanOrEqual(1);
    const [c, l, r] = [await box(chart), await box(list), await box(report)];
    expect(l.bottom - c.bottom, "the list is the longer one").toBeGreaterThan(100);
    expect(r.top - c.bottom, "the report starts just under the chart").toBeLessThanOrEqual(40);
    expect([r.left, r.right <= l.left], JSON.stringify({ c, l, r })).toEqual([c.left, true]);
    // Read in the order they are seen: the chart, what needs a look, then the report.
    expect(await page.locator("main").getByRole("heading", { level: 2 }).evaluateAll((all) => all.map((h) => h.textContent).slice(-3))).toEqual(["Conversazioni al giorno", "Da controllare", "Stato e previsioni"]);
  });

  test("with nothing to check the two cards end on one line, and the health report has the whole width under them", async ({ page }) => {
    await overview(page, false);
    await health(page);
    await ready(page);
    await open(page, "/console/overview", LAPTOP);
    await expect(card(page, "Da controllare")).toContainText("tutto a posto");
    const [c, l, r] = [await box(card(page, "Conversazioni al giorno")), await box(card(page, "Da controllare")), await box(page.getByRole("region", { name: "Stato e previsioni" }))];
    expect(l.bottom).toBe(c.bottom);
    expect([r.left, r.right], JSON.stringify({ c, l, r })).toEqual([c.left, l.right]);
    expect(r.top).toBeGreaterThan(c.bottom);
  });
});

test("390 × 844, text at 125 %: Overview's parts follow one another, each as wide as the page", async ({ page }) => {
  await overview(page, true);
  await health(page);
  await open(page, "/console/overview", { width: 390, height: 844, text: 1.25 });
  const parts = [card(page, "Conversazioni al giorno"), card(page, "Da controllare"), page.getByRole("region", { name: "Stato e previsioni" })];
  await expect(parts[2]).toContainText("tutto a posto");
  const boxes = [];
  for (const part of parts) boxes.push(await box(part));
  expect(new Set(boxes.map((b) => `${b.left} ${b.right}`)).size, JSON.stringify(boxes)).toBe(1);
  for (const [i, b] of boxes.entries()) if (i) expect(b.top).toBeGreaterThan(boxes[i - 1].bottom);
});

for (const [width, height, text] of [
  [390, 844, 1.25],
  [820, 1180, 1.25],
  [1526, 780, 1],
]) {
  test(`${width} × ${height}, text at ${text * 100} %: Usage's tokens are one short figure on one line, as large as the others, with the whole numbers under it`, async ({ page }) => {
    await answered(page, /\/v1\/admin\/usage\?days=\d+$/, (u) => ({ ...u, runs: 31_204, failedRuns: 412, inputTokens: 98_765_432, outputTokens: 12_345_678, p50FirstTokenMs: 1_840, p95FirstTokenMs: 12_460 }));
    await open(page, "/console/usage", { width, height, text });
    const tile = page.locator(".tile-grid [data-slot=card]").filter({ hasText: "98.765.432 in entrata" });
    await expect(tile).toContainText("12.345.678 in uscita");
    const value = tile.locator("[data-slot=card-title]");
    // The space before «Mln» does not break.
    await expect(value).toHaveText(/^111,1\sMln$/);
    const lines = await value.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
    });
    expect(lines).toBe(1);
    // No figure of the row had to be made smaller for it.
    const figures = page.locator(".tile-grid [data-slot=card-title]");
    await expect(figures.first()).toBeVisible();
    expect(await figures.evaluateAll((all) => all.filter((el) => el.dataset.fit).map((el) => el.textContent))).toEqual([]);
  });
}

for (const [width, height, text] of [
  [390, 844, 1.25],
  [1366, 768, 1.25],
  [1526, 780, 1],
]) {
  test(`${width} × ${height}, text at ${text * 100} %: how a figure of Insights is counted opens over the page, and nothing under it moves`, async ({ page }) => {
    await answered(page, /\/v1\/admin\/insights\?/, (ins) => ({ ...ins, conversations: 12_480, questions: 31_204, unanswered: 1_406, resolution: { engaged: 9_800, resolved: 7_340, rate: 0.749, handedOff: 712, downvoted: 238, noKnowledge: 1_406 } }));
    await open(page, "/console/insights", { width, height, text });
    const region = page.getByRole("region", { name: "I dati del periodo" });
    // By their place in the document, not by role: found also where the rest of the page is out of a screen reader's reach.
    const tiles = page.locator("main .tile-grid [data-slot=card]");
    await expect(region.locator("[data-slot=card]")).toHaveCount(6);
    await expect(tiles).toHaveCount(6);
    const places = () => tiles.evaluateAll((all) => all.map((el) => Object.values(el.getBoundingClientRect().toJSON()).map(Math.round).join(" ")));
    const before = await places();
    const help = page.getByRole("button", { name: "Maggiori informazioni su Risolte dall'assistente" });
    await help.click();
    const words = page.getByRole("dialog", { name: "Risolte dall'assistente" });
    await expect(words).toContainText("nessuna risposta è stata valutata non utile");
    await words.evaluate((d) => Promise.all(d.getAnimations().map((a) => a.finished)));
    expect(await places()).toEqual(before);
    // A sentence in a few lines, all of it on the screen.
    const place = await words.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const p = el.querySelector("p");
      return { inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, lines: Math.round(p.getBoundingClientRect().height / parseFloat(getComputedStyle(p).lineHeight)) };
    });
    expect(place.inside).toBe(true);
    expect(place.lines).toBeLessThanOrEqual(5);
    // In the page's column, as the cards under them, and on an opaque ground: nothing shows through a sentence.
    const [said, column] = [await words.boundingBox(), await region.boundingBox()];
    expect(said.x, "from the column's start").toBeGreaterThanOrEqual(column.x - 0.5);
    expect(said.x + said.width, "to its end at most").toBeLessThanOrEqual(column.x + column.width + 0.5);
    const cover = await words.evaluate((el) => {
      const dot = document.createElement("canvas").getContext("2d");
      dot.fillStyle = getComputedStyle(el).backgroundColor;
      dot.fillRect(0, 0, 1, 1);
      return dot.getImageData(0, 0, 1, 1).data[3];
    });
    expect(cover, "opaque").toBe(255);
    // The page is still read and scrolled beside them, and they go with their figure.
    await expect(region).toBeVisible();
    const apart = async () => Math.round((await words.boundingBox()).y - (await help.boundingBox()).y);
    const from = await apart();
    await page.mouse.move(width - 5, height - 5);
    await page.mouse.wheel(0, 60);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
    await expect.poll(apart).toBe(from);
    await page.keyboard.press("Escape");
    await expect(words).toHaveCount(0);
    await expect(help).toBeFocused();
    // By keyboard: the words are said at once, and Tab goes back to the «?», then on.
    await page.keyboard.press("Enter");
    await expect(words).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(words).toHaveCount(0);
    await expect(help).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(help).not.toBeFocused();
  });
}

const at = (days) => new Date(Date.UTC(2026, 10, 28, 9, 41) - days * 86_400_000).toISOString();
const source = (id, over) => ({ id: `src_room_${id}`, name: "Sito del Comune", type: "website", description: null, url: "https://www.example.org/", access: ["public"], status: "succeeded", lastError: null, syncError: null, documentCount: 1_382, maxPages: 500, syncIntervalHours: 24, config: null, feed: null, shorterList: null, syncNotes: [], lastIngestedAt: at(id), revision: 1, createdAt: at(90), ...over });
const SOURCES = [
  source(0, {}),
  source(1, { name: "Modulistica", status: "failed", lastError: "getaddrinfo ENOTFOUND forms.example.org", syncError: { code: "site_unreachable", params: { url: "https://forms.example.org", reason: "not_found" } } }),
  source(2, { name: "Deliberazioni", type: "sitemap", shorterList: { id: "list_room", items: 12, lastComplete: 61, held: true, toRemove: 49, titles: ["Orari"], listedBy: "sitemap" } }),
  source(3, { name: "Raccolta differenziata", syncNotes: [{ code: "page_limit", params: { limit: 500 } }] }),
];

for (const [width, height, text] of [
  [1526, 780, 1.25],
  [1526, 780, 1],
  [950, 700, 1],
]) {
  test(`${width} × ${height}, text at ${text * 100} %: why an update did not go through stands under its row, over the row's width, not in the column of the state`, async ({ page }) => {
    await page.route(/\/v1\/admin\/sources(\?|$)/, (route) => (route.request().method() === "GET" ? route.fulfill({ json: SOURCES }) : route.fallback()));
    await open(page, "/console/knowledge", { width, height, text });
    const table = page.getByRole("table", { name: "Fonti" });
    await expect(table.getByText("aggiornamento non riuscito")).toBeVisible();
    const said = table.locator("[data-slot=row-words]");
    await expect(said).toHaveCount(3);
    await expect(said.nth(0)).toContainText("Controlla l'indirizzo");
    await expect(said.nth(1).getByRole("button", { name: /^Accetta l'elenco più corto/ })).toBeVisible();
    await expect(said.nth(2)).toContainText("numero massimo di pagine");
    const rows = await said.evaluateAll((all) =>
      all.map((words) => {
        const name = words.closest("tr").previousElementSibling.querySelector("[data-slot=row-name]");
        const p = words.querySelector("p");
        return { from: Math.round(words.getBoundingClientRect().left - name.getBoundingClientRect().left), lines: Math.round(p.getBoundingClientRect().height / parseFloat(getComputedStyle(p).lineHeight)) };
      }),
    );
    expect(rows.map((r) => r.from), "they start where the row's name does").toEqual([0, 0, 0]);
    // A sentence or two in two lines, three on a tablet: eight in the column.
    expect(Math.max(...rows.map((r) => r.lines)), JSON.stringify(rows)).toBeLessThanOrEqual(width < 1000 ? 3 : 2);
  });
}

test("Overview and Insights say the same figures by the same names, and a few ratings as counts", async ({ page }) => {
  const period = { conversations: 1_234, engaged: 980, resolved: 742, questions: 2_345, unanswered: 128, handoffs: 57, feedbackUp: 3, feedbackDown: 1 };
  await answered(page, /\/v1\/admin\/overview\?/, (o) => ({ ...o, current: { ...o.current, ...period }, previous: { ...o.previous, ...period, feedbackUp: 20, feedbackDown: 20 } }));
  await answered(page, /\/v1\/admin\/insights\?/, (i) => ({ ...i, ...period, satisfaction: 0.75, resolution: { engaged: 980, resolved: 742, rate: 742 / 980, handedOff: 57, downvoted: 1, noKnowledge: 128 } }));
  await open(page, "/console/overview", { width: 1526, height: 780 });
  const figures = page.getByRole("region", { name: "I dati del periodo" });
  const read = () =>
    figures.locator("[data-slot=card]").evaluateAll((all) =>
      Object.fromEntries(
        all.map((c) => {
          // The name as it is seen: a link says to screen readers where it opens too.
          const name = c.querySelector("[data-slot=card-description] :is(a, span:not([aria-hidden], :has(*)))").cloneNode(true);
          for (const el of name.querySelectorAll(".sr-only")) el.remove();
          return [name.textContent.trim(), c.querySelector("[data-slot=card-title]").textContent.trim()];
        }),
      ),
    );
  const ratings = figures.locator("[data-slot=card]").filter({ hasText: "Valutazioni positive" });
  await expect(ratings).toContainText("3 su 4");
  await expect(ratings).toContainText("troppo poche valutazioni per un confronto");
  await expect(ratings).not.toContainText("%");
  // A ring draws a share: empty beside «3 su 4» it would read as 0 %.
  await expect(ratings.locator("[data-slot=progress-ring]")).toHaveCount(0);
  await expect(figures.locator("[data-slot=progress-ring]")).toHaveCount(2);
  const said = await read();
  expect(Object.keys(said)).toHaveLength(5);
  await page.getByRole("navigation", { name: "Pagine" }).getByRole("link", { name: "Analisi" }).click();
  await expect(page.getByRole("heading", { name: "Analisi", level: 1 })).toBeVisible();
  await expect(ratings).toContainText("3 su 4");
  await expect(ratings).not.toContainText("%");
  expect(await read()).toMatchObject(said);
});

test.describe("a finger", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  /** How many pixels, up and down from its middle, answer for a line of text. */
  const tall = (line) =>
    line.evaluate((el) => {
      el.scrollIntoView({ block: "center" });
      const r = el.getBoundingClientRect();
      const [x, y] = [r.left + Math.min(r.width, 60) / 2, r.top + r.height / 2];
      const mine = (dy) => el.contains(document.elementFromPoint(x, y + dy));
      let [up, down] = [0, 0];
      while (up < 60 && mine(-up - 1)) up++;
      while (down < 60 && mine(down + 1)) down++;
      return up + down + 1;
    });

  // On its side a phone has each on one line, no higher by itself than its words.
  for (const [width, height, text] of [[390, 844, 1], [390, 844, 1.25], [844, 390, 1]])
    test(`each line that opens something answers over 44 px, its neighbours' with it: ${width} px, text at ${text * 100} %`, async ({ page }) => {
      await overview(page, true);
      await health(page);
      await notReady(page);
      await open(page, "/console/overview", { width, height, text });
      const attention = card(page, "Da controllare");
      await expect(attention.getByRole("button", { name: /^1 widget non pronto/ })).toBeVisible();
      const lines = await attention.locator("li :is(a, button, summary)").all();
      expect(lines.length).toBeGreaterThan(8);
      const small = [];
      for (const line of lines) {
        const px = await tall(line);
        if (px < 43) small.push(`${(await line.textContent()).slice(0, 40)}: ${px}`);
      }
      // The sign-in page, as the gallery shows it with every way.
      await page.goto("/console/gallery/sign-in?screen=signin&poweredByName=Gallery");
      await expect(page.locator(".signin-powered", { hasText: "Gallery" })).toBeVisible();
      const ways = page.locator("summary").filter({ hasText: "Altri modi per accedere" });
      const px = await tall(ways);
      if (px < 43) small.push(`«Altri modi per accedere»: ${px}`);
      expect(small).toEqual([]);
    });
});

test.describe("a read that fails or comes late moves nothing on the page", () => {
  const late = (page, url, ms) =>
    page.route(url, async (route) => {
      await new Promise((done) => setTimeout(done, ms));
      await route.fallback();
    });
  const down = (page, url) => {
    allowConsoleError(page, /status of 503/);
    return page.route(url, (route) => route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "database is starting" } } }));
  };
  /** Every part that moved up or down by itself, by more than 4 px, since the page's title was there. */
  const watch = (page) =>
    page.addInitScript(() => {
      window.moved = [];
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries())
          for (const { node, previousRect: a, currentRect: b } of entry.sources)
            if (a.height && b.height && Math.abs(a.y - b.y) > 4) window.moved.push(`${(node?.textContent ?? "").trim().slice(0, 40)}: ${Math.round(a.y)} → ${Math.round(b.y)}`);
      }).observe({ type: "layout-shift", buffered: true });
    });
  /** `path`, tall enough to hold the whole page, and what moved on it until `done` is there. */
  const moved = async (page, path, width, done) => {
    await watch(page);
    await open(page, "/console/settings", { width, height: 3_000 });
    await page.evaluate((to) => {
      window.moved.length = 0;
      history.pushState({}, "", to);
    }, path);
    await expect(done(page)).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("main [role=status][aria-label]")).toHaveCount(0);
    // Two frames, so that the browser has told what moved.
    await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(ok)))));
    return page.evaluate(() => window.moved);
  };
  const problem = (words) => (page) => page.getByRole("alert").filter({ hasText: words });

  for (const width of [390, 1526]) {
    test(`Overview without its health report, and what needs attention read late: ${width} px`, async ({ page }) => {
      await overview(page, true);
      await down(page, /\/v1\/admin\/capacity\?/);
      await notReady(page);
      await late(page, /\/v1\/admin\/(readiness\?|mcp-servers$)/, 500);
      expect(await moved(page, "/console/overview", width, problem("rapporto sullo stato"))).toEqual([]);
      await expect(page.getByText("Tipi di modello")).toBeVisible();
      await expect(card(page, "Da controllare").getByRole("button", { name: /^1 widget non pronto/ })).toBeVisible();
    });

    test(`Usage without its figures, and with its cost read late: ${width} px`, async ({ page }) => {
      await down(page, /\/v1\/admin\/usage\?days=\d+$/);
      expect(await moved(page, "/console/usage", width, problem("caricare i consumi"))).toEqual([]);
      await expect(page.getByRole("heading", { name: "Limite giornaliero di token per widget" })).toBeVisible();
    });

    test(`Usage with its health report read late: ${width} px`, async ({ page }) => {
      await late(page, /\/v1\/admin\/capacity\?/, 600);
      expect(await moved(page, "/console/usage", width, (p) => p.getByRole("heading", { name: "Limite giornaliero di token per widget" }))).toEqual([]);
    });
  }

  for (const width of [768, 1526])
    test(`Conversations without the names of the sites: ${width} px`, async ({ page }) => {
      await down(page, /\/v1\/admin\/(widgets|assistants)$/);
      expect(await moved(page, "/console/conversations", width, (p) => p.getByRole("combobox", { name: "Sito" }))).toEqual([]);
      await expect(page.getByRole("combobox", { name: "Sito" })).toBeDisabled();
      await expect(page.getByRole("combobox", { name: "Sito" })).toHaveText("Siti non caricati");
    });
});

/** In the page: where the words of an element start, on how many lines they stand. */
const wordsIn = () => {
  const rects = (el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return [...range.getClientRects()].filter((r) => r.width > 0.5);
  };
  window.start = (el) => rects(el)[0].left;
  window.lines = (el) => new Set(rects(el).map((r) => Math.round(r.top))).size;
};

for (const [width, height, text] of [
  [820, 1180, 1.25],
  [844, 390, 1.25],
  [950, 700, 1.25],
  [768, 1024, 1],
])
  test(`${width} × ${height}, text at ${text * 100} %: the values under a source's row start where the table's columns do, not a few pixels beside`, async ({ page }) => {
    await page.route(/\/v1\/admin\/sources(\?|$)/, (route) => (route.request().method() === "GET" ? route.fulfill({ json: SOURCES }) : route.fallback()));
    await page.addInitScript(wordsIn);
    await open(page, "/console/knowledge", { width, height, text });
    const table = page.getByRole("table", { name: "Fonti" });
    await expect(table.getByText("aggiornamento non riuscito")).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const seen = await table.evaluate((el) => {
      const heads = [...el.querySelectorAll("thead th")].filter((th) => th.textContent && !th.querySelector(".sr-only") && getComputedStyle(th).textAlign !== "right").map(window.start);
      const values = [...el.querySelectorAll("dl dt")].map(window.start);
      return { values: values.map((x) => Math.round(x - heads[0])), beside: values.map((x) => Math.min(...heads.map((at) => Math.abs(at - x)))).map(Math.round) };
    });
    expect(seen.values.length, "values under the rows").toBeGreaterThan(0);
    expect(seen.beside.filter((px) => px > 1 && px < 40), JSON.stringify(seen)).toEqual([]);
    if (width === 820) expect(seen.values.some((x) => x > 100), JSON.stringify(seen)).toBe(true);
  });

test("a table is as wide as the parts of the page above and under it, and its words start where theirs do", async ({ page }) => {
  await page.addInitScript(wordsIn);
  await open(page, "/console/usage", { width: 1526, height: 780, text: 1.25 });
  const budgets = page.getByRole("table", { name: "Limite giornaliero di token per widget" });
  await expect(budgets).toBeVisible();
  const frame = (el) => el.closest(".rounded-lg").getBoundingClientRect().toJSON();
  const [table, tiles] = [await budgets.evaluate(frame), await page.locator("main .tile-grid").first().boundingBox()];
  expect([Math.round(table.left - tiles.x), Math.round(table.width - tiles.width)]).toEqual([0, 0]);
  await page.getByRole("navigation", { name: "Pagine" }).getByRole("link", { name: "Impostazioni" }).click();
  const keys = page.getByRole("table", { name: "Chiavi API" });
  await expect(keys).toBeVisible();
  const facts = page.locator("main dl").first();
  const [k, d] = [await keys.evaluate(frame), await facts.boundingBox()];
  expect([Math.round(k.left - d.x), Math.round(k.width - d.width)]).toEqual([0, 0]);
  const starts = [await keys.locator("th").first().evaluate((el) => window.start(el)), await facts.locator("dt").first().evaluate((el) => window.start(el))];
  expect(Math.abs(starts[0] - starts[1]), starts.join(" and ")).toBeLessThan(0.6);
  // A notice's words, on a page of its own: the same inner margin.
  await page.goto("/console/gallery");
  const margin = (locator) => locator.evaluate((el) => getComputedStyle(el).paddingLeft);
  expect(await margin(page.locator('[data-slot="alert"][data-variant="destructive"]').first())).toBe(await margin(page.locator("main table th").first()));
});

for (const [width, height] of [
  [390, 844],
  [1526, 780],
])
  test(`${width} px: while another period is read the figures stay where they are, dimmed, and a screen reader is told`, async ({ page }) => {
    await open(page, "/console/usage", { width, height, text: 1.25 });
    await expect(page.getByRole("heading", { name: "Limite giornaliero di token per widget" })).toBeVisible();
    let answer;
    const asked = new Promise((ok) => (answer = ok));
    await page.route(/\/v1\/admin\/(usage|capacity)\?days=7/, async (route) => {
      await asked;
      await route.fallback();
    });
    const tops = () => page.locator("main :is(h1, h2, [data-slot=card])").evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().top + scrollY)));
    const before = await tops();
    const list = page.getByRole("combobox", { name: "Periodo" });
    if (await list.isVisible()) await list.selectOption("7");
    else await page.getByRole("radio", { name: "7 giorni" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Aggiornamento…" })).toHaveCount(1);
    const figures = page.locator("main [aria-busy=true]");
    // Who looks sees a ring turn after the period, clear of its buttons and inside the page.
    const ring = page.locator("main [data-slot=period-busy]");
    await expect(ring).toBeVisible();
    await expect(ring).toHaveCSS("animation-name", "spin");
    const [buttons, column] = [await page.locator("main [data-slot=toggle-group]").boundingBox(), await figures.boundingBox()];
    // Its box as it lies, not as it turns.
    const [from, to] = await ring.evaluate((el) => {
      const [box, wide] = [el.getBoundingClientRect(), parseFloat(getComputedStyle(el).width)];
      const middle = box.left + box.width / 2;
      return [middle - wide / 2, middle + wide / 2];
    });
    expect(from - (buttons.x + buttons.width), "clear of the buttons").toBeGreaterThanOrEqual(2);
    expect(to - (column.x + column.width), "inside the page").toBeLessThanOrEqual(0.5);
    await expect(figures).toHaveCSS("opacity", "0.6");
    await expect(figures.locator("[data-slot=card]").first()).toBeVisible();
    expect(await tops()).toEqual(before);
    answer();
    await expect(figures).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: "Aggiornamento…" })).toHaveCount(0);
    await expect(ring).toHaveCount(0);
  });

test("Insights' period is a list: the ring turns in the place of its arrow", async ({ page }) => {
  await open(page, "/console/insights", { width: 390, height: 844, text: 1.25 });
  const list = page.getByRole("combobox", { name: "Periodo" });
  const sign = page.locator("[data-slot=native-select-wrapper]").filter({ has: list }).locator("svg");
  const place = () => sign.evaluate((el) => [el.classList.contains("animate-spin"), ...["insetInlineEnd", "width"].map((x) => Math.round(parseFloat(getComputedStyle(el)[x])))]);
  const [, ...where] = await place();
  let answer;
  const asked = new Promise((ok) => (answer = ok));
  await page.route(/\/v1\/admin\/insights\?.*days=7/, async (route) => {
    await asked;
    await route.fallback();
  });
  await list.selectOption("7");
  await expect.poll(place).toEqual([true, ...where]);
  answer();
  await expect.poll(place).toEqual([false, ...where]);
});

// Where the widgets are a table; narrower, each is a card.
for (const [width, height] of [
  [950, 700],
  [1526, 780],
])
  test(`${width} px, text at 125 %: who may use a widget is said on one line, also beside a long name`, async ({ page }) => {
    const long = { name: "Sportello per le pratiche edilizie e i servizi ai cittadini", allowedOrigins: ["https://servizi.example.org", "https://www.example.org"], access: "everyone" };
    await answered(page, /\/v1\/admin\/widgets$/, (all) => all.map((w) => ({ ...w, ...long })));
    await page.addInitScript(wordsIn);
    await open(page, "/console/widgets", { width, height, text: 1.25 });
    await expect(page.getByText(long.name).filter({ visible: true }).first()).toBeVisible();
    const table = page.getByRole("table");
    await expect(table).toBeVisible();
    const column = await table.locator("tr > :nth-child(4)").evaluateAll((all) => all.map((cell) => ({ says: cell.textContent, lines: window.lines(cell) })));
    expect(column[0]?.says).toBe("Chi può usarlo");
    expect(column.filter((c) => c.lines).length, "the heading and a widget at least").toBeGreaterThan(1);
    expect(column.filter((c) => c.lines > 1), JSON.stringify(column)).toEqual([]);
  });

test("Knowledge: «Prova la ricerca» is as tall as the button beside it, with its words and as an icon", async ({ page }) => {
  await open(page, "/console/knowledge", { width: 1526, height: 780 });
  const [search, add] = ["Prova la ricerca", "Aggiungi una fonte"].map((name) => page.locator("main").getByRole("button", { name }).first());
  const apart = async () => {
    const [a, b] = [await search.boundingBox(), await add.boundingBox()];
    return [a.y - b.y, a.height - b.height];
  };
  await expect.poll(apart).toEqual([0, 0]);
  // Under 640 px it is an icon, with a mouse too.
  await page.setViewportSize({ width: 600, height: 780 });
  await expect.poll(async () => (await search.boundingBox()).width).toBeLessThan(60);
  await expect.poll(apart).toEqual([0, 0]);
});

test("950 px, text at 125 %: who may use a widget leaves the address beside it its room", async ({ page }) => {
  // One with a long name and a long address among others with short ones.
  const long = { name: "Sportello telematico dell'edilizia privata e delle attività produttive", allowedOrigins: ["https://sportello-telematico.comune.example.org", "https://www.example.org"], access: "everyone" };
  await answered(page, /\/v1\/admin\/widgets$/, (all) => [all[0], { ...all[0], id: "wgt_room_long", ...long }, { ...all[0], id: "wgt_room_none", name: "Biblioteca", allowedOrigins: [], access: "signed-in" }]);
  await page.addInitScript(wordsIn);
  await open(page, "/console/widgets", { width: 950, height: 700, text: 1.25 });
  const row = page.getByRole("table").getByRole("row").filter({ hasText: long.name });
  await expect(row).toBeVisible();
  const said = (r) => r.locator("td").evaluateAll((all) => all.slice(0, 4).map((cell) => window.lines(cell)));
  const lines = await said(row);
  // The name in three lines, the address in two with «and 1 other» under it, not one more for a fixed width beside them.
  expect([lines[0] <= 3, lines[2] <= 3, lines[3]], lines.join(", ")).toEqual([true, true, 1]);
  const other = page.getByRole("table").getByRole("row").filter({ hasText: "Solo visitatori autenticati" });
  expect((await said(other))[3], "not a line for every word").toBeLessThanOrEqual(2);
});

test("820 px, text at 125 %: no column leaves a table that has room for it once its names wrap", async ({ page }) => {
  await open(page, "/console/settings", { width: 820, height: 1180, text: 1.25 });
  const keys = page.getByRole("table", { name: "Chiavi API" });
  await expect(keys).toBeVisible();
  await expect(keys.getByRole("columnheader")).toHaveText(["Nome", "Ambito", "Ultimo utilizzo"]);
  await expect(keys.locator("dl")).toHaveCount(0);
});

test("«e-mail» stands on one line at every width of a phone", async ({ page }) => {
  await open(page, "/console/settings", { width: 390, height: 844, text: 1.25 });
  for (const screen of ["forgot", "sent"]) {
    await page.goto(`/console/gallery/sign-in?screen=${screen}`);
    await expect(page.locator("main, body").first().getByText(/e-\u2060?mail/).first()).toBeVisible();
    // Each text as wide as its page and ever narrower: the word comes to the end of a line at one width or another.
    const { cut, tried } = await page.evaluate(() => {
      const [cut, nodes] = [new Set(), []];
      const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = texts.nextNode(); node; node = texts.nextNode()) if (/e-\u2060?mail/.test(node.data) && node.parentElement.checkVisibility()) nodes.push(node);
      let tried = 0;
      for (const node of nodes) {
        let block = node.parentElement;
        while (getComputedStyle(block).display.startsWith("inline")) block = block.parentElement;
        const [as, least] = [block.style.cssText, 10 * parseFloat(getComputedStyle(block).fontSize)];
        for (let width = block.getBoundingClientRect().width; width > least; width -= 2, tried++) {
          Object.assign(block.style, { boxSizing: "border-box", width: `${width}px` });
          for (const found of node.data.matchAll(/e-\u2060?mail/g)) {
            const range = document.createRange();
            range.setStart(node, found.index);
            range.setEnd(node, found.index + found[0].length);
            if (new Set([...range.getClientRects()].filter((r) => r.width > 0.5).map((r) => Math.round(r.top))).size > 1) cut.add(node.data);
          }
        }
        block.style.cssText = as;
      }
      return { cut: [...cut], tried };
    });
    expect(tried, "widths tried").toBeGreaterThan(20);
    expect(cut, screen).toEqual([]);
  }
});
