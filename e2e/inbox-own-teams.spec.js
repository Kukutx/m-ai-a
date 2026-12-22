// The Inbox opens on one's own offices (1.0.56): someone who belongs to one sees its requests and the general queue, with
// how many wait in every office beside «Tutti gli uffici»; the last choice is kept in the browser; a request of another
// office still opens by its address; someone without an office sees everything, as before.
import { randomBytes } from "node:crypto";
import { expect, seed, signInAs, test, withTestDatabase } from "./helpers.js";

test.describe.configure({ mode: "serial" });

const id = (prefix) => `${prefix}_E2EOT${randomBytes(8).toString("hex").toUpperCase()}`;
const made = { assistant: null, widget: null, teams: [], open: {} };
const api = (request) => async (method, path, data) => {
  const res = await request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed().adminKey}` }, ...(data === undefined ? {} : { data }) });
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
};

test.beforeAll(async ({ request }) => {
  const admin = api(request);
  made.assistant = await admin("POST", "/assistants", { name: `Uffici ${Date.now()}`, mainLanguage: "it" });
  made.widget = (await admin("POST", "/widgets", { name: "Sito uffici", assistantId: made.assistant.id, allowedOrigins: [], defaultLocale: "it" })).widget;
  await admin("PUT", "/team-settings", { label: "offices" });
  for (const name of ["Tributi", "Anagrafe"]) made.teams.push(await admin("POST", "/teams", { name, description: "", memberIds: [] }));
  await withTestDatabase(async (sql) => {
    const [{ tenant_id: tenantId }] = await sql`SELECT tenant_id FROM widgets WHERE id = ${made.widget.id}`;
    const requests = { "Rata della TARI": 0, "Avviso di pagamento": 0, "Cambio di residenza": 1, "Orari di apertura": null };
    for (const [i, [title, team]] of Object.entries(requests).entries()) {
      const at = new Date(Date.now() - (20 - i) * 60_000);
      const cid = (made.open[title] = id("conv"));
      await sql`INSERT INTO conversations ${sql({ id: cid, tenant_id: tenantId, assistant_id: made.assistant.id, widget_id: made.widget.id, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title, created_at: at, updated_at: at, handoff_at: at, handoff_notified_at: at, handoff_reason: "Chiede di parlare con una persona", team_id: team === null ? null : made.teams[team].id })}`;
      await sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: tenantId, conversation_id: cid, role: "user", content: `Buongiorno, scrivo per: ${title}.`, status: "complete", created_at: at })}`;
    }
  });
});

