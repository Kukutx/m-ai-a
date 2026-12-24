// A team that answers people, with no groups: which request is which (its number), passing one to a colleague with
// a note, what colleagues write to each other beside it, and what the list says of a request in charge. Two people, each
// in a browser of their own.
import { randomBytes } from "node:crypto";
import { allowConsoleError, expect, expectAccessible, readAgain, seed, signInAs, test, withTestDatabase } from "./helpers.js";

test.describe.configure({ mode: "serial" });

const id = (prefix) => `${prefix}_E2EIC${randomBytes(8).toString("hex").toUpperCase()}`;
const made = { assistant: null, widget: null, tenantId: null };
const api = (request) => async (method, path, data) => {
  const res = await request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed().adminKey}` }, ...(data === undefined ? {} : { data }) });
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
};
const says = (cid, content, minutesAgo) =>
  withTestDatabase((sql) => sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: made.tenantId, conversation_id: cid, role: "user", content, status: "complete", created_at: new Date(Date.now() - minutesAgo * 60_000) })}`);
/** A request that waits since `minutes`. */
async function add(title, minutes) {
  const at = new Date(Date.now() - minutes * 60_000);
  const cid = id("conv");
  await withTestDatabase((sql) => sql`INSERT INTO conversations ${sql({ id: cid, tenant_id: made.tenantId, assistant_id: made.assistant.id, widget_id: made.widget.id, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title, created_at: at, updated_at: at, handoff_at: at, handoff_notified_at: at, handoff_reason: "Chiede di parlare con una persona" })}`);
  await says(cid, `Buongiorno, scrivo per: ${title}.`, minutes);
  return cid;
}

