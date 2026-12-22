// The new console's tables fit their columns as Linear's, GitHub's and Polaris' tables, and the classic console's `fit`
// tables: a short column (a figure, a date, a badge) is as wide as its heading or its widest value, each on one line, and
// the name column takes the rest, so a wide screen does not spread a few columns across it, and no table scrolls
// sideways at the narrowest width that shows it (shell/DataTable.tsx). Usage's, Conversations' and Settings' tables.
// A table of short names is as wide as its content, with the room after its card, so a name stays near its values on
// a wide screen (Polaris' IndexTable, GitHub); one of long titles (Conversations) takes the whole width, its spare room
// shared among its columns on a very wide screen. On a tablet it is a table too, the columns that do not fit in a line
// under the row (1.0.56).
import { clearSignInLimits, expect, seed, settled, test } from "./helpers.js";
import { preview } from "./preview.js";

const OPENER = /^(Open the menu|Apri il menu)$/;
const PAGES = /^(Pages|Pagine)$/;
test.beforeEach(() => clearSignInLimits(preview.database));

async function signIn(page) {
  await page.goto("/console/overview");
  const field = page.locator("#signin-key");
  const keyWay = page.getByRole("button", { name: /^(Sign in with the admin key|Accedi con la chiave di amministrazione)$/ });
  await expect(field.or(keyWay).first()).toBeVisible();
  if (!(await field.isVisible())) await keyWay.click();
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

// Columns of several parts (DataTable's `stack`) share the room with the name instead of fitting their values.
const STACKED = ["Site", "Scope", "Problems", "Suggested article", "Models (in the order they take over)"];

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
    await signIn(page);
    let tables = 0;
    let under = 0;
    const out = [];
    for (const id of ["usage", "conversations", "settings"]) {
      await openFromMenu(page, id);
      const seen = await loose(page);
      tables += seen.tables;
      under += seen.under;
      out.push(...seen.out.map((x) => `${id}: ${x}`));
    }
    expect(out).toEqual([]);
    // The pages' lists are tables at each of these widths, never tall cards (Usage has none before the first answers).
    expect(tables, "tables were measured").toBeGreaterThan(1);
    // On a tablet the conversations' columns do not all fit: those left out are in a line under each row.
    if (width === 768) expect(under, "lines under a row").toBeGreaterThan(0);
  });
}

test("390 px, text at 125 %: a conversation is three lines at most, with its site's whole name", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
  // The longest title, with a mark beside it on a wider screen.
  await withConversations(page, 1);
  await signIn(page);
  await openFromMenu(page, "conversations");
  const rows = await page.getByRole("list", { name: /^(Conversations|Conversazioni)$/ }).locator(":scope > li").evaluateAll((items) =>
    items.map((li) => {
      const lines = [];
      const texts = document.createTreeWalker(li, NodeFilter.SHOW_TEXT);
      const words = document.createRange();
      while (texts.nextNode()) {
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
  expect(rows.length).toBe(6);
  expect(rows.filter((r) => r.lines > 3 || r.cut.length)).toEqual([]);
  // How many messages it has is said where it is opened.
  await expect(page.locator("main li").filter({ visible: true }).filter({ hasText: /Messages|Messaggi/ })).toHaveCount(0);
});

/**
 * For each table: the widest gap between a row's name and its first value, the least (after the longest name), and the
 * room inside its card after it.
 */
const spread = (page) =>
  page.evaluate(() => {
    const edges = (el) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      const rects = [...r.getClientRects()].filter((x) => x.width);
      return rects.length ? { left: Math.min(...rects.map((x) => x.left)), right: Math.max(...rects.map((x) => x.right)) } : null;
    };
    return [...document.querySelectorAll("main table")]
      .filter((t) => t.checkVisibility())
      .map((table) => {
        let gap = 0;
        let least = Infinity;
        for (const tr of table.querySelectorAll(":scope>tbody>tr")) {
          const [name, ...rest] = [...tr.children].map(edges);
          const next = rest.find(Boolean);
          if (!name || !next) continue;
          gap = Math.max(gap, Math.round(next.left - name.right));
          least = Math.min(least, Math.round(next.left - name.right));
        }
        const card = table.parentElement.parentElement;
        return {
          name: table.getAttribute("aria-label"),
          gap,
          least,
          after: Math.round(card.getBoundingClientRect().width - table.getBoundingClientRect().width),
          share: table.getBoundingClientRect().width / card.parentElement.getBoundingClientRect().width,
        };
      });
  });

for (const [width, height] of [
  [2576, 1354],
  [1920, 1080],
]) {
  test(`${width} px: a table with short names is as wide as its content, one of long titles the whole width`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height });
    await withConversations(page);
    await signIn(page);
    const wrong = [];
    let seen = 0;
    for (const id of ["usage", "settings"]) {
      await openFromMenu(page, id);
      for (const t of await spread(page)) {
        seen++;
        if (t.gap > 400) wrong.push(`${id} «${t.name}»: ${t.gap} px between a name and its first value`);
        if (t.after > 2) wrong.push(`${id} «${t.name}»: ${t.after} px of empty card after the table`);
      }
    }
    await openFromMenu(page, "conversations");
    const conversations = await spread(page);
    expect(conversations).toHaveLength(1);
    for (const t of conversations) {
      seen++;
      if (t.share < 0.98) wrong.push(`conversations «${t.name}»: ${Math.round(t.share * 100)} % of the width`);
      // A title and its values read as one line: the room after the longest title is no more than after another column.
      if (t.least > 480) wrong.push(`conversations «${t.name}»: ${t.least} px between the longest title and its first value`);
    }
    expect(wrong).toEqual([]);
    expect(seen, "tables were measured").toBeGreaterThan(1);
  });
}