test.afterAll(async ({ request }) => {
  const admin = api(request);
  if (made.widget) await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE widget_id = ${made.widget.id}`);
  for (const t of made.teams) await admin("DELETE", `/teams/${t.id}`);
  await admin("PUT", "/team-settings", { label: "groups" });
  if (made.widget) await admin("DELETE", `/widgets/${made.widget.id}`);
  if (made.assistant) await admin("DELETE", `/assistants/${made.assistant.id}`);
});

/** Signs in as a new operator, a member of these offices. */
async function operatorOf(page, request, members) {
  const admin = api(request);
  const user = await signInAs(page, "agent", { lang: "it" });
  for (const n of members) {
    const t = (await admin("GET", "/teams")).teams.find((x) => x.id === made.teams[n].id);
    await admin("PUT", `/teams/${t.id}`, { name: t.name, description: t.description, hours: t.hours, contacts: t.contacts, memberIds: [user], revision: t.revision });
  }
  // The console reads who one is when it opens.
  await page.reload();
  return user;
}
const shownAt = (page) => page.locator("section.page:not(.pending):not([aria-busy])");
async function inbox(page, hash = "#/inbox") {
  await page.goto(`/admin/${hash}`);
  await expect(shownAt(page).locator(".ib-list")).toBeVisible();
  return shownAt(page);
}
// This file's requests only: the database is shared with the others' (withTestDatabase).
const titles = (shown) => shown.locator(`.ib-item:has(.ib-title)`).evaluateAll((els) => els.map((el) => el.querySelector(".ib-title").textContent));

test("with an office of one's own the Inbox opens on it; every office is one press away and the choice is kept", async ({ page, request }) => {
  await page.setViewportSize({ width: 1509, height: 790 });
  await operatorOf(page, request, [0]);
  let shown = await inbox(page);
  const link = (which) => shown.locator(`.ib-teams [data-team="${which}"]`);
  await expect(link("mine")).toHaveAttribute("aria-current", "true");
  await expect.poll(() => titles(shown)).toEqual(expect.arrayContaining(["Rata della TARI", "Avviso di pagamento", "Orari di apertura"]));
  expect(await titles(shown)).not.toContain("Cambio di residenza");
  // What waits elsewhere is not hidden: every office's number, as the menu's.
  const all = Number(await link("all").locator(".ib-count").textContent());
  expect(all).toBeGreaterThanOrEqual(4);
  await expect(shown.locator(".ib-listtitle .muted")).toHaveText(String((await titles(shown)).length));
  await expect(page.locator('.nav [data-view="inbox"] .nav-count')).toContainText(String(all));

  // Every office: one press, and kept for the next time, also in another tab of this browser.
  await link("all").click();
  await expect(page).toHaveURL(/team=all/);
  await expect(link("all")).toHaveAttribute("aria-current", "true");
  await expect.poll(() => titles(shown)).toContain("Cambio di residenza");
  await expect(link("all").locator(".ib-count")).toHaveCount(0);
  await page.goto("/admin/#/replies");
  shown = await inbox(page);
  await expect(link("all")).toHaveAttribute("aria-current", "true");
  await expect.poll(() => titles(shown)).toContain("Cambio di residenza");

  // Back to one's own, kept too.
  await link("mine").click();
  await expect(page).toHaveURL(/team=mine/);
  await page.goto("/admin/#/replies");
  shown = await inbox(page);
  await expect(link("mine")).toHaveAttribute("aria-current", "true");
  await expect.poll(() => titles(shown)).not.toContain("Cambio di residenza");
});

test("a request of another office opens by its address, as from an alert or an e-mail, with the list on one's own", async ({ page, request }) => {
  await page.setViewportSize({ width: 1509, height: 790 });
  await operatorOf(page, request, [0]);
  const shown = await inbox(page, `#/inbox?tab=waiting&c=${made.open["Cambio di residenza"]}`);
  await expect(shown.locator(".ib-head h2")).toHaveText("Cambio di residenza");
  await expect(shown.locator(".ib-thread")).toContainText("Buongiorno, scrivo per: Cambio di residenza.");
  await expect(shown.getByRole("button", { name: "Prendi in carico" })).toBeVisible();
  await expect(shown.locator('.ib-teams [data-team="mine"]')).toHaveAttribute("aria-current", "true");
  // It stays open when the list updates.
  await page.waitForTimeout(9000);
  await expect(shown.locator(".ib-head h2")).toHaveText("Cambio di residenza");
});

test("nobody waits for one's offices while others wait: said, with the way to them", async ({ page, request }) => {
  await page.setViewportSize({ width: 1509, height: 790 });
  await operatorOf(page, request, [1]);
  await withTestDatabase((sql) => sql`UPDATE conversations SET team_id = ${made.teams[0].id} WHERE id IN ${sql([made.open["Cambio di residenza"], made.open["Orari di apertura"]])}`);
  let shown = await inbox(page);
  const others = shown.locator(".ib-empty .btn");
  test.skip((await titles(shown)).length > 0, "requests of the general queue left by another file");
  await expect(shown.locator(".ib-empty")).toContainText("Nessuno in attesa nei tuoi uffici.");
  await expect(others).toHaveText(/^Tutti gli uffici \(\d+\)$/);
  await others.click();
  shown = shownAt(page);
  await expect.poll(() => titles(shown)).toContain("Cambio di residenza");
});

test("without an office of one's own everything shows, as before", async ({ page, request }) => {
  await page.setViewportSize({ width: 1509, height: 790 });
  await operatorOf(page, request, []);
  const shown = await inbox(page);
  await expect(shown.locator('.ib-teams [data-team="all"]')).toHaveAttribute("aria-current", "true");
  await expect.poll(() => titles(shown)).toEqual(expect.arrayContaining(Object.keys(made.open)));
  await expect(shown.locator(".ib-teams .ib-count")).toHaveCount(0);
  // The addresses have nothing new.
  await expect(shown.locator('.ib-rail [data-view="resolved"]')).toHaveAttribute("href", "#/inbox?tab=resolved");
});

test("on a phone one's own offices are named above the list, and × shows every office", async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await operatorOf(page, request, [0]);
  let shown = await inbox(page);
  await expect(shown.locator(".ib-chip")).toHaveText(/^I miei uffici/);
  await shown.getByRole("button", { name: "Tutti gli uffici", exact: true }).click();
  shown = shownAt(page);
  await expect(shown.locator(".ib-chip")).toHaveCount(0);
  await expect.poll(() => titles(shown)).toEqual(expect.arrayContaining(Object.keys(made.open)));
  // Kept: the next visit has no chip either.
  await page.goto("/admin/#/replies");
  await expect((await inbox(page)).locator(".ib-chip")).toHaveCount(0);
});
