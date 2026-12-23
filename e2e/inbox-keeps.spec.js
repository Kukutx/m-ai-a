// What one is writing in the Inbox stays with its request (1.0.57): while a question or another dialog is open, and while
// one's own action is on its way, the page is not drawn again under one's hands; the reply box is emptied by what was sent
// and by nothing else. The question about leaving holds every page of the console still, not only this one.
import { randomBytes } from "node:crypto";
import { allowConsoleError, expect, seed, signInAs, test, withTestDatabase } from "./helpers.js";

const LAPTOP = { width: 1509, height: 790 };
const PHONE = { width: 390, height: 844 };
const id = (prefix) => `${prefix}_E2EIT${randomBytes(8).toString("hex").toUpperCase()}`;
const made = { assistant: null, widget: null, tenantId: null };
const api = (request) => async (method, path, data) => {
  const res = await request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed().adminKey}` }, ...(data === undefined ? {} : { data }) });
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
};
/** A request waiting since `minutes`, with its messages: its id. */
async function add(title, minutes, { messages = 14, ...row } = {}) {
  const at = new Date(Date.now() - minutes * 60_000);
  const cid = id("conv");
  await withTestDatabase(async (sql) => {
    await sql`INSERT INTO conversations ${sql({ id: cid, tenant_id: made.tenantId, assistant_id: made.assistant.id, widget_id: made.widget.id, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title, created_at: at, updated_at: at, handoff_at: at, handoff_asked_at: at, handoff_notified_at: at, handoff_reason: "Vorrei parlare con una persona", ...row })}`;
    for (let k = 0; k < messages; k++)
      await sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: made.tenantId, conversation_id: cid, role: k % 2 ? "assistant" : "user", content: `Messaggio ${k + 1} allo sportello.`, status: "complete", created_at: new Date(at.getTime() + k * 1000) })}`;
  });
  return cid;
}
const writes = (cid, content) =>
  withTestDatabase((sql) => sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: made.tenantId, conversation_id: cid, role: "user", content, status: "complete", created_at: new Date() })}`);
/** What the team wrote to the person. */
const sent = async (cid) => (await withTestDatabase((sql) => sql`SELECT content FROM messages WHERE conversation_id = ${cid} AND author_name IS NOT NULL ORDER BY created_at`)).map((m) => m.content);
const taken = (page, cid, name = "Collega") => api(page.request)("POST", `/conversations/${cid}/assign`, { force: true, displayName: name });
const free = async (page, cid) => {
  const admin = api(page.request);
  await admin("POST", `/conversations/${cid}/release`, { resolve: false, ifAssignment: (await admin("GET", `/conversations/${cid}`)).assignment });
};

test.beforeAll(async ({ request }) => {
  const admin = api(request);
  made.assistant = await admin("POST", "/assistants", { name: `Sportello che scrive ${Date.now()}`, mainLanguage: "it" });
  made.widget = (await admin("POST", "/widgets", { name: "Sito che scrive", assistantId: made.assistant.id, allowedOrigins: [], defaultLocale: "it" })).widget;
  [{ tenant_id: made.tenantId }] = await withTestDatabase((sql) => sql`SELECT tenant_id FROM widgets WHERE id = ${made.widget.id}`);
});
test.beforeEach(async ({ page }) => {
  test.setTimeout(120_000);
  // Asked first when a colleague has it (409).
  allowConsoleError(page, /409/);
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
const notice = (page) => at(page, ".ib-stale");
const dialog = (page) => page.locator("dialog[open]");
const send = (page) => at(page, ".ib-composer").getByRole("button", { name: "Invia", exact: true });
const head = (page, name) => at(page, ".ib-head").getByRole("button", { name });
async function open(page, cid, tab = "waiting") {
  await page.goto("about:blank");
  await page.goto(`/admin/#/inbox?tab=${tab}&site=${made.widget.id}&groups=all${cid ? `&c=${cid}` : ""}`);
  await expect(page.locator(`${HERE}:not([aria-busy]) .ib`)).toBeVisible();
}
/** The answers of `path` later by `ms`. */
const slow = (page, path, ms, method = "GET") =>
  page.route(path, async (r) => {
    if (r.request().method() === method) await new Promise((go) => setTimeout(go, ms));
    await r.fallback().catch(() => {});
  });
