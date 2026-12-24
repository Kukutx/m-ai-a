// Overview's figures (1.0.56): their words whole and beside their icon, also at 125 % text on a small laptop, where five in
// a row cut the Italian ones; the numbers of a row on one line whatever the length of their names; the chart's numbers and dates;
// and one of something said as one.
import { expect, openPage, seed, setupAs, signIn, test, withTestDatabase } from "./helpers.js";

/** The five figures; the page's other tiles (System health) are drawn the same way, with no icon. */
const TILES = "section.page:not(.pending) .grid>.kpi";
const FIGURE = "section.page:not(.pending) .grid:has(>a.kpi)>.kpi";
/** The figures an installation in use has; `now` changes this period's. */
const FIGURES = { conversations: 1234, engaged: 980, resolved: 742, handoffs: 57, questions: 2345, unanswered: 128, feedbackUp: 64, feedbackDown: 9 };

/** The health report of the same installation: who answered in three ways, and every line a figure can have. */
const HEALTH = { answers: 2217, failed: 14, byKind: { cloud: 1986, local: 0, extractive: 217, other: 14 }, failovers: 31, extractiveNoModel: 12, extractiveBudget: 205, helperFailovers: 8, p50FirstTokenMs: 1240, p95FirstTokenMs: 4870 };

/** Signed out, with no answer mocked: overview() again. */
async function leave(page) {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.context().clearCookies();
  await page.evaluate(() => sessionStorage.clear());
}

async function overview(page, now = {}, health = {}, before = {}) {
  await page.route(/\/v1\/admin\/capacity\?/, async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    await route.fulfill({ response: res, json: { ...body, current: { ...body.current, ...HEALTH, ...health } } });
  });
  await page.route(/\/v1\/admin\/overview\?/, async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    await route.fulfill({ response: res, json: { ...body, current: { ...body.current, ...FIGURES, ...now }, previous: { ...body.previous, ...FIGURES, conversations: 1100, resolved: 700, ...before } } });
  });
  await signIn(page, { lang: "it" });
  await expect(page.locator(FIGURE)).toHaveCount(5);
}
/** The detail under each figure, by the figure's name. */
const details = (page) => page.locator(FIGURE).evaluateAll((tiles) => Object.fromEntries(tiles.map((t) => [t.querySelector(".k").textContent, t.querySelector(".small.muted").textContent])));

