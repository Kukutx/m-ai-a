// The Inbox opens on one's own offices (1.0.56): someone who belongs to one sees its requests and the general queue, with
// how many wait in every office beside «Tutti gli uffici»; the last choice is kept in the browser; a request of another
// office still opens by its address; someone without an office sees everything, as before. One's own offices leave out
// nothing one would miss: what one handles, and the requests of an office where nobody answers.
import { randomBytes } from "node:crypto";
import { expect, readAgain, seed, signInAs, test, withTestDatabase } from "./helpers.js";

test.describe.configure({ mode: "serial" });

const id = (prefix) => `${prefix}_E2EOT${randomBytes(8).toString("hex").toUpperCase()}`;
const made = { assistant: null, widget: null, teams: [], open: {}, tenantId: null, colleague: null };
const api = (request) => async (method, path, data) => {
  const res = await request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed().adminKey}` }, ...(data === undefined ? {} : { data }) });
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
};

/** A request in the queue of office `team` (null: the general one), waiting since `minutes`: its id. */
async function add(title, team, minutes) {
  const at = new Date(Date.now() - minutes * 60_000);
  const cid = id("conv");
  await withTestDatabase(async (sql) => {
    await sql`INSERT INTO conversations ${sql({ id: cid, tenant_id: made.tenantId, assistant_id: made.assistant.id, widget_id: made.widget.id, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title, created_at: at, updated_at: at, handoff_at: at, handoff_notified_at: at, handoff_reason: "Chiede di parlare con una persona", team_id: team === null ? null : made.teams[team].id })}`;
    await sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: made.tenantId, conversation_id: cid, role: "user", content: `Buongiorno, scrivo per: ${title}.`, status: "complete", created_at: at })}`;
  });
  return cid;
}
const remove = (...ids) => withTestDatabase((sql) => sql`DELETE FROM conversations WHERE id IN ${sql(ids)}`);

test.beforeAll(async ({ request }) => {
  const admin = api(request);
  made.assistant = await admin("POST", "/assistants", { name: `Uffici ${Date.now()}`, mainLanguage: "it" });
  made.widget = (await admin("POST", "/widgets", { name: "Sito uffici", assistantId: made.assistant.id, allowedOrigins: [], defaultLocale: "it" })).widget;
  await admin("PUT", "/team-settings", { label: "offices" });
  // Each office has somebody who answers: one where nobody does shows to everybody.
  made.colleague = (await admin("POST", "/users", { email: `collega-${Date.now()}@example.com`, name: "Collega Example", role: "agent" })).id;
  for (const name of ["Tributi", "Anagrafe"]) made.teams.push(await admin("POST", "/teams", { name, description: "", memberIds: [made.colleague] }));
  await withTestDatabase(async (sql) => {
    [{ tenant_id: made.tenantId }] = await sql`SELECT tenant_id FROM widgets WHERE id = ${made.widget.id}`;
  });
  const requests = { "Rata della TARI": 0, "Avviso di pagamento": 0, "Cambio di residenza": 1, "Orari di apertura": null };
  for (const [i, [title, team]] of Object.entries(requests).entries()) made.open[title] = await add(title, team, 20 - i);
});