/** The page on screen, to tell it from one drawn in its place. */
const mark = (page) => page.evaluate((here) => void (window.__was = document.querySelector(here)), HERE);
const same = (page) => page.evaluate(() => window.__was.isConnected);
/** The console hears of the change `act` makes to the request (reads it again) and has the time to draw. */
async function heard(page, cid, act) {
  const read = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith(`/conversations/${cid}`) && r.request().method() === "GET", { timeout: 20_000 }).catch(() => {});
  await act();
  await read;
  await page.waitForTimeout(1500);
}

test("a colleague's change while the question about leaving is open: whoever stays is on the request of the address, with what they wrote", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  const [a, b] = [await add("Richiesta prima", 30), await add("Richiesta seconda", 29)];
  await open(page, a);
  await box(page).fill("Bozza per la prima");
  await mark(page);
  await at(page, `.ib-item[data-id="${b}"] .ib-open`).click();
  await expect(dialog(page)).toBeVisible();
  await heard(page, a, () => taken(page, a));
  expect(await same(page), "the page under the question").toBe(true);
  await dialog(page).getByRole("button", { name: "Continua a modificare" }).click();
  await expect(notice(page)).toBeVisible({ timeout: 15_000 });
  await expect(page).toHaveURL(new RegExp(`c=${a}`));
  await expect(at(page, ".ib-head h2")).toHaveText("Richiesta prima");
  await expect(box(page)).toHaveValue("Bozza per la prima");
  await box(page).fill("Risposta alla prima");
  await send(page).click();
  await dialog(page).getByRole("button", { name: /carico/ }).click();
  await expect.poll(() => sent(a), { timeout: 15_000 }).toContain("Risposta alla prima");
  expect(await sent(b)).toEqual([]);
});

test("one's own action that ends while the question about leaving is open: whoever stays sees it, and every button answers", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  const [a, b] = [await add("Richiesta prima", 30), await add("Richiesta seconda", 29)];
  await open(page, a);
  await box(page).fill("Bozza per la prima");
  await slow(page, `**/v1/admin/conversations/${a}/assign`, 1200, "POST");
  await head(page, "Prendi in carico").click();
  await at(page, `.ib-item[data-id="${b}"] .ib-open`).click();
  await expect(dialog(page)).toBeVisible();
  await expect.poll(async () => (await api(page.request)("GET", `/conversations/${a}`)).mode, { timeout: 15_000 }).toBe("human");
  await page.waitForTimeout(1500);
  await dialog(page).getByRole("button", { name: "Continua a modificare" }).click();
  await expect(at(page, ".ib-head-top .ib-main")).toHaveText("Segna come risolta", { timeout: 15_000 });
  await expect(box(page)).toHaveValue("Bozza per la prima");
  await expect(notice(page)).toHaveCount(0);
  // The place just pressed answers again a moment later (the second press of a double one).
  await page.waitForTimeout(1200);
  await head(page, "Restituisci all'assistente").click();
  await expect(at(page, ".ib-head-top .ib-main")).toHaveText("Prendi in carico", { timeout: 15_000 });
  // And a colleague's change is told as ever.
  await box(page).focus();
  await taken(page, a);
  await expect(notice(page)).toBeVisible({ timeout: 20_000 });
});

const DRAFT = "Lo sportello apre alle [verificare: orario].";
/** «Bozza con l'IA» answers with a part to fill in. */
async function withDraft(page, cid) {
  await page.route(`**/v1/admin/conversations/${cid}/draft*`, (r) => r.fulfill({ json: { draft: DRAFT, toFill: ["[verificare: orario]"], removed: 0, sources: [] } }));
  await at(page, ".ib-composer").getByRole("button", { name: /Bozza/ }).click();
  await expect(box(page)).toHaveValue(DRAFT);
}

