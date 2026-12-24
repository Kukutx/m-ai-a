// The Inbox's finish (1.0.55): taking a request over keeps the list where it was, the focus follows each action, who
// handles a request is said, a request that comes in is shown, «/word» is held once and then sent as typed, and what
// the review asked to keep tested is.
import { randomBytes } from "node:crypto";
import { allowConsoleError, expect, readAgain, seed, signInAs, test, withTestDatabase } from "./helpers.js";
import { pressAction } from "./request-actions.js";

const MIN = 60_000;
const id = (prefix) => `${prefix}_E2EFIN${randomBytes(8).toString("hex").toUpperCase()}`;
const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const made = { assistant: null, widgets: [], tenantId: null, reply: null, colleague: null, keyId: null };

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  const admin = async (method, path, data) => {
    const res = await request.fetch(`/v1/admin${path}`, { method, headers: headers(), ...(data === undefined ? {} : { data }) });
    expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
    return res.json();
  };
  made.assistant = await admin("POST", "/assistants", { name: `Sportello rifiniture ${Date.now()}`, mainLanguage: "it" });
  for (let i = 1; i <= 6; i++) {
    const { widget } = await admin("POST", "/widgets", { name: `Rifiniture ${i}`, assistantId: made.assistant.id, allowedOrigins: [], defaultLocale: "it" });
    made.widgets.push(widget);
  }
  // One quick reply, so «/word» that matches none is «no match», not «none yet».
  made.reply = await admin("POST", "/saved-replies", { title: `Orari ${Date.now()}`, body: "L'ufficio è aperto dal lunedì al venerdì.", personal: false });
  // A colleague and an integration's key that may answer: a request in charge of nobody goes back to its queue.
  made.colleague = (await admin("POST", "/users", { email: `collega-${Date.now()}@example.com`, name: "Collega Example", role: "agent" })).id;
  await withTestDatabase(async (sql) => {
    made.tenantId = (await sql`SELECT tenant_id FROM widgets WHERE id = ${made.widgets[0].id}`)[0].tenant_id;
    made.keyId = (await sql`SELECT id FROM admin_keys WHERE tenant_id = ${made.tenantId} AND revoked_at IS NULL LIMIT 1`)[0].id;
  });
});

test.afterAll(async ({ request }) => {
  await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE widget_id IN ${sql(made.widgets.map((w) => w.id))}`);
  for (const w of made.widgets) await request.delete(`/v1/admin/widgets/${w.id}`, { headers: headers() });
  if (made.assistant) await request.delete(`/v1/admin/assistants/${made.assistant.id}`, { headers: headers() });
  if (made.colleague) await request.delete(`/v1/admin/users/${made.colleague}`, { headers: headers() });
  if (made.reply?.id) await request.delete(`/v1/admin/saved-replies/${made.reply.id}`, { headers: headers() });
});

/** A request waiting on `widget` since `age` ago, with `texts` (question, answer, …), deleted by `drop`. */
async function request(widget, age, title, texts = [], extra = {}) {
  const cid = id("conv");
  const at = new Date(Date.now() - age);
  await withTestDatabase(async (sql) => {
    await sql`INSERT INTO conversations ${sql({ id: cid, tenant_id: made.tenantId, assistant_id: made.assistant.id, widget_id: widget.id, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title, created_at: at, updated_at: at, handoff_at: at, handoff_notified_at: at, ...extra })}`;
    for (const [i, content] of texts.entries()) {
      await sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: made.tenantId, conversation_id: cid, role: i % 2 ? "assistant" : "user", content, status: "complete", created_at: new Date(at.getTime() - 60_000 + i * 1000) })}`;
    }
  });
  return cid;
}
const drop = (ids) => withTestDatabase((sql) => sql`DELETE FROM conversations WHERE id IN ${sql(ids)}`);
const Q = "Buongiorno, quali documenti servono per il rinnovo della carta d'identità?";
const A = "Ho passato la richiesta a una persona dell'ufficio: ti risponderà qui appena possibile.";

