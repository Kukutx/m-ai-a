// After «Resolve» (1.0.60): by each person's choice, off at first, the request waiting longest opens by itself, never taken
// over; and the keys of one letter, off at first, with the window that lists them.
import { randomBytes } from "node:crypto";
import { expect, expectAccessible, seed, signInAs, test, withTestDatabase } from "./helpers.js";

const id = (prefix) => `${prefix}_E2ENXT${randomBytes(8).toString("hex").toUpperCase()}`;
const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const made = { assistant: null, widget: null };
const NEXT = "Dopo aver risolto, apri la prossima in attesa";
const LETTERS = "Usa i tasti di una lettera nelle richieste";

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  const admin = async (path, data) => {
    const res = await request.post(`/v1/admin${path}`, { headers: headers(), data });
    expect(res.ok(), `${path}: ${await res.text()}`).toBe(true);
    return res.json();
  };
  made.assistant = await admin("/assistants", { name: `Sportello prossima ${Date.now()}`, mainLanguage: "it" });
  made.widget = (await admin("/widgets", { name: "Prossima richiesta", assistantId: made.assistant.id, allowedOrigins: [], defaultLocale: "it" })).widget;
});
test.beforeEach(() => withTestDatabase((sql) => sql`DELETE FROM conversations WHERE widget_id = ${made.widget.id}`));
test.afterAll(async ({ request }) => {
  await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE widget_id = ${made.widget.id}`);
  await request.delete(`/v1/admin/widgets/${made.widget.id}`, { headers: headers() });
  await request.delete(`/v1/admin/assistants/${made.assistant.id}`, { headers: headers() });
});

/** Requests waiting on this spec's site, the first the longest; their ids. */
async function waiting(...titles) {
  const ids = [];
  await withTestDatabase(async (sql) => {
    const [w] = await sql`SELECT tenant_id FROM widgets WHERE id = ${made.widget.id}`;
    for (const [i, title] of titles.entries()) {
      const cid = id("conv");
      const at = new Date(Date.now() - (titles.length - i) * 10 * 60_000);
      await sql`INSERT INTO conversations ${sql({ id: cid, tenant_id: w.tenant_id, assistant_id: made.assistant.id, widget_id: made.widget.id, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title, created_at: at, updated_at: at, handoff_at: at, handoff_notified_at: at })}`;
      await sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: w.tenant_id, conversation_id: cid, role: "user", content: title, status: "complete", created_at: at })}`;
      ids.push(cid);
    }
  });
  return ids;
}
const stateOf = (cid) => withTestDatabase(async (sql) => (await sql`SELECT mode, assignee_id, handoff_resolved_at IS NOT NULL AS resolved FROM conversations WHERE id = ${cid}`)[0]);
const shownAt = (page) => page.locator("section.page:not(.pending):not([aria-busy])");
const heading = (page) => shownAt(page).locator(".ib-head h2, .ib-head h3").first();
async function open(page, cid = null) {
  await page.goto(`/admin/#/inbox?${new URLSearchParams({ tab: "waiting", site: made.widget.id, ...(cid ? { c: cid } : {}) })}`);
  await expect(shownAt(page).locator(".ib")).toBeVisible();
}
const resolve = (page) => shownAt(page).getByRole("button", { name: "Segna come risolta", exact: true });

