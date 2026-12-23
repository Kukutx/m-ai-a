// Insights measured in a browser (its look review of 1.0.56): on a tablet and wider, the period, the site and the
// assistant are three selects of one height and one width on one row; on a phone the period and an icon button beside it,
// which folds the other two out. Its cards are as tall as their own content, in two columns from 56rem of the page's
// width, neither running on beside an empty one. A top question, its bar, its count and its button are one row, with no
// gap wider than a third of the page. The topics' table breaks no word inside, and a long suggested article does not
// make a row a screen tall. Nothing moves by itself, nor beside a control that is pressed.
// The rules without a browser: apps/console/test/conversations-insights.test.tsx.
import { devices } from "@playwright/test";
import { clearSignInLimits, expect, nextKeyField, seed, settled, test } from "./helpers.js";
import { preview } from "./preview.js";

const OPENER = /^(Open the menu|Apri il menu)$/;
const PAGES = /^(Pages|Pagine)$/;
const device = ({ defaultBrowserType: _browser, ...use }) => use;

test.beforeEach(() => clearSignInLimits(preview.database));

const now = new Date().toISOString();
const ask = (i) =>
  [
    "Quali documenti servono per rinnovare la carta d'identità elettronica di un minorenne e chi deve accompagnarlo allo sportello?",
    "Orari della biblioteca?",
    "Il modulo https://www.comune.example.it/servizi/anagrafe/modulistica/richiesta-carta-identita-elettronica.pdf non si apre: dove lo trovo?",
    "Come pago la mensa?",
    "Posso prenotare un appuntamento per la tessera elettorale?",
    "Dove si buttano gli ingombranti?",
    "Quando apre la piscina comunale?",
  ][i % 7];
const list = (n, make) => Array.from({ length: n }, (_, i) => make(i));
const POINTS = [
  "Indicare dove consultare il calendario aggiornato degli eventi (pagina web o canale ufficiale) e come filtrare per periodo.",
  "Spiegare che il calendario mostra data, orario, luogo e descrizione di ogni evento.",
  "Elencare le tipologie di eventi pubblicati (manifestazioni, iniziative culturali, servizi per famiglie) e come cercarle.",
  "Precisare che gli eventi possono essere annullati o modificati e come avere conferma.",
  "Fornire i riferimenti di contatto (email, telefono e orari di apertura al pubblico).",
  "Chiarire che per organizzare un evento serve presentare richiesta di patrocinio.",
];

/** The page's data, whatever the database holds: lists longer than their first rows, long questions, two sites and assistants. */
async function filled(page, { rated = 3 } = {}) {
  await page.route("**/v1/admin/insights?*", async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    await route.fulfill({
      response: res,
      json: {
        ...body,
        satisfaction: 13 / 16,
        feedbackUp: 13,
        feedbackDown: 3,
        quotesWithheld: undefined,
        knowledgeGaps: [...list(7, (i) => ({ question: ask(i), count: 9 - i, lastAskedAt: now })), ...list(4, (i) => ({ question: ask(i + 2), count: 12 - 3 * i, lastAskedAt: now, answer: { sourceId: "s", answerId: `a${i}`, at: now } }))],
        topQuestions: list(8, (i) => ({ question: ask(i), count: 24 - 3 * i })),
        downvoted: list(rated, (i) => ({ conversationId: `c${i}`, messageId: `m${i}`, question: ask(i), answer: "La biblioteca è aperta dal lunedì al venerdì, dalle 9 alle 18.", comment: i ? null : "Non è quello che ho chiesto", createdAt: now })),
        tools: [{ name: "search_events", calls: 41, errors: 2 }, { name: "book_appointment", calls: 7, errors: 0 }],
        guardrails: [{ kind: "topic", count: 5 }, { kind: "injection", count: 1 }],
        searches: { count: 60, withoutResults: 9, gaps: list(3, (i) => ({ question: ask(i + 3), count: 3 - i, lastAskedAt: now })) },
      },
    });
  });
  await page.route("**/v1/admin/insights/topics", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const topic = (name, outline) => ({
      name,
      questions: 17,
      conversations: 15,
      unanswered: 3,
      downvoted: 2,
      handoffs: 1,
      problemRate: 0.4,
      examples: ["Quando sono gli eventi di questo mese?", "Il calendario degli eventi è aggiornato?"],
      relatedDocuments: [{ id: "d1", title: "Calendario delle manifestazioni" }],
      suggestion: outline.length ? { action: "create", title: `Guida a ${name}`, outline } : null,
    });
    const report = { id: "rep_e2e_look", assistantId: null, days: 30, from: now, to: now, status: "completed", trigger: "manual", method: "model", questionCount: 40, topics: [topic("Eventi e manifestazioni", POINTS), topic("Appuntamenti", POINTS.slice(0, 2)), topic("Autocertificazioni e internazionalizzazione", [])], summary: null, error: null, createdAt: now, completedAt: now };
    await route.fulfill({ json: { items: [report] } });
  });
  for (const [path, make] of [
    ["**/v1/admin/widgets", (one, i) => ({ ...one, id: i ? `${one.id}-${i}` : one.id, name: ["Sito istituzionale", "Portale dei servizi per le imprese e i cittadini"][i] })],
    ["**/v1/admin/assistants", (one, i) => ({ ...one, id: i ? `${one.id}-${i}` : one.id, name: ["Sportello", "Ufficio relazioni con il pubblico"][i] })],
  ])
    await page.route(path, async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const res = await route.fetch();
      const [one] = await res.json();
      await route.fulfill({ response: res, json: [0, 1].map((i) => make(one, i)) });
    });
}