async function inboxAt(page, hash) {
  await page.goto(`/admin/${hash}`);
  const shown = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="${hash}"]`);
  await expect(shown.locator(".ib")).toBeVisible();
  return shown;
}
async function textAt(page, px) {
  await page.evaluate((v) => sessionStorage.setItem("e2e-root-px", String(v)), px);
  await page.reload();
  await expect(page.locator("section.page:not(.pending)")).toBeAttached();
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe(`${px}px`);
}
async function signedIn(page, { width, height }, px = 16) {
  await page.setViewportSize({ width, height });
  await page.addInitScript(() => {
    const v = sessionStorage.getItem("e2e-root-px");
    if (v) document.addEventListener("DOMContentLoaded", () => (document.documentElement.style.fontSize = `${v}px`));
  });
  await signInAs(page, "owner", { lang: "it" });
  if (px !== 16) await textAt(page, px);
}
const titles = (shown) => shown.locator(".ib-list .ib-item .ib-title").allTextContents();
/** The number of «Assegnate a me»: none is no request. */
const mineCount = (shown) => shown.locator('.ib-view[data-view="mine"]').evaluate((a) => Number(a.querySelector(".ib-count")?.textContent ?? 0));

test("«Prendi in carico» keeps the list where it was: the request keeps its row, now with who handles it, and «Assegnate a me» counts it", async ({ page }) => {
  const w = made.widgets[0];
  const ids = [];
  for (let i = 0; i < 5; i++) ids.push(await request(w, (30 - i) * MIN, `Richiesta in fila ${i + 1}`, [Q, A]));
  try {
    await signedIn(page, { width: 1366, height: 768 });
    const hash = `#/inbox?tab=waiting&site=${w.id}&c=${ids[1]}`;
    const shown = await inboxAt(page, hash);
    const before = await titles(shown);
    expect(before).toEqual(["Richiesta in fila 1", "Richiesta in fila 2", "Richiesta in fila 3", "Richiesta in fila 4", "Richiesta in fila 5"]);
    const mine = await mineCount(shown);
    await shown.locator(".ib-head-top .ib-buttons").getByRole("button", { name: "Prendi in carico" }).click();
    await expect(shown.locator(".ib-head-top .ib-main")).toHaveText("Segna come risolta");
    // Still «In attesa», every row where it was; the one taken says who handles it.
    await expect(page).toHaveURL(new RegExp(`tab=waiting&site=[^&]+&c=${ids[1]}$`));
    expect(await titles(shown)).toEqual(before);
    await expect(shown.locator(".ib-list .ib-item.current .ib-by")).toHaveText("Tu");
    await expect(shown.locator('.ib-view[data-view="mine"] .ib-count')).toHaveText(String(mine + 1));
    // Through the list read again too.
    await readAgain(page);
    await page.waitForTimeout(300);
    expect(await titles(shown)).toEqual(before);
    // Another request opened: the one taken leaves «In attesa».
    await shown.locator(".ib-list .ib-item").nth(2).locator(".ib-open").click();
    const other = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="#/inbox?tab=waiting&site=${w.id}&c=${ids[2]}"]`);
    await expect(other.locator(".ib-head h2").first()).toHaveText("Richiesta in fila 3");
    expect(await titles(other)).toEqual(before.filter((t) => t !== "Richiesta in fila 2"));
  } finally {
    await drop(ids);
  }
});

test("after «Segna come risolta» the focus is on the notice that says so, on a laptop and on a phone", async ({ page }) => {
  const w = made.widgets[1];
  const ids = [await request(w, 20 * MIN, "Da risolvere sul portatile", [Q, A]), await request(w, 21 * MIN, "Da risolvere sul telefono", [Q, A])];
  try {
    await signedIn(page, { width: 1366, height: 768 });
    for (const [size, cid] of [
      [{ width: 1366, height: 768 }, ids[0]],
      [{ width: 390, height: 844 }, ids[1]],
    ]) {
      const what = `${size.width} × ${size.height}`;
      await page.setViewportSize(size);
      const shown = await inboxAt(page, `#/inbox?tab=waiting&site=${w.id}&c=${cid}`);
      await pressAction(shown, "Segna come risolta");
      const notice = page.locator(".ib-resolved");
      await expect(notice, what).toBeVisible();
      await expect(notice, what).toBeFocused();
      // Tab goes on to «Apri».
      await page.keyboard.press("Tab");
      await expect(notice.getByRole("link", { name: "Apri" }), what).toBeFocused();
    }
  } finally {
    await drop(ids);
  }
});

