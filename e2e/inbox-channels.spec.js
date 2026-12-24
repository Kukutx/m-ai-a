// The Inbox's channels when they are many: in the column only those with requests waiting and the one chosen; with
// none, one closed line. «Canali (18)» opens the list of them all inside the column, whole rows, those with requests waiting
// first, with a search; Escape, a click elsewhere and a choice close it. Taking a request over moves no channel.
import { randomBytes } from "node:crypto";
import { expect, expectAccessible, seed, signInAs, test, withTestDatabase } from "./helpers.js";

const LAPTOP = { width: 1366, height: 768 };
// The last two share a word: a search finds both, a letter more only one.
const NAMES = ["Anagrafe", "Biblioteca", "Città di Valfiorita", "Demanio", "Edilizia", "Musei", "Polizia locale", "Scuole", "Tributi", "Università di Borgosereno", "Università popolare"].map((name) => `${name} e2e`);
const id = (prefix) => `${prefix}_E2ECH${randomBytes(8).toString("hex").toUpperCase()}`;
const made = { assistant: null, widgets: [], tenantId: null };
const api = (request) => async (method, path, data) => {
  const res = await request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed().adminKey}` }, ...(data === undefined ? {} : { data }) });
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
};
const widget = (name) => made.widgets.find((w) => w.name === `${name} e2e`);

/** A request waiting on the channel `name`: its id. */
async function add(name, minutes) {
  const at = new Date(Date.now() - minutes * 60_000);
  const cid = id("conv");
  await withTestDatabase((sql) => sql`INSERT INTO conversations ${sql({ id: cid, tenant_id: made.tenantId, assistant_id: made.assistant.id, widget_id: widget(name).id, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title: `Domanda per ${name}`, created_at: at, updated_at: at, handoff_at: at, handoff_notified_at: at })}`);
  return cid;
}

test.beforeAll(async ({ request }) => {
  const admin = api(request);
  made.assistant = await admin("POST", "/assistants", { name: `Canali ${Date.now()}`, mainLanguage: "it" });
  for (const name of NAMES) made.widgets.push((await admin("POST", "/widgets", { name, assistantId: made.assistant.id, allowedOrigins: [], defaultLocale: "it" })).widget);
  await withTestDatabase(async (sql) => {
    [{ tenant_id: made.tenantId }] = await sql`SELECT tenant_id FROM widgets WHERE id = ${made.widgets[0].id}`;
  });
});
// The page first: it goes on reading its requests.
test.afterEach(async ({ page }) => {
  await page.goto("about:blank");
  await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE widget_id IN ${sql(made.widgets.map((w) => w.id))}`);
});
test.afterAll(async ({ request }) => {
  const admin = api(request);
  for (const w of made.widgets) await admin("DELETE", `/widgets/${w.id}`);
  if (made.assistant) await admin("DELETE", `/assistants/${made.assistant.id}`);
});

/** The Inbox at `hash`, with only `names` of this file's channels: the others' come and go with their tests. */
async function inboxAt(page, hash, names = NAMES) {
  const ours = new Set(made.widgets.filter((w) => names.includes(w.name)).map((w) => w.id));
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.route(/\/v1\/admin\/widgets$/, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    await route.fulfill({ response, json: (await response.json()).filter((w) => ours.has(w.id)) });
  });
  await page.route("**/v1/admin/conversations/counts*", async (route) => {
    const response = await route.fetch().catch(() => null);
    if (!response) return;
    const counts = await response.json();
    await route.fulfill({ response, json: { ...counts, waitingBySite: Object.fromEntries(Object.entries(counts.waitingBySite ?? {}).filter(([w]) => ours.has(w))) } }).catch(() => {});
  });
  await page.goto("about:blank");
  await page.goto(`/admin/${hash}`);
  await expect(at(page).locator(".ib")).toBeVisible();
  return at(page);
}
const at = (page) => page.locator("section.page:not(.pending):not([aria-busy])");
const column = (page) => at(page).locator(".ib-sites > .ib-views > .ib-site");
const list = (page) => at(page).locator(".ib-more .ib-site");
const line = (page) => at(page).locator(".ib-more > summary");
const isOpen = (page) => at(page).locator(".ib-more").evaluate((el) => el.open);

