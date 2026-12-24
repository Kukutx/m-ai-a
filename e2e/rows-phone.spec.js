// The rows of a list on a phone (1.0.56, static/admin/lib/foldRows.js), 390 px wide with the text at 125 %: closed, a row
// is its name, its state and one value; a tap anywhere on that opens the rest under it. By touch, by keyboard and for a
// screen reader; open rows stay open when the page draws itself again, and nothing moves by itself. A wider screen shows
// every column as before.
import { expect, fromSources, seed, signIn, test } from "./helpers.js";
import { goTo, openRow, pressInRow, rowSources } from "./dialog-actions.js";

const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const shown = (page) => page.locator("section.page:not(.pending)");
const heads = 'button.row-head[aria-expanded="false"]';

/** The text size a person set in the browser: 16 as it comes, 20 for 125 %. */
const textSize = async (page, standard) => (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard, fixed: Math.round(standard * 0.8) } });
test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await textSize(page, 20);
});

/** The page drawn again in place, as after a poll or an action. */
const drawAgain = (page) =>
  page.evaluate(async () => {
    const before = document.querySelector("section.page:not(.pending)");
    window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL: location.href, newURL: location.href }));
    while (before.isConnected) await new Promise((ok) => setTimeout(ok, 20));
  });

test("every list shows a row as its head only, tall enough for a finger, and no «Details» button of its own", async ({ page, request }) => {
  test.setTimeout(180_000);
  const sources = await rowSources(request);
  try {
    await signIn(page);
    const views = await page.locator(".nav [data-view]").evaluateAll((els) => els.map((el) => el.dataset.view));
    const wrong = [];
    let closed = 0;
    // At the usual text size too, where a line of text is less than a finger tall.
    for (const [view, size] of views.flatMap((v) => [[v, 20], [v, 16]])) {
      if (size === 20) await goTo(page, view);
      await textSize(page, size);
      await expect.poll(() => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))).toBe(size);
      const rows = await shown(page).evaluate((root, heads) => {
        const out = [];
        for (const row of root.querySelectorAll("table.stacked:not(.cmp,.cv-list)>tbody>tr")) {
          if (!row.checkVisibility() || row.querySelector("td[colspan]")) continue;
          const head = row.querySelector(".row-head");
          const button = row.querySelector(heads);
          const shows = [...row.querySelectorAll("td, td *")].filter((el) => el.checkVisibility() && !el.closest(".row-head,.row-beside") && !el.matches(".row-name") && !el.querySelector(".row-head"));
          out.push({ name: head?.textContent.trim().slice(0, 40) ?? "no head", height: button ? Math.round(button.getBoundingClientRect().height) : null, also: button ? shows.map((el) => el.textContent.trim().slice(0, 30)) : [], wide: row.scrollWidth - row.clientWidth });
        }
        return out;
      }, heads);
      for (const r of rows) {
        if (r.height !== null) closed++;
        // The head is drawn 6 px into the card's edge, for the finger and the ring of the focus.
        if (r.name === "no head" || (r.height !== null && r.height < 44) || r.also.length || r.wide > 6) wrong.push({ view, size, ...r });
      }
    }
    expect(wrong).toEqual([]);
    expect(closed, "closed rows seen").toBeGreaterThan(5);
  } finally {
    await sources.remove();
  }
});

