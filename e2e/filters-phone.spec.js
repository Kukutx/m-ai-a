// The filters above a list on a phone (1.0.56, static/admin/lib/filters.js): each filter's name stands over its field,
// every field is as wide as the list below, and no placeholder is cut; with the text as it comes, at 125 % and at 200 %.
// Since 1.0.58 every page has the Inbox's «Filters» (lib/filters.js filterPanel): the fields are in a panel over the list,
// and a search shares its line with the button.
// The audit log's two days stand side by side where both show whole. A wider screen keeps the filters on a row.
import { randomUUID } from "node:crypto";
import { expect, fromSources, seed, signIn, test, withTestDatabase } from "./helpers.js";
import { goTo, openRow, pressInRow, rowSources } from "./dialog-actions.js";

/** A document in the source, so its list and the filters over it are there. */
const oneDocument = (page) =>
  page.route(/\/v1\/admin\/sources\/[^/]+\/pages\?/, (route) =>
    route.fulfill({
      json: {
        items: [{ id: "doc_1", externalId: "hours", title: "Opening hours", url: null, updatedAt: new Date().toISOString(), leftOut: null, folder: null, movedFrom: null }],
        total: 1, pages: 1, leftOut: 0, hasFolders: false, canChange: true,
      },
    }),
  );
const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const shown = (page) => page.locator("section.page:not(.pending)");
const textSize = async (page, standard) => {
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard, fixed: Math.round(standard * 0.8) } });
  await expect.poll(() => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))).toBe(standard);
};

/** A second channel and a second assistant in the lists, so both can be chosen; long names, as they are in use. */
async function twoOfEach(page) {
  for (const list of ["widgets", "assistants"])
    await page.route(`**/v1/admin/${list}`, async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const response = await route.fetch();
      const items = await response.json();
      await route.fulfill({ response, json: [...items, { ...items[0], id: "00000000-0000-4000-8000-0000000000a1", name: "One-stop desk of the example website for businesses and certificates" }] });
    });
}

/** A request that waits: the Inbox has a search and filters only over a list. */
async function oneRequest() {
  const id = `conv_${randomUUID().replace(/-/g, "")}`;
  await withTestDatabase((sql) => sql`INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind, title, handoff_at, handoff_notified_at)
    SELECT ${id}, tenant_id, assistant_id, id, ${`anon:${id}`}, 'anonymous', 'A request that waits', now(), now() FROM widgets WHERE id = ${seed().widgetId}`);
  return { remove: () => withTestDatabase((sql) => sql`DELETE FROM conversations WHERE id = ${id}`) };
}

/** Every row of filters in sight: its fields with what is wrong in how they stand, on a phone. */
const filters = (page) =>
  page.evaluate(() => {
    const scope = document.querySelector("dialog[open]") ?? document.querySelector("section.page:not(.pending)");
    const ruler = document.createElement("canvas").getContext("2d");
    const seen = [];
    for (const row of scope.querySelectorAll(".filters")) {
      if (!row.checkVisibility()) continue;
      const edge = row.getBoundingClientRect();
      const below = [...scope.querySelectorAll(".card,table.stacked")].filter((el) => el.checkVisibility() && !el.contains(row)).map((el) => el.getBoundingClientRect()).filter((r) => r.top >= edge.bottom);
      const list = below.length ? { left: Math.min(...below.map((r) => r.left)), right: Math.max(...below.map((r) => r.right)) } : null;
      for (const field of row.querySelectorAll("select,input:not([type=checkbox],[type=radio],[type=file])")) {
        if (!field.checkVisibility() || field.closest("form form, .ib-filters>form")) continue;
        const label = field.closest("label");
        const button = field.closest(".filter-panel") ? null : row.querySelector(":scope>.filters-btn");
        const end = button?.checkVisibility() ? button.getBoundingClientRect().left - parseFloat(getComputedStyle(row).columnGap) : edge.right;
        const name = document.createRange();
        name.selectNodeContents(label);
        name.setEndBefore(field);
        const words = [...name.getClientRects()].filter((r) => r.width && r.height);
        const box = field.getBoundingClientRect();
        const style = getComputedStyle(field);
        ruler.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const room = field.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        const hint = field.placeholder && getComputedStyle(field, "::placeholder").color !== "rgba(0, 0, 0, 0)" ? field.placeholder : null;
        const wrong = [];
        if (!words.length && !hint) wrong.push("no name in sight");
        if (words.some((r) => r.bottom > box.top)) wrong.push("its name is not over it");
        if (words.length && hint) wrong.push("its name and its placeholder both");
        if (hint && ruler.measureText(hint).width > room + 1) wrong.push(`its placeholder is cut: ${Math.ceil(ruler.measureText(hint).width)} px in ${Math.floor(room)}`);
        if (field.type !== "date" && (Math.abs(box.left - edge.left) > 1 || Math.abs(box.right - end) > 1)) wrong.push(`from ${Math.round(box.left)} to ${Math.round(box.right)}, not ${Math.round(edge.left)} to ${Math.round(end)}`);
        if (box.left < edge.left - 1 || box.right > edge.right + 1) wrong.push("past the edge");
        if (!row.closest(".card,dialog,.ib") && list && (Math.abs(edge.left - list.left) > 1 || Math.abs(edge.right - list.right) > 1)) wrong.push("not as wide as the list below");
        if (box.height < 44) wrong.push(`${box.height} px tall`);
        seen.push({ field: field.getAttribute("aria-label") ?? name.toString().trim(), wrong });
      }
    }
    const wide = document.documentElement.scrollWidth - innerWidth;
    return { fields: seen.map((f) => f.field), wrong: [...seen.filter((f) => f.wrong.length), ...(wide > 0 ? [{ page: `${wide} px wider than the screen` }] : [])] };
  });

