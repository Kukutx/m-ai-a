// The new console's tables fit their columns as Linear's, GitHub's and Polaris' tables, and the classic console's `fit`
// tables: a short column (a figure, a date, a badge) is as wide as its heading or its widest value, each on one line, and
// the name column takes the rest, so a wide screen does not spread a few columns across it, and no table scrolls
// sideways at the narrowest width that shows it (shell/DataTable.tsx). Usage's, Conversations', Knowledge's, Insights'
// topics' and Settings' tables.
// A table is as wide as the other parts of its page at every width, its spare room shared alike among its columns. On a
// tablet it is a table too, the columns that do not fit in a line under the row (1.0.56).
import { clearSignInLimits, expect, nextKeyField, seed, settled, test } from "./helpers.js";
import { preview } from "./preview.js";

const OPENER = /^(Open the menu|Apri il menu)$/;
const PAGES = /^(Pages|Pagine)$/;
test.beforeEach(() => clearSignInLimits(preview.database));

async function signIn(page) {
  await page.goto("/console/overview");
  const field = await nextKeyField(page);
  await field.fill(seed(preview.state).adminKey);
  await field.press("Enter");
  await expect(field).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

async function openFromMenu(page, id) {
  const drawer = await page.getByRole("button", { name: OPENER }).isVisible();
  if (drawer) await page.getByRole("button", { name: OPENER }).click();
  const link = page.getByRole("navigation", { name: PAGES }).locator(`a[href="/console/${id}"]`);
  await settled(page, async () => {
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/console/${id}$`));
    if (drawer) await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
  await expect(page.locator("main [role=status][aria-label]")).toHaveCount(0);
}

/**
 * Six conversations, answered in the browser: titles from one word to a whole question, whatever the other specs left
 * here. In the one at `waiting` the visitor asked for a person.
 */
async function withConversations(page, waiting = 2) {
  const { widgetId } = seed(preview.state);
  const titles = ["Opening hours", "Which documents do I need to renew the identity card of a minor?", "Hi", null, "Where can I pay the school canteen", "Garden waste"];
  const items = titles.map((title, i) => {
    const at = new Date(Date.UTC(2026, 10, 28, 9, 41) - i * 3_700_000).toISOString();
    return { id: `conv_fit_${i}`, assistantId: "asst_fit", widgetId, subjectId: `visitor-fit-${i}`, subjectKind: "anonymous", title, messageCount: 2 + i, handoffRequestedAt: i === waiting ? at : null, metadata: {}, createdAt: at, updatedAt: at };
  });
  await page.route(/\/v1\/admin\/conversations\?/, (route) => route.fulfill({ json: { items, nextCursor: null } }));
}

/** Knowledge's sources in every state, answered in the browser: up to date, failed, a list to accept, read in part, never read. */
async function withSources(page) {
  const at = (days) => new Date(Date.UTC(2026, 10, 28, 9, 41) - days * 86_400_000).toISOString();
  const source = (id, over) => ({ id: `src_fit_${id}`, name: "Opening hours", type: "website", description: null, url: "https://www.example.org/", access: ["public"], status: "succeeded", lastError: null, syncError: null, documentCount: 138, maxPages: 500, syncIntervalHours: 24, config: null, feed: null, shorterList: null, syncNotes: [], lastIngestedAt: at(id), revision: 1, createdAt: at(90), ...over });
  const list = { id: "list_fit", items: 12, lastComplete: 61, held: true, toRemove: 49, titles: ["Resolution 1", "Resolution 2", "Resolution 3"], listedBy: "sitemap" };
  const failed = { status: "failed", lastError: "fetch failed: getaddrinfo ENOTFOUND forms.example.org", syncError: { code: "site_unreachable", params: { url: "https://forms.example.org", reason: "not_found" } } };
  const items = [
    source(0, {}),
    source(1, { name: "https://forms.example.org/registry/forms-and-documents/index.html", url: "https://forms.example.org/registry/forms-and-documents/index.html", ...failed }),
    source(2, { name: "Resolutions", type: "sitemap", syncIntervalHours: 168, shorterList: list }),
    source(3, { name: "Garden waste", syncNotes: [{ code: "page_limit", params: { limit: 500 } }], access: ["signed-in"] }),
    source(4, { name: "Answers of the registry office", type: "answers", url: null, syncIntervalHours: null, documentCount: 12 }),
    source(5, { name: "Events", type: "url", documentCount: 0, lastIngestedAt: null, ...failed }),
  ];
  await page.route(/\/v1\/admin\/sources(\?|$)/, (route) => (route.request().method() === "GET" ? route.fulfill({ json: items }) : route.fallback()));
}

/** Insights' topics: a long name with its examples and an article, a short one with neither. */
async function withTopics(page) {
  const at = new Date(Date.UTC(2026, 10, 28, 9, 41)).toISOString();
  const topic = (name, over) => ({ name, questions: 17, conversations: 15, unanswered: 3, downvoted: 2, handoffs: 1, problemRate: 0.4, examples: ["When are this month's events?", "Is the calendar up to date?"], relatedDocuments: [{ id: "doc_fit", title: "Calendar of events" }], suggestion: null, ...over });
  const topics = [
    topic("Events and demonstrations", { suggestion: { action: "create", title: "A guide to the events", outline: ["Where the calendar is", "What each event says", "How to filter by period"] } }),
    topic("Opening hours", { problemRate: 0, unanswered: 0, downvoted: 0, handoffs: 0, examples: [], relatedDocuments: [] }),
  ];
  const report = { id: "rep_fit", assistantId: null, days: 30, from: at, to: at, status: "completed", trigger: "manual", method: "model", questionCount: 34, topics, summary: null, error: null, createdAt: at, completedAt: at };
  await page.route("**/v1/admin/insights/topics", (route) => (route.request().method() === "GET" ? route.fulfill({ json: { items: [report] } }) : route.fallback()));
}

// Columns of several parts (DataTable's `stack`) share the room with the name instead of fitting their values.
const STACKED = ["Site", "Status", "Scope", "Problems", "Suggested article", "Models (in the order they take over)"];

/**
 * The columns after the first that are wider than their heading or their widest value, short columns whose heading
 * takes more than one line, and tables wider than their box.
 */
const loose = (page) =>
  page.evaluate((stacked) => {
    const textWidth = (el) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      const rows = new Map();
      for (const x of r.getClientRects()) if (x.width) rows.set(Math.round(x.top), (rows.get(Math.round(x.top)) ?? 0) + x.width);
      return Math.max(0, ...rows.values());
    };
    const lines = (el) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      return new Set([...r.getClientRects()].filter((x) => x.width).map((x) => Math.round(x.top))).size;
    };
    const out = [];
    let tables = 0;
    let under = 0;
    for (const table of document.querySelectorAll("main table")) {
      if (!table.checkVisibility()) continue;
      tables++;
      under += table.querySelectorAll(":scope>tbody>tr>td[colspan] dl").length;
      const box = table.parentElement;
      if (box.scrollWidth > box.clientWidth + 1) out.push(`a table ${box.scrollWidth} px wide in ${box.clientWidth} px`);
      const heads = [...table.querySelectorAll(":scope>thead>tr>th")];
      heads.forEach((th, i) => {
        if (i === 0 || stacked.includes(th.textContent.trim())) return;
        const cells = [...table.querySelectorAll(`:scope>tbody>tr>td:nth-child(${i + 1})`)];
        // The room shared among the columns of a table of long titles stands after each heading.
        const shared = th.firstElementChild ? parseFloat(getComputedStyle(th.firstElementChild).marginRight) : 0;
        const pad = parseFloat(getComputedStyle(th).paddingLeft) + parseFloat(getComputedStyle(th).paddingRight) + shared;
        const need = Math.max(textWidth(th) + pad, ...cells.map((td) => textWidth(td) + pad));
        const width = th.getBoundingClientRect().width;
        if (width > need + 2) out.push(`«${th.textContent.trim()}»: ${Math.round(width)} px for ${Math.round(need)} px`);
        if (lines(th) > 1) out.push(`«${th.textContent.trim()}»: its heading on ${lines(th)} lines`);
      });
    }
    return { tables, under, out };
  }, STACKED);

for (const [width, height, text] of [
  [2576, 1354, 1],
  [1920, 1080, 1],
  [1366, 768, 1],
  [1093, 614, 1],
  [1024, 768, 1],
  [768, 1024, 1],
  [1366, 768, 1.25],
]) {
  test(`${width} px, text at ${text * 100} %: a table's short columns fit their heading and values, the name takes the rest`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height });
    if (text !== 1)
      await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: Math.round(16 * text), fixed: Math.round(13 * text) } });
    await withConversations(page);
    await withSources(page);
    await withTopics(page);
    await signIn(page);
    let tables = 0;
    let under = 0;
    const out = [];
    for (const id of ["usage", "conversations", "knowledge", "insights", "settings"]) {
      await openFromMenu(page, id);
      const seen = await loose(page);
      tables += seen.tables;
      under += seen.under;
      out.push(...seen.out.map((x) => `${id}: ${x}`));
    }
    expect(out).toEqual([]);
    // The pages' lists are tables at each of these widths, never tall cards (Usage has none before the first answers).
    expect(tables, "tables were measured").toBeGreaterThan(3);
    // On a tablet the conversations' columns do not all fit: those left out are in a line under each row.
    if (width === 768) expect(under, "lines under a row").toBeGreaterThan(0);
  });
}