for (const end of ["refused", "taken over"]) {
  test(`a colleague takes the request while «Invia comunque» is asked, then ${end}: the text is ${end === "refused" ? "in the box once" : "sent once and the box is empty"}`, async ({ page }) => {
    await signInAs(page, "agent", { lang: "it" });
    const a = await add("Richiesta prima", 30);
    await open(page, a);
    await withDraft(page, a);
    await send(page).click();
    await expect(dialog(page)).toBeVisible();
    await mark(page);
    await heard(page, a, () => taken(page, a));
    expect(await same(page), "the page under the question").toBe(true);
    await dialog(page).getByRole("button", { name: "Invia comunque" }).click();
    const other = dialog(page).filter({ hasText: "Collega" });
    await expect(other).toBeVisible();
    if (end === "refused") {
      await other.getByRole("button", { name: "Annulla" }).click();
      await expect(dialog(page)).toHaveCount(0);
      await expect(box(page)).toHaveValue(DRAFT);
      expect(await sent(a)).not.toContain(DRAFT);
      return;
    }
    await other.getByRole("button", { name: /carico/ }).click();
    await expect.poll(() => sent(a), { timeout: 15_000 }).toContain(DRAFT);
    await expect(at(page, ".ib-head-top .ib-main")).toHaveText("Segna come risolta");
    await page.waitForTimeout(1000);
    await expect(box(page)).toHaveValue("");
    expect((await sent(a)).filter((t) => t === DRAFT)).toHaveLength(1);
  });
}

test("a colleague takes the request just before «Invia comunque» is asked: the page changes under it, the text is sent once and the box is empty", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  const a = await add("Richiesta prima", 30);
  await open(page, a);
  await withDraft(page, a);
  await page.evaluate(() => document.activeElement.blur());
  await mark(page);
  await slow(page, /\/v1\/admin\/(widgets|assistants|operator-hours)/, 2000);
  await taken(page, a);
  await expect(page.locator("section.page.pending")).toHaveCount(1, { timeout: 15_000 });
  await send(page).click();
  await expect(dialog(page)).toBeVisible();
  await expect.poll(() => same(page), { timeout: 15_000 }).toBe(false);
  await expect(box(page)).toHaveValue(DRAFT);
  await dialog(page).getByRole("button", { name: "Invia comunque" }).click();
  // Emptied as it goes, not once the answer is in.
  await expect(dialog(page).filter({ hasText: "Collega" })).toBeVisible();
  await expect(box(page)).toHaveValue("");
  await dialog(page).getByRole("button", { name: /carico/ }).click();
  await expect.poll(() => sent(a), { timeout: 15_000 }).toContain(DRAFT);
  await page.waitForTimeout(3000);
  await expect(box(page)).toHaveValue("");
  expect((await sent(a)).filter((t) => t === DRAFT)).toHaveLength(1);
});

/** E-mail works here; `sending` runs as the reply goes. */
const withMail = (page, cid, sending = async () => {}) =>
  page.route(`**/v1/admin/conversations/${cid}/reply/email`, async (r) => {
    if (r.request().method() === "GET") return r.fulfill({ json: { available: true, to: "persona@example.com", from: "Example City", replyTo: null } });
    await sending();
    await r.fulfill({ status: 201, json: { viaAddress: "persona@example.com" } });
  });
const CONTACT = { handoff_contact: { email: "persona@example.com", phone: null, message: null } };
const byMail = (page) => at(page, ".ib-composer").getByRole("button", { name: "Invia per e-mail" });