test("a tap, Enter and Space open and close a row; what it opens follows its head", async ({ page, request }) => {
  const sources = await rowSources(request);
  try {
    await signIn(page);
    await goTo(page, "knowledge");
    const row = shown(page).locator("tr", { hasText: sources.manual.name });
    const head = row.locator("button.row-head");
    const access = row.locator('td[data-label="Access"]');
    await expect(head).toHaveAccessibleName(new RegExp(`^${sources.manual.name}`));
    // Anywhere on the head, also at its end, where the arrow is.
    await head.scrollIntoViewIfNeeded();
    const box = await head.boundingBox();
    await page.touchscreen.tap(box.x + box.width - 12, box.y + box.height - 6);
    await expect(head).toHaveAttribute("aria-expanded", "true");
    await expect(access).toBeVisible();
    await expect(row.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
    const order = await row.evaluate((tr) => {
      const head = tr.querySelector(".row-head");
      return [...tr.cells].filter((td) => td.checkVisibility() && !td.contains(head)).map((td) => [Boolean(head.compareDocumentPosition(td) & Node.DOCUMENT_POSITION_FOLLOWING), td.getBoundingClientRect().top >= head.getBoundingClientRect().bottom - 1]);
    });
    expect(order.length).toBeGreaterThan(2);
    expect(order.flat()).not.toContain(false);
    await head.focus();
    await page.keyboard.press("Enter");
    await expect(head).toHaveAttribute("aria-expanded", "false");
    await expect(access).toBeHidden();
    await page.keyboard.press("Space");
    await expect(access).toBeVisible();
    await expect(head).toBeFocused();
    // The next stop of the keyboard is inside what was opened.
    await page.keyboard.press("Tab");
    expect(await row.evaluate((tr) => tr.contains(document.activeElement) && !document.activeElement.matches(".row-head"))).toBe(true);
  } finally {
    await sources.remove();
  }
});

test("an open row shows no column's name without its value: what a cell says on wider screens only is no value here", async ({ page }) => {
  await signIn(page);
  await goTo(page, "knowledge");
  const rows = shown(page).locator("table.ks-list>tbody>tr");
  // The last update is under the status in a narrow table, and in the row's head on a phone.
  await expect(rows.locator(".ks-when").first()).toBeHidden();
  for (const head of await rows.locator("button.row-head").all()) await head.click();
  const seen = await rows.locator("td[data-label]:not(.row-name)").evaluateAll((cells) => cells.filter((td) => td.dataset.label && td.checkVisibility()).map((td) => [td.dataset.label, td.innerText.trim()]));
  expect(seen.filter(([label]) => label === "Documents").length).toBeGreaterThan(0);
  expect(seen.filter(([, value]) => !value)).toEqual([]);
  // There, and not a second time in what the row opens.
  await expect(rows.locator(".row-head-facts").filter({ hasText: /Last update: [\d/]/ }).first()).toBeVisible();
  expect(seen.filter(([label]) => label === "Last update")).toEqual([]);
});

test("an open row stays open when the page draws itself again, and the focus stays on it and goes back to its button after a dialog", async ({ page, request }) => {
  const sources = await rowSources(request);
  try {
    await signIn(page);
    await goTo(page, "knowledge");
    const row = shown(page).locator("tr", { hasText: sources.manual.name });
    const other = shown(page).locator("tr", { hasText: sources.answers.name });
    const head = row.locator("button.row-head");
    await head.click();
    await drawAgain(page);
    await expect(head).toHaveAttribute("aria-expanded", "true");
    await expect(row.locator('td[data-label="Access"]')).toBeVisible();
    await expect(other.locator("button.row-head")).toHaveAttribute("aria-expanded", "false");
    await expect(head).toBeFocused();
    const edit = row.getByRole("button", { name: "Edit", exact: true });
    await edit.click();
    await expect(page.locator("dialog[open]")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await expect(edit).toBeFocused();
    await drawAgain(page);
    await expect(edit).toBeFocused();
    // Another page forgets them: coming back, the list is calm again.
    await goTo(page, "team");
    await goTo(page, "knowledge");
    await expect(head).toHaveAttribute("aria-expanded", "false");
  } finally {
    await sources.remove();
  }
});

test("opening a row moves only what is under it, once", async ({ page, request }) => {
  const sources = await rowSources(request);
  try {
    await signIn(page);
    await goTo(page, "knowledge");
    const frames = await shown(page).evaluate(async (root) => {
      const rows = [...root.querySelectorAll("tr.row-fold")];
      const at = rows.length - 2;
      rows[at].scrollIntoView({ block: "center" });
      await new Promise((ok) => setTimeout(ok, 300));
      const read = () => {
        const y = (el) => Math.round(el.getBoundingClientRect().top * 10) / 10;
        return { before: at ? y(rows[at - 1]) : 0, head: y(rows[at].querySelector(".row-head")), next: y(rows[at + 1]), wide: document.documentElement.scrollWidth };
      };
      const seen = [read()];
      rows[at].querySelector(".row-head").click();
      for (let i = 0; i < 60; i++) {
        await new Promise((ok) => requestAnimationFrame(ok));
        seen.push(read());
      }
      return seen;
    });
    expect(new Set(frames.map((f) => f.before)).size, "the row above").toBe(1);
    expect(new Set(frames.map((f) => f.head)).size, "the head pressed").toBe(1);
    expect(new Set(frames.slice(1).map((f) => f.next)).size, "the row under it, once open").toBe(1);
    expect(frames.at(-1).next).toBeGreaterThan(frames[0].next + 40);
    expect(new Set(frames.map((f) => f.wide)).size).toBe(1);
  } finally {
    await sources.remove();
  }
});

test("in a dialog too, a row opens under its title: the dialog keeps its place", async ({ page, request }) => {
  const sources = await rowSources(request);
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    const items = ["Opening hours", "School canteen"].map((title, i) => ({ id: `doc_${i}`, externalId: `doc_${i}`, title, url: null, updatedAt: "2026-01-20T10:08:00Z", addedAt: "2026-01-20T10:08:00Z", leftOut: null, folder: null, movedFrom: null, citedBy: null, lastCitedAt: null }));
    await page.route(/\/v1\/admin\/sources\/[^/]+\/pages\?/, (route) => route.fulfill({ json: { items, total: 2, pages: 2, leftOut: 0, hasFolders: false, canChange: true, cited: null } }));
    // Only the list, and as tall as what it holds (this window has one height, 1.0.59), so that the dialog is less tall than the screen.
    await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.head.append(Object.assign(document.createElement("style"), { textContent: "dialog form{display:none!important}dialog[open]{height:fit-content!important}" }))));
    await signIn(page);
    await goTo(page, "knowledge");
    const source = await openRow(page.locator("section.page:not(.pending) tr", { hasText: sources.manual.name }).first());
    await pressInRow(source, sources.manual.name, "Documents");
    const dialog = page.locator("dialog[open]");
    const title = dialog.locator("tbody tr").first().locator("button.row-head");
    await expect(title).toBeVisible();
    const tops = () => Promise.all([dialog, title].map((x) => x.evaluate((el) => Math.round(el.getBoundingClientRect().top))));
    const before = await tops();
    const tall = await dialog.evaluate((el) => el.getBoundingClientRect().height);
    expect(tall, "the dialog has room on the screen").toBeLessThan(700);
    await title.click();
    await expect(title).toHaveAttribute("aria-expanded", "true");
    expect(await dialog.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThan(tall + 20);
    expect(await tops()).toEqual(before);
  } finally {
    await sources.remove();
  }
});