async function openInsights(page) {
  await page.addInitScript(() => localStorage.setItem("m-ai-a-console-lang", "it"));
  await page.goto("/console/overview");
  const field = await nextKeyField(page);
  await field.fill(seed(preview.state).adminKey);
  await field.press("Enter");
  await expect(field).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  if (await page.getByRole("button", { name: OPENER }).isVisible()) await page.getByRole("button", { name: OPENER }).click();
  await settled(page, async () => {
    await page.getByRole("navigation", { name: PAGES }).locator('a[href="/console/insights"]').click();
    await expect(page.getByRole("heading", { level: 1, name: "Analisi" })).toBeVisible();
  });
  await expect(page.locator("main [role=status][aria-label]")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Domande più frequenti" })).toBeVisible();
}

const card = (page, title) => page.locator('main [data-slot="card"]').filter({ has: page.getByRole("heading", { name: title, exact: true }) });

/** The lists of visitors' questions, and whether a row has a count. */
const QUESTION_LISTS = [
  ["Lacune nei contenuti", true],
  ["Ricerche senza risultati (9 su 60 ricerche)", true],
  ["Risposte valutate non utili", false],
];

/** For each open row in sight: the question's share of its width, whether its date is under it, and its count on that line. */
const questionRows = (list) =>
  list.getByRole("listitem").evaluateAll((all) =>
    all.map((row) => {
      const box = (el) => el.getBoundingClientRect();
      const [question, ...rest] = row.querySelectorAll("p");
      const date = rest.find((p) => /\d\d:\d\d$/.test(p.textContent));
      const badge = row.querySelector("[data-slot=badge]");
      const middle = (r) => r.top + r.height / 2;
      return {
        share: box(question).width / box(row).width,
        dateUnder: box(date).top >= box(question).bottom,
        count: badge ? { level: Math.abs(middle(box(badge)) - middle(box(date))) <= 2, beside: box(badge).left >= box(date).right && box(badge).left - box(date).right < 24 } : null,
      };
    }),
  );

/** The dates with a time in sight whose two parts stand on two lines. */
const parted = (page) =>
  page.locator("main").evaluate((main) => {
    const out = [];
    let seen = 0;
    const walk = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode())
      for (const m of n.data.matchAll(/\d{1,2}\/\d{1,2}\/\d{4},\s\d{2}:\d{2}/g)) {
        const range = document.createRange();
        range.setStart(n, m.index);
        range.setEnd(n, m.index + m[0].length);
        const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
        if (lines) seen++;
        if (lines > 1) out.push(n.data);
      }
    return { seen, out };
  });

