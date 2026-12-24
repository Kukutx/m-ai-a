// A reply not sent waits in its own request: going to another one, or to another page, asks nothing and loses
// nothing; its row says «Bozza» without moving a line. It is in the tab's memory only: closing or reloading the page and
// signing out ask first, and it is gone once sent, or with its request.
import { randomBytes } from "node:crypto";
import { allowConsoleError, expect, fromSources, openPage, seed, signInAs, test, withTestDatabase } from "./helpers.js";

const LAPTOP = { width: 1509, height: 790 };
const PHONE = { width: 390, height: 844 };
const id = (prefix) => `${prefix}_E2EDR${randomBytes(8).toString("hex").toUpperCase()}`;
const made = { assistant: null, widget: null, tenantId: null };
const api = (request) => async (method, path, data) => {
  const res = await request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed().adminKey}` }, ...(data === undefined ? {} : { data }) });
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
};
/** A request waiting since `minutes`, with a few messages: its id. */
async function add(title, minutes, row = {}) {
  const at = new Date(Date.now() - minutes * 60_000);
  const cid = id("conv");
  await withTestDatabase(async (sql) => {
    await sql`INSERT INTO conversations ${sql({ id: cid, tenant_id: made.tenantId, assistant_id: made.assistant.id, widget_id: made.widget.id, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title, created_at: at, updated_at: at, handoff_at: at, handoff_asked_at: at, handoff_notified_at: at, handoff_reason: "Vorrei parlare con una persona dell'ufficio", ...row })}`;
    for (let k = 0; k < 4; k++) await sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: made.tenantId, conversation_id: cid, role: k % 2 ? "assistant" : "user", content: `Messaggio ${k + 1} allo sportello.`, status: "complete", created_at: new Date(at.getTime() + k * 1000) })}`;
  });
  return cid;
}
/** What the team wrote to the person. */
const sent = async (cid) => (await withTestDatabase((sql) => sql`SELECT content FROM messages WHERE conversation_id = ${cid} AND author_name IS NOT NULL ORDER BY created_at`)).map((m) => m.content);

test.beforeAll(async ({ request }) => {
  const admin = api(request);
  made.assistant = await admin("POST", "/assistants", { name: `Bozze ${Date.now()}`, mainLanguage: "it" });
  made.widget = (await admin("POST", "/widgets", { name: "Sito delle bozze", assistantId: made.assistant.id, allowedOrigins: [], defaultLocale: "it" })).widget;
  [{ tenant_id: made.tenantId }] = await withTestDatabase((sql) => sql`SELECT tenant_id FROM widgets WHERE id = ${made.widget.id}`);
});
test.beforeEach(async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize(LAPTOP);
});
// The page first: it goes on reading its request.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.goto("about:blank");
  await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE widget_id = ${made.widget.id}`);
});
test.afterAll(async ({ request }) => {
  await api(request)("DELETE", `/widgets/${made.widget.id}`);
  await api(request)("DELETE", `/assistants/${made.assistant.id}`);
});

const HERE = "section.page:not(.pending)";
const at = (page, selector) => page.locator(`${HERE} ${selector}`);
const box = (page) => at(page, ".ib-input");
const dialog = (page) => page.locator("dialog[open]");
const row = (page, cid) => at(page, `.ib-item[data-id="${cid}"]`);
const mark = (page, cid) => row(page, cid).locator(".ib-draft");
const send = (page) => at(page, ".ib-composer").getByRole("button", { name: "Invia", exact: true });
const address = (cid, tab = "waiting") => `#/inbox?tab=${tab}&site=${made.widget.id}${cid ? `&c=${cid}` : ""}`;
async function open(page, cid, tab) {
  await page.goto("about:blank");
  await page.goto(`/admin/${address(cid, tab)}`);
  await expect(page.locator(`${HERE}:not([aria-busy]) .ib`)).toBeVisible();
}
/** The request of that row, opened by its row: its title is on screen. */
async function choose(page, cid, title) {
  await row(page, cid).locator(".ib-open").click();
  await expect(at(page, ".ib-head h2")).toHaveText(title);
  await expect(dialog(page)).toHaveCount(0);
}
/** Where every row of the list starts and ends. */
const places = (page) => at(page, ".ib-list").evaluate((list) => [...list.querySelectorAll(".ib-item")].map((el) => [el.dataset.id, Math.round(el.offsetTop), el.offsetHeight]));
/** The browser's own questions about leaving the page, each answered `leave`. */
function asked(page, leave) {
  const types = [];
  page.on("dialog", (d) => {
    types.push(d.type());
    return leave() ? d.accept() : d.dismiss();
  });
  return types;
}

