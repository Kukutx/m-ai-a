// Overview's five figures (1.0.56): their words whole and beside their icon, also at 125 % text on a small laptop, where
// five in a row cut the Italian ones; and one of something said as one, in Overview and Insights.
import { expect, openPage, signIn, test } from "./helpers.js";

/** The five figures; the page's other tiles (System health) are drawn the same way, with no icon. */
const TILES = "section.page:not(.pending) .grid>.kpi";
const FIGURE = "section.page:not(.pending) .grid:has(>a.kpi)>.kpi";
/** The figures an installation in use has; `now` changes this period's. */
const FIGURES = { conversations: 1234, engaged: 980, resolved: 742, handoffs: 57, questions: 2345, unanswered: 128, feedbackUp: 64, feedbackDown: 9 };

async function overview(page, now = {}) {
  await page.route(/\/v1\/admin\/overview\?/, async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    await route.fulfill({ response: res, json: { ...body, current: { ...body.current, ...FIGURES, ...now }, previous: { ...body.previous, ...FIGURES, conversations: 1100, resolved: 700 } } });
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
          if (tile.scrollWidth > tile.clientWidth) out.push(`«${tile.querySelector(".k").textContent}» is wider than its tile`);
        }
        return out;
      });
      expect(wrong).toEqual([]);
      const tops = await page.locator(FIGURE).evaluateAll((tiles) => tiles.map((t) => Math.round(t.getBoundingClientRect().top)));
      expect(tops.filter((t) => t === tops[0]), "figures in the first row").toHaveLength(columns);
    });
  });
}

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