for (const [width, height, text, columns] of [
  [1366, 768, 16, 5],
  [1366, 768, 20, 3],
  [1093, 614, 16, 3],
  [1093, 614, 20, 3],
  [1526, 790, 16, 5],
  [1526, 790, 20, 5],
  [1920, 1080, 16, 5],
  [1920, 1080, 20, 5],
  [390, 844, 20, 1],
]) {
  test.describe(`${width} px, text at ${text} px`, () => {
    test.use({ viewport: { width, height } });

    test("no word of a figure is broken, cut or under its icon", async ({ page }) => {
      await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: text, fixed: Math.round(text * 0.8) } });
      await overview(page);
      await page.evaluate(() => document.fonts.ready);
      const wrong = await page.locator(TILES).evaluateAll((tiles) => {
        const out = [];
        for (const tile of tiles) {
          const box = tile.getBoundingClientRect();
          // The icon is drawn by the tile (look.css .kpi::before), at its top right.
          const mark = getComputedStyle(tile, "::before");
          const icon = mark.content === "none" ? null : { left: box.right - parseFloat(mark.right) - parseFloat(mark.width), right: box.right - parseFloat(mark.right), top: box.top + parseFloat(mark.top), bottom: box.top + parseFloat(mark.top) + parseFloat(mark.height) };
          const walk = document.createTreeWalker(tile, NodeFilter.SHOW_TEXT);
          for (let node = walk.nextNode(); node; node = walk.nextNode()) {
            for (const m of node.data.matchAll(/\S+/g)) {
              const range = document.createRange();
              range.setStart(node, m.index);
              range.setEnd(node, m.index + m[0].length);
              const lines = [...range.getClientRects()].filter((r) => r.width);
              if (new Set(lines.map((r) => Math.round(r.top))).size > 1) out.push(`«${m[0]}» is broken`);
              for (const r of lines) {
                if (r.right > box.right + 0.5 || r.left < box.left - 0.5) out.push(`«${m[0]}» leaves its tile`);
                if (icon && r.right > icon.left + 0.5 && r.left < icon.right - 0.5 && r.bottom > icon.top + 0.5 && r.top < icon.bottom - 0.5) out.push(`«${m[0]}» is under the icon`);
              }
            }
          }
          const parts = [...tile.children].map((el) => el.getBoundingClientRect());
          // Every pair, not neighbours only: on a phone the number stands at the side of its name and of its explanation.
          const over = (a, b) => a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
          parts.forEach((r, i) => parts.slice(0, i).forEach((q, j) => { if (over(q, r)) out.push(`«${tile.children[j].textContent}» and «${tile.children[i].textContent}» lie on each other`); }));
          if (tile.scrollWidth > tile.clientWidth) out.push(`«${tile.querySelector(".k").textContent}» is wider than its tile`);
        }
        return out;
      });
      expect(wrong).toEqual([]);
      // The numbers of a row on one line, though one name wraps and the others do not, also in «Health and forecast».
      const level = (part) => page.locator(TILES).evaluateAll((tiles, sel) => [...Map.groupBy(tiles, (t) => Math.round(t.getBoundingClientRect().top)).values()].map((row) => new Set(row.flatMap((t) => [...t.querySelectorAll(sel)].map((el) => Math.round(el.getBoundingClientRect().top)))).size), part);
      const numbers = await level(".v");
      expect(numbers.length).toBeGreaterThan(1);
      expect((await level(".delta")).filter((n) => n > 1), "rows whose comparisons are not level").toEqual([]);
      expect(numbers.filter((n) => n !== 1), "rows whose numbers are not level").toEqual([]);
      const tops = await page.locator(FIGURE).evaluateAll((tiles) => tiles.map((t) => Math.round(t.getBoundingClientRect().top)));
      expect(tops.filter((t) => t === tops[0]), "figures in the first row").toHaveLength(columns);
    });
  });
}

