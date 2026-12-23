// Several requests chosen on a phone (1.0.57): a row has no tick box until «Select» asks for them; it moves no row, a tap
// anywhere on a row ticks it, «×» ends it. And two requests with the same title say who asked.
import { randomBytes } from "node:crypto";
import { expect, expectAccessible, seed, signInAs, test, withTestDatabase } from "./helpers.js";

const id = (prefix) => `${prefix}_E2EIK${randomBytes(8).toString("hex").toUpperCase()}`;
const made = { assistant: null, widget: null, tenantId: null };
const api = (request) => async (method, path, data) => {
  const res = await request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed().adminKey}` }, ...(data === undefined ? {} : { data }) });
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
};
/** A request waiting since `minutes`: its id. */
async function add(title, minutes, row = {}) {
  const at = new Date(Date.now() - minutes * 60_000);
  const cid = id("conv");
  await withTestDatabase((sql) => sql`INSERT INTO conversations ${sql({ id: cid, tenant_id: made.tenantId, assistant_id: made.assistant.id, widget_id: made.widget.id, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title, created_at: at, updated_at: at, handoff_at: at, handoff_asked_at: at, handoff_notified_at: at, handoff_reason: "Vorrei parlare con una persona dell'ufficio per i documenti che servono", ...row })}`);
  return cid;
}
const change = (cid, to) => withTestDatabase((sql) => sql`UPDATE conversations SET ${sql(to)} WHERE id = ${cid}`);

test.beforeAll(async ({ request }) => {
  const admin = api(request);
  made.assistant = await admin("POST", "/assistants", { name: `Sportello telefono ${Date.now()}`, mainLanguage: "it" });
  made.widget = (await admin("POST", "/widgets", { name: "Sito telefono", assistantId: made.assistant.id, allowedOrigins: [], defaultLocale: "it" })).widget;
  [{ tenant_id: made.tenantId }] = await withTestDatabase((sql) => sql`SELECT tenant_id FROM widgets WHERE id = ${made.widget.id}`);
});
// The page first: it goes on reading its list.
test.afterEach(async ({ page }) => {
  await page.goto("about:blank");
  await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE widget_id = ${made.widget.id}`);
});
test.afterAll(async ({ request }) => {
  await api(request)("DELETE", `/widgets/${made.widget.id}`);
  await api(request)("DELETE", `/assistants/${made.assistant.id}`);
});

