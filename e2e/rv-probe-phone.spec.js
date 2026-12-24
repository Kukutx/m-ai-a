import { expect, seed, signInAs, test, withTestDatabase } from "./helpers.js";
test.beforeEach(() => test.setTimeout(90_000));
const T = Date.now();
const conv = (n, minutes) => { const at = new Date(T - minutes * 60_000).toISOString(); return { id: `conv_rv${n}`, title: `Riga ${n}`, subjectId: `anon:${n}`, subjectKind: "anonymous", widgetId: seed().widgetId, assistantId: "x", messageCount: 2, createdAt: at, updatedAt: at, mode: "ai" }; };
/** Conversations answered by the test: `all` is the list. */
async function served(page, all) {
  const state = { all };
  await page.route(/\/v1\/admin\/conversations\?(?!.*limit=200)/, (route) => route.fulfill({ json: { items: state.all, nextCursor: null } }));
  return state;
}
const shown = (page) => page.locator("section.page:not(.pending):not([aria-busy])");
const look = (page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));
const tools = (page) => page.evaluate(() => { const p = document.querySelector("section.page:not(.pending)"); const v = (q) => [...p.querySelectorAll(q)].filter((x) => x.checkVisibility()).length; return { bars: p.querySelectorAll(".cv-toolbar").length, search: v("input[type=search]"), filters: v(".filters-btn"), exportHead: v(".head-acts button[aria-haspopup]"), exportRow: v(".cv-export"), heads: document.querySelectorAll(".head-acts").length }; });
for (const role of ["agent", "analyst", "admin"])
  test(`first conversation by itself, ${role}: tools by right, second visit, on its side, emptied`, async ({ page }) => {
    await signInAs(page, role);
    const s = await served(page, []);
    for (const visit of [1, 2]) {
      s.all = [];
      await page.goto("/admin/#/conversations");
      await expect(shown(page).getByText("No conversations yet.")).toBeVisible();
      console.log(`TOOLS ${role} visit ${visit} empty`, JSON.stringify(await tools(page)));
      // Whether a row is ever on the screen without the search.
      await page.evaluate(() => { window.__apart = 0; const f = () => { const p = document.querySelector("section.page:not(.pending)"); if (p?.querySelector(".cv-list .cell-btn") && !p.querySelector("input[type=search]")?.checkVisibility()) window.__apart++; window.__raf = requestAnimationFrame(f); }; f(); });
      await page.waitForTimeout(2200);
      s.all = [conv(1, 5)];
      await look(page);
      await expect(shown(page).locator(".cv-list .cell-btn")).toHaveCount(1);
      const one = await tools(page);
      console.log(`TOOLS ${role} visit ${visit} first`, JSON.stringify(one));
      expect(one).toMatchObject({ bars: 1, search: 1, filters: 1, exportHead: role === "agent" ? 0 : 1, exportRow: 0, heads: role === "agent" ? 0 : 1 });
      expect(await page.evaluate(() => (cancelAnimationFrame(window.__raf), window.__apart))).toBe(0);
      const size = page.viewportSize();
      await page.setViewportSize({ width: 844, height: 390 });
      console.log(`TOOLS ${role} visit ${visit} side`, JSON.stringify(await tools(page)));
      await page.setViewportSize(size);
      expect(await tools(page)).toEqual(one);
      await page.waitForTimeout(2200);
      s.all = [];
      await look(page);
      await expect(shown(page).locator(".cv-list .cell-btn")).toHaveCount(0);
      expect(await tools(page)).toEqual(one);
      await page.goto("/admin/#/account");
      await expect(shown(page).locator("h1")).toHaveText("My account");
      expect((await tools(page)).heads).toBe(0);
    }
  });