test.beforeAll(async ({ request }) => {
  const admin = api(request);
  made.assistant = await admin("POST", "/assistants", { name: `Colleghi ${Date.now()}`, mainLanguage: "it" });
  made.widget = (await admin("POST", "/widgets", { name: "Sito colleghi", assistantId: made.assistant.id, allowedOrigins: [], defaultLocale: "it" })).widget;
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
const rowOf = (page, title) => shownAt(page).locator(".ib-item", { has: page.locator(".ib-title, .ib-line2", { hasText: title }) });
async function open(page, hash) {
  await page.goto(`/admin/${hash}`);
  await expect(shownAt(page).locator(".ib-list")).toBeVisible();
}
/** Signs in as a new operator named `name`. */
async function operator(page, name) {
  const user = await signInAs(page, "agent", { lang: "it" });
  await withTestDatabase((sql) => sql`UPDATE console_users SET name = ${name} WHERE id = ${user}`);
  await page.reload();
  return user;
}

test("a request is told by its number, passes to a colleague with a note, and the list says when it is opened", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 860 });
  const other = await browser.newContext({ baseURL: `http://localhost:${process.env.E2E_PORT ?? 8788}`, viewport: { width: 1440, height: 860 } });
  try {
    const bruno = await other.newPage();
    const surname = randomBytes(3).toString("hex");
    const [annaIs, brunoIs] = [`Anna ${surname}`, `Bruno ${surname}`];
    await operator(bruno, brunoIs);
    await operator(page, annaIs);
    const cid = await add("Rinnovo della carta d'identità", 12);
    await add("Orari dello sportello", 11);

    await open(page, "#/inbox?tab=waiting");
    const row = rowOf(page, "Rinnovo della carta d'identità");
    const number = await row.locator(".ib-no").textContent();
    expect(number).toMatch(/^n\. \d+$/);
    // Found by its number alone, as a colleague says it.
    await shownAt(page).getByRole("searchbox", { name: "Cerca nelle richieste" }).fill(number);
    await expect(shownAt(page).locator(".ib-item")).toHaveCount(1);
    await expect(row).toBeVisible();

    await open(page, `#/inbox?tab=waiting&c=${cid}`);
    await expect(shownAt(page).locator(".ib-conv")).toContainText(number);
    await shownAt(page).getByRole("button", { name: "Prendi in carico" }).click();
    const move = shownAt(page).locator(".ib-head").getByRole("button", { name: "Trasferisci a…" });
    await expect(move).toBeEnabled();
    await expect(shownAt(page).getByRole("button", { name: "Restituisci all'assistente" })).toBeVisible();
    await move.click();
    const dialog = page.getByRole("dialog", { name: "Trasferisci la richiesta" });
    // No groups: colleagues only, none chosen for one, and none passed to without a choice.
    await expect(dialog.getByRole("radio", { name: "Coda generale" })).toHaveCount(0);
    expect(await dialog.getByRole("radio").evaluateAll((els) => els.filter((el) => el.checked).length)).toBe(0);
    await dialog.getByRole("button", { name: "Trasferisci" }).click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole("radio", { name: new RegExp(`^${brunoIs}`) }).check();
    await expect(dialog.getByRole("status")).toContainText(`La richiesta passa subito a ${brunoIs}. Chi ha scritto vede il suo nome.`);
    await dialog.getByLabel("Nota (facoltativa)").fill("Ha già il modulo firmato.");
    await expectAccessible(page, { include: "dialog" });
    await dialog.getByRole("button", { name: "Trasferisci" }).click();

    // The one who passed it sees whose it is now, and that it is not open yet.
    await expect(page).toHaveURL(/tab=active/);
    await expect(row.locator(".ib-line2")).toContainText("Bruno non l'ha aperta");
    // The note among the messages, where the header is short; on a wide screen in the header, said once.
    const [passed, onTop] = [shownAt(page).locator(".ib-thread .ib-passed"), shownAt(page).locator(".ib-team-note:visible")];
    await expect(passed).toContainText(`${annaIs} l'ha passata a ${brunoIs}`);
    await expect(passed).toContainText("Ha già il modulo firmato.");
    await expect(passed).toBeInViewport({ ratio: 1 });
    await expect(onTop).toHaveCount(0);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await expect(onTop).toContainText("Ha già il modulo firmato.");
    await expect(passed).toBeHidden();
    await page.setViewportSize({ width: 1440, height: 860 });

    // Their own list says who passed it; opened, neither list says so any more.
    await open(bruno, "#/inbox?tab=mine");
    await expect(rowOf(bruno, "Rinnovo della carta d'identità").locator(".ib-line2")).toContainText(`Passata da ${annaIs}`);
    await expectAccessible(bruno, { include: ".ib-page" });
    const read = bruno.waitForResponse((r) => r.url().endsWith("/v1/admin/me/reads") && r.ok());
    await rowOf(bruno, "Rinnovo della carta d'identità").locator(".ib-open").click();
    await expect(shownAt(bruno).locator(".ib-thread .ib-passed")).toContainText("Ha già il modulo firmato.");
    await expect(shownAt(bruno).locator(".ib-thread .ib-passed")).toBeInViewport({ ratio: 1 });
    await bruno.bringToFront();
    await read;
    await readAgain(page);
    await expect(row).not.toContainText("non l'ha aperta");
    await expect(row.locator(".ib-by")).toHaveText("Bruno");
    await readAgain(bruno);
    await expect(rowOf(bruno, "Rinnovo della carta d'identità")).not.toContainText(/Da leggere|Passata da/);
  } finally {
    await other.close();
  }
});

test("a request a colleague moved meanwhile stays where they put it", async ({ page, browser, request }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 860 });
  const admin = api(request);
  const group = await admin("POST", "/teams", { name: `Anagrafe ${randomBytes(3).toString("hex")}`, description: "", hours: null, contacts: null, memberIds: [] });
  const other = await browser.newContext({ baseURL: `http://localhost:${process.env.E2E_PORT ?? 8788}` });
  try {
    const surname = randomBytes(3).toString("hex");
    await operator(await other.newPage(), `Elena ${surname}`);
    await operator(page, `Fabio ${surname}`);
    const cid = await add("Certificato di residenza", 5);
    await open(page, `#/inbox?tab=waiting&c=${cid}`);
    await shownAt(page).locator(".ib-head").getByRole("button", { name: "Trasferisci a…" }).click();
    const dialog = page.getByRole("dialog", { name: "Trasferisci la richiesta" });
    await dialog.getByRole("radio", { name: new RegExp(`^Elena ${surname}`) }).check();
    // While the choice is open, a colleague moves it to its group.
    await admin("POST", `/conversations/${cid}/transfer`, { teamId: group.id });
    // The server refuses (409); the browser logs that answer.
    allowConsoleError(page, /status of 409 .*\/transfer/);
    const refused = page.waitForResponse((r) => r.url().endsWith(`/conversations/${cid}/transfer`));
    await dialog.getByRole("button", { name: "Trasferisci" }).click();
    expect((await refused).status()).toBe(409);
    await expect(dialog.getByRole("alert")).toBeVisible();
    expect(await admin("GET", `/conversations/${cid}`)).toMatchObject({ mode: "assistant", assignee: null, team: { id: group.id } });
  } finally {
    await other.close();
    await admin("DELETE", `/teams/${group.id}`);
  }
});