test("with no request waiting the channels are one closed line; it lists them all inside the column, by name, whole", async ({ page }) => {
  await signInAs(page, "admin", { lang: "it" });
  for (const size of [{ width: 1888, height: 973 }, LAPTOP, { width: 1280, height: 640 }]) {
    const what = `${size.width} px`;
    await page.setViewportSize(size);
    const shown = await inboxAt(page, "#/inbox?tab=waiting");
    await expect(column(page), what).toHaveCount(0);
    await expect(line(page), what).toHaveText(`Canali (${NAMES.length})`);
    await expect(shown.locator(".ib-sites > .ib-rail-label"), what).toBeHidden();
    expect(await isOpen(page), what).toBe(false);
    await line(page).click();
    await expect(list(page), what).toHaveText(NAMES);
    const seen = await shown.locator(".ib-more-box").evaluate((box) => {
      const b = box.getBoundingClientRect();
      const rail = box.closest(".ib-rail").getBoundingClientRect();
      const views = box.querySelector(".ib-views").getBoundingClientRect();
      const rows = [...box.querySelectorAll(".ib-site")].map((a) => a.getBoundingClientRect());
      const names = [...box.querySelectorAll(".ib-view-name")];
      return {
        inside: b.left >= rail.left && b.right <= rail.right && b.bottom <= rail.bottom,
        cutRows: rows.filter((r) => r.top < views.bottom - 1 && r.bottom > views.bottom + 1).length,
        cutNames: names.filter((n) => n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1).map((n) => n.textContent),
        three: rows.filter((r) => r.bottom <= views.bottom + 1).length >= 3,
      };
    });
    expect(seen, what).toEqual({ inside: true, cutRows: 0, cutNames: [], three: true });
    await expectAccessible(page, { include: ".ib-rail" });
  }
});

test("the search finds a channel by a part of its name without its accent; Enter chooses the only one left", async ({ page }) => {
  await signInAs(page, "admin", { lang: "it" });
  await page.setViewportSize(LAPTOP);
  await inboxAt(page, "#/inbox?tab=waiting");
  await line(page).click();
  const search = at(page).getByRole("searchbox", { name: "Cerca un canale" });
  await expect(search).toBeFocused();
  await page.keyboard.type("UNIVERSITA");
  await expect(list(page)).toHaveText(["Università di Borgosereno e2e", "Università popolare e2e"]);
  // Two left: Enter chooses neither.
  await page.keyboard.press("Enter");
  await expect(list(page)).toHaveCount(2);
  await page.keyboard.type(" x");
  await expect(list(page)).toHaveCount(0);
  await expect(at(page).locator(".ib-more").getByRole("status")).toHaveText("Nessun canale con questo nome.");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("p");
  await expect(list(page)).toHaveText(["Università popolare e2e"]);
  await expect(at(page).locator(".ib-more").getByRole("status")).toHaveText("");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`site=${widget("Università popolare").id}`));
  // Closed, the one chosen marked in the column, the focus on it.
  await expect(column(page)).toHaveText(["Università popolare e2e"]);
  await expect(column(page)).toHaveAttribute("aria-current", "true");
  await expect(column(page)).toBeFocused();
  expect(await isOpen(page)).toBe(false);
  // Opened again it is whole again, the one chosen marked there too.
  await line(page).click();
  await expect(list(page)).toHaveCount(NAMES.length);
  await expect(at(page).locator('.ib-more .ib-site[aria-current="true"]')).toHaveText(["Università popolare e2e"]);
});

test("the list closes with Escape and a click elsewhere; a double click opens it once, and one on a channel chooses it once", async ({ page }) => {
  await signInAs(page, "admin", { lang: "it" });
  await page.setViewportSize(LAPTOP);
  await inboxAt(page, "#/inbox?tab=waiting");
  await line(page).dblclick();
  expect(await isOpen(page), "after a double click").toBe(true);
  await page.keyboard.press("Escape");
  expect(await isOpen(page), "after Escape").toBe(false);
  await expect(line(page)).toBeFocused();
  await line(page).click();
  await at(page).locator(".ib-listtitle h2").click();
  expect(await isOpen(page), "after a click elsewhere").toBe(false);
  // The list lies over the switch at the column's foot: once a choice closes it, the switch does not get the second press.
  const available = at(page).getByRole("switch", { name: "Disponibile" });
  await expect(available).toBeChecked();
  await line(page).click();
  const s = await available.boundingBox();
  const [x, y] = [s.x + s.width / 2, s.y + s.height / 2];
  const over = await page.evaluate(([x, y]) => document.elementFromPoint(x, y).closest(".ib-more .ib-site")?.dataset.site, [x, y]);
  const chosen = made.widgets.find((w) => w.id === over);
  expect(chosen, "a channel of the list over the switch").toBeTruthy();
  await page.mouse.dblclick(x, y);
  await expect(column(page)).toHaveText([chosen.name]);
  await page.waitForTimeout(600);
  await expect(page).toHaveURL(new RegExp(`site=${chosen.id}`));
  await expect(column(page)).toHaveAttribute("aria-current", "true");
  await expect(available).toBeChecked();
});