test("a link in a row opens from the row, and a wider screen shows the table as it was drawn", async ({ page, request }) => {
  const sources = await rowSources(request);
  try {
    const put = await request.put(`/v1/admin/sources/${sources.manual.id}/documents`, { headers: headers(), data: { title: "Opening hours", url: "https://www.example.com/opening-hours", content: "Monday to Friday, 9 to 12." } });
    expect(put.ok(), String(put.status())).toBe(true);
    await signIn(page);
    await goTo(page, "knowledge");
    const row = await openRow(shown(page).locator("tr", { hasText: sources.manual.name }));
    await pressInRow(row, sources.manual.name, "Documents");
    const doc = page.getByRole("dialog", { name: /documents/i }).locator("tbody tr").first();
    const link = doc.locator("a:visible");
    await expect(doc.locator(".row-head")).toContainText("Opening hours");
    await expect(link).toHaveCount(0);
    await doc.locator("button.row-head").click();
    await expect(link).toHaveAttribute("href", "https://www.example.com/opening-hours");
    await expect(link).toHaveText("/opening-hours");
    await page.setViewportSize({ width: 1200, height: 844 });
    await expect(page.locator(".row-head, .row-fold, .row-plain, .row-said")).toHaveCount(0);
    await expect(link).toHaveText("/opening-hours");
    await expect(doc.locator("td").first()).toHaveText("Opening hours/opening-hours");
  } finally {
    await sources.remove();
  }
});