test("a note stays among colleagues: written beside the reply box, marked for whom it names, deleted by its author", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 860 });
  const other = await browser.newContext({ baseURL: `http://localhost:${process.env.E2E_PORT ?? 8788}`, viewport: { width: 1440, height: 860 } });
  try {
    const carla = await other.newPage();
    const surname = randomBytes(3).toString("hex");
    await operator(carla, `Carla ${surname}`);
    await operator(page, `Dario ${surname}`);
    const cid = await add("Bollo auto pagato due volte", 6);
    await open(page, `#/inbox?tab=waiting&c=${cid}`);
    const thread = shownAt(page).locator(".ib-thread");
    // What is being written to the person stays in its box.
    await shownAt(page).locator(".ib-input").fill("Buongiorno, controllo subito.");
    await shownAt(page).getByRole("button", { name: "Nota interna" }).click();
    const dialog = page.getByRole("dialog", { name: "Nota interna" });
    await dialog.getByLabel("Nota", { exact: true }).fill("Il doppio pagamento è del 3 marzo.");
    await dialog.getByRole("checkbox", { name: new RegExp(`^Carla ${surname}`) }).check();
    await expectAccessible(page, { include: "dialog" });
    await dialog.getByRole("button", { name: "Aggiungi nota" }).click();
    await expect(dialog).toHaveCount(0);
    const note = thread.locator(".ib-internal");
    await expect(note).toContainText("Nota interna");
    await expect(note).toContainText("Il doppio pagamento è del 3 marzo.");
    await expect(note).toContainText(`Per Carla ${surname}`);
    await expect(shownAt(page).locator(".ib-input")).toHaveValue("Buongiorno, controllo subito.");
    await expect(shownAt(page).getByRole("button", { name: "Prendi in carico" })).toBeVisible();
    await expectAccessible(page, { include: ".ib-page" });
    // Nothing of it among the messages, which are what the person's page reads.
    await withTestDatabase(async (sql) => {
      expect(await sql`SELECT 1 FROM messages WHERE conversation_id = ${cid} AND content LIKE '%doppio pagamento%'`).toHaveLength(0);
      expect(await sql`SELECT 1 FROM conversation_events WHERE conversation_id = ${cid}`).toHaveLength(0);
    });

    await open(carla, "#/inbox?tab=waiting");
    const row = rowOf(carla, "Bollo auto pagato due volte");
    await expect(row).toContainText("Nota per te");
    const read = carla.waitForResponse((r) => r.url().endsWith("/v1/admin/me/reads") && r.ok());
    await row.locator(".ib-open").click();
    await expect(shownAt(carla).locator(".ib-internal")).toContainText("Il doppio pagamento è del 3 marzo.");
    // Not hers to delete.
    await expect(shownAt(carla).locator(".ib-internal").getByRole("button")).toHaveCount(0);
    await carla.bringToFront();
    await read;
    await readAgain(carla);
    await expect(row).not.toContainText("Nota per te");

    // In Conversations too, where whoever answers a data access request reads it, with the request's number: by its time,
    // before what the person wrote after it.
    await says(cid, "Avete controllato?", 0);
    await carla.goto("/admin/#/conversations?q=Bollo%20auto");
    await shownAt(carla).getByRole("button", { name: "Bollo auto pagato due volte" }).click();
    const read2 = carla.getByRole("dialog", { name: "Bollo auto pagato due volte" });
    await expect(read2.locator(".ib-internal")).toContainText("Il doppio pagamento è del 3 marzo.");
    await expect(read2).toContainText("Avete controllato?");
    const said = await read2.textContent();
    expect(said.indexOf("Il doppio pagamento è del 3 marzo.")).toBeLessThan(said.indexOf("Avete controllato?"));
    await expect(read2.locator(".cv-request")).toContainText(/^n\. \d+ · /);
    await expectAccessible(carla, { include: "dialog" });

    await page.bringToFront();
    await note.getByRole("button", { name: `Elimina la nota di Dario ${surname}` }).click();
    await expect(page.getByRole("dialog").getByRole("heading")).toHaveText("Eliminare la nota «Il doppio pagamento è del 3 marzo.»?");
    await page.getByRole("dialog").getByRole("button", { name: "Elimina" }).click();
    await expect(note).toHaveCount(0);
    await expect(thread).toContainText("Buongiorno, scrivo per: Bollo auto pagato due volte.");
    // Given up, so that leaving the page asks nothing.
    await shownAt(page).locator(".ib-input").fill("");
  } finally {
    await other.close();
  }
});