test("a request taken over says who handles it, in its header and in «Dettagli»", async ({ page }) => {
  const w = made.widgets[2];
  const cid = await request(w, 12 * MIN, "Chi la gestisce", [Q, A]);
  try {
    await signedIn(page, { width: 2560, height: 1440 });
    const shown = await inboxAt(page, `#/inbox?tab=waiting&site=${w.id}&c=${cid}`);
    await shown.locator(".ib-head-top .ib-buttons").getByRole("button", { name: "Prendi in carico" }).click();
    await expect(shown.locator(".ib-head-top .ib-main")).toHaveText("Segna come risolta");
    // The name the server keeps for whoever took it over.
    const [{ assignee_name: name }] = await withTestDatabase((sql) => sql`SELECT assignee_name FROM conversations WHERE id = ${cid}`);
    expect(name).toBeTruthy();
    await expect(shown.locator(".ib-details")).toContainText(new RegExp(`Stato\\s*in carico a ${name} · presa dopo`));
    await expect(shown.locator(".ib-head")).toContainText(`in carico a ${name}`);
  } finally {
    await drop([cid]);
  }
});

test("a request that comes in lights up its row; out of sight, «1 nuova richiesta ↓» leads to it and goes; in sight, no pill", async ({ page }) => {
  const w = made.widgets[3];
  const ids = [];
  for (let i = 0; i < 14; i++) ids.push(await request(w, (60 - i) * MIN, `In fila ${String(i + 1).padStart(2, "0")}`));
  try {
    await signedIn(page, { width: 1366, height: 768 });
    const shown = await inboxAt(page, `#/inbox?tab=waiting&site=${w.id}`);
    await expect(shown.locator(".ib-list .ib-item")).toHaveCount(14);
    const pill = shown.locator(".ib-newpill");
    await expect(pill).toBeHidden();
    // The newest waits least: last in «In attesa», under the fold.
    const late = await request(w, 0, "Appena arrivata");
    ids.push(late);
    await readAgain(page);
    const row = shown.locator(".ib-list .ib-item").filter({ hasText: "Appena arrivata" });
    await expect(row).toHaveClass(/ib-new/);
    await expect(pill).toBeVisible();
    await expect(pill).toHaveText("1 nuova richiesta ↓");
    await pill.click();
    await expect(pill).toBeHidden();
    await expect(row.locator(".ib-open")).toBeFocused();
    expect(await row.evaluate((r) => {
      const b = r.getBoundingClientRect();
      const box = r.closest(".ib-list").getBoundingClientRect();
      return b.top >= box.top - 1 && b.bottom <= box.bottom + 1;
    })).toBe(true);
    // At the top of the list, one that waited longest lands first, in sight: it lights up and no pill shows. With nobody
    // at the rows: under the pointer, or with the focus in one, they stay where they are (inbox-live.spec.js).
    await page.mouse.move(2, 2);
    await page.evaluate(() => document.activeElement.blur());
    await shown.locator(".ib-list").evaluate((l) => (l.scrollTop = 0));
    const next = await request(w, 90 * MIN, "Arrivata in vista");
    ids.push(next);
    await readAgain(page);
    const seen = shown.locator(".ib-list .ib-item").filter({ hasText: "Arrivata in vista" });
    await expect(seen).toHaveClass(/ib-new/);
    await expect(shown.locator(".ib-list .ib-item").first()).toContainText("Arrivata in vista");
    await expect(pill).toBeHidden();
    // One that lands out of sight, at the end, then scrolled to by hand: the pill goes.
    const third = await request(w, 0, "Arrivata di nuovo");
    ids.push(third);
    await readAgain(page);
    await expect(pill).toBeVisible();
    await shown.locator(".ib-list .ib-item").filter({ hasText: "Arrivata di nuovo" }).scrollIntoViewIfNeeded();
    await expect(pill).toBeHidden();
  } finally {
    await drop(ids);
  }
});