/** Where every card, row, control and picture of the page is, frame after frame: the kinds of frame seen (one: nothing moved). */
const frames = (page, n = 60) =>
  page.evaluate(
    (n) =>
      new Promise((done) => {
        const seen = new Set();
        const at = () =>
          [...document.querySelectorAll('main [data-slot="card"], main li, main button, main select, main svg, main tr')]
            .map((el) => {
              const r = el.getBoundingClientRect();
              return [r.x, r.y, r.width, r.height].map((v) => Math.round(v * 10) / 10).join(",");
            })
            .join(";");
        const next = (left) => {
          seen.add(at());
          if (left) requestAnimationFrame(() => next(left - 1));
          else done(seen.size);
        };
        requestAnimationFrame(() => next(n));
      }),
    n,
  );

for (const [name, use] of [
  ["an iPad upright (768 px)", device(devices["iPad Mini"])],
  ["an iPad sideways (1024 px)", device(devices["iPad Mini landscape"])],
  ["1366 px", { viewport: { width: 1366, height: 768 } }],
  ["1920 px", { viewport: { width: 1920, height: 1080 } }],
]) {
  test.describe(`Insights on ${name}`, () => {
    test.use(use);

    test("the period, the site and the assistant: three selects alike on one row", async ({ page }) => {
      await filled(page);
      await openInsights(page);
      const boxes = await Promise.all(["Periodo", "Sito", "Assistente"].map((n) => page.getByRole("combobox", { name: n, exact: true }).boundingBox()));
      for (const b of boxes.slice(1)) {
        expect(Math.abs(b.y - boxes[0].y), JSON.stringify(boxes)).toBeLessThanOrEqual(1);
        expect(Math.abs(b.height - boxes[0].height), JSON.stringify(boxes)).toBeLessThanOrEqual(1);
        expect(Math.abs(b.width - boxes[0].width), JSON.stringify(boxes)).toBeLessThanOrEqual(1);
      }
      await expect(page.getByRole("button", { name: /^Filtri/ })).toBeHidden();
    });

    test("the three lists of questions read alike: the question has most of its row, and under it its count beside its date", async ({ page }) => {
      await filled(page);
      await openInsights(page);
      for (const [title, counted] of QUESTION_LISTS) {
        const seen = await questionRows(card(page, title));
        expect(seen.length, title).toBeGreaterThan(0);
        for (const x of seen) {
          expect(x.share, `${title}: ${JSON.stringify(seen)}`).toBeGreaterThan(0.75);
          expect(x.dateUnder, `${title}: ${JSON.stringify(seen)}`).toBe(true);
          if (counted) expect(x.count, `${title}: ${JSON.stringify(seen)}`).toMatchObject({ level: true, beside: true });
        }
      }
    });
  });
}