test("on a slow server a reply holds nothing once it is sent, by e-mail or in the chat", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  allowConsoleError(page, /ERR_FAILED/);
  // Without the stream of events the request is read again every 2.5 s: here the next read is asked before the last ended.
  await page.route("**/v1/admin/conversations/*/events*", (r) => r.abort());
  const [a, b] = [await add("Richiesta con recapito", 30, CONTACT), await add("Richiesta seconda", 29)];
  await withMail(page, a);
  await open(page, a);
  await box(page).fill("Il certificato è pronto.");
  await slow(page, `**/v1/admin/conversations/${a}/messages*`, 3200);
  await page.waitForTimeout(3000);
  await byMail(page).click();
  await dialog(page).getByRole("button", { name: "Invia per e-mail" }).click();
  await expect(dialog(page)).toHaveCount(0, { timeout: 4000 });
  await expect(box(page)).toHaveValue("");
  await open(page, b);
  await head(page, "Prendi in carico").click();
  await expect(at(page, ".ib-head-top .ib-main")).toHaveText("Segna come risolta", { timeout: 15_000 });
  await slow(page, `**/v1/admin/conversations/${b}/messages*`, 3200);
  await page.waitForTimeout(3000);
  await box(page).fill("Buongiorno, la seguo io.");
  await send(page).click();
  await expect.poll(() => sent(b), { timeout: 10_000 }).toContain("Buongiorno, la seguo io.");
  await expect(send(page)).not.toHaveAttribute("aria-busy", "true", { timeout: 3000 });
  await expect(send(page)).toBeEnabled();
  await expect(at(page, ".ib-msg").filter({ hasText: "la seguo io" })).toBeVisible({ timeout: 15_000 });
});