test("what a row opens reads as pairs: a label by its value, a long name and its state whole, one left edge", async ({ page }) => {
  // Reads one of the console's modules below.
  await fromSources(page);
  await signIn(page);
  await goTo(page, "knowledge");
  // A list drawn by the console's own helpers, with a value of each kind.
  await shown(page).evaluate(async (section) => {
    const { h, headRow } = await import("/admin/lib/ui.js");
    const line = (...kids) => h("div", {}, ...kids);
    const chip = (tone, text) => h("span", { class: `badge ${tone}`, text });
    const table = h("table", { class: "stacked" }, headRow("Name", "Channel", "Scope", "Tools", "Status", ""), h("tbody", {}, h("tr", {},
      h("td", { "data-label": "Name" }, h("strong", { text: "The portal of the online services, the payments and the appointments of every office of the town" }), h("div", { class: "small muted", "data-label": "Assistant", text: "Front office" })),
      h("td", { "data-label": "Channel" }, line("The messaging service that people of the town use most on their phones"), line(chip("ok", "on"))),
      h("td", { "data-label": "Scope" }, chip("", "Every setting of the organization, its people and its data")),
      h("td", { "data-label": "Tools" }, line(h("code", { text: "look_up" }), chip("warn", "answers without asking the person who writes first")), line(h("code", { text: "book" }), chip("ok", "new"))),
      h("td", { "data-label": "Status" }, h("button", { class: "link-btn", type: "button", text: "Show all" })),
      h("td", { class: "row" }, h("button", { class: "btn", type: "button", text: "Edit" })),
    )));
    table.id = "drawn";
    section.append(h("div", { class: "card" }, table));
  });
  const row = page.locator("#drawn tbody tr");
  const head = row.locator("button.row-head");
  const cut = () => head.locator(".row-head-name, .row-head-word").evaluateAll((els) => els.map((el) => el.scrollHeight > el.clientHeight + 1 || (el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)));
  await expect(head).toBeVisible();
  expect(await cut(), "closed, two lines of the name and one of the rest").toEqual([true, true]);
  await head.click();
  expect(await cut(), "open, all of it").toEqual([false, false]);
  const seen = await row.evaluate((tr) => {
    const rects = (node) => {
      const texts = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      const out = [];
      while (texts.nextNode()) {
        const r = document.createRange();
        r.selectNodeContents(texts.currentNode);
        out.push(...[...r.getClientRects()].filter((x) => x.width));
      }
      return out;
    };
    const cell = (label) => [...tr.cells].find((c) => c.dataset.label === label);
    const [scope, tools, status] = ["Scope", "Tools", "Status"].map(cell);
    const label = (td) => { const top = td.getBoundingClientRect().top + parseFloat(getComputedStyle(td).paddingTop); return { top, bottom: top + parseFloat(getComputedStyle(td, "::before").height) }; };
    const value = (td) => ({ top: Math.min(...rects(td).map((x) => x.top)), bottom: Math.max(...rects(td).map((x) => x.bottom)), left: Math.min(...rects(td).map((x) => x.left)) });
    const mark = tools.querySelector(".badge");
    const [first, second] = tools.children;
    return {
      hidden: getComputedStyle(cell("Channel")).display,
      above: label(tools).top - value(scope).bottom,
      below: value(tools).top - label(tools).bottom,
      items: second.getBoundingClientRect().top - first.getBoundingClientRect().bottom,
      apart: second.lastChild.getBoundingClientRect().left - second.firstChild.getBoundingClientRect().right,
      scope: { lines: new Set(rects(scope).map((x) => Math.round(x.top))).size, ground: getComputedStyle(scope.firstElementChild).backgroundColor },
      mark: { tall: mark.getBoundingClientRect().height, corner: parseFloat(getComputedStyle(mark).borderTopLeftRadius) },
      edges: [scope, status].map((td) => Math.round(value(td).left - td.getBoundingClientRect().left)),
    };
  });
  // Said whole by the head: not again below.
  expect(seen.hidden).toBe("none");
  expect(seen.above).toBeGreaterThan(seen.below + 6);
  expect(seen.items).toBeGreaterThanOrEqual(8);
  expect(seen.apart).toBeGreaterThanOrEqual(4);
  expect(seen.scope).toEqual({ lines: 2, ground: "rgba(0, 0, 0, 0)" });
  expect(seen.mark.tall).toBeGreaterThan(seen.mark.corner * 3);
  expect(seen.edges).toEqual([0, 0]);

  // A figure longer than its row goes on under it, instead of past the card.
  await shown(page).evaluate(async (section) => {
    const { h, headRow } = await import("/admin/lib/ui.js");
    const cells = [["Widget", h("strong", { text: "The portal" })], ["Used today", "1,512,000 of 1,500,000 (101%) for every site"], ["Last 7 days, on average", "420,000"]];
    section.append(h("div", { class: "card" }, h("table", { class: "stacked", id: "figures" }, headRow(...cells.map(([name]) => name)), h("tbody", {}, h("tr", {}, cells.map(([name, value]) => h("td", { "data-label": name }, value)))))));
  });
  const figure = page.locator("#figures .row-head-facts");
  await expect(figure).toHaveText("Used today: 1,512,000 of 1,500,000 (101%) for every site");
  const ends = await figure.evaluate((el) => {
    const words = document.createRange();
    words.selectNodeContents(el);
    return { words: Math.max(...[...words.getClientRects()].map((r) => r.right)), row: el.closest("tr").getBoundingClientRect().right };
  });
  expect(ends.words).toBeLessThanOrEqual(ends.row);
});