/** The rows of a list on a phone: how many lines each takes, and what of it is cut (a title's button aside). */
const closed = (page, name) =>
  page.getByRole("list", { name }).locator(":scope > li").evaluateAll((items) =>
    items.map((li) => {
      const lines = [];
      const texts = document.createTreeWalker(li, NodeFilter.SHOW_TEXT);
      const words = document.createRange();
      while (texts.nextNode()) {
        // A label for screen readers alone takes no line.
        if (texts.currentNode.parentElement.closest(".sr-only")) continue;
        words.selectNodeContents(texts.currentNode);
        // A title cut to its first line keeps the others in its box, out of sight.
        const box = (texts.currentNode.parentElement.closest("[dir=auto]") ?? li).getBoundingClientRect();
        for (const { top, bottom, width, height } of words.getClientRects()) {
          const middle = (top + bottom) / 2;
          if (width < 2 || height < 2 || middle < box.top || middle > box.bottom) continue;
          if (!lines.some((y) => Math.abs(y - middle) < 10)) lines.push(middle);
        }
      }
      const cut = [...li.querySelectorAll("[dir=auto]")].filter((el) => el.checkVisibility() && !el.closest("button") && el.scrollHeight > el.clientHeight + 1);
      return { lines: lines.length, cut: cut.map((el) => el.textContent) };
    }),
  );