test.describe("Insights on a phone, the text at 125 %", () => {
  test.use({ ...device(devices["Pixel 7"]), viewport: { width: 390, height: 844 }, screen: { width: 390, height: 844 } });

  for (const text of [1, 1.25])
    test(`the period and an icon button beside it, which folds out the site and the assistant, text at ${text * 100} %`, async ({ page }) => {
      await filled(page);
      await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 16 * text, fixed: Math.round(13 * text) } });
      await openInsights(page);
      const period = page.getByRole("combobox", { name: "Periodo" });
      const filters = page.getByRole("button", { name: "Filtri", exact: true });
      const [p, b] = await Promise.all([period.boundingBox(), filters.boundingBox()]);
      expect(Math.abs(p.y + p.height / 2 - (b.y + b.height / 2))).toBeLessThanOrEqual(1);
      expect(b.x).toBeGreaterThan(p.x + p.width);
      await expect(page.getByRole("combobox", { name: "Sito" })).toBeHidden();
      await filters.click();
      const site = page.getByRole("combobox", { name: "Sito" });
      await expect(site).toBeVisible();
      await site.selectOption({ index: 1 });
      await page.getByRole("button", { name: "Filtri (1)" }).click();
      // Folded, the site chosen is a chip that takes it off, and the button has the focus back.
      const chip = page.getByRole("button", { name: /^Rimuovi il filtro «Sito: / });
      const { x, width } = await chip.boundingBox();
      expect(x + width, "a long name is cut inside the chip, its × in sight").toBeLessThanOrEqual(b.x + b.width + 0.5);
      await chip.click();
      await expect(page.getByRole("button", { name: "Filtri", exact: true })).toBeFocused();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
      expect(await frames(page)).toBe(1);
    });

  test("the figures inside their tiles, at one size; a question with its count beside it; a frequent one's menu on the bar's line", async ({ page }) => {
    await filled(page);
    await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
    await openInsights(page);
    const tiles = await page.locator("main .tile-grid [data-slot=card]").evaluateAll((all) =>
      all.map((c) => {
        // Its words, its «?» and its ring: not the boxes that hold them.
        const words = [];
        const walk = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          const range = document.createRange();
          range.selectNodeContents(n);
          words.push(...range.getClientRects());
        }
        const rects = [...words, ...[...c.querySelectorAll("button, svg")].map((x) => x.getBoundingClientRect())].filter((r) => r.width > 0);
        return { name: c.querySelector("[data-slot=card-description]").textContent, over: Math.round(Math.max(...rects.map((r) => r.right)) - c.getBoundingClientRect().right), size: getComputedStyle(c.querySelector("[data-slot=card-title]")).fontSize };
      }),
    );
    expect(tiles.length).toBe(6);
    expect(tiles.filter((x) => x.over > -8), "words or icons on a tile's edge").toEqual([]);
    expect([...new Set(tiles.map((x) => x.size))], JSON.stringify(tiles)).toHaveLength(1);
    const lines = await page.locator("main .tile-grid").evaluate((grid, text) => {
      const walk = document.createTreeWalker(grid, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const at = n.data.indexOf(text);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(n, at);
        range.setEnd(n, at + text.length);
        return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
      }
      return 0;
    }, "non utili: 3");
    expect(lines, "«non utili: 3» on one line").toBe(1);

    // How far a row's count is from the middle of what it stands beside; a gap's stands with its date, by the buttons.
    const off = (title, by) => card(page, title).getByRole("listitem").evaluateAll((all, by) => all.map((row) => {
      const [a, b] = ["[data-slot=badge]", by].map((s) => row.querySelector(s).getBoundingClientRect()).map((r) => r.top + r.height / 2);
      return Math.round(Math.abs(a - b));
    }), by);
    for (const [title, by, most] of [["Lacune nei contenuti", "[data-slot=row-actions]", 20], ["Ricerche senza risultati (9 su 60 ricerche)", "p:not([title])", 20], ["Domande più frequenti", "[data-slot=row-actions]", 2]]) {
      const found = await off(title, by);
      expect(found.length, title).toBeGreaterThan(0);
      expect(Math.max(...found), `${title}: ${JSON.stringify(found)}`).toBeLessThanOrEqual(most);
    }
    // «Add to suggested questions» has no icon that says it alone: here it is in the menu, in words.
    const top = card(page, "Domande più frequenti").getByRole("listitem").first().getByRole("button");
    await expect(top).toHaveCount(1);
    await expect(top).toHaveAccessibleName(/^Altre azioni per /);
    await expect(top).toHaveText("");
  });
});

for (const [width, height] of [
  [360, 780],
  [950, 700],
  [1526, 780],
])
  test(`${width} px, the text at 125 %: the bars of the frequent questions are all as long, each row's button on its bar's line`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await filled(page);
    await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
    await openInsights(page);
    const rows = await card(page, "Domande più frequenti").getByRole("listitem").evaluateAll((all) =>
      all.map((li) => {
        const [bar, count, actions] = ["[aria-hidden=true]:has(> [style])", "[data-slot=badge]", "[data-slot=row-actions]"].map((s) => li.querySelector(s).getBoundingClientRect());
        return { from: Math.round(bar.left), to: Math.round(bar.right), count: Math.round(count.left), off: Math.round(Math.max(Math.abs(count.top + count.height / 2 - bar.top - bar.height / 2), Math.abs(actions.top + actions.height / 2 - bar.top - bar.height / 2))) };
      }),
    );
    expect(rows.length).toBeGreaterThan(2);
    for (const k of ["from", "to", "count"]) expect(new Set(rows.map((r) => r[k])).size, `${k}: ${JSON.stringify(rows)}`).toBe(1);
    expect(Math.max(...rows.map((r) => r.off)), JSON.stringify(rows)).toBeLessThanOrEqual(2);
    expect(rows[0].to - rows[0].from).toBeGreaterThan(60);
  });