test("a reply that is only «/word» is held once (the list says why, «Gestisci» once), then a second Send sends it as typed; a list that did not load says so", async ({ page }) => {
  const w = made.widgets[4];
  const ids = [await request(w, 15 * MIN, "Un percorso da mandare", [Q, A]), await request(w, 16 * MIN, "Risposte rapide non caricate", [Q, A])];
  const sent = [];
  page.on("request", (r) => r.method() === "POST" && /\/conversations\/[^/]+\/reply$/.test(r.url()) && sent.push(r.postDataJSON()?.content));
  try {
    await signedIn(page, { width: 1366, height: 768 });
    let shown = await inboxAt(page, `#/inbox?tab=waiting&site=${w.id}&c=${ids[0]}`);
    const box = shown.locator(".ib-input");
    await box.click();
    await page.keyboard.type("/zzservizi");
    await page.keyboard.press("Control+Enter");
    const pop = shown.locator(".qr-pop");
    await expect(pop.locator(".qr-empty")).toHaveText("Nessuna risposta rapida corrisponde.");
    await expect(pop.getByRole("link", { name: "Gestisci" })).toHaveCount(1);
    await expect(pop.locator(".qr-again")).toHaveText("Invia di nuovo per mandarlo così com'è.");
    await page.waitForTimeout(600);
    expect(sent).toEqual([]);
    // Sent as typed the second time.
    await page.keyboard.press("Control+Enter");
    await expect.poll(() => sent).toEqual(["/zzservizi"]);
    await expect(shown.locator(".ib-thread .ib-msg.person").last()).toContainText("/zzservizi");
    // Changed after being held: held again.
    sent.length = 0;
    // The browser logs the failed load (sometimes): expected here.
    allowConsoleError(page, /status of 500 .*\/v1\/admin\/saved-replies/);
    await page.route("**/v1/admin/saved-replies*", (route) => route.fulfill({ status: 500, json: { error: { code: "internal", message: "x" } } }));
    const hash = `#/inbox?tab=waiting&site=${w.id}&c=${ids[1]}`;
    await inboxAt(page, hash);
    // Loaded afresh, so the list kept from the first request is not used.
    await page.reload();
    shown = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="${hash}"]`);
    await expect(shown.locator(".ib-input")).toBeVisible();
    await shown.locator(".ib-input").click();
    await page.keyboard.type("/orari");
    await page.keyboard.press("Control+Enter");
    await expect(shown.locator(".qr-pop")).toContainText("Non è stato possibile caricare le risposte rapide.");
    await expect(shown.locator(".qr-pop")).not.toContainText("Nessuna risposta rapida corrisponde.");
    await expect(page.locator('[role="status"][aria-live="polite"]').last()).toContainText("Non è stato possibile caricare le risposte rapide.");
    await page.waitForTimeout(600);
    expect(sent).toEqual([]);
  } finally {
    await page.unroute("**/v1/admin/saved-replies*");
    await drop(ids);
  }
});

test("taking a request over and opening another before the answer: the next request opened gets the focus on its title, not in its reply box", async ({ page }) => {
  const w = made.widgets[5];
  const ids = [await request(w, 40 * MIN, "Presa lenta", [Q, A]), await request(w, 41 * MIN, "Aperta nel frattempo", [Q, A]), await request(w, 42 * MIN, "Aperta dopo", [Q, A])];
  try {
    await signedIn(page, { width: 1366, height: 768 });
    const shown = await inboxAt(page, `#/inbox?tab=waiting&site=${w.id}&c=${ids[0]}`);
    const assign = `**/v1/admin/conversations/${ids[0]}/assign`;
    let answered;
    const done = new Promise((r) => (answered = r));
    await page.route(assign, async (route) => {
      await new Promise((r) => setTimeout(r, 2000));
      await route.continue();
      answered();
    });
    await shown.locator(".ib-head-top .ib-buttons").getByRole("button", { name: "Prendi in carico" }).click();
    await shown.locator(".ib-list .ib-item").filter({ hasText: "Aperta nel frattempo" }).locator(".ib-open").click();
    await done;
    await page.unroute(assign);
    await page.waitForTimeout(500);
    // Opened by its address (a link elsewhere), within the seconds a wish to focus the reply box would last.
    const hash = `#/inbox?tab=waiting&site=${w.id}&c=${ids[2]}`;
    await page.evaluate((h) => (location.hash = h), hash);
    const after = page.locator(`section.page:not(.pending):not([aria-busy])[data-route="${hash}"]`);
    await expect(after.locator(".ib-head h2").first()).toHaveText("Aperta dopo");
    await page.waitForTimeout(600);
    expect(await page.evaluate(() => document.activeElement?.classList.contains("ib-input"))).toBe(false);
  } finally {
    await drop(ids);
  }
});