test("one's own reply by e-mail is brought in sight and not counted as new, also when it shows before the mail server answers", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  const a = await add("Richiesta con recapito", 30, { ...CONTACT, messages: 40 });
  await withMail(page, a, async () => {
    await withTestDatabase((sql) => sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: made.tenantId, conversation_id: a, role: "assistant", author_name: "Agent", content: "Il certificato è pronto.", status: "complete", created_at: new Date() })}`);
    await expect(at(page, ".ib-msg").filter({ hasText: "Il certificato è pronto." })).toHaveCount(1, { timeout: 15_000 });
  });
  await open(page, a);
  await box(page).fill("Il certificato è pronto.");
  await at(page, ".ib-msg").filter({ hasText: "Messaggio 12 allo" }).evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(400);
  await byMail(page).click();
  await dialog(page).getByRole("button", { name: "Invia per e-mail" }).click();
  await expect(dialog(page)).toHaveCount(0, { timeout: 20_000 });
  await expect(at(page, ".ib-msg").filter({ hasText: "Il certificato è pronto." })).toBeInViewport();
  await expect(at(page, ".ib-newmsg")).toBeHidden();
});

for (const when of ["with the dialog open", "just before it opens"]) {
  test(`a colleague takes the request ${when} and the reply goes by e-mail: the box is empty`, async ({ page }) => {
    await signInAs(page, "agent", { lang: "it" });
    const text = "Gentile signora, il certificato è pronto.";
    const a = await add("Richiesta con recapito", 30, CONTACT);
    await withMail(page, a);
    await open(page, a);
    await box(page).fill(text);
    await mark(page);
    if (when === "with the dialog open") {
      await byMail(page).click();
      await expect(dialog(page)).toBeVisible();
      await heard(page, a, () => taken(page, a));
      expect(await same(page), "the page under the dialog").toBe(true);
    } else {
      // Nothing in focus: the page is being drawn again when the dialog opens over it.
      await page.evaluate(() => document.activeElement.blur());
      await slow(page, /\/v1\/admin\/(widgets|assistants|operator-hours)/, 2000);
      await taken(page, a);
      await expect(page.locator("section.page.pending")).toHaveCount(1, { timeout: 15_000 });
      await byMail(page).click();
      await expect(dialog(page)).toBeVisible();
      await expect.poll(() => same(page), { timeout: 15_000 }).toBe(false);
      await expect(box(page)).toHaveValue(text);
    }
    await dialog(page).getByRole("button", { name: "Invia per e-mail" }).click();
    await expect(dialog(page)).toHaveCount(0);
    await page.waitForTimeout(800);
    await expect(box(page)).toHaveValue("");
  });
}

test("while «Prendi in carico» is on its way the other buttons are off, then each does what it says", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  const a = await add("Richiesta prima", 30);
  await open(page, a);
  await slow(page, /\/v1\/admin\/(conversations|widgets|assistants|operator-hours)/, 250);
  const resolve = head(page, "Segna come risolta");
  await head(page, "Prendi in carico").click();
  await expect(resolve).toBeDisabled();
  await expect(at(page, ".ib-head-top .ib-main")).toHaveText("Segna come risolta", { timeout: 15_000 });
  await expect(resolve).toBeEnabled();
  await resolve.click();
  await expect.poll(async () => (await withTestDatabase((sql) => sql`SELECT handoff_resolved_at FROM conversations WHERE id = ${a}`))[0].handoff_resolved_at, { timeout: 15_000 }).not.toBeNull();
  // Not gone on with: they answer again.
  const b = await add("Richiesta seconda", 29);
  await open(page, b);
  await page.route(`**/v1/admin/conversations/${b}/assign`, (r) => r.fulfill({ status: 409, json: { error: { code: "conflict", message: "taken", details: { reason: "already_handled", assignee: "Collega" } } } }));
  await head(page, "Prendi in carico").click();
  await dialog(page).getByRole("button", { name: "Annulla" }).click();
  await expect(resolve).toBeEnabled();
});

test("a reply typed while the page is drawn again after a colleague's change is in the box", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  const a = await add("Richiesta prima", 30);
  await open(page, a);
  await page.evaluate(() => document.activeElement?.blur());
  await slow(page, /\/v1\/admin\/(conversations|widgets|assistants|operator-hours)/, 400);
  await taken(page, a);
  await expect(page.locator("section.page.pending")).toHaveCount(1, { timeout: 15_000 });
  await box(page).click();
  await page.keyboard.type("Buongiorno, le rispondo", { delay: 10 });
  await expect(page.locator("section.page.pending")).toHaveCount(0, { timeout: 15_000 });
  await expect(at(page, ".ib-head-wait")).toContainText("Collega");
  await expect(box(page)).toHaveValue("Buongiorno, le rispondo");
  await expect(box(page)).toBeFocused();
});

test("a request opened slowly and left for another takes nothing from the other's draft", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  const [a, b] = [await add("Richiesta prima", 30), await add("Richiesta seconda", 29)];
  await page.goto("/admin/#/account");
  await expect(page.locator(`${HERE}[data-route="#/account"]:not([aria-busy])`)).toBeVisible();
  await slow(page, new RegExp(`/conversations/${a}/messages`), 4000);
  await page.evaluate((hash) => void (location.hash = hash), `#/inbox?tab=waiting&site=${made.widget.id}&groups=all&c=${a}`);
  await at(page, `.ib-item[data-id="${b}"] .ib-open`).click();
  await expect(at(page, ".ib-head h2")).toHaveText("Richiesta seconda");
  await page.waitForTimeout(4500);
  await box(page).fill("Bozza per la seconda");
  await taken(page, b);
  await expect(notice(page)).toBeVisible({ timeout: 15_000 });
  await notice(page).getByRole("button", { name: "Mostra la versione aggiornata" }).click();
  await expect(at(page, ".ib-head-wait")).toContainText("Collega", { timeout: 15_000 });
  await expect(box(page)).toHaveValue("Bozza per la seconda");
  await expect(box(page), "back to what one was writing").toBeFocused();
});

test("a colleague's change to the request being left says nothing and starts nothing again while the other is read", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  const [a, b] = [await add("Richiesta prima", 30), await add("Richiesta seconda", 29)];
  await open(page, a);
  await slow(page, `**/v1/admin/conversations/${b}/messages*`, 6000);
  await at(page, `.ib-item[data-id="${b}"] .ib-open`).click();
  await expect(page.locator("section.page.pending")).toHaveCount(1);
  await page.evaluate(() => void (window.__was = document.querySelector("section.page.pending")));
  await heard(page, a, () => taken(page, a));
  await expect(at(page, ".ib-head h2")).toHaveText("Richiesta prima");
  await expect(notice(page)).toHaveCount(0);
  await expect(at(page, ".ib-head h2")).toHaveText("Richiesta seconda", { timeout: 15_000 });
  expect(await same(page)).toBe(true);
});