test.afterAll(async ({ request }) => {
  const admin = api(request);
  if (made.widget) await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE widget_id = ${made.widget.id}`);
  for (const t of made.teams) await admin("DELETE", `/teams/${t.id}`);
  await admin("PUT", "/team-settings", { label: "groups" });
  if (made.widget) await admin("DELETE", `/widgets/${made.widget.id}`);
  if (made.assistant) await admin("DELETE", `/assistants/${made.assistant.id}`);
});

/** Office `n`'s members. */
async function setMembers(request, n, memberIds) {
  const admin = api(request);
  const t = (await admin("GET", "/teams")).teams.find((x) => x.id === made.teams[n].id);
  await admin("PUT", `/teams/${t.id}`, { name: t.name, description: t.description, hours: t.hours, contacts: t.contacts, memberIds, revision: t.revision });
}
/** Signs in as a new operator, a member of these offices with the colleague of every office. */
async function operatorOf(page, request, members) {
  const user = await signInAs(page, "agent", { lang: "it" });
  for (const n of members) await setMembers(request, n, [made.colleague, user]);
  // The console reads who one is when it opens.
  await page.reload();
  return user;
}
const shownAt = (page) => page.locator("section.page:not(.pending):not([aria-busy])");
async function inbox(page, hash = "#/inbox") {
  await page.goto(`/admin/${hash}`);
  // The page left stays on screen until the new one has its content.
  await expect(shownAt(page)).toHaveAttribute("data-route", hash);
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

  // Every office: one press, and kept for the next time, also in another tab of this browser. Neither the address nor
  // the requests name an office «all»: a console before 1.0.56 would look for it.
  const asked = [];
  page.on("request", (r) => r.url().includes("/v1/admin/conversations") && asked.push(r.url()));
  await link("all").click();
  await expect(page).toHaveURL(/groups=all/);
  expect(page.url()).not.toContain("team=");
  await expect(link("all")).toHaveAttribute("aria-current", "true");
  expect(asked.length).toBeGreaterThan(0);
  expect(asked.filter((u) => u.includes("team="))).toEqual([]);
  await expect.poll(() => titles(shown)).toContain("Cambio di residenza");
  await expect(link("all").locator(".ib-count")).toHaveCount(0);
  // The next visit, from an empty tab: nothing of the page before is still on screen.
  await page.goto("about:blank");
  shown = await inbox(page);
  await expect(link("all")).toHaveAttribute("aria-current", "true");
  await expect.poll(() => titles(shown)).toContain("Cambio di residenza");

  // Back to one's own, kept too.
  await link("mine").click();
  await expect(page).toHaveURL(/team=mine/);
  await expect(link("mine")).toHaveAttribute("aria-current", "true");
  // The browser's way back shows the list it left, whatever was chosen since, also when its address did not say which.
  await page.goBack();
  await expect(link("all")).toHaveAttribute("aria-current", "true");
  await expect.poll(() => titles(shown)).toContain("Cambio di residenza");
  await page.goForward();
  await expect(link("mine")).toHaveAttribute("aria-current", "true");
  await page.goto("about:blank");
  shown = await inbox(page);
  await expect(link("mine")).toHaveAttribute("aria-current", "true");
  await expect.poll(() => titles(shown)).not.toContain("Cambio di residenza");
});

test("a view saved with every office shown says so in its address, and nothing in it is an office «all»", async ({ page, request }) => {
  await page.setViewportSize({ width: 1509, height: 900 });
  await operatorOf(page, request, [0]);
  const shown = await inbox(page, "#/inbox?tab=waiting&q=residenza&groups=all");
  await expect.poll(() => titles(shown)).toEqual(["Cambio di residenza"]);
  await shown.locator(".ib-filters-btn").click();
  await shown.getByRole("button", { name: "Salva come vista" }).click();
  await shown.getByRole("textbox", { name: "Nome della vista" }).fill("Residenze");
  await shown.locator(".ib-filters form").getByRole("button", { name: "Salva" }).click();
  await expect(shownAt(page).locator(".ib-mine .ib-view")).toHaveAttribute("href", "#/inbox?tab=waiting&q=residenza&groups=all");
  const kept = await page.evaluate(() => Object.entries(localStorage).find(([k]) => k.startsWith("m-ai-a-admin-inbox-views:"))[1]);
  expect(JSON.parse(kept)).toEqual([{ name: "Residenze", tab: "waiting", site: "", assistant: "", q: "residenza", team: "" }]);
});

test("a row is as tall with an office as without, its name beside the channel; the text is right under its title, and the channel right under the text", async ({ page, request }) => {
  await operatorOf(page, request, [0]);
  const added = [await add("Domanda di rateizzazione della tassa rifiuti per un nucleo familiare numeroso residente fuori comune", 0, 6), await add("Passo carrabile", null, 5)];
  try {
    for (const [width, height] of [
      [1526, 790],
      [1366, 768],
      [1093, 614],
    ]) {
      const what = `${width} × ${height}`;
      await page.setViewportSize({ width, height });
      const shown = await inbox(page, `#/inbox?tab=waiting&assistant=${made.assistant.id}`);
      await expect.poll(() => titles(shown)).toEqual(expect.arrayContaining(["Passo carrabile", "Rata della TARI"]));
      await page.evaluate(() => document.fonts.ready);
      const rows = await shown.locator(".ib-item").evaluateAll((els) =>
        els.map((el) => {
          const box = (s) => el.querySelector(s)?.getBoundingClientRect();
          const [title, text, site, office] = [box(".ib-title"), box(".ib-line2"), box(".ib-from-site"), box(".ib-team")];
          const lines = (s) => Math.round(box(s).height / parseFloat(getComputedStyle(el.querySelector(s)).lineHeight));
          return { name: el.querySelector(".ib-title").textContent, lines: lines(".ib-title") * 10 + lines(".ib-line2"), height: Math.round(el.getBoundingClientRect().height * 2) / 2, gap: text.top - title.bottom, under: site.top - text.bottom, office: office && Math.abs(office.top + office.height / 2 - (site.top + site.height / 2)), within: !office || office.right <= el.getBoundingClientRect().right };
        }),
      );
      expect(rows.filter((r) => r.office !== undefined).length, what).toBeGreaterThan(0);
      expect(rows.filter((r) => r.office === undefined).length, what).toBeGreaterThan(0);
      // Of those with as many lines of title and text, one with an office is as tall as one without.
      const heights = new Map();
      for (const r of rows) heights.set(r.lines, new Set([...(heights.get(r.lines) ?? []), r.height]));
      expect([...heights.values()].filter((h) => h.size > 1), `${what}: ${JSON.stringify(rows)}`).toEqual([]);
      expect(rows.some((r) => r.office !== undefined && rows.some((o) => o.office === undefined && o.lines === r.lines)), what).toBe(true);
      expect(rows.filter((r) => r.gap > 8 || r.under > 10 || r.office > 2 || !r.within), what).toEqual([]);
    }
  } finally {
    await remove(...added);
  }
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
  await readAgain(page);
  await page.waitForTimeout(500);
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