test("a request in charge says how long the person has waited for an answer, and what one has not read, in two different words", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 860 });
  const user = await operator(page, `Elena ${randomBytes(3).toString("hex")}`);
  const [cid, answered] = [await add("Iscrizione all'asilo nido", 40), await add("Cambio del medico", 41)];
  const at = (minutes) => new Date(Date.now() - minutes * 60_000);
  await withTestDatabase(async (sql) => {
    await sql`UPDATE conversations SET mode = 'human', assignee_id = ${user}, assignee_name = 'Elena', assigned_at = ${at(30)} WHERE id IN ${sql([cid, answered])}`;
    for (const c of [cid, answered]) await sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: made.tenantId, conversation_id: c, role: "assistant", author_name: "Elena", content: "Un momento, guardo.", status: "complete", created_at: at(28) })}`;
    await sql`INSERT INTO operator_reads (user_id, conversation_id, tenant_id, read_at) SELECT ${user}, id, tenant_id, now() - interval '20 minutes' FROM conversations WHERE id IN ${sql([cid, answered])} ON CONFLICT DO NOTHING`;
  });
  await says(cid, "Ci sono novità?", 9);
  await open(page, "#/inbox?tab=mine");
  const row = rowOf(page, "Iscrizione all'asilo nido");
  await expect(row).toContainText("Da leggere");
  await expect(row).toContainText("Attende da 9 min");
  await expect(row.locator(".ib-time")).toHaveAttribute("title", /^Attende una risposta da \d.*, dal \d/);
  await expect(rowOf(page, "Cambio del medico")).not.toContainText("Attende da");
  await expect(rowOf(page, "Cambio del medico")).not.toContainText("Da leggere");
  // The marks make no row taller.
  const tall = (r) => r.evaluate((el) => Math.round(el.getBoundingClientRect().height));
  expect(await tall(row)).toBe(await tall(rowOf(page, "Cambio del medico")));
  await expectAccessible(page, { include: ".ib-page" });
  // Read, not answered: only the wait stays.
  const read = page.waitForResponse((r) => r.url().endsWith("/v1/admin/me/reads") && r.ok());
  await row.locator(".ib-open").click();
  await read;
  await readAgain(page);
  await expect(row).not.toContainText("Da leggere");
  await expect(row).toContainText("Attende da");

  // Going away: told that both stay one's own, with the way to them; nothing moves by itself.
  await open(page, "#/inbox?tab=waiting");
  const available = shownAt(page).getByRole("switch", { name: "Disponibile" });
  await expect(available).toBeChecked();
  await available.click();
  const said = page.locator(".toast");
  await expect(said).toContainText("Sei assente con 2 richieste in carico");
  await expect(available).toBeFocused();
  await said.getByRole("button", { name: "Vedi le mie richieste" }).click();
  await expect(page).toHaveURL(/tab=mine/);
  await expect(shownAt(page).locator(".ib-item")).toHaveCount(2);
  await shownAt(page).getByRole("switch", { name: "Disponibile" }).click();
  await expect(shownAt(page).getByRole("switch", { name: "Disponibile" })).toBeChecked();
});
