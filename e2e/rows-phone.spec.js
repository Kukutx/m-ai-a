// The rows of a list on a phone (1.0.56, static/admin/lib/foldRows.js), 390 px wide with the text at 125 %: closed, a row
// is its name, its state and one value; a tap anywhere on that opens the rest under it. By touch, by keyboard and for a
// screen reader; open rows stay open when the page draws itself again, and nothing moves by itself. A wider screen shows
// every column as before.
import { expect, seed, signIn, test } from "./helpers.js";
import { goTo, openRow, rowSources } from "./dialog-actions.js";

const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const shown = (page) => page.locator("section.page:not(.pending)");
const heads = 'button.row-head[aria-expanded="false"]';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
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
    for (const view of views) {
      await goTo(page, view);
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
        if (r.name === "no head" || (r.height !== null && r.height < 44) || r.also.length || r.wide > 6) wrong.push({ view, ...r });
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

test("a name that is a link keeps its link, and a wider screen shows the table as it was drawn", async ({ page, request }) => {
  const sources = await rowSources(request);
  try {
    const put = await request.put(`/v1/admin/sources/${sources.manual.id}/documents`, { headers: headers(), data: { title: "Opening hours", url: "https://www.example.com/opening-hours", content: "Monday to Friday, 9 to 12." } });
    expect(put.ok(), String(put.status())).toBe(true);
    await signIn(page);
    await goTo(page, "knowledge");
    const row = await openRow(shown(page).locator("tr", { hasText: sources.manual.name }));
    await row.getByRole("button", { name: `More actions for ${sources.manual.name}` }).filter({ visible: true }).click();
    await page.getByRole("menuitem", { name: "Documents", exact: true }).click();
    const doc = page.getByRole("dialog", { name: /documents/i }).locator("tbody tr").first();
    const link = doc.locator("a:visible");
    await expect(doc.locator(".row-head")).toContainText("Opening hours");
    await expect(link).toHaveCount(0);
    await doc.locator("button.row-head").click();
    await expect(link).toHaveAttribute("href", "https://www.example.com/opening-hours");
    await expect(link).toHaveText("www.example.com/opening-hours");
    await page.setViewportSize({ width: 1200, height: 844 });
    await expect(page.locator(".row-head, .row-fold, .row-plain, .row-said")).toHaveCount(0);
    await expect(link).toHaveText("Opening hours");
    await expect(doc.locator("td").first()).toHaveText("Opening hours");
  } finally {
    await sources.remove();
  }
});