test("nobody has waited that long for one's offices while others have: said in «Senza risposta» too, with their number", async ({ page, request }) => {
  await page.setViewportSize({ width: 1509, height: 790 });
  await operatorOf(page, request, [1]);
  // One of the other office's for two days; one of one's own for two hours: waiting, not yet unanswered.
  const added = [await add("Rimborso mai arrivato", 0, 50 * 60), await add("Carta scaduta", 1, 120)];
  try {
    let shown = await inbox(page, "#/inbox?tab=unanswered");
    test.skip((await titles(shown)).length > 0, "requests of the general queue left by another file");
    await expect(shown.locator(".ib-empty")).toContainText(/Nessuno in attesa da oltre \d+ h nei tuoi uffici\./);
    await expect(shown.locator(".ib-empty")).not.toContainText("sono state prese in carico");
    const others = shown.locator(".ib-empty .btn");
    const { unanswered, waiting } = await api(request)("GET", "/conversations/counts");
    expect(waiting).toBeGreaterThan(unanswered);
    await expect(others).toHaveText(`Tutti gli uffici (${unanswered})`);
    // The number follows, in place, once read again.
    added.push(await add("Pratica ferma", 0, 60 * 60));
    await readAgain(page);
    await expect(others).toHaveText(`Tutti gli uffici (${unanswered + 1})`, { timeout: 15_000 });
    await others.click();
    shown = shownAt(page);
    await expect.poll(() => titles(shown)).toEqual(expect.arrayContaining(["Rimborso mai arrivato", "Pratica ferma"]));
    await expect(shown.locator('.ib-rail [data-view="unanswered"]')).toHaveAttribute("aria-current", "page");
  } finally {
    await remove(...added);
  }
});

test("a request of another office one takes over stays under «Assegnate a me» and «In corso», with one's offices shown", async ({ page, request }) => {
  await page.setViewportSize({ width: 1509, height: 790 });
  await operatorOf(page, request, [0]);
  const added = [await add("Ricevuta da correggere", 0, 9), await add("Certificato di nascita", 1, 8)];
  try {
    for (const cid of added) {
      const shown = await inbox(page, `#/inbox?tab=waiting&c=${cid}`);
      await shown.getByRole("button", { name: "Prendi in carico" }).click();
      await expect.poll(async () => (await api(request)("GET", `/conversations/${cid}`)).mode).toBe("human");
    }
    let shown = await inbox(page, "#/inbox?tab=mine");
    await expect(shown.locator('.ib-teams [data-team="mine"]')).toHaveAttribute("aria-current", "true");
    await expect.poll(async () => (await titles(shown)).sort()).toEqual(["Certificato di nascita", "Ricevuta da correggere"]);
    await expect(shown.locator('.ib-rail [data-view="mine"] .ib-count')).toHaveText("2");
    // «In corso» may hold other files' too (the general queue's).
    shown = await inbox(page, "#/inbox?tab=active");
    await expect.poll(() => titles(shown)).toEqual(expect.arrayContaining(["Certificato di nascita", "Ricevuta da correggere"]));
    await expect(shown.locator('.ib-rail [data-view="active"] .ib-count')).toHaveText(String((await titles(shown)).length));
  } finally {
    await page.goto("/healthz").catch(() => {});
    await remove(...added);
  }
});