test("a reply begun waits in its request: another one opens without a question and with its own box, the row says «Bozza» and no row moves", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  const [a, b, c] = [await add("Richiesta prima", 30), await add("Richiesta seconda", 29), await add("Richiesta terza", 28)];
  await open(page, a);
  const before = await places(page);
  await box(page).fill("Buongiorno, le rispondo subito");
  for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("!");
  // In the request open the box shows it: no word in its row.
  await expect(mark(page, a)).toHaveCount(0);
  await choose(page, b, "Richiesta seconda");
  await expect(box(page)).toHaveValue("");
  await expect(mark(page, a)).toHaveText("Bozza");
  await expect(mark(page, a)).toHaveAttribute("title", "La tua risposta, non ancora inviata. Resta finché questa pagina è aperta.");
  expect(await places(page), "the rows where they were").toEqual(before);
  await box(page).fill("Per la seconda");
  await choose(page, c, "Richiesta terza");
  await expect(at(page, ".ib-draft")).toHaveCount(2);
  await choose(page, a, "Richiesta prima");
  await expect(box(page)).toHaveValue("Buongiorno, le rispondo !subito");
  expect(await box(page).evaluate((t) => [t.selectionStart, t.selectionEnd]), "the cursor where it was").toEqual([25, 25]);
  await expect(mark(page, a)).toHaveCount(0);
  await expect(mark(page, b)).toHaveCount(1);
  // Sent, it waits no more; the other one's still does.
  await send(page).click();
  await expect.poll(() => sent(a), { timeout: 15_000 }).toEqual(["Buongiorno, le rispondo !subito"]);
  await expect(at(page, ".ib-head-top .ib-main")).toHaveText("Segna come risolta", { timeout: 15_000 });
  await choose(page, b, "Richiesta seconda");
  await expect(box(page)).toHaveValue("Per la seconda");
  await expect(at(page, ".ib-draft")).toHaveCount(0);
  // Emptied by hand: nothing waits.
  await box(page).fill("");
  await choose(page, c, "Richiesta terza");
  await expect(at(page, ".ib-draft")).toHaveCount(0);
  expect(await sent(b)).toEqual([]);
});

test("on a request in charge «Bozza» stands in the place of «Tu», and beside a colleague's name", async ({ page, request }) => {
  const me = await signInAs(page, "agent", { lang: "it" });
  const other = (await api(request)("POST", "/users", { email: `bozze-${Date.now()}@example.com`, name: "Zenobia Example", role: "agent" })).id;
  try {
    const inCharge = (user, name) => ({ mode: "human", assignee_id: user, assignee_name: name, assigned_at: new Date(Date.now() - 60_000) });
    const [mine, theirs, last] = [await add("Richiesta mia", 30, inCharge(me, "Agent")), await add("Richiesta sua", 29, inCharge(other, "Zenobia")), await add("Richiesta terza", 28, inCharge(me, "Agent"))];
    const chip = (cid) => row(page, cid).locator(".ib-by");
    await open(page, mine, "active");
    await expect(chip(mine)).toHaveText("Tu");
    await box(page).fill("Buongiorno");
    await choose(page, theirs, "Richiesta sua");
    await expect(mark(page, mine)).toHaveText("Bozza");
    await expect(chip(mine)).toHaveCount(0);
    await box(page).fill("Per la collega");
    await choose(page, last, "Richiesta terza");
    await expect(mark(page, theirs)).toHaveText("Bozza");
    await expect(chip(theirs)).toHaveText("Zenobia");
  } finally {
    await page.goto("about:blank");
    await api(request)("DELETE", `/users/${other}`);
  }
});

test("written while the next request is still being read: the text is the first one's, never the other's", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  const [a, b] = [await add("Richiesta prima", 30), await add("Richiesta seconda", 29)];
  await open(page, a);
  await box(page).fill("Comincio");
  await page.route(`**/v1/admin/conversations/${b}/messages*`, async (r) => {
    await new Promise((go) => setTimeout(go, 2000));
    await r.fallback().catch(() => {});
  });
  await row(page, b).locator(".ib-open").click();
  await box(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" e continuo");
  await expect(at(page, ".ib-head h2")).toHaveText("Richiesta seconda", { timeout: 15_000 });
  await expect(box(page)).toHaveValue("");
  await choose(page, a, "Richiesta prima");
  await expect(box(page)).toHaveValue("Comincio e continuo");
});

test("the parts of an AI draft still to fill in are asked about also after another request was open", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  const [a, b] = [await add("Richiesta prima", 30), await add("Richiesta seconda", 29)];
  const draft = "Lo sportello apre alle [verificare: orario].";
  await page.route(`**/v1/admin/conversations/${a}/draft*`, (r) => r.fulfill({ json: { draft, toFill: ["[verificare: orario]"], removed: 0, sources: [] } }));
  await open(page, a);
  await at(page, ".ib-composer").getByRole("button", { name: /Bozza/ }).click();
  await expect(box(page)).toHaveValue(draft);
  await choose(page, b, "Richiesta seconda");
  await choose(page, a, "Richiesta prima");
  await expect(box(page)).toHaveValue(draft);
  await send(page).click();
  await expect(dialog(page)).toContainText("[verificare: orario]");
  await dialog(page).getByRole("button", { name: "Annulla" }).click();
  expect(await sent(a)).toEqual([]);
});

