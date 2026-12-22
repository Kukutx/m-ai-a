// Every list with row actions fits a phone (1.0.55): on a phone 390 px wide with the text at 125 %, on every page of
// the menu, on a test set's own page and in the knowledge dialogs that list rows, no table with row actions is wider
// than its card or dialog, and no row's actions cover another of its values. The page itself may not scroll sideways while a card does, so each table is measured against
// its card, not the page. Each row is opened first: closed, it shows its name and its state (rows-phone.spec.js).
import { expect, seed, signIn, test } from "./helpers.js";
import { goTo, openRow, rowSources } from "./dialog-actions.js";

const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
});

/** Lists that are empty without data: a test set with a question and a run, a webhook, an action, an MCP server. */
async function lists(request) {
  const made = [];
  const post = async (path, data) => {
    const res = await request.post(`/v1/admin${path}`, { headers: headers(), data });
    expect(res.ok(), `${path}: ${res.status()} ${await res.text()}`).toBe(true);
    return res.json();
  };
  const stamp = Date.now().toString(36);
  const assistant = (await (await request.get("/v1/admin/assistants", { headers: headers() })).json())[0];
  const suite = await post("/evals", { name: `Phone tables ${stamp}`, assistantId: assistant.id });
  made.push(`/evals/${suite.id}`);
  await post(`/evals/${suite.id}/cases`, { cases: [{ question: "When is the registry office open on Saturday mornings?" }] });
  await post(`/evals/${suite.id}/runs`, {});
  made.push(`/webhooks/${(await post("/webhooks", { url: "https://hooks.example.com/phone-tables", events: ["conversation.created", "handoff.requested"] })).webhook.id}`);
  made.push(`/actions/${(await post("/actions", { name: `phone_tables_${stamp}`, title: "Look up an appointment", description: "Finds an appointment by its number.", url: "https://api.example.com/appointments" })).id}`);
  made.push(`/mcp-servers/${(await post("/mcp-servers", { name: `phone${stamp.slice(-5)}`, title: "Help desk", url: "http://127.0.0.1:9/mcp" })).id}`);
  return { suite, remove: () => Promise.all(made.map((p) => request.delete(`/v1/admin${p}`, { headers: headers() }))) };
}

/** A visitor's conversation, so Conversations lists one: asked through the widget, from the console's page. */
const converse = (page) =>
  page.evaluate(
    async ([widgetId, content]) => {
      const post = (path, body, token) =>
        fetch(path, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }).then((r) => r.json());
      const { token } = await post("/v1/sessions", { widgetId, anonymousId: `e2e-phone-tables-${Date.now()}` });
      const conv = await post("/v1/conversations", {}, token);
      const { run } = await post(`/v1/conversations/${conv.id}/runs`, { content }, token);
      for (let i = 0; i < 100; i++) {
        const { status } = await fetch(`/v1/runs/${run.id}`, { headers: { authorization: `Bearer ${token}` } }).then((x) => x.json());
        if (status !== "queued" && status !== "running") return;
        await new Promise((ok) => setTimeout(ok, 100));
      }
      throw new Error(`run ${run.id} did not end`);
    },
    [seed().widgetId, `When is the registry office open on Saturday mornings ${Date.now()}?`],
  );

/**
 * Each visible table with row actions on the page, or in the open dialog: how far it runs past its card (the dialog's
 * body), and the rows whose actions cover a value.
 */