test("on a phone a request whose only cut part is its title offers «Mostra tutto», and a tap on the title shows it whole", async ({ page }) => {
  // An assistant and a channel with short names, so where the request comes from fits on its line whatever the fonts.
  const a = await (await page.request.post("/v1/admin/assistants", { headers: headers(), data: { name: "Sportello", mainLanguage: "it" } })).json();
  const { widget: w } = await (await page.request.post("/v1/admin/widgets", { headers: headers(), data: { name: "R7", assistantId: a.id, allowedOrigins: [], defaultLocale: "it" } })).json();
  const long = "Richiesta per il rinnovo della carta d'identità elettronica di un minore residente all'estero, iscritto all'AIRE, con i documenti da portare allo sportello";
  const cid = await request(w, 5 * MIN, long, [Q, A], { assistant_id: a.id });
  try {
    await signedIn(page, { width: 390, height: 844 }, 20);
    const shown = await inboxAt(page, `#/inbox?tab=waiting&site=${w.id}&c=${cid}`);
    const heading = shown.locator(".ib-head h2").first();
    const height = () => heading.evaluate((e) => Math.round(e.getBoundingClientRect().height));
    // Who asks, where from and the wait fit; only the title is cut, past its two lines.
    expect(await heading.evaluate((e) => e.scrollHeight > e.clientHeight + 1)).toBe(true);
    for (const part of [".ib-head-person", ".ib-head-from", ".ib-head-wait"]) {
      expect(await shown.locator(part).first().evaluate((e) => e.scrollWidth > e.clientWidth + 1), part).toBe(false);
    }
    const before = await height();
    const more = shown.getByRole("button", { name: "Mostra tutto" });
    await expect(more).toBeVisible();
    await heading.click();
    await expect(shown.locator(".ib-head-whole")).toBeVisible();
    await expect(shown.locator(".ib-head-whole")).toHaveText(long);
    expect(await height(), "the title keeps its two lines").toBe(before);
  } finally {
    await drop([cid]);
    await page.request.delete(`/v1/admin/widgets/${w.id}`, { headers: headers() });
    await page.request.delete(`/v1/admin/assistants/${a.id}`, { headers: headers() });
  }
});