test("off at first: resolved, one is back at the list, which offers the choice; chosen, the next ones open by themselves, waiting as before", async ({ page }) => {
  await page.setViewportSize({ width: 1526, height: 780 });
  const [first, second, third, fourth] = await waiting("Prima richiesta", "Seconda richiesta", "Terza richiesta", "Quarta richiesta");
  await signInAs(page, "agent", { lang: "it" });
  await open(page, first);
  await resolve(page).click();
  const said = shownAt(page).locator(".ib-resolved");
  await expect(said).toContainText("Prima richiesta");
  expect(page.url()).not.toContain(second);
  const choice = said.getByRole("checkbox", { name: NEXT });
  await expect(choice).not.toBeChecked();
  await expectAccessible(page);
  await choice.check();

  await shownAt(page).getByRole("link", { name: "Apri quella in attesa da più tempo" }).click();
  await expect(heading(page)).toHaveText("Seconda richiesta");
  // Pressed twice in a hurry: the second press does nothing to the request that opens.
  const at = await resolve(page).boundingBox();
  const press = () => page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await press();
  await press();
  await expect(heading(page)).toHaveText("Terza richiesta");
  await press();
  await expect(heading(page)).toBeFocused();
  await expect(page.locator(".toast-host")).toContainText("Richiesta risolta: Seconda richiesta. Questa è la prossima in attesa.");
  await page.waitForTimeout(300);
  expect(await stateOf(second)).toMatchObject({ resolved: true });
  // Opened, never taken.
  expect(await stateOf(third)).toEqual({ mode: "assistant", assignee_id: null, resolved: false });

  // What was resolved is one press away.
  await page.locator(".toast-host").getByRole("button", { name: "Vedi quella risolta" }).click();
  await expect(heading(page)).toHaveText("Seconda richiesta");
  // From one's own requests too, and with none left the list says it as before.
  await open(page, third);
  await resolve(page).click();
  await expect(heading(page)).toHaveText("Quarta richiesta");
  await page.waitForTimeout(1100);
  await resolve(page).click();
  await expect(shownAt(page).locator(".ib-resolved")).toContainText("Quarta richiesta");
  expect(await stateOf(fourth)).toMatchObject({ resolved: true });
});

test("a reply being written is never left for the next request", async ({ page }) => {
  await page.setViewportSize({ width: 1526, height: 780 });
  const [first] = await waiting("Con una bozza", "Quella dopo");
  await signInAs(page, "agent", { lang: "it" });
  await page.evaluate(async () => {
    const me = await (await fetch("/v1/admin/me", { headers: { authorization: `Bearer ${sessionStorage.getItem("m-ai-a-admin-key")}` } })).json();
    localStorage.setItem(`m-ai-a-admin-choice-next:${me.id}`, "1");
  });
  await open(page, first);
  await shownAt(page).locator(".ib-input").fill("Un attimo, controllo");
  await resolve(page).click();
  await expect.poll(async () => (await stateOf(first)).resolved).toBe(true);
  await expect(heading(page)).toHaveText("Con una bozza");
  await expect(shownAt(page).locator(".ib-input")).toHaveValue("Un attimo, controllo");
});

test("«?» shows the keys; one letter goes through the requests, takes over and resolves only once switched on, and never while typing", async ({ page }) => {
  await page.setViewportSize({ width: 1526, height: 780 });
  const [first, second] = await waiting("Uno", "Due", "Tre");
  await signInAs(page, "agent", { lang: "it" });
  await open(page, first);
  await expect(heading(page)).toHaveText("Uno");
  await page.keyboard.press("j");
  await page.waitForTimeout(300);
  await expect(heading(page)).toHaveText("Uno");

  await page.keyboard.press("Shift+?");
  const dialog = page.getByRole("dialog", { name: "Tasti e scelte" });
  await expect(dialog.getByRole("checkbox", { name: LETTERS })).not.toBeChecked();
  await expectAccessible(page);
  await dialog.getByRole("checkbox", { name: LETTERS }).check();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  await page.keyboard.press("j");
  await expect(heading(page)).toHaveText("Due");
  await expect(heading(page)).toBeFocused();
  await page.keyboard.press("t");
  const input = shownAt(page).locator(".ib-input");
  await expect(input).toBeFocused();
  await expect.poll(async () => (await stateOf(second)).mode).toBe("human");
  // In the reply a letter is a letter.
  await page.keyboard.type("rtjk");
  await expect(input).toHaveValue("rtjk");
  expect((await stateOf(second)).resolved).toBe(false);
  await input.fill("");
  await heading(page).focus();
  await page.waitForTimeout(1100);
  await page.keyboard.press("r");
  await expect(shownAt(page).locator(".ib-resolved")).toContainText("Due");
});

for (const width of [390, 360])
  test(`the window with the keys and the choices, from Help on a phone of ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 });
    await signInAs(page, "agent", { lang: "it" });
    await page.locator(".mobilebar .help-open").click();
    await page.getByRole("button", { name: "Tasti e scelte" }).click();
    const dialog = page.getByRole("dialog", { name: "Tasti e scelte" });
    await expect(dialog.getByRole("checkbox", { name: NEXT })).toBeVisible();
    expect(await dialog.evaluate((d) => d.scrollWidth - d.clientWidth)).toBeLessThanOrEqual(0);
    await expectAccessible(page);
  });
