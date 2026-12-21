// An answer in the Inbox and in a conversation's transcript reads as in the chat (1.0.54): bold as bold and each source's
// [n] small, never «**» and «[1]» as typed; markup in an answer, and Markdown left open, stay text; what the person
// wrote stays as typed.
import { randomBytes } from "node:crypto";
import { expect, seed, signIn, test, withTestDatabase } from "./helpers.js";

const id = (prefix) => `${prefix}_E2EMD${randomBytes(8).toString("hex").toUpperCase()}`;
const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const HOSTILE = 'Vedi <b>qui</b> <script>window.__md = 1</script> <img src=x onerror="window.__md = 2"> e **non chiuso';
const QUESTION = "Mi serve **subito** la carta [1]";
const ANSWER = `Servono **due documenti** [1].\n\n${HOSTILE}`;
const TITLE = `Rinnovo carta d'identità ${Date.now()}`;
const made = { assistant: null, widget: null, cid: null };

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  const admin = async (method, path, data) => {
    const res = await request.fetch(`/v1/admin${path}`, { method, headers: headers(), ...(data === undefined ? {} : { data }) });
    expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
    return res.json();
  };
  made.assistant = await admin("POST", "/assistants", { name: `Sportello md ${Date.now()}`, mainLanguage: "it" });
  made.widget = (await admin("POST", "/widgets", { name: "Sito md", assistantId: made.assistant.id, allowedOrigins: [], defaultLocale: "it" })).widget;
  made.cid = id("conv");
  await withTestDatabase(async (sql) => {
    const [{ tenant_id: tenantId }] = await sql`SELECT tenant_id FROM widgets WHERE id = ${made.widget.id}`;
    const at = new Date(Date.now() - 10 * 60_000);
    await sql`INSERT INTO conversations ${sql({ id: made.cid, tenant_id: tenantId, assistant_id: made.assistant.id, widget_id: made.widget.id, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title: TITLE, created_at: at, updated_at: at, handoff_at: at, handoff_notified_at: at })}`;
    for (const [i, [role, content]] of [
      ["user", QUESTION],
      ["assistant", ANSWER],
    ].entries()) {
      await sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: tenantId, conversation_id: made.cid, role, content, status: "complete", created_at: new Date(at.getTime() - 60_000 + i * 1000) })}`;
    }
  });
});

test.afterAll(async ({ request }) => {
  await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE id = ${made.cid}`);
  if (made.widget) await request.delete(`/v1/admin/widgets/${made.widget.id}`, { headers: headers() });
  if (made.assistant) await request.delete(`/v1/admin/assistants/${made.assistant.id}`, { headers: headers() });
});

/** The answer rendered, the markup and the Markdown left open as text, the question as typed; nothing ran. */
async function expectRendered(page, answer, question) {
  await expect(answer.locator("strong")).toHaveText("due documenti");
  await expect(answer.locator("sup.cite")).toHaveText("[1]");
  await expect(answer).toContainText(`<b>qui</b> <script>window.__md = 1</script> <img src=x onerror="window.__md = 2"> e **non chiuso`);
  await expect(answer).not.toContainText("**due");
  for (const tag of ["b", "script", "img"]) await expect(answer.locator(tag), tag).toHaveCount(0);
  await expect(question).toContainText(QUESTION);
  await expect(question.locator("strong, sup")).toHaveCount(0);
  expect(await page.evaluate(() => window.__md)).toBeUndefined();
}

test("an answer in the Inbox's thread reads as in the chat, its markup as text", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await signIn(page, { lang: "it" });
  await page.goto(`/admin/#/inbox?tab=waiting&c=${made.cid}`);
  const thread = page.locator(".ib-thread");
  await expectRendered(page, thread.locator(".ib-msg.ai .body"), thread.locator(".ib-msg.visitor .body"));
});

test("an answer in a conversation's transcript reads as in the chat, its markup as text", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await signIn(page, { lang: "it" });
  await page.goto(`/admin/#/conversations?assistant=${made.assistant.id}`);
  await page.getByRole("button", { name: TITLE }).first().click();
  const dialog = page.getByRole("dialog", { name: TITLE });
  const msgs = dialog.locator(".msg");
  await expectRendered(page, msgs.nth(1).locator(".body"), msgs.nth(0).locator(".body"));
});