test("on a short tablet screen at larger text the reply box stays whole in sight, and the panel of views opens within the screen", async ({ page }) => {
  // More than eight channels, so the list of all of them is there.
  const extra = [];
  for (let i = 1; i <= 4; i++) extra.push((await (await page.request.post("/v1/admin/widgets", { headers: headers(), data: { name: `Rifiniture extra ${i}`, assistantId: made.assistant.id, allowedOrigins: [], defaultLocale: "it" } })).json()).widget);
  const w = made.widgets[1];
  const cid = await request(w, 26 * MIN, "Buongiorno, vorrei sapere quali documenti servono per il rinnovo della carta d'identità di mio figlio", [Q, A]);
  try {
    await signedIn(page, { width: 944, height: 656 }, 20);
    const hash = `#/inbox?tab=waiting&c=${cid}`;
    const shown = await inboxAt(page, hash);
    await shown.locator(".ib-head-top .ib-buttons").getByRole("button", { name: "Prendi in carico" }).click();
    await expect(shown.locator(".ib-head-top .ib-main")).toHaveText("Segna come risolta");
    const inSight = (sel) => shown.locator(sel).first().evaluate((e) => {
      const b = e.getBoundingClientRect();
      return b.top >= 0 && b.bottom <= innerHeight + 0.5 && b.height > 0;
    });
    expect(await inSight(".ib-input"), "the reply box").toBe(true);
    expect(await inSight(".ib-tools button[type=submit]"), "«Invia»").toBe(true);
    expect(await shown.locator(".ib-thread").evaluate((e) => e.getBoundingClientRect().height), "room for the messages").toBeGreaterThan(120);
    // The wait has the line, «Mostra tutto» at its end opens who asks and where from on the column's whole width.
    await shown.getByRole("button", { name: "Mostra tutto" }).click();
    expect(await shown.locator(".ib-head-info").evaluate((i) => Math.abs(i.querySelector(".ib-head-meta").getBoundingClientRect().width - i.clientWidth) <= 2), "the whole width").toBe(true);
    // The views open under the list's title, whole and on top; the list of every channel opens in its place there, its foot in sight.
    await shown.locator(".ib-views-btn").click();
    const panel = shown.locator(".ib-rail");
    const more = panel.locator(".ib-more");
    await more.locator("summary").click();
    await expect(more.locator(".ib-site").first()).toBeVisible();
    expect(await panel.evaluate((l) => {
      const b = l.getBoundingClientRect();
      const foot = l.querySelector(".ib-rail-foot > :last-child").getBoundingClientRect();
      return {
        within: b.top >= 0 && b.left >= 0 && b.right <= innerWidth && b.bottom <= innerHeight,
        foot: foot.bottom <= b.bottom,
        onTop: l.contains(document.elementFromPoint(foot.left + 20, foot.top + foot.height / 2)),
      };
    }), "the panel whole and on top").toEqual({ within: true, foot: true, onTop: true });
  } finally {
    await drop([cid]);
    for (const x of extra) await page.request.delete(`/v1/admin/widgets/${x.id}`, { headers: headers() });
  }
});

test("on a wide monitor a short conversation sits on the reply box, with no empty room between them", async ({ page }) => {
  const w = made.widgets[0];
  const cid = await request(w, 9 * MIN, "Una conversazione breve", [Q, A]);
  try {
    await signedIn(page, { width: 2553, height: 1382 });
    const shown = await inboxAt(page, `#/inbox?tab=waiting&site=${w.id}&c=${cid}`);
    await expect(shown.locator(".ib-thread .ib-msg")).toHaveCount(2);
    const gap = await shown.locator(".ib-thread").evaluate((t) => {
      const last = [...t.querySelectorAll(".ib-msg")].at(-1).getBoundingClientRect();
      return Math.round(t.getBoundingClientRect().bottom - last.bottom);
    });
    expect(gap, "room between the last message and the reply box").toBeLessThanOrEqual(48);
  } finally {
    await drop([cid]);
  }
});

test("bulk «Segna come risolta» leaves out a request a colleague took over while its question was open, and says so", async ({ page }) => {
  const w = made.widgets[2];
  const ids = [await request(w, 50 * MIN, "Da chiudere insieme 1", [Q, A]), await request(w, 51 * MIN, "Presa da un collega", [Q, A])];
  // The server refuses to close the one taken meanwhile (409); the browser logs that answer.
  allowConsoleError(page, /status of 409 .*\/release/);
  try {
    await signedIn(page, { width: 1366, height: 768 });
    const shown = await inboxAt(page, `#/inbox?tab=waiting&site=${w.id}`);
    for (const t of ["Da chiudere insieme 1", "Presa da un collega"]) await shown.locator(".ib-list .ib-item").filter({ hasText: t }).locator(".ib-check").check();
    await shown.locator(".ib-bulk").getByRole("button", { name: "Segna come risolta" }).click();
    const ask = page.locator("dialog[open]");
    await expect(ask).toBeVisible();
    // Meanwhile a colleague takes the second one over.
    await withTestDatabase((sql) => sql`UPDATE conversations SET mode = 'human', assignee_id = ${made.colleague}, assignee_name = 'Collega', assigned_at = now() WHERE id = ${ids[1]}`);
    await ask.getByRole("button", { name: "Segna come risolta" }).click();
    await expect(page.locator(".ib-skipped")).toHaveText("Non risolte, nel frattempo le ha prese in carico un collega: «Presa da un collega».");
    const rows = await withTestDatabase((sql) => sql`SELECT id, mode, handoff_resolved_at FROM conversations WHERE id IN ${sql(ids)}`);
    const by = new Map(rows.map((r) => [r.id, r]));
    expect(by.get(ids[0]).handoff_resolved_at).not.toBeNull();
    expect(by.get(ids[1]).handoff_resolved_at).toBeNull();
    expect(by.get(ids[1]).mode).toBe("human");
    // Among the resolved ones it says who closed it, with when.
    const me = (await (await page.request.get("/v1/admin/me", { headers: { authorization: `Bearer ${await page.evaluate(() => sessionStorage.getItem("m-ai-a-admin-key"))}` } })).json()).name;
    const resolved = await inboxAt(page, `#/inbox?tab=resolved&site=${w.id}`);
    await expect(resolved.locator(".ib-list .ib-item").filter({ hasText: "Da chiudere insieme 1" }).locator(".badge.ok")).toHaveText(new RegExp(`^Risolta da ${me}: `));
  } finally {
    await drop(ids);
  }
});

