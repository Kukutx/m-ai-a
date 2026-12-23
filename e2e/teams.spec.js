import { expect, expectAccessible, openPage, seed, signIn, signInAs, test, withTestDatabase } from "./helpers.js";
import { audit } from "./form-audit.js";
import { handoffWidget, openChat } from "./handoff-widget.js";

// Groups of people who answer requests (1.0.55), in Italian: the «Uffici» page in the console, a visitor choosing an
// office on the person card, and the Inbox moving the request to another office with a note the next office reads.
// The groups and the word are the organization's: removed after each test, also one that failed, so the other specs
// see none.

const PICK = "A chi scrivere?";
const NOTE = "Chiede il certificato di residenza, la TARI è già pagata.";
const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });

/** The admin API with the seeded key. */
const api = (request) => async (method, path, data) => {
  const res = await request.fetch(`/v1/admin${path}`, { method, headers: headers(), ...(data === undefined ? {} : { data }) });
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
};

/** Deletes every group and puts the word back. */
async function clean(request) {
  const call = api(request);
  for (const t of (await call("GET", "/teams")).teams) await call("DELETE", `/teams/${t.id}`);
  await call("PUT", "/team-settings", { label: "groups", choice: "visitor" });
  await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE id LIKE 'conv_ages_%'`);
}

test.afterEach(({ request }) => clean(request));

test("the groups page: the topics wrap in their column, who chooses is saved, the period changes the numbers in place", async ({ page, request }) => {
  const call = api(request);
  const topics = ["Carta d'identità", "Residenza", "Cambio di indirizzo", "Certificati", "Stato civile", "Elettorale", "AIRE", "Matrimoni", "Nascite", "Cimiteri"];
  const { id } = await call("POST", "/teams", { name: "Anagrafe", description: "Certificati e residenza", topics });
  // Three requests first sent to it, of three ages: each period counts another number of them.
  await withTestDatabase(async (sql) => {
    const [w] = await sql`SELECT id, tenant_id, assistant_id FROM widgets WHERE id = ${seed().widgetId}`;
    for (const [i, days] of [2, 20, 60].entries()) {
      const at = new Date(Date.now() - days * 86_400_000);
      const cid = `conv_ages_${Date.now().toString(36)}_${i}`;
      await sql`INSERT INTO conversations ${sql({ id: cid, tenant_id: w.tenant_id, assistant_id: w.assistant_id, widget_id: w.id, subject_id: `anon:ages-${i}`, subject_kind: "anonymous", title: `Ages ${i}`, created_at: at, updated_at: at })}`;
      await sql`INSERT INTO team_events ${sql({ id: `tev_${cid}`, tenant_id: w.tenant_id, conversation_id: cid, kind: "chosen", team_id: id, team_name: "Anagrafe", created_at: at })}`;
    }
  });
  await page.setViewportSize({ width: 1526, height: 790 });
  await signIn(page, { lang: "it" });
  await openPage(page, "teams");
  const main = page.locator("section.page:not(.pending)");
  const row = main.locator("tbody tr", { hasText: "Anagrafe" });
  // On a small laptop too the table stays in its card: nothing to scroll sideways.
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(row).toBeVisible();
  expect(await main.locator("table").evaluate((el) => el.parentElement.scrollWidth - el.parentElement.clientWidth)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1526, height: 790 });
  // Eight topics and the rest behind a button; they never push the other columns into two lines.
  await expect(row.locator(".tm-topics>li:visible")).toHaveCount(9);
  await row.getByRole("button", { name: "Altri 2" }).click();
  await expect(row.getByText("Cimiteri")).toBeVisible();
  const box = await row.locator(".tm-topics").boundingBox();
  expect(box.width).toBeGreaterThanOrEqual(319);
  expect((await row.locator("td.row").boundingBox()).width).toBeLessThan(200);
  expect(await row.locator("td.row .btn").evaluateAll((all) => new Set(all.map((el) => Math.round(el.getBoundingClientRect().top + el.offsetHeight / 2))).size)).toBe(1);
  await main.getByRole("radio", { name: "Automatico, per argomento" }).check();
  await expect.poll(async () => (await call("GET", "/teams")).choice).toBe("auto");
  const days = main.getByRole("group", { name: "Periodo" });
  await expect(days.getByRole("button", { pressed: true })).toHaveText("30 giorni");
  await expect(row).toContainText("Rimaste qui: 2 su 2");
  // In place: the row is the same one, not the page drawn again.
  await row.evaluate((el) => (el.dataset.same = ""));
  for (const [period, counted] of [["7 giorni", "1 su 1"], ["90 giorni", "3 su 3"]]) {
    await days.getByRole("button", { name: period }).click();
    await expect(days.getByRole("button", { pressed: true })).toHaveText(period);
    await expect(row).toContainText(`Rimaste qui: ${counted}`);
  }
  await expect(row).toHaveAttribute("data-same", "");
});

test("the word for groups, once chosen, is on the page's title, the tab's and the menu at once, each time", async ({ page, request }) => {
  await api(request)("POST", "/teams", { name: "Anagrafe", topics: [] });
  await signIn(page, { lang: "it" });
  await openPage(page, "teams");
  const main = page.locator("section.page:not(.pending)");
  for (const [word, title, add] of [["offices", "Uffici", "Nuovo ufficio"], ["groups", "Gruppi", "Nuovo gruppo"], ["offices", "Uffici", "Nuovo ufficio"]]) {
    await main.getByRole("combobox", { name: "Nome nella console" }).selectOption(word);
    await expect(main.getByRole("button", { name: add })).toBeVisible();
    await expect(main.locator("#page-title")).toHaveText(title);
    await expect(page).toHaveTitle(new RegExp(`^${title} `));
    await expect(page.locator('.nav [data-view="teams"]')).toContainText(title);
  }
});

test("a person known by a long address stays inside a group's window, on a laptop and on a phone with larger text", async ({ page, request }) => {
  const call = api(request);
  const email = `office.for.relations.with.the.public.and.certificates.${Date.now()}@a-long-name-of-an-organization.example.com`;
  await call("POST", "/users", { email, name: null, role: "agent" });
  await call("POST", "/teams", { name: "Anagrafe", topics: [] });
  await signIn(page, { lang: "it" });
  await openPage(page, "teams");
  await page.locator("section.page:not(.pending) tbody tr").getByRole("button", { name: "Modifica: Anagrafe" }).click();
  const dialog = page.locator("dialog[open]");
  const person = dialog.locator(".tm-people label", { hasText: email });
  for (const [width, text] of [[1526, "100%"], [390, "125%"]]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate((size) => (document.documentElement.style.fontSize = size), text);
    await expect(person).toBeVisible();
    const past = await dialog.evaluate((el, address) => {
      const name = [...el.querySelectorAll(".tm-people span")].filter((x) => x.textContent.startsWith(address)).at(-1);
      const range = document.createRange();
      range.selectNodeContents(name);
      const body = el.querySelector(".dlg-body");
      return { name: Math.round(range.getBoundingClientRect().right - el.querySelector(".tm-people").getBoundingClientRect().right), window: body.scrollWidth - body.clientWidth };
    }, email);
    expect(past.name, `${width} px`).toBeLessThanOrEqual(1);
    expect(past.window, `${width} px`).toBeLessThanOrEqual(1);
  }
});

test("the offices page: none at first, one added with its members and own hours, changed, deleted", async ({ page, request }) => {
  const call = api(request);
  await call("PUT", "/team-settings", { label: "offices" });
  // Someone who may reply to visitors, by a name of their own (other specs add people too).
  const name = `Tina ${Date.now()}`;
  const { id: agentId } = await call("POST", "/users", { email: `tina-${Date.now()}@example.com`, name, role: "agent" });
  await signIn(page, { lang: "it" });
  await openPage(page, "teams");
  await expect(page.locator("section.page:not(.pending) #page-title")).toHaveText("Uffici");
  await expect(page.getByText("Senza uffici, tutte le richieste arrivano a chiunque possa rispondere.")).toBeVisible();

  await page.getByRole("button", { name: "Nuovo ufficio" }).click();
  // The word is not asked on the empty page: the kind of organization decides it until there is an office.
  await expect(page.getByRole("combobox", { name: "Nome nella console" })).toHaveCount(0);
  const dialog = page.getByRole("dialog", { name: "Nuovo ufficio" });
  await dialog.getByRole("textbox", { name: "Nome" }).fill("Tributi");
  await dialog.getByRole("textbox", { name: "Di cosa si occupa" }).fill("TARI, IMU e tasse locali");
  await dialog.getByRole("checkbox", { name }).check();
  await dialog.getByRole("radio", { name: "Orari propri" }).check();
  await expect(dialog.getByRole("combobox", { name: "Fuso orario" })).toBeVisible();
  await dialog.getByRole("textbox", { name: "E-mail (facoltativa)" }).fill("tributi@example.org");
  await expectAccessible(page, { include: "dialog[open]" });
  // The form pattern (docs/console-form-pattern.md): optional fields say so, examples say «es.».
  expect.soft(await audit(dialog)).toEqual([]);
  await dialog.getByRole("button", { name: "Aggiungi", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const item = page.locator("section.page:not(.pending) tbody tr", { hasText: "Tributi" });
  await expect(item).toContainText("TARI, IMU e tasse locali");
  await expect(item).toContainText(name);
  await expect(item).toContainText("Orari propri");
  const [saved] = (await call("GET", "/teams")).teams;
  expect([saved.memberIds, saved.hours.weekly.mon, saved.hours.weekly.sat, saved.contacts.email]).toEqual([[agentId], [{ from: "09:00", to: "17:00" }], [], "tributi@example.org"]);
  // The menu names them as the organization does, and Operator hours become the general hours.
  await expect(page.locator('.nav [data-view="teams"]')).toHaveText("Uffici");
  await expect(page.locator('.nav [data-view="hours"]')).toHaveText("Orari generali");

  await item.getByRole("button", { name: "Modifica: Tributi" }).click();
  const edit = page.getByRole("dialog", { name: "Modifica ufficio" });
  await edit.getByRole("radio", { name: "Come gli orari generali" }).check();
  await edit.getByRole("button", { name: "Salva" }).click();
  await expect(edit).toHaveCount(0);
  await expect(item).toContainText("Orari generali");
  expect((await call("GET", "/teams")).teams[0].hours).toBeNull();

  // The order the visitor reads them in, and Delete: behind «⋯», by the keyboard too; the ends of the list offer one way.
  await call("POST", "/teams", { name: "Anagrafe", description: "Certificati e residenza" });
  await page.reload();
  const names = page.locator("section.page:not(.pending) tbody tr td:first-child b");
  await expect(names).toHaveText(["Tributi", "Anagrafe"]);
  const more = item.getByRole("button", { name: "Altre azioni per Tributi" });
  await more.press("Enter");
  await expect(page.getByRole("menuitem")).toHaveText(["Sposta giù", "Elimina"]);
  await page.getByRole("menuitem", { name: "Sposta giù" }).press("Enter");
  await expect(names).toHaveText(["Anagrafe", "Tributi"]);
  expect((await call("GET", "/teams")).teams.map((t) => t.name)).toEqual(["Anagrafe", "Tributi"]);
  await more.click();
  await expect(page.getByRole("menuitem")).toHaveText(["Sposta su", "Elimina"]);
  await page.keyboard.press("Escape");
  await call("DELETE", `/teams/${(await call("GET", "/teams")).teams[0].id}`);
  await page.reload();

  await more.click();
  await page.getByRole("menuitem", { name: "Elimina" }).click();
  const remove = page.getByRole("dialog", { name: "Eliminare l'ufficio «Tributi»?" });
  await expect(remove).toContainText("Un assistente che propone solo questo ufficio non ne proporrà più nessuno.");
  await remove.getByRole("button", { name: "Elimina" }).click();
  await expect(page.getByText("Senza uffici, tutte le richieste arrivano a chiunque possa rispondere.")).toBeVisible();
  await expect(page.locator('.nav [data-view="hours"]')).toHaveText("Orari degli operatori");
});

test("a request left to a closed office, kept, the tab closed: a new tab names that office and when it is back, not another's hours (1.0.56)", async ({ page, context, request }) => {
  const call = api(request);
  const w = await handoffWidget(request);
  const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const hours = (n, from, to) => ({ timeZone: "UTC", weekly: {}, exceptions: [{ date: day(n), ranges: [{ from, to }] }] });
  const weekday = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][new Date(Date.now() + 86_400_000).getUTCDay()];
  try {
    const { features } = await call("GET", `/widgets/${w.widget.id}`);
    await call("PATCH", `/widgets/${w.widget.id}`, { features: { ...features, storage: "session", history: true, keep: true, keepDays: 7, keepAsk: true } });
    // The general queue is back tomorrow at 13:00 (in its week: its special days hold for the offices too), the office in
    // three days at 9:00.
    await call("PUT", "/operator-hours", { hours: { timeZone: "UTC", weekly: { [weekday]: [{ from: "13:00", to: "14:00" }] }, exceptions: [], outsideHours: "message" } });
    await call("POST", "/teams", { name: "Ufficio Anagrafe", description: "Certificati e residenza", hours: hours(3, "09:00", "10:00"), memberIds: [] });
    await page.goto(`/demo?widget=${w.widget.id}&locale=it`);
    await page.getByRole("button", { name: "Assistente virtuale" }).click();
    const panel = page.locator(".ga-panel");
    // Its name says when the team is back too.
    await panel.locator('button[aria-label^="Parla con un operatore"]').click();
    await panel.getByRole("button", { name: /^Ufficio Anagrafe/ }).click();
    const strip = (p) => p.locator(".ga-wait");
    await expect(strip(panel)).toContainText("Richiesta lasciata a: Ufficio Anagrafe");
    // Nothing was answered: the reply still comes into this conversation, so the close asks.
    await panel.getByRole("button", { name: "Chiudi la chat" }).click();
    await panel.getByRole("button", { name: "Sì, conserva" }).click();
    await expect(panel).not.toHaveClass(/ga-open/);

    const next = await context.newPage();
    await page.close();
    await next.goto(`/demo?widget=${w.widget.id}&locale=it`);
    await next.getByRole("button", { name: "Assistente virtuale" }).click();
    const again = next.locator(".ga-panel");
    await expect(strip(again)).toContainText("Richiesta lasciata a: Ufficio Anagrafe");
    await expect(strip(again)).toContainText("9:00");
    await expect(strip(again)).not.toContainText("13:00");
  } finally {
    await call("PUT", "/operator-hours", { hours: null });
    await w.remove();
  }
});

for (const [what, locale, person, choice, own, other] of [
  ["not to an office reads when the team is back, not when the first office is", "it", "Parla con un operatore", /^Non so/, /^Il team torna .+ alle 15:00\.$/, "10:00"],
  ["by an English visitor of a site with Italian texts only reads it in English", "en", "Talk to a person", /^Ufficio Anagrafe/, /^The team is back .+ at 10:00\.$/, "15:00"],
])
  test(`a request ${what} (1.0.56)`, async ({ page, request }) => {
    const call = api(request);
    const w = await handoffWidget(request);
    const day = new Date(Date.now() + 2 * 86_400_000);
    const weekday = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][new Date(Date.now() + 3 * 86_400_000).getUTCDay()];
    try {
      // The office is back in two days at 10:00, the general queue in three at 15:00.
      await call("PUT", "/operator-hours", { hours: { timeZone: "UTC", weekly: { [weekday]: [{ from: "15:00", to: "16:00" }] }, exceptions: [], outsideHours: "message" } });
      const hours = { timeZone: "UTC", weekly: {}, exceptions: [{ date: day.toISOString().slice(0, 10), ranges: [{ from: "10:00", to: "11:00" }] }] };
      await call("POST", "/teams", { name: "Ufficio Anagrafe", description: "Certificati e residenza", hours, memberIds: [] });
      await page.goto(`/demo?widget=${w.widget.id}&locale=${locale}`);
      await page.locator(".ga-launcher").click();
      const panel = page.locator(".ga-panel");
      await panel.locator(`button[aria-label^="${person}"]`).click();
      // The card is in the site's language.
      await panel.getByRole("button", { name: choice }).click();
      const more = panel.locator(".ga-wait-more");
      await expect(more).toHaveText(own);
      expect(await more.evaluate((e) => e.closest("[lang]").lang)).toBe(locale);
      // The same time as the message says; the other destination's nowhere under the card.
      const time = own.source.includes("15:00") ? "15:00" : "10:00";
      await expect(panel.locator(".ga-handoff").last()).toContainText(time);
      await expect(panel.locator(".ga-handoff").last()).not.toContainText(other);
      await expect(panel.locator(".ga-wait")).not.toContainText(other);
      await page.reload();
      await page.locator(".ga-launcher").click();
      await expect(more).toHaveText(own);
    } finally {
      await call("PUT", "/operator-hours", { hours: null });
      await w.remove();
    }
  });

test("a visitor picks an office, the operator moves it with a note, the other office's person reads the note", async ({ page, request, browser }) => {
  test.setTimeout(120_000);
  const call = api(request);
  const w = await handoffWidget(request);
  // Other people in browsers of their own, on the same server.
  const baseURL = `http://localhost:${process.env.E2E_PORT ?? 8788}`;
  const other = await browser.newContext({ baseURL });
  const visitorContext = await browser.newContext({ baseURL });
  try {
    await call("PUT", "/team-settings", { label: "offices" });
    // Two operators, each in an office of their own, both with the console open.
    const tina = await signInAs(page, "agent", { lang: "it" });
    const aldoPage = await other.newPage();
    const aldo = await signInAs(aldoPage, "agent", { lang: "it" });
    const tributi = await call("POST", "/teams", { name: "Tributi", description: "TARI, IMU e tasse locali", memberIds: [tina] });
    const anagrafe = await call("POST", "/teams", { name: "Anagrafe", description: "Certificati e residenza", memberIds: [aldo] });

    // The visitor: the card lists the offices, the request goes to the one chosen.
    const visitor = await visitorContext.newPage();
    const { panel, person } = await openChat(visitor, w.widget.id);
    await person.click();
    const card = panel.getByRole("group", { name: "Parlare con un operatore?" });
    await expect(card.getByText(PICK)).toBeVisible();
    await expect(card.getByRole("button", { name: /^Tributi/ })).toBeVisible();
    await expect(card.getByRole("button", { name: /^Anagrafe/ })).toBeVisible();
    await expectAccessible(visitor);
    await card.getByRole("button", { name: /^Tributi/ }).click();
    await expect(panel.locator(".ga-handoff")).toContainText("Ho inoltrato la tua richiesta all'ufficio.");
    const id = await w.conversation(visitor);
    expect((await call("GET", `/conversations/${id}`)).team).toEqual({ id: tributi.id, name: "Tributi" });

    // Tina's Inbox opens on her offices: she sees it with its office, and moves it to the registry office with a note.
    await page.reload();
    await openPage(page, "inbox");
    await expect(page.locator('.ib-teams [data-team="mine"]')).toHaveAttribute("aria-current", "true");
    const row = page.locator(".ib-item", { has: page.locator(".ib-team", { hasText: "Tributi" }) });
    await expect(row).toHaveCount(1);
    await row.locator(".ib-open").click();
    await page.getByRole("button", { name: "Trasferisci a…" }).click();
    const dialog = page.getByRole("dialog", { name: "Trasferisci la richiesta" });
    await dialog.getByRole("radio", { name: "Anagrafe" }).check();
    await dialog.getByRole("textbox", { name: "Nota (facoltativa)" }).fill(NOTE);
    await expectAccessible(page, { include: "dialog[open]" });
    await dialog.getByRole("button", { name: "Trasferisci" }).click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(async () => (await call("GET", `/conversations/${id}`)).team?.name).toBe("Anagrafe");
    // The visitor reads where it went, and still waits, now for the other office, with no limit.
    await expect(panel.getByRole("log").getByText("La richiesta è stata passata a: Anagrafe. La risposta arriverà qui appena possibile.")).toBeVisible();
    await expect(panel.locator(".ga-wait-text")).toHaveText("Richiesta lasciata a: Anagrafe");

    // Aldo opens it from his offices: the note and the history, with who moved it. His Inbox was open before the
    // offices were made: his next step in it (here «In attesa») finds them and shows his, without a reload.
    await expect(aldoPage.locator(".ib-rail")).toBeVisible();
    await expect(aldoPage.locator(".ib-teams")).toHaveCount(0);
    await aldoPage.locator('.ib-rail [data-view="waiting"]').click();
    await expect(aldoPage.locator('.ib-teams [data-team="mine"]')).toHaveAttribute("aria-current", "true");
    const his = aldoPage.locator(".ib-item", { has: aldoPage.locator(".ib-team", { hasText: "Anagrafe" }) });
    await his.locator(".ib-open").click();
    const pane = aldoPage.locator(".ib-pane");
    await expect(pane.locator(".ib-team-note").first()).toContainText(NOTE);
    await expect(pane.locator(".ib-team-note").first()).toContainText("Nota di Agent Example:");
    const events = await call("GET", `/conversations/${id}/teams`);
    expect(events.map((e) => [e.kind, e.team?.name ?? null, e.from?.name ?? null, e.note])).toEqual([
      ["chosen", "Tributi", null, null],
      ["transferred", "Anagrafe", "Tributi", NOTE],
    ]);
    expect(anagrafe.id).toBe(events[1].team.id);
  } finally {
    await other.close();
    await visitorContext.close();
    // Off the Inbox first: its next refresh would ask for the request that goes with the widget.
    await page.goto("/healthz").catch(() => {});
    await w.remove();
  }
});
