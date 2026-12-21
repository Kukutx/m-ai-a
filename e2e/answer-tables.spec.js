import { expect, seed, test } from "./helpers.js";

// Tables in answers (1.0.55): in the 400 px panel each row is a card («heading: value» lines, nothing past the panel's
// edge); the expanded panel keeps the grid, which scrolls in its box with a shadow where more follows; short cells stay
// on one line. A verified answer with a table, given as it is by the built-in extractive mode.

const QUESTION = "When are the town offices open?";
const TABLE = `The offices receive the public at these times:

| Office | Monday – Friday | Thursday afternoon | Contacts |
| --- | --- | --- | --- |
| Registry and civil status | 9:00 – 12:30 | 15:00 – 17:30 | registry.office@town.example.com |
| Taxes | 9:00 – 12:00 | 15:00 – 17:00 | taxes.office@town.example.com |
| Building and business permits desk (one-stop shop) | 10:00 – 12:00 | closed | permits.desk@town.example.com |`;

let made;
test.beforeAll(async ({ request }) => {
  const headers = { authorization: `Bearer ${seed().adminKey}` };
  const src = await (await request.post("/v1/admin/sources", { headers, data: { name: "Office hours e2e", type: "answers" } })).json();
  const put = await request.put(`/v1/admin/sources/${src.id}/answers`, { headers, data: { question: QUESTION, answer: TABLE } });
  expect(put.ok(), await put.text()).toBe(true);
  const assistant = await (await request.post("/v1/admin/assistants", { headers, data: { name: "Town offices", mainLanguage: "en", sourceIds: [src.id] } })).json();
  const origin = `http://localhost:${process.env.E2E_PORT ?? 8788}`;
  const widgets = [];
  for (const preset of ["default", "institutional"]) {
    const res = await request.post("/v1/admin/widgets", { headers, data: { name: `Tables ${preset}`, assistantId: assistant.id, allowedOrigins: [origin], defaultLocale: "en", theme: { preset } } });
    expect(res.status(), await res.text()).toBe(201);
    widgets.push((await res.json()).widget);
  }
  made = { headers, src, assistant, widgets };
});
test.afterAll(async ({ request }) => {
  for (const w of made?.widgets ?? []) await request.delete(`/v1/admin/widgets/${w.id}`, { headers: made.headers });
  if (made) await request.delete(`/v1/admin/assistants/${made.assistant.id}`, { headers: made.headers });
  if (made) await request.delete(`/v1/admin/sources/${made.src.id}`, { headers: made.headers });
});

/** The answer's table as the browser's own accessibility tree has it (Chromium, through the DevTools protocol): how many
    of each role inside the last table. */
async function tableRoles(page) {
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = await cdp.send("Accessibility.getFullAXTree");
  await cdp.detach();
  const byId = new Map(nodes.map((n) => [n.nodeId, n]));
  const tables = nodes.filter((n) => n.role?.value === "table" && !n.ignored);
  const count = { table: tables.length };
  const walk = (n) => {
    for (const id of n.childIds ?? []) {
      const c = byId.get(id);
      if (!c) continue;
      const role = c.role?.value;
      if (!c.ignored && ["row", "columnheader", "cell", "gridcell"].includes(role)) count[role] = (count[role] ?? 0) + 1;
      walk(c);
    }
  };
  if (tables.length) walk(tables.at(-1));
  return count;
}
// One table of 4 columns, a heading row and 3 rows: 12 cells, and the source's number the answer ends with, in a cell
// of its own after the last row's.
const ROLES = { table: 1, row: 4, columnheader: 4, cell: 13 };

async function ask(page, widget) {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`/demo?widget=${widget.id}`);
  await page.getByRole("button", { name: "Virtual assistant" }).click();
  const input = page.getByRole("textbox").last();
  await input.fill(QUESTION);
  await input.press("Enter");
  const table = page.locator(".ga-msg-assistant .ga-table").last();
  await expect(table.locator("tbody tr")).toHaveCount(3, { timeout: 15_000 });
  return table;
}

for (const preset of ["default", "institutional"]) {
  test(`${preset}: in the 400 px panel each row is a card with every cell inside the panel; expanded, a grid that scrolls with a shadow`, async ({ page }) => {
    const table = await ask(page, made.widgets[preset === "default" ? 0 : 1]);
    const panel = page.locator(".ga-panel");
    const edge = await panel.evaluate((p) => p.getBoundingClientRect().right);
    // Cards: rows as blocks, the headings out of sight but read out, every cell «heading: value», the first value bold.
    const look = await table.evaluate((t) => {
      const row = t.querySelector("tbody tr");
      const cells = [...row.querySelectorAll("td")];
      return {
        row: getComputedStyle(row).display,
        head: t.querySelector("thead").getBoundingClientRect().width,
        title: Number(getComputedStyle(cells[0]).fontWeight),
        label: getComputedStyle(cells[1], "::before").content,
        titleLabel: getComputedStyle(cells[0], "::before").content,
        titleLabelWeight: Number(getComputedStyle(cells[0], "::before").fontWeight),
        scrolls: t.scrollWidth > t.clientWidth + 1,
        right: Math.max(...[...t.querySelectorAll("td")].map((c) => c.getBoundingClientRect().right)),
      };
    });
    expect(look.row).toBe("block");
    expect(look.head).toBeLessThanOrEqual(1);
    expect(look.title).toBeGreaterThanOrEqual(600);
    // The label is seen, not read out a second time after the column's heading ("/ ''").
    expect(look.label).toMatch(/^"Monday – Friday: " \/ ""$/);
    expect(look.titleLabel).toMatch(/^"Office: " \/ ""$/);
    expect(look.titleLabelWeight).toBe(400);
    expect(look.scrolls).toBe(false);
    expect(look.right).toBeLessThanOrEqual(edge);
    await expect(table.locator("tbody tr").first()).toContainText("registry.office@town.example.com");
    // Still a table, with its headings and cells, for a screen reader.
    expect(await tableRoles(page)).toEqual(ROLES);

    // Expanded (760 px): the grid again, short cells on one line, the table scrolling sideways in its box.
    await panel.getByRole("button", { name: "Expand" }).click();
    await expect(panel).toHaveClass(/ga-expanded/);
    await expect.poll(() => table.evaluate((t) => getComputedStyle(t.querySelector("tbody tr")).display)).toBe("table-row");
    const grid = await table.evaluate((t) => {
      const short = t.querySelector("td.ga-short");
      // One line box for its text (the cell itself is as high as its row).
      const text = document.createRange();
      text.selectNodeContents(short);
      const tops = new Set([...text.getClientRects()].map((r) => Math.round(r.top)));
      return { short: short.textContent, oneLine: tops.size === 1, bg: getComputedStyle(t).backgroundImage };
    });
    expect(grid.short).toBe("9:00 – 12:30");
    expect(grid.oneLine).toBe(true);
    // The shadows and their covers: two gradients that scroll with the table, two that stay at the box's edges.
    expect(grid.bg.match(/gradient/g)?.length).toBe(4);
    expect(await tableRoles(page)).toEqual(ROLES);
  });
}