for (const to of ["another request", "another page"]) {
  test(`a reply begun while ${to} is still being read: whoever then stays keeps the request on screen, its address and the text`, async ({ page }) => {
    await signInAs(page, "agent", { lang: "it" });
    const [a, b, c] = [await add("Richiesta prima", 30), await add("Richiesta seconda", 29), await add("Richiesta terza", 28)];
    await open(page, a);
    const here = page.url();
    const list = new URL(here).hash;
    await slow(page, to === "another page" ? /\/v1\/admin\/conversations\?/ : `**/v1/admin/conversations/${b}/messages*`, 2500);
    // In one go: a page of another name shows its title after a moment, and nothing is written by then.
    await page.evaluate(
      async ([first, then, text]) => {
        const moved = (hash) => new Promise((go) => (addEventListener("hashchange", () => setTimeout(go), { once: true }), (location.hash = hash)));
        await moved(first);
        const box = document.querySelector("section.page:not(.pending) .ib-input");
        box.value = text;
        box.dispatchEvent(new Event("input", { bubbles: true }));
        await moved(then);
      },
      to === "another page" ? ["#/conversations", "#/account", "Bozza per la prima"] : [list.replace(a, b), list.replace(a, c), "Bozza per la prima"],
    );
    await expect(dialog(page)).toBeVisible();
    await page.waitForTimeout(3000);
    await expect(at(page, ".ib-head h2"), "the page under the question").toHaveText("Richiesta prima");
    await dialog(page).getByRole("button", { name: "Continua a modificare" }).click();
    await page.waitForTimeout(3000);
    expect(page.url()).toBe(here);
    await expect(at(page, ".ib-head h2")).toHaveText("Richiesta prima");
    await expect(box(page)).toHaveValue("Bozza per la prima");
    await expect(page.locator("section.page")).toHaveCount(1);
    await expect(page.locator('.nav [aria-current="page"]')).toHaveAttribute("data-view", "inbox");
    await expect(page).toHaveTitle(/Richieste all'operatore/);
    // Still asked about, and left for good when one says so.
    await at(page, `.ib-item[data-id="${c}"] .ib-open`).click();
    await dialog(page).getByRole("button", { name: "Esci senza salvare" }).click();
    await expect(at(page, ".ib-head h2")).toHaveText("Richiesta terza", { timeout: 15_000 });
  });
}

test("a draft's part still to fill in is asked about also after «Mostra la versione aggiornata»", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  const a = await add("Richiesta prima", 30);
  await open(page, a);
  await withDraft(page, a);
  // Taken and given back: the request is as it was, so its reply box has the same words in it.
  await taken(page, a);
  await expect(notice(page)).toBeVisible({ timeout: 15_000 });
  await free(page, a);
  await notice(page).getByRole("button", { name: "Mostra la versione aggiornata" }).click();
  await expect(notice(page)).toHaveCount(0);
  await expect(box(page)).toHaveValue(DRAFT);
  await send(page).click();
  await expect(dialog(page)).toContainText("[verificare: orario]");
  expect(await sent(a)).not.toContain(DRAFT);
});

test("a reply of a colleague with one's own name counts as a new message, one's own never", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  const a = await add("Richiesta prima", 30, { messages: 40 });
  // The name people see of the person signed in: their first name.
  await taken(page, a, "Agent");
  await open(page, a, "active");
  const more = at(page, ".ib-newmsg");
  const read = async () => {
    await at(page, ".ib-msg").filter({ hasText: "Messaggio 12 allo" }).evaluate((el) => el.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(400);
  };
  await read();
  await api(page.request)("POST", `/conversations/${a}/reply`, { content: "Le ho fissato io l'appuntamento.", displayName: "Agent" });
  await expect(more).toHaveText("1 nuovo messaggio ↓", { timeout: 15_000 });
  await more.click();
  await expect(more).toBeHidden();
  // One's own greeting, on taking it over while reading further up.
  await free(page, a);
  await open(page, a);
  await read();
  await head(page, "Prendi in carico").click();
  await expect(at(page, ".ib-head-top .ib-main")).toHaveText("Segna come risolta", { timeout: 15_000 });
  await page.waitForTimeout(1500);
  await expect(more).toBeHidden();
});

