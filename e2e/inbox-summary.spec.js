// The summary the AI prepared of a request, over its messages: what it says, folded with one press and remembered, found
// without a reload when it is written while the request is open, and nothing at all for a request without one.
import { randomBytes } from "node:crypto";
import { expect, expectAccessible, seed, signInAs, test, withTestDatabase } from "./helpers.js";

test.describe.configure({ mode: "serial" });

const id = (prefix) => `${prefix}_E2EIS${randomBytes(8).toString("hex").toUpperCase()}`;
const made = { assistant: null, widget: null, tenantId: null };
const api = (request) => async (method, path, data) => {
  const res = await request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed().adminKey}` }, ...(data === undefined ? {} : { data }) });
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
};
const POINTS = [
  "Chiede come rinnovare la carta d'identità scaduta e se serve l'appuntamento.",
  "Ha lasciato l'indirizzo [email] e può venire solo di mattina.",
  "L'assistente ha indicato i documenti e il costo.",
  "Resta da dire quando c'è il primo posto libero.",
];
/** A request that waits since `minutes`, with `messages` of the person. */
async function add(title, { minutes = 5, messages = 1 } = {}) {
  const at = new Date(Date.now() - minutes * 60_000);
  const cid = id("conv");
  await withTestDatabase(async (sql) => {
    await sql`INSERT INTO conversations ${sql({ id: cid, tenant_id: made.tenantId, assistant_id: made.assistant.id, widget_id: made.widget.id, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title, created_at: at, updated_at: at, handoff_at: at, handoff_notified_at: at, handoff_reason: "Chiede di parlare con una persona" })}`;
    for (let i = 0; i < messages; i++)
      await sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: made.tenantId, conversation_id: cid, role: "user", content: `Messaggio ${i + 1}: ${title}.`, status: "complete", created_at: new Date(at.getTime() - (messages - i) * 1000) })}`;
  });
  return cid;
}
const summarize = (cid, points = POINTS) =>
  withTestDatabase((sql) => sql`INSERT INTO request_summaries (conversation_id, tenant_id, request_at, points, lang) SELECT id, tenant_id, handoff_at, ${points}::text[], 'it' FROM conversations WHERE id = ${cid}`);

test.beforeAll(async ({ request }) => {
  const admin = api(request);
  made.assistant = await admin("POST", "/assistants", { name: `Riassunti ${Date.now()}`, mainLanguage: "it" });
  made.widget = (await admin("POST", "/widgets", { name: "Sito riassunti", assistantId: made.assistant.id, allowedOrigins: [], defaultLocale: "it" })).widget;
  await withTestDatabase(async (sql) => {
    [{ tenant_id: made.tenantId }] = await sql`SELECT tenant_id FROM widgets WHERE id = ${made.widget.id}`;
  });
});
test.afterAll(async ({ request }) => {
  const admin = api(request);
  if (made.widget) await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE widget_id = ${made.widget.id}`);
  if (made.widget) await admin("DELETE", `/widgets/${made.widget.id}`);
  if (made.assistant) await admin("DELETE", `/assistants/${made.assistant.id}`);
});

const shownAt = (page) => page.locator("section.page:not(.pending):not([aria-busy])");
const boxOf = (page) => shownAt(page).locator(".ib-summary");
async function open(page, cid) {
  await page.goto(`/admin/#/inbox?tab=waiting&c=${cid}`);
  await expect(shownAt(page).locator(`.ib-pane .ib-thread .ib-msg`).last()).toBeVisible();
}

test("a request says at the top what is asked, marked as the AI's; folded once, it stays folded", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const [first, second, without] = [await add("Rinnovo della carta"), await add("Cambio di residenza"), await add("Orari dello sportello")];
  await summarize(first);
  await summarize(second, ["Chiede come cambiare residenza."]);
  await signInAs(page, "agent", { lang: "it" });
  await open(page, first);
  const box = boxOf(page);
  await expect(box.locator("li")).toHaveText([POINTS[0], "Ha lasciato l'indirizzo [e-mail nascosta] e può venire solo di mattina.", POINTS[2], POINTS[3]]);
  await expect(box.locator("summary")).toContainText("Riassunto della richiesta");
  await expect(box.locator("summary")).toContainText("Preparato dall'IA");
  await expect(box.locator("ul")).toHaveAttribute("lang", "it");
  // Between who asks and what they wrote.
  const [head, at, thread] = await Promise.all([".ib-head", ".ib-summary", ".ib-thread"].map((s) => shownAt(page).locator(s).boundingBox()));
  expect(at.y).toBeGreaterThanOrEqual(head.y + head.height - 1);
  expect(thread.y).toBeGreaterThanOrEqual(at.y + at.height - 1);
  await expectAccessible(page);

  await box.locator("summary").click();
  await expect(box.locator("ul")).toBeHidden();
  await open(page, second);
  await expect(boxOf(page).locator("summary")).toBeVisible();
  await expect(boxOf(page).locator("ul")).toBeHidden();
  await page.reload();
  await expect(boxOf(page).locator("ul")).toBeHidden();
  // Opened again, it stays open.
  await boxOf(page).locator("summary").press("Enter");
  await open(page, first);
  await expect(boxOf(page).locator("li")).toHaveCount(4);

  await open(page, without);
  await expect(boxOf(page)).toHaveCount(0);
  expect((await shownAt(page).locator(".ib-summary-at").boundingBox())?.height ?? 0).toBe(0);
});

test("written while the request is open, it comes without a reload, and the newest message stays in sight", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await signInAs(page, "agent", { lang: "it" });
  const cid = await add("Tassa sui rifiuti", { minutes: 0, messages: 25 });
  await open(page, cid);
  await expect(boxOf(page)).toHaveCount(0);
  await summarize(cid);
  await expect(boxOf(page).locator("li")).toHaveCount(4, { timeout: 15_000 });
  await expect(shownAt(page).locator(".ib-msg").last()).toBeInViewport({ ratio: 0.9 });
});

test("one left from the request before is not this one's", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  const cid = await add("Permesso per il passo carrabile");
  await summarize(cid);
  await withTestDatabase((sql) => sql`UPDATE conversations SET handoff_at = now() - interval '1 minute' WHERE id = ${cid}`);
  await open(page, cid);
  await expect(boxOf(page)).toHaveCount(0);
});

for (const [width, height] of [[1526, 740], [1366, 650], [1024, 700], [390, 844], [360, 740]])
  test(`it leaves the messages their room at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await signInAs(page, "agent", { lang: "it" });
    const cid = await add(`Accesso agli atti ${width}`, { messages: 25 });
    await summarize(cid, Array.from({ length: 8 }, (_, i) => `${i + 1}. ${POINTS[i % 4]} ${POINTS[(i + 1) % 4]}`));
    await open(page, cid);
    await expect(boxOf(page).locator("li").first()).toBeVisible();
    // A person's newest message is read without folding anything, and nothing is wider than the page.
    await expect(shownAt(page).locator(".ib-msg").last()).toBeInViewport({ ratio: 0.9 });
    if (width > 900) expect((await shownAt(page).locator(".ib-thread").boundingBox()).height).toBeGreaterThan(120);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    expect(await boxOf(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  });