test("bulk «Segna come risolta» leaves out a request that changed hands after it was picked, also once its row shows the change", async ({ page }) => {
  const w = made.widgets[2];
  const byKey = (age, at = new Date(Date.now() - age)) => ({ mode: "human", assignee_name: "Sportello", assignee_key_id: made.keyId, assignee_key_at: at, assigned_at: at });
  const ids = [await request(w, 55 * MIN, "Chiusa con l'altra", [Q, A], byKey(55 * MIN)), await request(w, 56 * MIN, "Passata a un collega", [Q, A], byKey(56 * MIN))];
  // The server refuses to close the one that changed hands (409); the browser logs that answer.
  allowConsoleError(page, /status of 409 .*\/release/);
  try {
    await signedIn(page, { width: 1366, height: 768 });
    const shown = await inboxAt(page, `#/inbox?tab=active&site=${w.id}`);
    const row = (t) => shown.locator(".ib-list .ib-item").filter({ hasText: t });
    for (const t of ["Chiusa con l'altra", "Passata a un collega"]) await row(t).locator(".ib-check").check();
    // Picked while an integration handled both; then a colleague takes the second over, and the list read again draws it.
    await withTestDatabase((sql) => sql`UPDATE conversations SET assignee_id = ${made.colleague}, assignee_name = 'Collega', assigned_at = now() + interval '1 second' WHERE id = ${ids[1]}`);
    await readAgain(page);
    await expect(row("Passata a un collega").locator(".badge.ok")).toHaveText("Collega", { timeout: 20_000 });
    await expect(row("Passata a un collega").locator(".ib-check")).toBeChecked();
    await shown.locator(".ib-bulk").getByRole("button", { name: "Segna come risolta" }).click();
    await page.locator("dialog[open]").getByRole("button", { name: "Segna come risolta" }).click();
    await expect(page.locator(".ib-skipped")).toHaveText("Non risolte, nel frattempo le ha prese in carico un collega: «Passata a un collega».");
    const rows = await withTestDatabase((sql) => sql`SELECT id, assignee_name, handoff_resolved_at FROM conversations WHERE id IN ${sql(ids)}`);
    const by = new Map(rows.map((r) => [r.id, r]));
    expect(by.get(ids[0]).handoff_resolved_at).not.toBeNull();
    expect([by.get(ids[1]).assignee_name, by.get(ids[1]).handoff_resolved_at]).toEqual(["Collega", null]);
  } finally {
    await drop(ids);
  }
});