/** A finger down on the second row for `ms`, while a new conversation comes in: which one opens when it is lifted. */
for (const ms of [300, 3000, 12_500])
  test(`a finger on a row for ${ms} ms while another comes in at the top`, async ({ page }) => {
    await signInAs(page, "agent");
    const s = await served(page, [conv(1, 5), conv(2, 10), conv(3, 15), conv(4, 20)]);
    await page.route("**/v1/admin/conversations/conv_rv*/**", (r) => r.fulfill({ json: { items: [], nextCursor: null } }));
    await page.goto("/admin/#/conversations");
    await expect(shown(page).locator(".cv-list .cell-btn")).toHaveCount(4);
    await page.waitForTimeout(2500);
    const box = await shown(page).locator(".cv-list tbody tr").nth(1).boundingBox();
    const at = { x: Math.round(box.x + 60), y: Math.round(box.y + 14) };
    await page.evaluate(() => { window.__ev = []; for (const t of ["pointerdown", "pointerup", "pointercancel", "contextmenu", "click"]) document.addEventListener(t, (e) => window.__ev.push(`${t}@${Math.round(performance.now())}:${e.target.closest?.("tr")?.querySelector(".cell-btn")?.textContent ?? e.target.nodeName}`), true); });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
    s.all = [conv(0, 0), ...s.all];
    await look(page);
    const under = () => page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest("tr")?.querySelector(".cell-btn")?.textContent, [at.x, at.y]);
    const before = await under();
    await page.waitForTimeout(ms);
    const after = await under();
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(1200);
    const dialog = await page.locator("dialog[open] h2, dialog[open] .dlg-title").first().textContent({ timeout: 500 }).catch(() => null);
    console.log(`FINGER ${ms}: under before ${before}, at lifting ${after}, opened ${dialog}, selection ${JSON.stringify(await page.evaluate(() => String(getSelection())))}, ${JSON.stringify(await page.evaluate(() => window.__ev))}`);
    if (dialog) expect(dialog).toContain(before);
  });
const made = [];
test.afterEach(async ({ page }) => {
  if (!made.length) return;
  await page.close();
  await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE id IN ${sql(made)}`);
  made.length = 0;
});
for (const ms of [3000, 12_500])
  test(`Inbox: a finger on a row for ${ms} ms while the first one is taken by a colleague`, async ({ page, request }) => {
    await withTestDatabase(async (sql) => {
      await sql`DELETE FROM conversations WHERE handoff_at IS NOT NULL`;
      const [w] = await sql`SELECT id, tenant_id, assistant_id FROM widgets WHERE id = ${seed().widgetId}`;
      for (let i = 0; i < 4; i++) {
        const id = `conv_RVFINGER${Date.now().toString(36).toUpperCase()}${i}`;
        const at = new Date(Date.now() - (600 - i) * 60_000);
        await sql`INSERT INTO conversations ${sql({ id, tenant_id: w.tenant_id, assistant_id: w.assistant_id, widget_id: w.id, subject_id: `anon:${id}`, subject_kind: "anonymous", title: `Riga ${i}`, created_at: at, updated_at: at, handoff_at: at, handoff_notified_at: at, handoff_reason: "x" })}`;
        made.push(id);
      }
    });
    await signInAs(page, "agent");
    await page.goto("/admin/#/inbox?tab=waiting");
    const items = shown(page).locator(".ib-item");
    await expect(items).toHaveCount(4);
    await page.waitForTimeout(2500);
    const box = await items.nth(1).boundingBox();
    const at = { x: Math.round(box.x + 90), y: Math.round(box.y + box.height / 2) };
    const under = () => page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest(".ib-item")?.dataset.id, [at.x, at.y]);
    const before = await under();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
    const res = await request.fetch(`/v1/admin/conversations/${made[0]}/assign`, { method: "POST", headers: { authorization: `Bearer ${seed().adminKey}` }, data: { displayName: "Maria Rossi" } });
    expect(res.status()).toBe(200);
    await page.waitForTimeout(ms);
    const after = await under();
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(1500);
    const open = new URLSearchParams(page.url().split("?")[1] ?? "").get("c");
    console.log(`FINGER INBOX ${ms}: on ${made.indexOf(before)}, at lifting ${made.indexOf(after)}, opened ${open ? made.indexOf(open) : null}`);
    if (open) expect(open).toBe(before);
  });