const measure = (page, inDialog = false) =>
  page.evaluate((inDialog) => {
    const out = [];
    for (const table of document.querySelectorAll(inDialog ? "dialog[open] .dlg-body table" : "section.page:not(.pending) table")) {
      if (!table.checkVisibility() || !table.querySelector(":scope>tbody>tr>td.row:last-child")) continue;
      const card = table.closest(inDialog ? ".dlg-body" : ".card, section.page");
      const box = card.getBoundingClientRect();
      const style = getComputedStyle(card);
      const inner = box.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight);
      const covered = [];
      for (const tr of table.querySelectorAll(":scope>tbody>tr")) {
        const actions = tr.querySelector(":scope>td.row:last-child");
        if (!actions || !tr.checkVisibility()) continue;
        const a = actions.getBoundingClientRect();
        for (const td of tr.querySelectorAll(":scope>td:not(.row)")) {
          // What the cell shows, not its box: its content within the room it keeps for it (inside its padding, which may
          // run under the actions; text cut short past that room is not shown).
          const range = document.createRange();
          range.selectNodeContents(td);
          const c = range.getBoundingClientRect();
          const b = td.getBoundingClientRect();
          const s = getComputedStyle(td);
          const r = {
            left: Math.max(c.left, b.left + parseFloat(s.borderLeftWidth) + parseFloat(s.paddingLeft)),
            right: Math.min(c.right, b.right - parseFloat(s.borderRightWidth) - parseFloat(s.paddingRight)),
            top: Math.max(c.top, b.top + parseFloat(s.borderTopWidth) + parseFloat(s.paddingTop)),
            bottom: Math.min(c.bottom, b.bottom - parseFloat(s.borderBottomWidth) - parseFloat(s.paddingBottom)),
          };
          if (!td.checkVisibility() || r.right <= r.left || r.bottom <= r.top) continue;
          if (r.left < a.right - 1 && a.left < r.right - 1 && r.top < a.bottom - 1 && a.top < r.bottom - 1) covered.push(td.dataset.label ?? td.textContent.trim().slice(0, 30));
        }
      }
      const head = [...table.querySelectorAll("thead th")].map((th) => th.textContent.trim()).filter(Boolean).join(", ");
      out.push({ table: head || table.querySelector("td")?.textContent.trim().slice(0, 40), past: Math.round(table.getBoundingClientRect().right - inner), covered });
    }
    return out;
  }, inDialog);

test("no list with row actions is wider than its card or covers a value with its actions, on any page", async ({ page, request }) => {
  test.setTimeout(240_000);
  const data = await lists(request);
  const sources = await rowSources(request);
  try {
    await signIn(page);
    await converse(page);
    const views = await page.locator(".nav [data-view]").evaluateAll((els) => els.map((el) => el.dataset.view));
    expect(views.length).toBeGreaterThan(10);
    const found = [];
    const check = async (where, inDialog) => {
      await page.evaluate(() => document.querySelectorAll('button.row-head[aria-expanded="false"]').forEach((head) => head.click()));
      const tables = await measure(page, inDialog);
      for (const t of tables) if (t.past > 1 || t.covered.length) found.push({ where, ...t });
      return tables.length;
    };
    let seen = 0;
    for (const view of views) {
      await goTo(page, view);
      seen += await check(view);
    }
    // A test set's own page: its runs and its questions.
    await page.evaluate((id) => (location.hash = `#/evals/${id}`), data.suite.id);
    await expect(page.locator("section.page:not(.pending)")).toHaveAttribute("data-route", new RegExp(`^#/evals/${data.suite.id}`));
    await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
    seen += await check("evals/<set>");
    // The knowledge dialogs that list rows: a source's documents (with a long title) and its verified answers.
    await request.put(`/v1/admin/sources/${sources.manual.id}/documents`, {
      headers: headers(),
      data: { title: "Opening hours of the registry office and the documents to bring", url: null, content: "Monday to Friday, 9 to 12." },
    });
    for (const [kind, open, name] of [["manual", "Documents", /documents/i], ["answers", "Answers", /verified answers/i]]) {
      await goTo(page, "knowledge");
      const row = await openRow(page.locator("section.page:not(.pending) tr", { hasText: sources[kind].name }).first());
      const button = row.getByRole("button", { name: open, exact: true });
      if (await button.isVisible()) await button.click();
      else {
        await row.getByRole("button", { name: `More actions for ${sources[kind].name}` }).filter({ visible: true }).click();
        await page.getByRole("menuitem", { name: open, exact: true }).click();
      }
      const dialog = page.getByRole("dialog", { name });
      await expect(dialog.locator("tbody tr").first()).toBeVisible();
      seen += await check(`${open} dialog`, true);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    }
    expect(seen, "tables with row actions measured").toBeGreaterThan(8);
    expect(found).toEqual([]);
  } finally {
    await Promise.all([data.remove(), sources.remove()]);
  }
});