test("on another page of the console it still waits; reloading the page asks first, and nothing of it reaches the server or the browser's storage", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  const a = await add("Richiesta prima", 30);
  const text = "Testo mai inviato";
  const said = [];
  page.on("request", (r) => (r.url() + (r.postData() ?? "")).includes(text) && said.push(r.url()));
  let leave = false;
  const types = asked(page, () => leave);
  await open(page, a);
  await box(page).click();
  await page.keyboard.type(text);
  await openPage(page, "conversations");
  await expect(dialog(page)).toHaveCount(0);
  expect(await page.evaluate((t) => [localStorage, sessionStorage].some((s) => JSON.stringify({ ...s }).includes(t)), text)).toBe(false);
  // Its box is not on screen: asked all the same, and staying keeps it.
  await page.evaluate(() => location.reload());
  await expect.poll(() => types).toEqual(["beforeunload"]);
  await page.evaluate((hash) => (location.hash = hash), address(a));
  await expect(box(page)).toHaveValue(text);
  // Left for good: gone with the page.
  leave = true;
  const loaded = page.waitForEvent("load");
  await page.evaluate(() => location.reload());
  await loaded;
  expect(types).toEqual(["beforeunload", "beforeunload"]);
  await expect(page.locator(`${HERE}:not([aria-busy]) .ib-input`)).toHaveValue("");
  expect(said).toEqual([]);
});

test("a part of the console that asks before it shows another item does not ask about a reply that waits, nor lose it", async ({ page, request }) => {
  const admin = api(request);
  const source = await admin("POST", "/sources", { name: `Risposte ${Date.now()}`, type: "answers", url: null, access: ["public"], maxPages: 1 });
  try {
    await admin("PUT", `/sources/${source.id}/answers`, { question: "Quando apre lo sportello?", answer: "Alle nove." });
    await fromSources(page);
    await signInAs(page, "admin", { lang: "it" });
    const [a, b] = [await add("Richiesta prima", 30), await add("Richiesta seconda", 29)];
    await open(page, a);
    await box(page).fill("Per la prima");
    await choose(page, b, "Richiesta seconda");
    await page.evaluate((s) => void import("/admin/views/answers.js").then((m) => m.answersDialog(s)), source);
    await dialog(page).getByRole("button", { name: "Modifica", exact: true }).click();
    await expect(dialog(page).locator('textarea[name="answer"]')).toHaveValue("Alle nove.");
    await dialog(page).getByRole("button", { name: "Aggiungi una risposta" }).first().click();
    await expect(dialog(page).locator('textarea[name="answer"]')).toHaveValue("");
    await expect(dialog(page)).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await choose(page, a, "Richiesta prima");
    await expect(box(page)).toHaveValue("Per la prima");
  } finally {
    await admin("DELETE", `/sources/${source.id}`);
  }
});

test("signing out names the request a reply waits in: «Resta qui» keeps it, leaving ends it for whoever signs in next", async ({ page }) => {
  await fromSources(page);
  await signInAs(page, "agent", { lang: "it" });
  const [a, b, c] = [await add("Richiesta prima", 30), await add("Dove si trova lo sportello?", 29), await add("Richiesta terza", 28)];
  await open(page, a);
  await box(page).fill("Per la prima");
  await choose(page, c, "Richiesta terza");
  const out = async () => {
    await page.locator("details.account > summary").click();
    await page.locator("details.account").getByRole("button", { name: "Esci", exact: true }).click();
  };
  await out();
  await expect(dialog(page)).toContainText("Uscire senza inviare la risposta?");
  await expect(dialog(page)).toContainText("È nella richiesta «Richiesta prima» e andrà persa.");
  await dialog(page).getByRole("button", { name: "Resta qui" }).click();
  await choose(page, b, "Dove si trova lo sportello?");
  await box(page).fill("Per la seconda");
  await out();
  await expect(dialog(page)).toContainText("Uscire senza inviare 2 risposte?");
  await expect(dialog(page)).toContainText("Sono nelle richieste «Richiesta prima», «Dove si trova lo sportello?» e andranno perse.");
  await dialog(page).getByRole("button", { name: "Esci senza inviare" }).click();
  await expect(page.locator(".login-card")).toBeVisible();
  // Someone else in the same tab, the page never loaded again.
  const left = await page.evaluate(() => import("/admin/lib/drafts.js").then((d) => d.draftTitles()));
  expect(left).toEqual([]);
});