test("390 px, text at 125 %: a conversation is three lines at most, with its site's whole name", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
  // The longest title, with a mark beside it on a wider screen.
  await withConversations(page, 1);
  await signIn(page);
  await openFromMenu(page, "conversations");
  const rows = await closed(page, /^(Conversations|Conversazioni)$/);
  expect(rows.length).toBe(6);
  expect(rows.filter((r) => r.lines > 3 || r.cut.length)).toEqual([]);
  // How many messages it has is said where it is opened.
  await expect(page.locator("main li").filter({ visible: true }).filter({ hasText: /Messages|Messaggi/ })).toHaveCount(0);
});

test("390 px, text at 125 %: a source and a topic say their name, state and one value; a tap opens the rest, each by its label", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
  await withSources(page);
  await withTopics(page);
  await page.addInitScript(() => localStorage.setItem("m-ai-a-console-lang", "en"));
  await signIn(page);
  await openFromMenu(page, "knowledge");
  const sources = await closed(page, "Knowledge sources");
  expect(sources.length).toBe(6);
  // An address as a name takes the lines it needs; the others one, and their values one or two.
  expect(sources.filter((r, i) => i !== 1 && r.lines > 3)).toEqual([]);
  const row = (text) => page.getByRole("list", { name: "Knowledge sources" }).getByRole("listitem").filter({ hasText: text });
  const failed = row("https://forms.example.org/registry");
  await expect(failed.getByText("update failed")).toBeVisible();
  // Beside a failure the date says what it is; a source never read has none.
  expect((await failed.getByText("Last update:").boundingBox()).width).toBeGreaterThan(40);
  await expect(row("Events").getByText("Last update:")).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Knowledge sources" }).getByRole("button", { name: /^(Sync: |Answers: |Documents: |More actions for )/ })).toHaveCount(0);
  await failed.locator("button[aria-expanded]").first().click();
  for (const label of ["Status", "Documents", "Last update", "Frequency"]) await expect(failed.locator("dt").filter({ hasText: new RegExp(`^${label}$`) })).toBeVisible();
  await expect(failed.getByText("The address does not exist", { exact: false })).toBeVisible();
  // The state is said once, and what can be done is in the row.
  await expect(failed.getByText("update failed")).toHaveCount(1);
  await expect(failed.getByRole("button", { name: "Sync" })).toBeVisible();
  await expect(failed.getByRole("button", { name: /^More actions for / })).toBeVisible();

  await openFromMenu(page, "insights");
  const topics = await closed(page, "Topics");
  expect(topics.length).toBe(2);
  // Its name on one or two lines, then its two figures.
  expect(topics.filter((r) => r.lines > 4)).toEqual([]);
  const topic = page.getByRole("list", { name: "Topics" }).getByRole("listitem").filter({ hasText: "Events and demonstrations" });
  await topic.locator("button[aria-expanded]").first().click();
  await expect(topic.locator("dt").filter({ hasText: /^Suggested article$/ })).toBeVisible();
  await expect(topic.getByText("Where the calendar is")).toBeVisible();
  expect(await page.evaluate(() => document.scrollingElement.scrollWidth)).toBeLessThanOrEqual(390);
});