test("a request of an office where nobody answers shows to everybody: it alerts them all", async ({ page, request }) => {
  await page.setViewportSize({ width: 1509, height: 790 });
  await operatorOf(page, request, [0]);
  const added = await add("Iscrizione alle liste", 1, 7);
  try {
    const shown = await inbox(page);
    await expect.poll(() => titles(shown)).toContain("Rata della TARI");
    expect(await titles(shown)).not.toContain("Iscrizione alle liste");
    const own = Number(await shown.locator('.ib-rail [data-view="waiting"] .ib-count').textContent());
    // The office loses its last member: once read again its requests are here, counted.
    await setMembers(request, 1, []);
    await readAgain(page);
    await expect.poll(() => titles(shown), { timeout: 15_000 }).toContain("Iscrizione alle liste");
    await expect(shown.locator('.ib-rail [data-view="waiting"] .ib-count')).toHaveText(String((await titles(shown)).length));
    expect((await titles(shown)).length).toBeGreaterThan(own);
  } finally {
    await setMembers(request, 1, [made.colleague]);
    await remove(added);
  }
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
  await page.goto("about:blank");
  await expect((await inbox(page)).locator(".ib-chip")).toHaveCount(0);
});

test.describe("on a touch screen", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("the × beside «I miei uffici» takes a finger, and the panel says what they also have", async ({ page, request }) => {
    await operatorOf(page, request, [0]);
    const shown = await inbox(page);
    const x = await shown.locator(".ib-chip-x").boundingBox();
    expect(Math.min(x.width, x.height)).toBeGreaterThanOrEqual(44);
    await shown.locator(".ib-views-btn").click();
    await expect(shown.locator('.ib-teams [data-team="mine"]')).toHaveText("I miei uffici e quelle senza ufficio");
    await expect(shown.locator(".ib-view-also")).toBeInViewport({ ratio: 1 });
  });

  test("the way to every office, where nobody waits for one's own, is a button of 44 px with its text in the middle", async ({ page, request }) => {
    await operatorOf(page, request, [1]);
    const added = await add("Rimborso mai arrivato", 0, 50 * 60);
    try {
      const shown = await inbox(page, "#/inbox?tab=unanswered");
      test.skip((await titles(shown)).length > 0, "requests of the general queue left by another file");
      const others = shown.locator(".ib-empty .btn");
      await expect(others).toBeVisible();
      const at = await others.evaluate((el) => {
        const text = document.createRange();
        text.selectNodeContents(el);
        const [b, t] = [el.getBoundingClientRect(), text.getBoundingClientRect()];
        return { height: b.height, off: Math.abs(b.top + b.height / 2 - (t.top + t.height / 2)), beside: Math.abs(b.left + b.width / 2 - (t.left + t.width / 2)) };
      });
      expect(at.height).toBeGreaterThanOrEqual(44);
      expect(at.off).toBeLessThanOrEqual(1);
      expect(at.beside).toBeLessThanOrEqual(1);
    } finally {
      await remove(added);
    }
  });
});

test("the panel of the views: beside them the offices start at the same height, under them after a line", async ({ page, request }) => {
  await operatorOf(page, request, [0]);
  for (const [width, beside] of [
    [760, true],
    [390, false],
  ]) {
    await page.setViewportSize({ width, height: 790 });
    const shown = await inbox(page);
    await shown.locator(".ib-views-btn").click();
    await expect(shown.locator(".ib-rail")).toBeVisible();
    const at = await shown.locator(".ib-rail").evaluate((rail) => {
      const box = (x) => rail.querySelector(x).getBoundingClientRect();
      return { views: box(":scope>.ib-views .ib-view"), teams: box(".ib-teams .ib-view"), line: parseFloat(getComputedStyle(rail.querySelector(".ib-teams")).borderTopWidth) };
    });
    if (beside) expect([Math.round(at.teams.top - at.views.top), at.line], `${width} px`).toEqual([0, 0]);
    else expect([at.teams.top > at.views.bottom, at.line > 0], `${width} px`).toEqual([true, true]);
    await page.keyboard.press("Escape");
    await expect(shown.locator(".ib-rail")).toBeHidden();
  }
});