for (const [width, height, text] of [
  [1366, 768, 16],
  [1526, 790, 16],
  [390, 844, 20],
])
  test(`no number, «·» or short word of a figure stands alone on a line, and the figures keep the page's gap: ${width} px, text at ${text} px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: text, fixed: Math.round(text * 0.8) } });
    const none = Object.fromEntries(Object.keys(FIGURES).map((k) => [k, 0]));
    for (const now of [none, {}, { conversations: 1_234_567, questions: 2_345_678, unanswered: 128_345, feedbackUp: 64_123, feedbackDown: 9_456 }]) {
      if (now !== none) await leave(page);
      await overview(page, now);
      await page.evaluate(() => document.fonts.ready);
      const alone = await page.locator(TILES).evaluateAll((tiles) => tiles.flatMap((tile) => [...tile.querySelectorAll(".k, .v, .small, .delta, li")].flatMap((el) => {
        const lines = [];
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let node = walk.nextNode(); node; node = walk.nextNode())
          for (const m of node.data.matchAll(/\S+/g)) {
            const range = document.createRange();
            range.setStart(node, m.index);
            range.setEnd(node, m.index + m[0].length);
            const { bottom } = range.getBoundingClientRect();
            const line = lines.find((l) => Math.abs(l.bottom - bottom) < 4);
            if (line) line.words.push(m[0]);
            else lines.push({ bottom, words: [m[0]] });
          }
        return lines.length > 1 ? lines.filter((l) => l.words.length === 1 && (l.words[0].length < 5 || /\d/.test(l.words[0]))).map((l) => `${el.textContent}: «${l.words[0]}»`) : [];
      })));
      expect(alone).toEqual([]);
      // From the figures down, every part of the page is as far from the next.
      const gaps = await page.locator("section.page:not(.pending) .content").evaluate((el) => {
        const parts = [...el.children].filter((c) => c.offsetHeight).map((c) => ({ figures: c.matches(".figures"), box: c.getBoundingClientRect() }));
        return parts.slice(1).map((p, i) => Math.round(p.box.top - parts[i].box.bottom)).slice(parts.findIndex((p) => p.figures));
      });
      expect(gaps.length).toBeGreaterThan(1);
      expect(new Set(gaps).size, `the gaps: ${gaps}`).toBe(1);
    }
  });

test("on a phone a figure with nothing to compare with ends under its last line, as the others do", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
  // No rating in the time before: the last figure has no comparison.
  await overview(page, {}, {}, { feedbackUp: 0, feedbackDown: 0 });
  await expect(page.locator(FIGURE).last().locator(".delta")).toHaveCount(0);
  // The five with a frame of their own, then the rows of a card (System health, with no frame): each like its neighbours.
  const under = await page.locator(TILES).evaluateAll((tiles) => [...Map.groupBy(tiles, (t) => t.parentElement).values()].map((all) => all.map((t) => Math.round(t.getBoundingClientRect().bottom - t.lastElementChild.getBoundingClientRect().bottom))));
  expect(under.length).toBeGreaterThan(1);
  for (const room of under) expect(new Set(room).size, `room under the last line: ${room}`).toBe(1);
});

for (const [width, height, text] of [
  [1366, 768, 16],
  [768, 1024, 20],
  [390, 844, 20],
])
  test(`«Model types» says in a word which model is not configured, and a long name stays in its card: ${width} px, text at ${text} px`, async ({ page }) => {
    const model = (id, over) => ({ id, provider: "openai", model: id, available: true, vision: false, connected: true, ...over });
    await page.route(/\/v1\/admin\/models$/, async (route) => {
      const res = await route.fetch();
      const [first, ...rest] = await res.json();
      const deployments = [model("model-ready", { vision: true }), model("model-without-key", { available: false }), model("a-made-up-publisher/a-model-with-a-long-name-and-a-date-2026-01-01", { available: false, vision: true })];
      await route.fulfill({ response: res, json: [{ ...first, deployments }, ...rest] });
    });
    await page.setViewportSize({ width, height });
    await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: text, fixed: Math.round(text * 0.8) } });
    await signIn(page, { lang: "it" });
    const table = page.locator("section.page:not(.pending) table.model-types");
    await table.evaluate((el) => {
      el.closest("details").open = true;
      for (const b of el.querySelectorAll("button.row-head[aria-expanded=false]")) b.click();
    });
    const marks = table.locator("tbody>tr").first().locator("td:last-child>.badge");
    await expect(marks).toHaveText([
      "model-ready · supporta le immagini, disponibile",
      "model-without-key · non configurato",
      "a-made-up-publisher/a-model-with-a-long-name-and-a-date-2026-01-01 · supporta le immagini · non configurato",
    ]);
    // Seen, not only read aloud: all but the state of the one that works, which is as before.
    expect(await marks.nth(1).evaluate((el) => el.querySelectorAll("*").length)).toBe(0);
    await expect(marks.nth(1)).toBeVisible();
    const card = await table.evaluate((el) => {
      const box = el.closest("details");
      const edge = box.getBoundingClientRect().right;
      return { sideways: box.scrollWidth - box.clientWidth, out: [...el.querySelectorAll(".badge")].filter((b) => b.getBoundingClientRect().right > edge).length };
    });
    expect(card).toEqual({ sideways: 0, out: 0 });
  });

test("one conversation, one question and one rating are said as one", async ({ page }) => {
  await overview(page, { conversations: 1, engaged: 1, resolved: 1, handoffs: 0, questions: 1, unanswered: 1, feedbackUp: 1, feedbackDown: 0 });
  expect(await details(page)).toEqual({
    Conversazioni: "1 domanda",
    "Risolte dall'assistente": "1 su 1 conversazione con una risposta",
    "Passate a un operatore": "0% delle conversazioni",
    "Domande senza risposta": "1 su 1 domanda senza risposta",
    "Valutazioni positive": "Utili: 1 · non utili: 0",
  });
});

test("several are said as several", async ({ page }) => {
  await overview(page, { engaged: 7, resolved: 1, questions: 9, unanswered: 1, feedbackUp: 2, feedbackDown: 1 });
  expect(await details(page)).toMatchObject({
    "Risolte dall'assistente": "1 su 7 conversazioni con una risposta",
    "Domande senza risposta": "1 su 9 domande senza risposta",
    "Valutazioni positive": "Utili: 2 · non utili: 1",
  });
});

test("a few ratings are counted, not shared out, and called neither better nor worse; Insights says the same figures by the same names", async ({ page }) => {
  await page.route(/\/v1\/admin\/insights\?/, async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), ...FIGURES, satisfaction: 0.75, feedbackUp: 3, feedbackDown: 1, resolution: { engaged: FIGURES.engaged, resolved: FIGURES.resolved, rate: FIGURES.resolved / FIGURES.engaged, handedOff: 0, downvoted: 1, noKnowledge: 0 } } });
  });
  await overview(page, { feedbackUp: 3, feedbackDown: 1 });
  const ratings = page.locator(FIGURE).last();
  await expect(ratings.locator(".k")).toHaveText("Valutazioni positive");
  await expect(ratings.locator(".v")).toHaveText("3 su 4");
  // It says why, as the new console does.
  await expect(ratings.locator(".delta")).toHaveText("troppo poche valutazioni per un confronto");
  await expect(ratings.locator(".delta")).not.toHaveClass(/up|down/);
  const said = await page.locator(FIGURE).evaluateAll((tiles) => Object.fromEntries(tiles.map((t) => [t.querySelector(".k").textContent, t.querySelector(".v").textContent])));
  await ratings.click();
  await expect(page).toHaveURL(/#\/insights/);
  const tiles = page.locator("section.page:not(.pending) .grid>.stat");
  await expect(tiles.first()).toBeVisible();
  const read = await tiles.evaluateAll((all) => Object.fromEntries(all.map((t) => [t.querySelector(".k").textContent, t.querySelector(".v").textContent])));
  // Insights adds the share of the conversations to the number of those handed to a person.
  for (const [name, value] of Object.entries(said)) expect(read[name], name).toMatch(new RegExp(`^${value.replace(".", "\\.")}( \\(\\d+%\\))?$`));
});

test("the chart of the days: whole numbers on its lines, a date under its own bar", async ({ page }) => {
  let days = [];
  await page.route(/\/v1\/admin\/overview\?/, async (route) => {
    const res = await route.fetch();
    const daily = days.map((conversations, i) => ({ date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), conversations, resolved: 0, handoffs: 0 }));
    await route.fulfill({ response: res, json: { ...(await res.json()), daily } });
  });
  await signIn(page);
  for (const [counts, scale, dates] of [
    [[0, 1, 0, 0, 0, 0, 1], ["0", "1"], 7],
    [[0, 0, 3, 0, 0, 0, 3], ["0", "1", "2", "3"], 7],
    [[9, 4, 0, 0, 0, 1, 2], ["0", "5", "10"], 7],
    [Array.from({ length: 30 }, (_, i) => i + 12), ["0", "20", "40", "60"], 6],
    [Array.from({ length: 90 }, () => 100), ["0", "50", "100"], 6],
  ]) {
    days = counts;
    await openPage(page, "insights");
    await openPage(page, "overview");
    const chart = page.locator("section.page:not(.pending) .chart-wrap");
    await expect(chart.locator(".chart-scale>span")).toHaveText(scale);
    await expect(chart.locator(".chart-ticks>span:visible")).toHaveCount(dates);
    const off = await chart.evaluate((el) => {
      const cols = [...el.querySelectorAll(".chart .hit")].map((c) => c.getBoundingClientRect()).map((b) => (b.left + b.right) / 2);
      const middle = (b) => (b.left + b.right) / 2;
      const names = [...el.querySelectorAll(".chart .col")].map((c) => c.getAttribute("aria-label").split(":")[0]);
      return [...el.querySelectorAll(".chart-ticks>span")].map((t) => Math.abs(middle(t.getBoundingClientRect()) - cols[names.indexOf(t.textContent)]));
    });
    expect(Math.max(...off)).toBeLessThan(1);
    // Each number on its line, and no bar above the last one.
    const lines = await chart.evaluate((el) => {
      const y = (all) => all.map((x) => x.getBoundingClientRect()).map((b) => (b.top + b.bottom) / 2).sort((a, b) => a - b);
      const top = el.querySelector(".chart").getBoundingClientRect().top;
      return { numbers: y([...el.querySelectorAll(".chart-scale>span")]), lines: y([...el.querySelectorAll(".chart .axis")]), over: Math.max(...[...el.querySelectorAll(".chart .bar")].map((b) => top - b.getBoundingClientRect().top)) };
    });
    expect(lines.lines).toHaveLength(scale.length);
    lines.numbers.forEach((n, i) => expect(Math.abs(n - lines.lines[i]), `${scale} at ${i}`).toBeLessThan(1.5));
    expect(lines.over).toBeLessThan(1);
  }
});

for (const text of [16, 20]) {
  test(`a number of millions stays whole and inside its tile at any width, and no tile scrolls: text at ${text} px`, async ({ page }) => {
    test.slow(); // over a hundred widths
    await page.setViewportSize({ width: 1366, height: 768 });
    await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: text, fixed: Math.round(text * 0.8) } });
    await overview(page, { conversations: 1_234_567, handoffs: 112_345, questions: 2_345_678 }, { answers: 2_217_345 });
    await page.evaluate(() => document.fonts.ready);
    await expect(page.locator(FIGURE).first().locator(".v")).toHaveText("1.234.567");
    const wrong = [];
    for (let width = 360; width <= 1700; width += 10) {
      await page.setViewportSize({ width, height: 768 });
      const seen = await page.locator(TILES).evaluateAll((tiles) => tiles.flatMap((tile) => {
        const range = document.createRange();
        range.selectNodeContents(tile.querySelector(".v"));
        const [box, ...more] = range.getClientRects();
        const name = tile.querySelector(".v").textContent;
        return [more.length && `${name} is broken`, box.right > tile.getBoundingClientRect().right + 0.5 && `${name} leaves its tile`, getComputedStyle(tile).overflowX !== "visible" && `${name}: its tile scrolls`].filter(Boolean);
      }));
      if (seen.length) wrong.push(`${width} px: ${seen.join(", ")}`);
    }
    expect(wrong).toEqual([]);
  });
}

test("the chart fills its card beside a list up to a height that reads as a chart, a long list goes across under it, and a phone keeps its height", async ({ page }) => {
  let listed = 5;
  let talks = true;
  // Only the servers below need attention, not that this database's administrator has no account.
  await setupAs(page, () => true);
  await page.route(/\/v1\/admin\/(readiness|mcp-servers)(\?|$)/, (route) => route.fulfill({ json: route.request().url().includes("readiness") ? { items: [] } : [] }));
  await page.route(/\/v1\/admin\/overview\?/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const daily = Array.from({ length: 7 }, (_, i) => ({ date: `2026-12-${10 + i}`, conversations: talks ? 4 + i : 0, resolved: 0, handoffs: 0 }));
    const mcp = Array.from({ length: listed }, (_, i) => ({ id: `mcp_${i}`, name: `Diary of the offices ${i + 1}`, error: "ENOTFOUND diary.invalid" }));
    const none = { waitingHandoffs: 0, knowledgeGaps: 0, downvoted: 0, failedAnswers: 0, failedSources: [], expiringModels: [], pausedWidgets: [], nobodyAlerted: false };
    await route.fulfill({ response, json: { ...body, daily, attention: { ...body.attention, ...none, failedMcpServers: mcp } } });
  });
  await page.setViewportSize({ width: 1526, height: 790 });
  await signIn(page);
  await openPage(page, "overview");
  const card = page.locator("section.page:not(.pending) .split>.card").first();
  const room = () => card.evaluate((el) => ({ card: el.getBoundingClientRect().height, chart: el.querySelector(".chart").getBoundingClientRect().height, under: el.getBoundingClientRect().bottom - el.querySelector(".chart-ticks").getBoundingClientRect().bottom }));
  const wide = await room();
  expect(wide.chart, JSON.stringify(wide)).toBeGreaterThan(200);
  expect(wide.under, JSON.stringify(wide)).toBeLessThan(40);
  // Why, in the console's words, not the server's.
  const list = page.locator("section.page:not(.pending) .attention");
  await expect(list).toContainText("The server could not be reached, or it did not answer as an MCP server.");
  await expect(list).not.toContainText("ENOTFOUND");
  // Never taller than a chart reads, whatever the list, the window and the size of the text.
  for (const [width, height, text] of [[1024, 768, "100%"], [1366, 768, "200%"], [1920, 1080, "100%"]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate((size) => (document.documentElement.style.fontSize = size), text);
    expect((await room()).chart, `${width} px, ${text}`).toBeLessThan(height * 0.62);
  }
  await page.evaluate(() => (document.documentElement.style.fontSize = ""));
  // Ten things to look at: across the page under the chart, so nothing beside them stays empty.
  listed = 10;
  await page.setViewportSize({ width: 1526, height: 790 });
  await openPage(page, "webhooks");
  await openPage(page, "overview");
  await expect(list.locator(">li")).toHaveCount(10);
  const [chart, things] = await page.locator("section.page:not(.pending) .split>.card").evaluateAll((all) => all.map((el) => el.getBoundingClientRect()).map((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom })));
  expect([chart.left, chart.right]).toEqual([things.left, things.right]);
  expect(things.top).toBeGreaterThan(chart.bottom);
  // No conversations: a sentence, in a card its size beside a long list too.
  [talks, listed] = [false, 6];
  await openPage(page, "webhooks");
  await openPage(page, "overview");
  await expect(card).toContainText("No conversations in this period yet.");
  expect((await card.boundingBox()).height).toBeLessThan(200);
  talks = true;
  await openPage(page, "webhooks");
  await openPage(page, "overview");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(async () => Math.round((await room()).chart)).toBe(150);
});

test("who answered is a figure as the others: the most used kind's share, the other kinds under it", async ({ page }) => {
  await overview(page);
  const who = page.locator(TILES).filter({ hasText: "Chi ha risposto" });
  await expect(who.locator(".v")).toHaveText("90%");
  await expect(who.locator(".small.muted").first()).toHaveText("Modello cloud");
  await expect(who.locator("li")).toHaveText([/^Solo citazioni\s*10%$/, /^Non più configurato\s*1%$/]);
});

test("the daily limit the provider set for the whole organization stands with the widgets' own, and is said when it is used up", async ({ page }) => {
  const resetsAt = new Date(new Date().setUTCHours(24, 0, 0, 0)).toISOString();
  const site = { widgetId: "wgt_e2e_limit", widgetName: "Sito dei limiti", budget: 50_000, budgetFrom: "widget", usedToday: 10_000, usedUp: false, resetsAt, runsOutAt: null, averageDaily: 9_000, averageShare: 0.18, daysToBudget: null };
  let ceiling = { limit: 100_000, usedToday: 82_000, usedUp: false, resetsAt, runsOutAt: null, averageDaily: 40_000 };
  await page.route(/\/v1\/admin\/capacity\?/, async (route) => {
    const response = await route.fetch();
    const alerts = ceiling.usedUp ? [{ code: "ceiling_used_up", severity: "critical", params: { ceiling: ceiling.limit, used: ceiling.usedToday, resetsAt }, target: null }] : [];
    await route.fulfill({ response, json: { ...(await response.json()), budgets: [site], ceiling, alerts } });
  });
  await signIn(page, { lang: "it" });
  const shown = page.locator("section.page:not(.pending)");
  const tile = shown.locator(".kpi").filter({ hasText: "Limite giornaliero di token" });
  const rows = () => shown.locator("details.health-details").evaluate((el) => {
    el.open = true;
    return [...[...el.querySelectorAll("table")].at(-1).querySelectorAll("tbody>tr")].map((r) => [...r.cells].slice(0, 3).map((c) => c.textContent));
  });
  await expect(tile.locator(".v")).toHaveText("82%");
  await expect(tile).toContainText("Tutta l'organizzazione: 82.000 di 100.000 token oggi");
  expect(await rows()).toEqual([
    ["Per tutta l'organizzazione", expect.stringContaining("82.000"), "Basta per la giornata"],
    ["Sito dei limiti", expect.stringContaining("10.000"), "Basta per la giornata"],
  ]);
  for (const [now, figure] of [
    [{ ...ceiling, usedToday: 101_000, usedUp: true }, "101%"],
    // Somebody limited to some sites is told so without the figures, which count every site.
    [{ ...ceiling, limit: null, usedToday: null, usedUp: true, averageDaily: null }, "100%"],
  ]) {
    ceiling = now;
    await openPage(page, "webhooks");
    await openPage(page, "overview");
    await expect(tile.locator(".v")).toHaveText(figure);
    await expect(tile).toContainText("Esaurito: solo citazioni fino al ripristino");
    await expect(shown).toContainText("La tua organizzazione ha esaurito il limite di token di oggi");
    expect(await rows()).toEqual([
      ["Per tutta l'organizzazione", now.limit === null ? "—" : expect.stringContaining("101.000"), expect.stringContaining("Esaurito fino al ripristino")],
      ["Sito dei limiti", expect.stringContaining("10.000"), expect.stringContaining("Solo citazioni fino al ripristino")],
    ]);
  }
});

// «Needs attention» says a failing knowledge source and MCP server in the person's words, the same sentences as the pages
// it leads to and «Health and forecast»; the server's own text (English, for whoever runs the server) stays on those
// pages under «Technical details».
test("Needs attention says a failing source and MCP server in the person's language, without the server's own text", async ({ page }) => {
  const sourceError = "the site does not answer at https://example.org/ (the name was not found), so no page was read and nothing changed";
  const mcpError = "The server could not be reached (ENOTFOUND): check the address and that the server is online.";
  await page.route(/\/v1\/admin\/overview\?/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const failedSources = [{ id: "src_e2e", name: "Sito informativo e2e", error: sourceError }];
    const failedMcpServers = [{ id: "mcp_e2e", name: "Agenda degli uffici e2e", error: mcpError }];
    await route.fulfill({ response, json: { ...body, attention: { ...body.attention, failedSources, failedMcpServers } } });
  });
  await signIn(page, { lang: "it" });
  await openPage(page, "overview");
  const card = page.locator("section.page:not(.pending) .card").filter({ has: page.getByRole("heading", { name: "Da controllare", exact: true }) });
  await expect(card.getByRole("link", { name: "Aggiornamento della fonte non riuscito: Sito informativo e2e", exact: true })).toBeVisible();
  await expect(card.getByRole("link", { name: "Server MCP non raggiungibile: Agenda degli uffici e2e", exact: true })).toBeVisible();
  await expect(card).toContainText("Apri Base di conoscenza e usa Aggiorna ora; se non riesce di nuovo, verifica che il sito o l'API siano raggiungibili.");
  await expect(card).toContainText("Non è stato possibile raggiungere il server, oppure non ha risposto come un server MCP.");
  const text = await card.innerText();
  expect(text).not.toContain(sourceError);
  expect(text).not.toContain(mcpError);
  expect(text).not.toMatch(/ENOTFOUND|could not be reached|does not answer|nothing changed/);
});

// The server's own answer (1.0.59), nothing stubbed: why the MCP server does not connect is one sentence, on Overview as on
// the page it leads to.
test("Needs attention says why an MCP server does not connect, as its page does", async ({ page, request }) => {
  const headers = { authorization: `Bearer ${seed().adminKey}` };
  const title = `Agenda ${Date.now().toString(36)}`;
  const made = await request.post("/v1/admin/mcp-servers", { headers, data: { name: `agenda${Date.now() % 100000}`, title, url: "http://127.0.0.1:9/mcp" } });
  expect(made.status(), await made.text()).toBe(201);
  const { id } = await made.json();
  try {
    await signIn(page, { lang: "it" });
    const shown = page.locator("section.page:not(.pending)");
    for (const [code, why] of [
      ["timeout", "Il server di destinazione non ha risposto in tempo."],
      ["tls", "La connessione sicura non è riuscita: il certificato del server di destinazione non è valido."],
    ]) {
      await withTestDatabase((sql) => sql`UPDATE mcp_servers SET last_error_code = ${code} WHERE id = ${id}`);
      await openPage(page, "mcp");
      await expect(shown.locator("tr", { hasText: title }).locator(".bad").first()).toContainText(why);
      await openPage(page, "overview");
      await expect(shown.locator(".attention>li", { hasText: title })).toContainText(why);
    }
  } finally {
    await request.delete(`/v1/admin/mcp-servers/${id}`, { headers });
  }
});
