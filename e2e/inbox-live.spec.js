// The Inbox while it refreshes itself: the view links keep the keyboard focus through the 8 s refresh, saving
// «Senza risposta dopo» gives the focus back to its button, and a message still being written says so, then shows its
// text as it grows (the thread was drawn again only when the number of messages changed).
import { randomBytes } from "node:crypto";
import { expect, seed, signInAs, test, withTestDatabase } from "./helpers.js";

const MIN = 60_000;
const id = (prefix) => `${prefix}_E2ELIV${randomBytes(8).toString("hex").toUpperCase()}`;
const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const made = { assistant: null, widget: null, tenantId: null };

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  const admin = async (method, path, data) => {
    const res = await request.fetch(`/v1/admin${path}`, { method, headers: headers(), ...(data === undefined ? {} : { data }) });
    expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
    return res.json();
  };
  made.assistant = await admin("POST", "/assistants", { name: `Sportello dal vivo ${Date.now()}`, mainLanguage: "it" });
  made.widget = (await admin("POST", "/widgets", { name: "Dal vivo", assistantId: made.assistant.id, allowedOrigins: [], defaultLocale: "it" })).widget;
  await withTestDatabase(async (sql) => {
    made.tenantId = (await sql`SELECT tenant_id FROM widgets WHERE id = ${made.widget.id}`)[0].tenant_id;
  });
});

test.afterAll(async ({ request }) => {
  if (made.widget) {
    await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE widget_id = ${made.widget.id}`);
    await request.delete(`/v1/admin/widgets/${made.widget.id}`, { headers: headers() });
  }
  if (made.assistant) await request.delete(`/v1/admin/assistants/${made.assistant.id}`, { headers: headers() });
});

/** A request waiting since `age` ago, with `texts` (question, answer, …). */
async function request(age, title, texts = []) {
  const cid = id("conv");
  const at = new Date(Date.now() - age);
  await withTestDatabase(async (sql) => {
    await sql`INSERT INTO conversations ${sql({ id: cid, tenant_id: made.tenantId, assistant_id: made.assistant.id, widget_id: made.widget.id, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title, created_at: at, updated_at: at, handoff_at: at, handoff_notified_at: at })}`;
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

test("a view link keeps the keyboard focus while the Inbox refreshes itself, its number changing", async ({ page }) => {
  const ids = [await request(20 * MIN, "Prima in attesa")];
  try {
    await page.setViewportSize({ width: 1366, height: 768 });
    await signInAs(page, "owner", { lang: "it" });
    const shown = await inboxAt(page, `#/inbox?tab=waiting&site=${made.widget.id}`);
    const waiting = shown.locator('.ib-views [data-view="waiting"]');
    await expect(waiting.locator(".ib-count")).toHaveText("1");
    await waiting.focus();
    ids.push(await request(10 * MIN, "Seconda in attesa"));
    // The next refresh (every 8 s) changes the number beside the link.
    await expect(waiting.locator(".ib-count")).toHaveText("2", { timeout: 15_000 });
    await expect(waiting).toBeFocused();
    // And the one after it, with nothing new.
    await page.waitForTimeout(9_000);
    await expect(waiting).toBeFocused();
  } finally {
    await drop(ids);
  }
});

test("saving «Senza risposta dopo» gives the focus back to its button", async ({ page }) => {
  const before = await (await page.request.get("/v1/admin/settings", { headers: headers() })).json();
  try {
    await page.setViewportSize({ width: 1366, height: 768 });
    await signInAs(page, "owner", { lang: "it" });
    const shown = await inboxAt(page, `#/inbox?tab=waiting&site=${made.widget.id}`);
    await shown.getByRole("button", { name: "Senza risposta dopo" }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByRole("spinbutton", { name: "Ore" }).fill(String(before.inboxStaleHours === 30 ? 31 : 30));
    await dlg.getByRole("button", { name: "Salva" }).click();
    await expect(dlg).toHaveCount(0);
    const again = page.locator("section.page:not(.pending):not([aria-busy])").getByRole("button", { name: "Senza risposta dopo" });
    await expect(again).toBeFocused();
  } finally {
    await page.request.patch("/v1/admin/settings", { headers: headers(), data: { inboxStaleHours: before.inboxStaleHours } });
  }
});

test("a message still being written says so, then shows its text as it grows", async ({ page }) => {
  const cid = await request(15 * MIN, "Riepilogo in arrivo", [Q, A]);
  const mid = id("msg");
  try {
    await page.setViewportSize({ width: 1366, height: 768 });
    await signInAs(page, "owner", { lang: "it" });
    const shown = await inboxAt(page, `#/inbox?tab=waiting&site=${made.widget.id}&c=${cid}`);
    await expect(shown.locator(".ib-thread .ib-msg")).toHaveCount(2);
    await withTestDatabase((sql) => sql`INSERT INTO messages ${sql({ id: mid, tenant_id: made.tenantId, conversation_id: cid, role: "assistant", content: "", status: "streaming", created_at: new Date() })}`);
    const msg = shown.locator(`.ib-thread .ib-msg[data-id="${mid}"]`);
    await expect(msg).toContainText("In scrittura…", { timeout: 10_000 });
    await withTestDatabase((sql) => sql`UPDATE messages SET content = 'Riepilogo per il team: la persona chiede' WHERE id = ${mid}`);
    await expect(msg).toContainText("Riepilogo per il team: la persona chiede", { timeout: 10_000 });
    await expect(msg).not.toContainText("In scrittura…");
    await withTestDatabase((sql) => sql`UPDATE messages SET content = 'Riepilogo per il team: la persona chiede i documenti per il rinnovo.', status = 'complete' WHERE id = ${mid}`);
    await expect(msg).toContainText("i documenti per il rinnovo.", { timeout: 10_000 });
  } finally {
    await drop([cid]);
  }
});