test("those with requests waiting come first; one whose last request is taken over stays where it is while others wait, and goes when none does", async ({ page }) => {
  await signInAs(page, "admin", { lang: "it" });
  await page.setViewportSize(LAPTOP);
  const first = await add("Biblioteca", 30);
  const [second, third] = [await add("Scuole", 20), await add("Tributi", 10)];
  await inboxAt(page, `#/inbox?tab=waiting&groups=all&c=${first}`);
  await expect(column(page)).toHaveText(["Biblioteca e2e1", "Scuole e2e1", "Tributi e2e1"]);
  await line(page).click();
  await expect(list(page).first()).toHaveText("Biblioteca e2e1");
  await expect(list(page).nth(3)).toHaveText(NAMES[0]);
  await page.keyboard.press("Escape");
  const places = () => column(page).evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
  const before = await places();
  await at(page).locator(".ib-head").getByRole("button", { name: "Prendi in carico" }).click();
  await expect(column(page)).toHaveText(["Biblioteca e2e", "Scuole e2e1", "Tributi e2e1"]);
  expect(await places()).toEqual(before);
  // Nor does any view: with its number a row is as tall as without.
  const taller = () =>
    at(page).locator(".ib-rail .ib-view:has(.ib-count)").evaluateAll((rows) =>
      rows.map((row) => {
        const tall = row.getBoundingClientRect().height;
        const n = row.querySelector(".ib-count");
        n.style.display = "none";
        const without = row.getBoundingClientRect().height;
        n.style.display = "";
        return tall - without;
      }),
    );
  for (const size of [{ width: 1888, height: 973 }, { width: 1280, height: 640 }, LAPTOP]) {
    await page.setViewportSize(size);
    const seen = await taller();
    expect(seen.length, `${size.width} px`).toBeGreaterThan(2);
    expect(new Set(seen), `${size.width} px`).toEqual(new Set([0]));
  }
  // One that starts waiting goes after them, and the next after it, whatever their names.
  const fourth = await add("Musei", 2);
  await at(page).locator('.ib-view[data-view="resolved"]').click();
  await expect(column(page)).toHaveText(["Biblioteca e2e", "Scuole e2e1", "Tributi e2e1", "Musei e2e1"]);
  const fifth = await add("Anagrafe", 1);
  await at(page).locator('.ib-view[data-view="waiting"]').click();
  await expect(column(page)).toHaveText(["Biblioteca e2e", "Scuole e2e1", "Tributi e2e1", "Musei e2e1", "Anagrafe e2e1"]);
  await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE id IN ${sql([second, third, fourth, fifth])}`);
  await at(page).locator('.ib-view[data-view="active"]').click();
  await expect(page).toHaveURL(/tab=active/);
  await expect(column(page)).toHaveCount(0);
  await expect(line(page)).toHaveText(`Canali (${NAMES.length})`);
});

test("with eight channels or fewer all are in sight under «Canali», without a list to open", async ({ page }) => {
  await signInAs(page, "admin", { lang: "it" });
  await page.setViewportSize({ width: 1888, height: 973 });
  await inboxAt(page, "#/inbox?tab=waiting", NAMES.slice(0, 8));
  await expect(column(page)).toHaveText(NAMES.slice(0, 8));
  await expect(at(page).locator(".ib-sites > .ib-rail-label")).toHaveText("Canali");
  await expect(at(page).locator(".ib-sites > .ib-rail-label")).toBeVisible();
  await expect(line(page)).toBeHidden();
});