test("«Segna come risolta» and «Restituisci all'assistente» on one request leave it as it is when a colleague took it over meanwhile, and say so", async ({ page }) => {
  const w = made.widgets[2];
  const ids = [
    await request(w, 52 * MIN, "Presa mentre era aperta", [Q, A]),
    await request(w, 53 * MIN, "Ripresa da un collega", [Q, A]),
    await request(w, 54 * MIN, "Seguita da un'integrazione", [Q, A]),
  ];
  // The server refuses each (409); the browser logs that answer.
  allowConsoleError(page, /status of 409 .*\/release/);
  try {
    await signedIn(page, { width: 1366, height: 768 });
    // Waiting, nobody on it: a colleague takes it over while it is open here.
    let shown = await inboxAt(page, `#/inbox?tab=waiting&site=${w.id}&c=${ids[0]}`);
    await withTestDatabase((sql) => sql`UPDATE conversations SET mode = 'human', assignee_id = ${made.colleague}, assignee_name = 'Collega', assigned_at = now() WHERE id = ${ids[0]}`);
    await shown.getByRole("button", { name: "Segna come risolta" }).first().click();
    const said = page.locator("dialog[open] .notice");
    await expect(said).toHaveText("Collega ha preso in carico la richiesta nel frattempo: è rimasta com'era.");
    await page.keyboard.press("Escape");
    // Taken by this person, then by a colleague meanwhile: handing it back leaves it with the colleague.
    shown = await inboxAt(page, `#/inbox?tab=waiting&site=${w.id}&c=${ids[1]}`);
    await shown.getByRole("button", { name: "Prendi in carico" }).first().click();
    await expect(shown.getByRole("button", { name: "Restituisci all'assistente" }).first()).toBeVisible();
    await withTestDatabase((sql) => sql`UPDATE conversations SET assignee_id = ${made.colleague}, assignee_name = 'Collega', assigned_at = now() WHERE id = ${ids[1]}`);
    // A press where «Prendi in carico» was a moment ago is its double press and does nothing: this one comes after that.
    await page.waitForTimeout(1_100);
    await page.locator(`section.page:not(.pending)`).getByRole("button", { name: "Restituisci all'assistente" }).first().click();
    await expect(said).toHaveText("Collega ha preso in carico la richiesta nel frattempo: è rimasta com'era.");
    await page.keyboard.press("Escape");
    // Handled by an integration's key (no person to name); a colleague takes it over by force while it is open here.
    await withTestDatabase((sql) => sql`UPDATE conversations SET mode = 'human', assignee_id = NULL, assignee_name = 'Sportello', assignee_key_id = ${made.keyId}, assignee_key_at = now(), assigned_at = now() WHERE id = ${ids[2]}`);
    shown = await inboxAt(page, `#/inbox?tab=active&site=${w.id}&c=${ids[2]}`);
    await expect(shown.getByRole("button", { name: "Segna come risolta" }).first()).toBeVisible();
    await withTestDatabase((sql) => sql`UPDATE conversations SET assignee_id = ${made.colleague}, assignee_name = 'Collega', assigned_at = now() + interval '1 second' WHERE id = ${ids[2]}`);
    await shown.getByRole("button", { name: "Segna come risolta" }).first().click();
    await expect(said).toHaveText("Collega ha preso in carico la richiesta nel frattempo: è rimasta com'era.");
    const rows = await withTestDatabase((sql) => sql`SELECT id, mode, assignee_name, handoff_resolved_at FROM conversations WHERE id IN ${sql(ids)}`);
    for (const r of rows) expect([r.mode, r.assignee_name, r.handoff_resolved_at]).toEqual(["human", "Collega", null]);
  } finally {
    await drop(ids);
  }
});

test("a long conversation still shows a new message once 200 are on the page", async ({ page }) => {
  const w = made.widgets[5];
  const texts = Array.from({ length: 200 }, (_, i) => `Messaggio numero ${i + 1}`);
  const cid = await request(w, 30 * MIN, "Conversazione lunga", texts);
  try {
    await signedIn(page, { width: 1366, height: 768 });
    const shown = await inboxAt(page, `#/inbox?tab=waiting&site=${w.id}&c=${cid}`);
    const newest = shown.locator(".ib-thread .ib-msg").last();
    await expect(newest).toContainText("Messaggio numero 200");
    // The 201st: the page of the latest 200 keeps its length.
    await withTestDatabase((sql) => sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: made.tenantId, conversation_id: cid, role: "user", content: "Il duecentunesimo", status: "complete", created_at: new Date() })}`);
    await expect(newest).toContainText("Il duecentunesimo", { timeout: 20_000 });
  } finally {
    await drop([cid]);
  }
});