test("each filter's name over its field, every field as wide as the list, nothing cut: on every page with filters", async ({ page, request }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await twoOfEach(page);
  await oneDocument(page);
  const sources = await rowSources(request);
  const [assistant] = await (await request.get("/v1/admin/assistants", { headers: headers() })).json();
  const waiting = await oneRequest();
  const suite = await (await request.post("/v1/admin/evals", { headers: headers(), data: { name: `Filters e2e ${Date.now().toString(36)}`, assistantId: assistant.id } })).json();
  const fromRow = (kind, action) => async () => {
    await goTo(page, "knowledge");
    const row = await openRow(shown(page).locator("tr", { hasText: sources[kind].name }).first());
    await pressInRow(row, sources[kind].name, action);
    await expect(page.locator("dialog[open] .filters")).toBeVisible();
  };
  const open = () => shown(page).getByRole("button", { name: /^Filters/ }).click();
  const PAGES = {
    audit: { fields: ["What was changed", "From", "To", "Name or ID of what was changed"], open },
    conversations: { fields: ["Search titles and people", "Channel", "Assistant", "Last activity"], open },
    inbox: { fields: ["Channel", "Assistant"], open },
    insights: { fields: ["Channel", "Assistant"], open },
    overview: { fields: ["One row per", "Split by"], open: () => shown(page).locator("summary", { hasText: "Usage and performance" }).click() },
    "a test set": { fields: ["Assistant", "Version"], go: async () => {
      await page.evaluate((id) => (location.hash = `#/evals/${id}`), suite.id);
      await expect(shown(page)).toHaveAttribute("data-route", /^#\/evals\/./);
    } },
    documents: { fields: ["Search titles and addresses", "Show", "Answers"], go: fromRow("manual", "Documents"), open: () => page.locator("dialog[open]").getByRole("button", { name: /^Filters/ }).click() },
    answers: { fields: ["Filter"], go: fromRow("answers", "Answers") },
  };
  try {
    await signIn(page);
    const wrong = [];
    for (const [name, { fields, go = () => goTo(page, name), open }] of Object.entries(PAGES)) {
      await textSize(page, 16);
      await go();
      await expect(page.locator(".filters").first()).toBeAttached();
      await expect(page.locator("section.page[aria-busy]")).toHaveCount(0);
      await open?.();
      for (const [width, size] of [[390, 16], [390, 20], [390, 32], [360, 20], [360, 32]]) {
        await page.setViewportSize({ width, height: 844 });
        await textSize(page, size);
        const found = await filters(page);
        expect(found.fields, `${name}: its filters`).toEqual(fields);
        for (const w of found.wrong) wrong.push({ name, width, size, ...w });
      }
      await page.setViewportSize({ width: 390, height: 844 });
      const dialog = page.locator("dialog[open]");
      if (await dialog.count()) {
        // The first Escape closes the panel of filters, the next one the window.
        if (open) await page.keyboard.press("Escape");
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
      }
    }
    expect(wrong).toEqual([]);
  } finally {
    await waiting.remove();
    await sources.remove();
    await request.delete(`/v1/admin/evals/${suite.id}`, { headers: headers() });
  }
});

test("the audit log's two days share a line where both show whole, in equal columns, else one stands under the other; a wider screen keeps them together on the filters' row", async ({ page }) => {
  await signIn(page);
  await goTo(page, "audit");
  const from = shown(page).getByLabel("From", { exact: true });
  const to = shown(page).getByLabel("To", { exact: true });
  // On a phone they are in the panel behind «Filters», which stays open as the screen changes.
  await shown(page).getByRole("button", { name: /^Filters/ }).click();
  await from.fill("2026-12-20");
  await to.fill("2026-12-22");
  /** The two fields, and the width each needs for its date and its calendar mark. */
  const days = () =>
    Promise.all([from, to].map((f) => f.evaluate((el) => {
      const { left, right, top, width } = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      const ruler = document.createElement("canvas").getContext("2d");
      ruler.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const needs = ruler.measureText("mm/dd/yyyy").width + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + 1.75 * parseFloat(style.fontSize);
      return { left, right, top, width, needs };
    })));
  for (const [width, size, together] of [[390, 16, true], [390, 20, true], [390, 32, false], [360, 32, false]]) {
    await page.setViewportSize({ width, height: 844 });
    await textSize(page, size);
    const [a, b] = await days();
    const at = `${width} px, text at ${(size / 16) * 100} %`;
    expect(a.width, at).toBeCloseTo(b.width, 0);
    for (const d of [a, b]) expect(d.width, at).toBeGreaterThanOrEqual(d.needs - 1);
    if (together) {
      expect(b.top, at).toBeCloseTo(a.top, 0);
      expect(b.left, at).toBeGreaterThan(a.right);
    } else {
      expect(b.top, at).toBeGreaterThan(a.top + 44);
      expect(b.left, at).toBeCloseTo(a.left, 0);
    }
  }
  // A tablet and a small laptop: each name beside its field, the search by its placeholder, the two days on one line.
  await textSize(page, 16);
  const search = shown(page).getByRole("searchbox", { name: "Name or ID of what was changed" });
  for (const width of [768, 1024, 1366]) {
    await page.setViewportSize({ width, height: 768 });
    const [a, b] = await days();
    expect(b.top, `${width} px`).toBeCloseTo(a.top, 0);
    await expect(shown(page).locator(".filter-name")).toBeHidden();
    expect(await search.evaluate((el) => getComputedStyle(el, "::placeholder").color)).not.toBe("rgba(0, 0, 0, 0)");
    const name = await shown(page).locator(".filter-days label").first().evaluate((el) => {
      const words = document.createRange();
      words.selectNode(el.firstChild);
      return { right: words.getBoundingClientRect().right, field: el.lastChild.getBoundingClientRect().left };
    });
    expect(name.right, `${width} px`).toBeLessThan(name.field);
  }
});

test("an entry of the audit log says its day without being opened, the time when it is of today; open, what each value is", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const days = [0, 1, 4];
  const at = days.map((d) => new Date(Date.now() - d * 86_400_000).toISOString());
  const entry = (i) => ({ id: `aud_${i}`, at: at[i], action: "playbooks.update", status: 200, ip: null, actor: { type: "user", id: "usr_1", name: "Anna Example" }, target: { type: "playbooks", id: `pb_${i}`, name: `School canteen ${i}` }, changes: { title: `School canteen ${i}` } });
  await page.route(/\/v1\/admin\/audit-log\?/, (route) => route.fulfill({ json: { items: days.map((_, i) => entry(i)), nextCursor: null } }));
  // Reads one of the console's modules below.
  await fromSources(page);
  await signIn(page);
  await textSize(page, 20);
  await goTo(page, "audit");
  const rows = shown(page).locator("tbody tr");
  await expect(rows).toHaveCount(3);
  const said = await page.evaluate(async (at) => {
    const { fmtDate } = await import("/admin/lib/ui.js");
    return at.map((x) => ({ whole: fmtDate(x), day: fmtDate(x).split(",")[0], time: fmtDate(x).split(/,\s/)[1] }));
  }, at);
  for (const [i, { day, time }] of said.entries()) {
    await expect(rows.nth(i).locator(".row-head-line")).toHaveText(`School canteen ${i} · ${i ? day : `Today, ${time}`}`);
  }
  await openRow(rows.nth(1));
  await expect(rows.nth(1).locator('td[data-label="When"]')).toHaveText(said[1].whole);
});