for (const text of [1, 1.25])
  test.describe(`a phone, the text at ${text * 100} %: rows of questions`, () => {
    test.use({ ...device(devices["Pixel 7"]), viewport: { width: 390, height: 844 }, screen: { width: 390, height: 844 } });

    test("each question as wide as its row; a solved gap's count, tick and words on one line under it, its date there or whole on the next", async ({ page }) => {
      await filled(page);
      if (text !== 1) await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
      await openInsights(page);
      for (const [title] of QUESTION_LISTS) for (const x of await questionRows(card(page, title))) expect(x.share, title).toBeGreaterThan(0.98);
      const gaps = card(page, "Lacune nei contenuti");
      await gaps.getByRole("button", { name: /^Risolte \(/ }).click();
      const solved = gaps.getByRole("listitem").filter({ has: page.locator("[data-slot=written-mark]") });
      await expect(solved).toHaveCount(4);
      const seen = await solved.evaluateAll((all) =>
        all.map((row) => {
          const box = (el) => el.getBoundingClientRect();
          const [question, badge, mark, eye] = ["p", "[data-slot=badge]", "[data-slot=written-mark]", "button"].map((s) => box(row.querySelector(s)));
          const lines = (text) => {
            const range = document.createRange();
            range.selectNodeContents(text);
            return new Set([...range.getClientRects()].filter((r) => r.width).map((r) => Math.round(r.top))).size;
          };
          return {
            eyeBeside: eye.left >= question.right && eye.top < question.bottom,
            // The line begins where the question does, under it.
            under: badge.top >= question.bottom && Math.abs(badge.left - question.left) < 1,
            countLevel: Math.abs(badge.top - mark.top) <= 4 && mark.left > badge.right,
            words: lines(row.querySelector("[data-slot=written-mark] > span").firstChild),
            date: lines(row.querySelector("[data-slot=written-mark] [data-slot=moment]").firstChild),
          };
        }),
      );
      for (const x of seen) expect(x, JSON.stringify(seen)).toMatchObject({ eyeBeside: true, under: true, countLevel: true, words: 1, date: 1 });
      const dates = await parted(page);
      expect(dates.seen).toBeGreaterThan(4);
      expect(dates.out).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    });
  });

test.describe("Insights on a small phone, the text at 200 %", () => {
  test.use({ ...device(devices["Pixel 7"]), viewport: { width: 320, height: 640 }, screen: { width: 320, height: 640 } });

  test("a date wider than its row parts before the time, and nothing goes past the screen", async ({ page }) => {
    await filled(page);
    await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
    await openInsights(page);
    await card(page, "Lacune nei contenuti").getByRole("button", { name: /^Risolte \(/ }).click();
    const dates = await page.locator('main [data-slot="card"] li').evaluateAll((all) =>
      all.flatMap((row) => {
        const out = [];
        const box = row.getBoundingClientRect();
        const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          const at = /(\d{1,2}\/\d{1,2}\/\d{4},)\s(\d{2}:\d{2})/.exec(n.data);
          if (!at) continue;
          const range = document.createRange();
          range.selectNodeContents(n);
          const rects = [...range.getClientRects()].filter((r) => r.width);
          if (!rects.length) continue;
          // The day and the time each on one line.
          const cut = [at[1], at[2]].filter((part) => {
            range.setStart(n, n.data.indexOf(part));
            range.setEnd(n, n.data.indexOf(part) + part.length);
            return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1;
          });
          out.push({ words: n.data, past: Math.round(Math.max(...rects.map((r) => r.right)) - box.right), cut });
        }
        return out;
      }),
    );
    expect(dates.length).toBeGreaterThan(8);
    expect(dates.filter((d) => d.past > 0 || d.cut.length)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  });
});

/** The empty stretches of the cards' rows wider than a third of the page's content, and each card's empty foot. */
const empty = (page) =>
  page.evaluate(() => {
    const out = [];
    const main = document.querySelector("main#main > div").getBoundingClientRect();
    const third = main.width / 3;
    const inked = (el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return [...range.getClientRects(), ...[...el.querySelectorAll("button, svg, [data-slot=badge], .bg-track")].map((x) => x.getBoundingClientRect())].filter((r) => r.width > 1 && r.height > 1);
    };
    for (const row of document.querySelectorAll('main [data-slot="card-content"] li')) {
      const rects = inked(row).sort((a, b) => a.left - b.left);
      if (!rects.length) continue;
      let end = rects[0].right;
      for (const r of rects) {
        if (r.left - end > third) out.push(`${Math.round(r.left - end)} px of nothing inside «${row.textContent.slice(0, 40)}»`);
        end = Math.max(end, r.right);
      }
    }
    for (const c of document.querySelectorAll('main [data-slot="card"]:not([data-size="sm"])')) {
      const box = c.getBoundingClientRect();
      const last = Math.max(...inked(c).map((r) => r.bottom));
      if (box.bottom - last > 40) out.push(`«${c.textContent.slice(0, 30)}»: ${Math.round(box.bottom - last)} px empty at its foot`);
    }
    return out;
  });

for (const [width, height] of [
  [1366, 768],
  [1526, 860],
  [1920, 1080],
  [2576, 1354],
]) {
  test(`Insights at ${width} px: cards as tall as their content in two even columns, no empty stretch, no word broken, nothing moving`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height });
    await filled(page);
    await openInsights(page);
    await page.evaluate(() => document.fonts.ready);
    expect(await empty(page)).toEqual([]);

    // Two columns of one width; the shorter ends no further above the other than one card's height.
    const cards = await page.locator('main [data-slot="card"]:not([data-size="sm"])').evaluateAll((all) => all.map((c) => c.getBoundingClientRect()).map(({ x, y, width, height }) => ({ x, y, width, height })));
    const lists = cards.slice(1);
    const sides = [...new Set(lists.map((c) => Math.round(c.x)))];
    expect(sides).toHaveLength(2);
    expect(Math.max(...lists.map((c) => c.width)) - Math.min(...lists.map((c) => c.width))).toBeLessThanOrEqual(1);
    const ends = sides.map((x) => Math.max(...lists.filter((c) => Math.round(c.x) === x).map((c) => c.y + c.height)));
    expect(Math.abs(ends[0] - ends[1])).toBeLessThanOrEqual(Math.max(...lists.map((c) => c.height)));

    // The topics' table: no word broken inside, no row a screen tall while its article is short.
    const topics = page.getByRole("table", { name: "Argomenti" });
    const broken = () =>
      topics.evaluate((table) => {
        const out = [];
        const walk = document.createTreeWalker(table, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode())
          for (const m of n.data.matchAll(/[\p{L}\p{N}]+/gu)) {
            const range = document.createRange();
            range.setStart(n, m.index);
            range.setEnd(n, m.index + m[0].length);
            if (new Set([...range.getClientRects()].filter((r) => r.width).map((r) => Math.round(r.top))).size > 1) out.push(m[0]);
          }
        return out;
      });
    expect(await broken()).toEqual([]);
    const tall = await topics.locator("tbody tr").first().evaluate((r) => r.getBoundingClientRect().height);
    expect(tall).toBeLessThanOrEqual(260);

    expect(await frames(page)).toBe(1);
    // «Mostra tutto» opens the article below its first points: the button's row starts where it did, and nothing beside
    // or above it moves.
    const more = topics.getByRole("button", { name: /^Mostra tutto: / });
    const top = () => topics.locator("tbody tr").first().evaluate((r) => r.getBoundingClientRect().top + scrollY);
    const before = await top();
    await more.click();
    const less = topics.getByRole("button", { name: /^Mostra meno: / });
    await expect(less).toBeFocused();
    await expect(topics.getByText(POINTS.at(-1))).toBeVisible();
    expect(await top()).toBe(before);
    expect(await broken()).toEqual([]);
    expect(await frames(page, 20)).toBe(1);
    // A list shown whole, or the answered gaps opened, keeps every card on its side.
    await card(page, "Lacune nei contenuti").getByRole("button", { name: "Mostra tutte (7)" }).click();
    await card(page, "Lacune nei contenuti").getByRole("button", { name: "Risolte (4)" }).click();
    await expect(card(page, "Lacune nei contenuti").getByRole("button", { name: /^Vedi la risposta/ })).toHaveCount(4);
    // The fold's arrow has turned.
    await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity).map((a) => a.finished.catch(() => {}))));
    const after = await page.locator('main [data-slot="card"]:not([data-size="sm"])').evaluateAll((all) => all.map((c) => Math.round(c.getBoundingClientRect().x)));
    expect(after).toEqual(cards.map((c) => Math.round(c.x)));
    expect(await frames(page, 20)).toBe(1);
  });
}