test("the button of the new messages leads to the first of them and goes on counting those further down", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  for (const size of [LAPTOP, PHONE]) {
    await page.setViewportSize(size);
    const a = await add("Richiesta lunga", 30, { messages: 40 });
    await open(page, a);
    await at(page, ".ib-msg").filter({ hasText: "Messaggio 12 allo" }).evaluate((el) => el.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(400);
    for (let k = 1; k <= 6; k++) await writes(a, `Nuovo ${k}. ${"testo lungo ".repeat(60)}`);
    const more = at(page, ".ib-newmsg");
    await expect(more).toHaveText("6 nuovi messaggi ↓", { timeout: 20_000 });
    await more.click();
    await expect(at(page, ".ib-msg").filter({ hasText: "Nuovo 1." })).toBeInViewport();
    await expect(more).toHaveText(/^[1-5] nuov[oi] messagg[io]+ ↓$/);
    for (let k = 0; k < 6 && (await more.isVisible()); k++) await more.click();
    await expect(more).toBeHidden();
    await expect(at(page, ".ib-msg").filter({ hasText: "Nuovo 6." })).toBeInViewport();
  }
});

test("the notice of a change can be put away, and a later change is told again", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  const a = await add("Richiesta prima", 30);
  await open(page, a);
  await box(page).fill("Sto scrivendo");
  await taken(page, a);
  await expect(notice(page)).toBeVisible({ timeout: 15_000 });
  const close = notice(page).getByRole("button", { name: "Chiudi" });
  await notice(page).getByRole("button", { name: "Mostra la versione aggiornata" }).focus();
  await page.keyboard.press("Tab");
  await expect(close).toBeFocused();
  await expect(close, "seen with the keyboard").toHaveCSS("outline-style", "solid");
  await close.click();
  await expect(notice(page)).toHaveCount(0);
  await box(page).focus();
  // The next reads say nothing new.
  await page.waitForTimeout(9000);
  await expect(notice(page)).toHaveCount(0);
  await free(page, a);
  await expect(notice(page)).toBeVisible({ timeout: 20_000 });
  await expect(box(page)).toHaveValue("Sto scrivendo");
});

test("a name selected with the mouse past the edge of «Filtri» does not close them", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  await add("Richiesta prima", 30);
  await open(page, null);
  await at(page, ".ib-filters-btn").click();
  const panel = at(page, ".ib-filters");
  await panel.getByRole("button", { name: "Salva come vista" }).click();
  const name = panel.locator("form input");
  await name.fill("Vista tributi");
  const r = await name.boundingBox();
  await page.mouse.move(r.x + r.width - 20, r.y + r.height / 2);
  await page.mouse.down();
  await page.mouse.move(r.x - 60, r.y + r.height / 2, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  await expect(name).toBeVisible();
  await at(page, ".ib-pane").click({ position: { x: 10, y: 10 } });
  await expect(panel).toBeHidden();
});