test("whoever is signed in changes without a question: what waited is forgotten", async ({ page }) => {
  await fromSources(page);
  await signInAs(page, "agent", { lang: "it" });
  const [a, b] = [await add("Richiesta prima", 30), await add("Richiesta seconda", 29)];
  await open(page, a);
  await box(page).fill("Per la prima");
  await choose(page, b, "Richiesta seconda");
  const titles = () => page.evaluate(() => import("/admin/lib/drafts.js").then((d) => d.draftTitles()));
  expect(await titles()).toEqual(["Richiesta prima"]);
  await page.evaluate(() => import("/admin/lib/session.js").then((s) => s.changeIdentity()));
  expect(await titles()).toEqual([]);
});

test("whoever is signed in changes while it is asked whether to take the request from a colleague: what was being sent is not kept", async ({ page }) => {
  allowConsoleError(page, /status of 409/);
  await fromSources(page);
  await signInAs(page, "agent", { lang: "it" });
  const a = await add("Richiesta prima", 30);
  await open(page, a);
  await page.route(`**/v1/admin/conversations/${a}/reply`, (r) => r.fulfill({ status: 409, json: { error: { code: "conflict", message: "conflict", details: { reason: "already_handled", assignee: "Collega Example" } } } }));
  await box(page).fill("Per la prima");
  await send(page).click();
  await expect(dialog(page)).toContainText("Collega Example");
  // As the sign-in page does it: first the person changes, then the dialogs close.
  await page.evaluate(async () => {
    (await import("/admin/lib/session.js")).changeIdentity();
    for (const d of document.querySelectorAll("dialog[open]")) d.close();
  });
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => import("/admin/lib/drafts.js").then((d) => d.draftTitles()))).toEqual([]);
  await expect(dialog(page)).toHaveCount(0);
});

test("a request closed together with others takes its unsent reply with it, said in the question", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  const [a, b, c] = [await add("Richiesta prima", 30), await add("Richiesta seconda", 29), await add("Richiesta terza", 28)];
  await open(page, a);
  await box(page).fill("Per la prima");
  await choose(page, c, "Richiesta terza");
  for (const cid of [a, b]) await row(page, cid).locator(".ib-check").check();
  const resolve = () => at(page, ".ib-bulk").getByRole("button", { name: "Segna come risolta" }).click();
  await resolve();
  await expect(dialog(page)).toContainText("La tua risposta non inviata verrà eliminata.");
  await dialog(page).getByRole("button", { name: "Annulla" }).click();
  await expect(mark(page, a)).toHaveCount(1);
  await resolve();
  await dialog(page).getByRole("button", { name: "Segna come risolta" }).click();
  await expect(row(page, a)).toHaveCount(0, { timeout: 15_000 });
  await page.evaluate((hash) => (location.hash = hash), address(a, "resolved"));
  await expect(at(page, ".ib-head-top .ib-main")).toHaveText("Riapri");
  await expect(box(page)).toHaveValue("");
  await expect(at(page, ".ib-draft")).toHaveCount(0);
});

test("a reply that could not be sent, its request left meanwhile, waits there again", async ({ page }) => {
  allowConsoleError(page, /status of 503/);
  await signInAs(page, "agent", { lang: "it" });
  const [a, b] = [await add("Richiesta prima", 30), await add("Richiesta seconda", 29)];
  await open(page, a);
  await page.route(`**/v1/admin/conversations/${a}/reply`, async (r) => {
    await new Promise((go) => setTimeout(go, 1500));
    await r.fulfill({ status: 503, json: { error: { code: "unavailable", message: "unavailable" } } });
  });
  await box(page).fill("Non arrivata");
  await send(page).click();
  await row(page, b).locator(".ib-open").click();
  await expect(at(page, ".ib-head h2")).toHaveText("Richiesta seconda");
  await expect(dialog(page)).toContainText("Non arrivata", { timeout: 15_000 });
  await page.keyboard.press("Escape");
  await expect(box(page)).toHaveValue("");
  await choose(page, a, "Richiesta prima");
  await expect(box(page)).toHaveValue("Non arrivata");
});

test("on a phone the list one goes back to says «Bozza» on the row, and the request opened again has the text", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  await page.setViewportSize(PHONE);
  const [a] = [await add("Vorrei rinnovare la carta d'identità di mio figlio minorenne prima delle vacanze", 30), await add("Richiesta seconda", 29)];
  await open(page);
  const before = await places(page);
  await row(page, a).locator(".ib-open").click();
  await box(page).fill("Da finire");
  await at(page, ".ib-back").click();
  await expect(mark(page, a)).toHaveText("Bozza");
  await expect(dialog(page)).toHaveCount(0);
  expect(await places(page)).toEqual(before);
  await row(page, a).locator(".ib-open").click();
  await expect(box(page)).toHaveValue("Da finire");
});