const shownPage = (page) => page.locator("section.page:not(.pending):not([aria-busy])");
async function inboxAt(page, tab, by = `site=${made.widget.id}`) {
  await page.goto("about:blank");
  await page.goto(`/admin/#/inbox?tab=${tab}&${by}`);
  const shown = shownPage(page);
  await expect(shown.locator(".ib")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return shown;
}
/** Where each text and control of the list stands. */
const places = (shown) =>
  shown.locator(".ib-listpane").evaluate((pane) =>
    [...pane.querySelectorAll(".ib-item,.ib-title,.ib-time,.ib-line2,.ib-from-site,.ib-views-btn,.ib-search,.ib-bell,.ib-pick")].map((el) => {
      const r = el.getBoundingClientRect();
      return `${el.classList[0]} ${Math.round(r.x)},${Math.round(r.y + scrollY)} ${Math.round(r.height)}`;
    }),
  );

/** Some shorter: one that fills its line on the narrowest screen, one of two words. */
const REASONS = { 2: "Vorrei parlare con una persona della mensa", 3: "Chiedo aiuto" };
/** For each row: from its tick box to its last line, and the room over its first line and under its last. */
const endsOf = (rows) =>
  rows.evaluateAll((els) =>
    els.map((el) => {
      const box = (x) => x.getBoundingClientRect();
      const [row, first, last, check] = [box(el), box(el.querySelector(".ib-line1")), el.querySelector(".ib-line3") ?? el.querySelector(".ib-line2"), box(el.querySelector(".ib-check"))];
      // The last line of a text of two.
      const end = box(last).bottom - parseFloat(getComputedStyle(last).fontSize) * 0.75;
      return { box: Math.round(Math.abs(check.y + check.height / 2 - end)), over: Math.round(first.top - row.top), under: Math.round(row.bottom - box(last).bottom) };
    }),
  );

for (const width of [360, 390, 768]) {
  test(`at ${width} px «Seleziona» shows the tick boxes: nothing moves, a tap on a row ticks it, «×» puts them away`, async ({ page }) => {
    const ids = [];
    for (const [i, title] of ["Certificato di residenza", "Iscrizione alla mensa scolastica per l'anno prossimo: documenti", "Carta d'identità", "Avviso TARI"].entries()) ids.push(await add(title, 60 - i, REASONS[i] ? { handoff_reason: REASONS[i] } : {}));
    await signInAs(page, "agent", { lang: "it" });
    await page.setViewportSize({ width, height: 800 });
    const shown = await inboxAt(page, "waiting");
    const rows = shown.locator(".ib-item");
    const boxes = shown.locator(".ib-check");
    const select = shown.getByRole("button", { name: "Seleziona", exact: true });
    const bar = shown.locator(".ib-bulk");
    await expect(rows).toHaveCount(4);
    await expect(boxes.filter({ visible: true })).toHaveCount(0);
    await expect(select).toHaveAttribute("aria-pressed", "false");
    const box = await select.boundingBox();
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    const before = await places(shown);
    // «Filtri (1)» shows its ground: it ends where the cards do.
    const [filters, card] = [await shown.locator(".ib-filters-btn.on").boundingBox(), await rows.first().boundingBox()];
    expect(Math.abs(filters.x + filters.width - card.x - card.width)).toBeLessThanOrEqual(1);

    await select.tap();
    await expect(select).toHaveAttribute("aria-pressed", "true");
    await expect(boxes.filter({ visible: true })).toHaveCount(4);
    await expect(bar).toContainText("Selezionate: 0");
    await expect(bar.getByRole("button", { name: "Prendi in carico" })).toBeDisabled();
    expect(await places(shown)).toEqual(before);
    // On the line that ends the row, also where the text takes one line only; no row ends in empty room.
    const ends = await endsOf(rows);
    expect(Math.max(...ends.map((r) => r.box)), `from the box to the row's last line: ${JSON.stringify(ends)}`).toBeLessThanOrEqual(3);
    expect(Math.max(...ends.map((r) => Math.abs(r.over - r.under))), JSON.stringify(ends)).toBeLessThanOrEqual(5);
    await expectAccessible(page, { include: ".ib-listpane" });
    // On the row's title, and on the box itself.
    await rows.nth(0).tap({ position: { x: 60, y: 20 } });
    await boxes.nth(1).tap();
    await expect(bar).toContainText("Selezionate: 2");
    await expect(boxes.nth(0)).toBeChecked();
    await expect(shown.locator(".ib-item.picked")).toHaveCount(2);
    expect(new URL(page.url()).hash).not.toContain("c=");
    // Unticked again, the boxes stay.
    await rows.nth(0).tap({ position: { x: 60, y: 20 } });
    await expect(bar).toContainText("Selezionate: 1");

    await bar.getByRole("button", { name: "Annulla selezione" }).tap();
    await expect(bar).toBeHidden();
    await expect(boxes.filter({ visible: true })).toHaveCount(0);
    await expect(shown.locator(".ib-item.picked")).toHaveCount(0);
    await expect(select).toBeFocused();
    expect(await places(shown)).toEqual(before);

    // A tap opens a request again; done together, those ticked leave the list and the boxes with them.
    await select.tap();
    await rows.nth(0).tap({ position: { x: 60, y: 20 } });
    await rows.nth(2).tap({ position: { x: 60, y: 20 } });
    await bar.getByRole("button", { name: "Prendi in carico" }).tap();
    await expect(shown.locator(".ib-item")).toHaveCount(2);
    await expect(boxes.filter({ visible: true })).toHaveCount(0);
    await expect(bar).toBeHidden();
    await rows.nth(0).tap({ position: { x: 60, y: 20 } });
    await expect.poll(() => new URL(page.url()).hash).toContain(`c=${ids[1]}`);
  });
}

test("with the channel under each row too the box is on the row's last line, and no row ends in empty room", async ({ page }) => {
  await add("Iscrizione alla mensa scolastica per l'anno prossimo: documenti", 60);
  await add("Avviso TARI", 50, { handoff_reason: "Chiedo aiuto" });
  await add("Certificato di residenza", 40);
  await signInAs(page, "agent", { lang: "it" });
  await page.setViewportSize({ width: 360, height: 800 });
  // By the assistant, not by the site: the channel is said in every row.
  const shown = await inboxAt(page, "waiting", `assistant=${made.assistant.id}`);
  await expect(shown.locator(".ib-line3")).toHaveCount(3);
  await shown.getByRole("button", { name: "Seleziona", exact: true }).tap();
  const ends = await endsOf(shown.locator(".ib-item"));
  expect(Math.max(...ends.map((r) => r.box)), JSON.stringify(ends)).toBeLessThanOrEqual(3);
  expect(Math.max(...ends.map((r) => Math.abs(r.over - r.under))), JSON.stringify(ends)).toBeLessThanOrEqual(5);
});

test("«Seleziona» is there only where several requests can be handled together, and goes with the last of them", async ({ page }) => {
  const [open, closed] = [await add("Certificato di residenza", 60), await add("Avviso TARI", 50, { handoff_resolved_at: new Date(), handoff_wait_ended_at: new Date() })];
  await signInAs(page, "agent", { lang: "it" });
  await page.setViewportSize({ width: 360, height: 640 });
  const select = page.getByRole("button", { name: "Seleziona", exact: true });
  let shown = await inboxAt(page, "resolved");
  await expect(shown.locator(`.ib-item[data-id="${closed}"]`)).toBeVisible();
  await expect(select).toHaveCount(0);
  shown = await inboxAt(page, "waiting");
  await select.tap();
  await expect(shown.locator(".ib-bulk")).toBeVisible();
  await change(open, { handoff_resolved_at: new Date(), handoff_wait_ended_at: new Date() });
  await expect(shown.locator(".ib-empty")).toBeVisible({ timeout: 30_000 });
  await expect(shown.locator(".ib-bulk")).toBeHidden();
  await expect(select).toBeHidden();
});

test("two requests with the same title say who asked, one of a kind says why", async ({ page }) => {
  await add("Richiesta di appuntamento", 60, { subject_id: "maria.example", subject_kind: "user" });
  await add("Richiesta di appuntamento", 50, { subject_id: "luca.example", subject_kind: "user" });
  await add("Avviso TARI", 40, { subject_id: "anna.example", subject_kind: "user" });
  await signInAs(page, "agent", { lang: "it" });
  await page.setViewportSize({ width: 360, height: 640 });
  const shown = await inboxAt(page, "waiting");
  const second = shown.locator(".ib-item .ib-line2");
  await expect(second.nth(0)).toHaveText(/^maria\.example · Vorrei parlare/);
  await expect(second.nth(1)).toHaveText(/^luca\.example · Vorrei parlare/);
  await expect(second.nth(2)).toHaveText(/^Vorrei parlare/);
});