/**
 * For each table: the least room between a row's name and its first value (after the longest name), what is left inside
 * its card after it, its share of the page and the room put after each column, by how much its names are held wider than
 * the words of the longest, and how many of its rows have values under them.
 */
const spread = (page) =>
  page.evaluate(() => {
    const edges = (el) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      const rects = [...r.getClientRects()].filter((x) => x.width);
      return rects.length ? { left: Math.min(...rects.map((x) => x.left)), right: Math.max(...rects.map((x) => x.right)) } : null;
    };
    // The words alone: the box of a cell is as wide as it is held.
    const words = (el) => {
      const rects = [];
      const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = texts.nextNode(); node; node = texts.nextNode()) {
        const r = document.createRange();
        r.selectNodeContents(node);
        rects.push(...[...r.getClientRects()].filter((x) => x.width));
      }
      return rects.length ? Math.max(...rects.map((x) => x.right)) - Math.min(...rects.map((x) => x.left)) : 0;
    };
    return [...document.querySelectorAll("main table")]
      .filter((t) => t.checkVisibility())
      .map((table) => {
        const names = [...table.querySelectorAll("[data-slot=row-name]")];
        let least = Infinity;
        for (const tr of table.querySelectorAll(":scope>tbody>tr")) {
          const [name, ...rest] = [...tr.children].map(edges);
          const next = rest.find(Boolean);
          if (!name || !next) continue;
          least = Math.min(least, Math.round(next.left - name.right));
        }
        const card = table.parentElement.parentElement;
        return {
          name: table.getAttribute("aria-label"),
          least,
          after: Math.round(card.getBoundingClientRect().width - table.getBoundingClientRect().width),
          share: table.getBoundingClientRect().width / card.parentElement.getBoundingClientRect().width,
          held: Math.round((parseFloat(getComputedStyle(names[0]).minWidth) || 0) - Math.max(...names.map(words))),
          under: table.querySelectorAll(":scope>tbody>tr>td[colspan] dl").length,
        };
      });
  });

for (const [width, height] of [
  [2576, 1354],
  [1920, 1080],
]) {
  test(`${width} px: a table is as wide as its page, its room shared alike among its columns`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height });
    await withConversations(page);
    await signIn(page);
    const wrong = [];
    let seen = 0;
    for (const id of ["usage", "settings", "conversations"]) {
      await openFromMenu(page, id);
      const tables = await spread(page);
      if (id === "conversations") expect(tables).toHaveLength(1);
      for (const t of tables) {
        seen++;
        if (t.after > 2) wrong.push(`${id} «${t.name}»: ${t.after} px of empty card after the table`);
        if (t.share < 0.98) wrong.push(`${id} «${t.name}»: ${Math.round(t.share * 100)} % of the width`);
        // A long title and its values read as one line: the room after it is no more than after another column.
        if (id === "conversations" && t.least > 480) wrong.push(`${id} «${t.name}»: ${t.least} px between the longest name and its first value`);
        // Short names, all of whose values fit beside them: held no wider than their words, and nothing under the rows.
        if (id === "conversations") continue;
        if (t.held > 2) wrong.push(`${id} «${t.name}»: its names held ${t.held} px wider than their words, though it fits`);
        if (t.under) wrong.push(`${id} «${t.name}»: values under ${t.under} of its rows, though it fits`);
      }
    }
    expect(wrong).toEqual([]);
    expect(seen, "tables were measured").toBeGreaterThan(1);
  });
}