for (const when of ["asked for under the question", "already being read when the question opens"]) {
  test(`on any page, a page drawn again, ${when}, waits for the answer about leaving: whoever stays has their page and what they typed`, async ({ page }) => {
    await signInAs(page, "agent", { lang: "it" });
    // Another session to end: its button draws the page again.
    await page.route("**/v1/admin/me/security", async (r) => {
      const response = await r.fetch();
      const now = await response.json();
      await r.fulfill({ response, json: { ...now, sessions: [...now.sessions, { ...now.sessions[0], id: "00000000-0000-4000-8000-0000000000b2", current: false }] } });
    });
    const asked = when === "asked for under the question";
    await page.route("**/v1/admin/me/sessions", async (r) => {
      if (asked) await new Promise((go) => setTimeout(go, 1500));
      await r.fulfill({ json: { ended: 1 } });
    });
    await page.goto("/admin/#/account");
    await expect(page.locator(`${HERE}[data-route="#/account"]:not([aria-busy])`)).toBeVisible();
    const name = at(page, "input[name=publicName]");
    await name.fill("Sportello Rossi");
    await mark(page);
    if (!asked) await slow(page, "**/v1/admin/me/security", 2000);
    await at(page, "button").filter({ hasText: "Esci dalle altre sessioni" }).click();
    if (!asked) await expect(page.locator("section.page.pending")).toHaveCount(1);
    await page.locator('.nav [data-view="conversations"]').click();
    await expect(dialog(page)).toBeVisible();
    await page.waitForTimeout(4000);
    expect(await same(page), "the page under the question").toBe(true);
    await dialog(page).getByRole("button", { name: "Continua a modificare" }).click();
    await expect(page).toHaveURL(/#\/account$/);
    // Drawn again after the answer.
    await expect.poll(() => same(page), { timeout: 15_000 }).toBe(false);
    await expect(page.locator(HERE)).toHaveAttribute("data-route", "#/account");
    await expect(name).toHaveValue("Sportello Rossi");
    // Left for good, the other page.
    await page.locator('.nav [data-view="conversations"]').click();
    await dialog(page).getByRole("button", { name: "Esci senza salvare" }).click();
    await expect(page.locator(HERE)).toHaveAttribute("data-route", /^#\/conversations/);
  });
}

for (const how of ["with «Salva» in the question", "with the browser's Back while it is on its way"]) {
  test(`a dialog's changes saved ${how}: the console goes on to the other page`, async ({ page }) => {
    const admin = api(page.request);
    const who = await admin("POST", "/users", { email: `siti-${Date.now()}-${randomBytes(3).toString("hex")}@example.com`, name: "Persona Esempio", role: "agent" });
    await admin("PATCH", `/users/${who.id}`, { widgetScope: [made.widget.id] });
    await signInAs(page, "owner", { lang: "it" });
    await page.goto("/admin/#/account");
    await expect(page.locator(`${HERE}[data-route="#/account"]:not([aria-busy])`)).toBeVisible();
    await page.evaluate(() => void (location.hash = "#/team"));
    const row = at(page, `tr[data-user="${who.id}"]`);
    await row.locator(".tm-scope").click();
    await dialog(page).getByRole("radio", { name: "Tutti i siti" }).check();
    await slow(page, `**/v1/admin/users/${who.id}`, 900, "PATCH");
    if (how.startsWith("with «Salva»")) {
      await page.goBack();
      await page.locator("dialog.leave-dialog").getByRole("button", { name: "Salva", exact: true }).click();
    } else {
      await dialog(page).getByRole("button", { name: "Salva", exact: true }).click();
      await page.goBack();
    }
    await expect(page.locator(HERE)).toHaveAttribute("data-route", "#/account", { timeout: 15_000 });
    await expect(dialog(page)).toHaveCount(0);
    expect((await admin("GET", "/users")).find((u) => u.id === who.id).widgetScope).toBeNull();
    await admin("DELETE", `/users/${who.id}`);
  });
}

test("the browser's Back while the page is read again after a first reply: the console goes on to the other page", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  const a = await add("Richiesta prima", 30);
  await page.goto("/admin/#/account");
  await expect(page.locator(`${HERE}[data-route="#/account"]:not([aria-busy])`)).toBeVisible();
  await page.evaluate((hash) => void (location.hash = hash), `#/inbox?tab=waiting&site=${made.widget.id}&groups=all&c=${a}`);
  await expect(at(page, ".ib-head h2")).toHaveText("Richiesta prima");
  await box(page).fill("Buongiorno, la seguo io.");
  await slow(page, /\/v1\/admin\/(widgets|assistants|operator-hours)/, 2000);
  await send(page).click();
  await expect(page.locator("section.page.pending")).toHaveCount(1, { timeout: 15_000 });
  await page.goBack();
  // Read whole or not, the page of the request comes no more.
  await expect(page.locator(HERE)).toHaveAttribute("data-route", "#/account", { timeout: 15_000 });
  await expect(dialog(page)).toHaveCount(0);
  expect(await sent(a)).toContain("Buongiorno, la seguo io.");
});
