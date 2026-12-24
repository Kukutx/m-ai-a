// The Inbox for a team at work: which requests are one's own and how long each person has waited, read in the list
// without opening anything; passing a request on and writing a note without questions that make no sense; a colleague who
// takes a request while one is writing; and «Send» in its corner, whatever tools stand beside it.
import { randomBytes } from "node:crypto";
import { allowConsoleError, expect, expectAccessible, readAgain, seed, signInAs, test, withTestDatabase } from "./helpers.js";

const MIN = 60_000;
const id = (prefix) => `${prefix}_E2EIT${randomBytes(8).toString("hex").toUpperCase()}`;
const made = { assistant: null, widget: null, tenantId: null, people: [] };
const api = (request) => async (method, path, data) => {
  const res = await request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed().adminKey}` }, ...(data === undefined ? {} : { data }) });
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
};
const ago = (minutes) => new Date(Date.now() - minutes * MIN);
/** A request asked for `minutes` ago, waiting; `row`: more of it, as who has it. */
async function add(title, minutes, row = {}) {
  const cid = id("conv");
  await withTestDatabase(async (sql) => {
    await sql`INSERT INTO conversations ${sql({ id: cid, tenant_id: made.tenantId, assistant_id: made.assistant.id, widget_id: made.widget.id, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title, created_at: ago(minutes), updated_at: ago(minutes), handoff_at: ago(minutes), handoff_asked_at: ago(minutes), handoff_notified_at: ago(minutes), handoff_reason: "Vorrei parlare con una persona", ...row })}`;
    await sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: made.tenantId, conversation_id: cid, role: "user", content: `Buongiorno, scrivo per: ${title}.`, status: "complete", created_at: ago(minutes) })}`;
  });
  return cid;
}
const change = (cid, to) => withTestDatabase((sql) => sql`UPDATE conversations SET ${sql(to)} WHERE id = ${cid}`);
const has = (user, name, minutes) => ({ mode: "human", assignee_id: user, assignee_name: name, assigned_at: ago(minutes), handoff_wait_ended_at: ago(minutes) });
/** A colleague who may answer, not at the console. The names are of nobody else in these tests: a namesake changes a row. */
async function colleague(name) {
  const user = id("usr");
  made.people.push(user);
  await withTestDatabase((sql) => sql`INSERT INTO console_users ${sql({ id: user, tenant_id: made.tenantId, name, email: `${user.toLowerCase()}@example.org`, role: "agent" })}`);
  return user;
}
/** Signs in as a new operator named `name`. */
async function operator(page, name, lang = "it") {
  const user = await signInAs(page, "agent", { lang });
  made.people.push(user);
  await withTestDatabase((sql) => sql`UPDATE console_users SET name = ${name} WHERE id = ${user}`);
  await page.reload();
  return user;
}

test.beforeAll(async ({ request }) => {
  const admin = api(request);
  made.assistant = await admin("POST", "/assistants", { name: `Squadra ${Date.now()}`, mainLanguage: "it" });
  made.widget = (await admin("POST", "/widgets", { name: "Sito squadra", assistantId: made.assistant.id, allowedOrigins: [], defaultLocale: "it" })).widget;
  await withTestDatabase(async (sql) => {
    [{ tenant_id: made.tenantId }] = await sql`SELECT tenant_id FROM widgets WHERE id = ${made.widget.id}`;
  });
});
// The page first: it goes on reading its request.
test.afterEach(async ({ page }) => {
  await page.goto("about:blank");
  await withTestDatabase(async (sql) => {
    await sql`DELETE FROM conversations WHERE widget_id = ${made.widget.id}`;
    if (made.people.length) await sql`DELETE FROM console_users WHERE id IN ${sql(made.people)}`;
  });
  made.people.length = 0;
});
test.afterAll(async ({ request }) => {
  const admin = api(request);
  if (made.widget) await admin("DELETE", `/widgets/${made.widget.id}`);
  if (made.assistant) await admin("DELETE", `/assistants/${made.assistant.id}`);
});

const shownAt = (page) => page.locator("section.page:not(.pending):not([aria-busy])");
const rowOf = (page, cid) => shownAt(page).locator(`.ib-item[data-id="${cid}"]`);
async function open(page, hash) {
  await page.goto("about:blank");
  await page.goto(`/admin/${hash}`);
  // On a phone an open request is there in the list's place.
  await expect(shownAt(page).locator(hash.includes("&c=") ? ".ib-conv" : ".ib-list")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}
const passWindow = async (page) => {
  await shownAt(page).locator(".ib-head").getByRole("button", { name: "Trasferisci a…" }).click();
  return page.getByRole("dialog", { name: "Trasferisci la richiesta" });
};
/** Where things are, to the pixel. */
const place = async (...locators) => Promise.all(locators.map(async (l) => Object.values(await l.boundingBox()).map(Math.round).join()));

for (const lang of ["it", "en"]) {
  const words = {
    it: { tools: ["Risposte rapide", "Bozza con l'IA", "Nota interna"], mail: "Invia per e-mail", send: "Invia", hint: "Ctrl+Invio per inviare" },
    en: { tools: ["Quick replies", "Draft with AI", "Internal note"], mail: "Send by e-mail", send: "Send", hint: "Ctrl+Enter to send" },
  }[lang];
  test(`«${words.send}» ends the row of tools in its corner at every width, with three tools and with four (${lang})`, async ({ page }) => {
    test.setTimeout(120_000);
    const me = await signInAs(page, "agent", { lang });
    const mine = has(me, "Agent", 3);
    const plain = await add("Orari della palestra", 4, mine);
    const mailed = await add("Iscrizione all'asilo nido", 5, { ...mine, handoff_contact: { email: "persona@example.com", phone: null, message: null } });
    const said = {};
    for (const [cid, tools] of [[plain, words.tools], [mailed, [...words.tools.slice(0, 2), words.mail, words.tools[2]]]]) {
      for (const width of [1280, 1366, 1440, 1526, 1920, 390, 360]) {
        const what = `${width} px, ${tools.length} tools`;
        await page.setViewportSize({ width, height: 790 });
        await open(page, `#/inbox?tab=mine&c=${cid}`);
        const row = shownAt(page).locator(".ib-tools");
        await expect(row.locator(".ib-tool"), what).toHaveCount(tools.length);
        const seen = await row.evaluate((row) => {
          const r = (el) => el.getBoundingClientRect();
          const middle = (el) => r(el).top + r(el).height / 2;
          const send = row.querySelector("[type=submit]");
          const parts = [...row.children].filter((el) => el.checkVisibility());
          return {
            lines: parts.filter((el) => Math.abs(middle(el) - middle(send)) > 3).length,
            end: Math.abs(Math.round(r(row).right - parseFloat(getComputedStyle(row).paddingRight) - r(send).right)),
            over: parts.slice(1).filter((el, i) => r(el).left < r(parts[i]).right - 0.5).length,
            out: row.scrollWidth - row.clientWidth,
            inForm: r(row).right <= r(row.closest("form")).right + 0.5,
            height: Math.round(r(row.closest("form")).height),
          };
        });
        expect({ ...seen, height: 0 }, what).toEqual({ lines: 0, end: 0, over: 0, out: 0, inForm: true, height: 0 });
        if (width === 1526) expect(seen.height, `${what}: the box keeps its height`).toBeLessThanOrEqual(136);
        const [hint, names] = [await row.locator(".ib-hint").isVisible(), await row.locator(".ib-tool-text").evaluateAll((els) => els.filter((el) => el.checkVisibility()).map((el) => el.textContent))];
        // The names go from the last tool on, and never before the shortcut.
        expect(names, what).toEqual(tools.slice(0, names.length));
        if (names.length < tools.length) expect(hint, `${what}: the shortcut goes first`).toBe(false);
        said[what] = `${hint ? "shortcut " : ""}${names.length}`;
        // As an icon alone, a tool still says its name, in its tip and to a screen reader.
        for (const name of tools) {
          await expect(row.getByRole("button", { name, exact: true }), what).toHaveCount(1);
          await expect(row.getByRole("button", { name, exact: true }), what).toHaveAttribute("title", new RegExp(`^${name}`));
        }
      }
    }
    // Room for everything: nothing goes. No room for the names: the icons.
    expect(said["1920 px, 3 tools"]).toBe("shortcut 3");
    expect(said["360 px, 4 tools"]).toBe("0");
    expect(Object.values(said), "somewhere the shortcut alone goes").toContain("3");
    // On a laptop the first two read the same whether a tool more stands after them or not.
    for (const width of [1366, 1440, 1526]) for (const n of [3, 4]) expect(said[`${width} px, ${n} tools`], `${width} px, ${n} tools`).toMatch(/[2-4]$/);
    // A sentence that says something to whoever writes stays longer than the names, on two lines at most.
    await page.setViewportSize({ width: 1526, height: 790 });
    await open(page, `#/inbox?tab=mine&c=${plain}`);
    const row = shownAt(page).locator(".ib-tools");
    await row.locator(".ib-hint").evaluate((el) => {
      el.textContent = "Ctrl+Invio per inviare. La persona riceve la tua risposta su WhatsApp.";
      el.classList.add("ib-sentence");
    });
    await expect(row.locator(".ib-tool-text").last()).toBeHidden();
    await expect(row.locator(".ib-hint")).toBeVisible();
    // Its name comes as every icon's does.
    await row.locator(".ib-tool").last().hover();
    await expect(page.locator(".tip:popover-open")).toHaveText(new RegExp(`^${words.tools[2]}`));
    expect(await row.evaluate((r) => ({ out: r.scrollWidth - r.clientWidth, lines: Math.round(r.querySelector(".ib-hint").getBoundingClientRect().height / parseFloat(getComputedStyle(r.querySelector(".ib-hint")).lineHeight)) }))).toEqual({ out: 0, lines: 2 });
  });
}

test("how long a person has waited stands whole at the end of the row's first line, and grows without moving anything", async ({ page }) => {
  const me = await operator(page, "Iride Verdi");
  // One who waits, one answered; both with a title long enough to wrap. And two of a usual length, who wait too.
  const long = "Quali documenti servono per il rinnovo della carta d'identità di un minore residente all'estero";
  const [waits, answered] = [await add(long, 9, has(me, "Iride", 8)), await add(long, 30, has(me, "Iride", 20))];
  const usual = [await add("Permesso di sosta per residenti", 64, has(me, "Iride", 60)), await add("Rinnovo della carta d'identità", 65, has(me, "Iride", 60))];
  await withTestDatabase((sql) => sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: made.tenantId, conversation_id: answered, role: "assistant", author_name: "Iride", content: "Un momento, guardo.", status: "complete", created_at: ago(18) })}`);
  await withTestDatabase((sql) => sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: made.tenantId, conversation_id: waits, role: "user", content: "C'è qualcuno?", status: "complete", created_at: ago(9) })}`);
  /** The time of a row: what it says, whether it is whole, and the places of what is beside and under it. */
  const read = (cid) =>
    rowOf(page, cid).evaluate((row) => {
      const [time, title] = [row.querySelector(".ib-time"), row.querySelector(".ib-title")];
      const [t, o, w] = [time, row.querySelector(".ib-open"), title].map((el) => el.getBoundingClientRect());
      return { says: [...time.childNodes].filter((n) => !n.classList?.contains("sr-only")).map((n) => n.textContent).join(""), whole: time.scrollWidth <= time.clientWidth + 1, end: Math.round(o.right - t.right), room: Math.round(t.width), title: Math.round(w.width), row: Math.round(row.getBoundingClientRect().height) };
    });
  for (const [width, height] of [[1526, 790], [1366, 768], [390, 844], [360, 740]]) {
    const what = `${width} px`;
    await page.setViewportSize({ width, height });
    await withTestDatabase((sql) => sql`UPDATE conversations SET handoff_at = ${ago(9)}, handoff_asked_at = ${ago(9)}, updated_at = ${ago(1)} WHERE id = ${waits}`);
    await open(page, "#/inbox?tab=active");
    const row = rowOf(page, waits);
    await expect(row, what).toContainText("Attende da 9 min");
    await expect(row.locator(".ib-time"), what).toHaveAttribute("title", /^Attende una risposta da 9 min, dal \d.* · Ultima attività: \d/);
    await expect(rowOf(page, answered), what).not.toContainText("Attende da");
    // A clock tells a wait from a time of day.
    await expect(row.locator(".ib-time .icon"), what).toBeVisible();
    await expect(rowOf(page, answered).locator(".ib-time .icon"), what).toHaveCount(0);
    const [before, other] = [await read(waits), await read(answered)];
    expect(before, what).toMatchObject({ says: "9 min", whole: true, end: 0 });
    // As much room as where nothing waits: an answer, or a new message, wraps no title anew.
    expect({ ...before, says: "" }, what).toEqual({ ...other, says: "", whole: true });
    if (width === 1526) for (const cid of usual) expect(await rowOf(page, cid).locator(".ib-title").evaluate((el) => el.offsetHeight < 1.5 * parseFloat(getComputedStyle(el).lineHeight)), `${what}: a title of a usual length on one line`).toBe(true);
    // Hours later the row is as it was, but for what it says: whole hours, the minutes in the tip and for a screen reader.
    await withTestDatabase((sql) => sql`UPDATE conversations SET handoff_at = ${ago(23 * 60 + 58)}, handoff_asked_at = ${ago(23 * 60 + 58)} WHERE id = ${waits}`);
    await readAgain(page);
    await expect(row, what).toContainText("Attende da 23 h 58 min");
    await expect(row.locator(".ib-time"), what).toHaveAttribute("title", /^Attende una risposta da 23 h 58 min, dal \d/);
    expect(await read(waits), what).toEqual({ ...before, says: "23 h" });
  }
  await expectAccessible(page, { include: ".ib-page" });
});

test("among everybody's requests one's own stand out, two colleagues of the same name are told apart, and the longest wait opens with one press", async ({ page }) => {
  await page.setViewportSize({ width: 1526, height: 790 });
  const me = await operator(page, "Ginevra Ferri");
  const [rossi, bianchi, zelinda] = [await colleague("Ottavio Rossi"), await colleague("Ottavio Bianchi"), await colleague("Zelinda Neri")];
  // By their last change, newest first; the one who waits longest is third.
  const rows = [await add("Avviso della mensa", 3, has(me, "Ginevra", 2)), await add("Passo carrabile", 10, has(bianchi, "Ottavio", 9)), await add("Rimborso di un doppio pagamento", 35, has(rossi, "Ottavio", 34)), await add("Cambio di residenza", 40, has(zelinda, "Zelinda", 39))];
  await withTestDatabase((sql) => sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: made.tenantId, conversation_id: rows[3], role: "assistant", author_name: "Zelinda", content: "Fatto.", status: "complete", created_at: ago(38) })}`);
  await open(page, "#/inbox?tab=active");
  const chip = (i) => rowOf(page, rows[i]).locator(".ib-by");
  await expect(chip(0)).toHaveText("Tu");
  await expect(chip(1)).toHaveText("Ottavio B.");
  await expect(chip(1)).toHaveAttribute("title", "Ottavio Bianchi");
  await expect(chip(2)).toHaveText("Ottavio R.");
  await expect(chip(3)).toHaveText("Zelinda");
  // One's own is filled as the main action is, the others' are not.
  const ground = (l) => l.evaluate((el) => getComputedStyle(el).backgroundColor);
  const main = await page.evaluate(() => {
    const probe = document.body.appendChild(Object.assign(document.createElement("i"), { style: "background:var(--accent)" }));
    const color = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return color;
  });
  expect(await ground(chip(0))).toBe(main);
  expect(await ground(chip(1))).not.toBe(main);
  // The order stays the list's: no row moves for how long it waits.
  const listed = () => shownAt(page).locator(".ib-item").evaluateAll((els) => els.map((el) => el.dataset.id));
  expect(await listed()).toEqual(rows);
  await expectAccessible(page, { include: ".ib-page" });
  const longest = shownAt(page).locator(".ib-none").getByRole("link", { name: "Apri quella in attesa da più tempo" });
  await expect(longest).toHaveAttribute("href", new RegExp(`tab=active.*c=${rows[2]}`));
  await longest.click();
  await expect(shownAt(page).locator(".ib-head h2")).toHaveText("Rimborso di un doppio pagamento");
  await expect(shownAt(page).locator(".ib-head")).toContainText(/in carico a Ottavio R\. · presa dopo \S/);
  // «Waited» is of those that ended: here the person waits again, and the row says for how long.
  await expect(shownAt(page).locator(".ib-head")).not.toContainText("ha atteso");
  // In one's own list too, and only while somebody waits.
  await open(page, "#/inbox?tab=mine");
  await expect(rowOf(page, rows[0])).toBeVisible();
  await expect(chip(0)).toHaveCount(0);
  await expect(longest).toHaveAttribute("href", new RegExp(`tab=mine.*c=${rows[0]}`));
  await withTestDatabase((sql) => sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: made.tenantId, conversation_id: rows[0], role: "assistant", author_name: "Ginevra", content: "Fatto.", status: "complete", created_at: new Date() })}`);
  await readAgain(page);
  await expect(longest).toBeHidden();
});

test("the one waiting longest is a press away also with a request open and on a phone, and nothing beside the button moves", async ({ page }) => {
  await page.setViewportSize({ width: 1526, height: 790 });
  const me = await operator(page, "Iride Verdi");
  const answer = (cid) => withTestDatabase((sql) => sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: made.tenantId, conversation_id: cid, role: "assistant", author_name: "Iride", content: "Fatto.", status: "complete", created_at: new Date() })}`);
  // By their last change, newest first.
  const [recent, longest, answered] = [await add("Avviso della mensa", 5, has(me, "Iride", 4)), await add("Passo carrabile", 30, has(me, "Iride", 29)), await add("Cambio di residenza", 40, has(me, "Iride", 39))];
  await answer(answered);
  const shown = shownAt(page);
  const head = shown.locator(".ib-listhead").getByRole("link", { name: "Apri quella in attesa da più tempo" });
  const title = shown.locator(".ib-head h2");
  /** The view's name whole, every button of the head in the list's column (on a phone none past the bell, whose picture ends with the cards) and none over another. */
  const inPlace = (count = null, filters = null) =>
    shown.locator(".ib-listhead").evaluate((el, [count, filters]) => {
      const name = el.querySelector("h2");
      // Other words for this look only: none given, those of the page again.
      const say = (node, words) => {
        if (!node) return;
        node.own ??= node.textContent;
        node.textContent = words ?? node.own;
      };
      say(el.querySelector(".ib-listtitle .muted"), count);
      say([...el.querySelector(".ib-filters-btn").childNodes].find((n) => n.textContent.trim()), filters);
      const box = el.getBoundingClientRect();
      const words = document.createRange();
      words.selectNodeContents(name);
      const end = Math.max(box.right, el.querySelector(".ib-bell").getBoundingClientRect().right);
      const all = [...el.querySelectorAll(".ib-listtitle>.btn,.ib-search")].map((b) => b.getBoundingClientRect()).filter((r) => r.width);
      return {
        // Measured in parts of a pixel.
        name: words.getBoundingClientRect().width <= name.getBoundingClientRect().width + 0.5,
        inside: all.every((r) => r.left >= box.left && r.right <= end + 1),
        apart: all.every((a, i) => all.every((b, j) => i === j || a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1)),
      };
    }, [count, filters]);
  await open(page, `#/inbox?tab=mine&c=${answered}`);
  await expect(head).toHaveAttribute("href", new RegExp(`tab=mine.*c=${longest}`));
  await expect(head).toHaveAttribute("title", "Apri quella in attesa da più tempo");
  for (const width of [1526, 1366, 1280, 1100]) {
    await page.setViewportSize({ width, height: 790 });
    // As it is, with as many requests as a busy office has, and with a filter chosen.
    for (const [count, filters] of [[null, null], ["128", "Filtri"], [width === 1280 ? "18" : "128", "Filtri (1)"]]) expect(await inPlace(count, filters), `${width} px, ${count ?? "few"}, ${filters ?? "no filter"}`).toEqual({ name: true, inside: true, apart: true });
  }
  await page.setViewportSize({ width: 1526, height: 790 });
  await open(page, `#/inbox?tab=mine&c=${answered}`);
  const others = [shown.locator(".ib-bell"), shown.locator(".ib-filters-btn"), shown.locator(".ib-search"), shown.locator(".ib-listhead h2")];
  const before = await place(...others);
  await head.click();
  await expect(title).toHaveText("Passo carrabile");
  await expect(title).toBeFocused();
  // The one already open is passed over: the next press goes to who has waited longest after it.
  await expect(head).toHaveAttribute("href", new RegExp(`tab=mine.*c=${recent}`));
  await head.click();
  await expect(title).toHaveText("Avviso della mensa");
  await expect(head).toHaveAttribute("href", new RegExp(`tab=mine.*c=${longest}`));
  // Nobody else waits: gone, and what stood beside it is where it was.
  await answer(longest);
  await readAgain(page);
  await expect(head).toBeHidden();
  expect(await place(...others), "nothing beside it moved").toEqual(before);
  // On a phone the pane with the button is not there: the list's head has it, large enough for a finger.
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 740 });
    await open(page, "#/inbox?tab=mine");
    await expect(shown.locator(".ib-none")).toBeHidden();
    await expect(head).toBeVisible();
    const size = await head.boundingBox();
    expect(Math.min(size.width, size.height), `${width} px`).toBeGreaterThanOrEqual(44);
    expect(await inPlace(), `${width} px`).toEqual({ name: true, inside: true, apart: true });
  }
  await expectAccessible(page, { include: ".ib-page" });
  await head.click();
  await expect(title).toHaveText("Avviso della mensa");
  // Not where the first of the list is the one.
  await page.setViewportSize({ width: 1526, height: 790 });
  await open(page, "#/inbox?tab=waiting");
  await expect(head).toHaveCount(0);
});

test("with nothing to handle the list says so and nothing else does, until a colleague passes one", async ({ page }) => {
  await page.setViewportSize({ width: 1526, height: 790 });
  const me = await operator(page, "Iride Verdi");
  await open(page, "#/inbox?tab=mine");
  const [none, empty] = [shownAt(page).locator(".ib-none"), shownAt(page).locator(".ib-empty")];
  await expect(empty).toBeVisible();
  await expect(none).toBeHidden();
  const cid = await add("Passo carrabile", 5, has(me, "Iride", 1));
  await readAgain(page);
  await expect(rowOf(page, cid)).toBeVisible();
  await expect(none).toContainText("Scegli una richiesta a sinistra.");
  await expect(empty).toHaveCount(0);
  await expect(none.getByRole("link", { name: "Apri quella in attesa da più tempo" })).toHaveAttribute("href", new RegExp(`c=${cid}`));
  await change(cid, { mode: "assistant", assignee_id: null, assignee_name: null, assigned_at: null, handoff_resolved_at: new Date(), handoff_resolved_by: "Iride Verdi" });
  await readAgain(page);
  await expect(empty).toBeVisible();
  await expect(none).toBeHidden();
});

test("with more requests in charge than the list has read, none is called the one waiting longest", async ({ page }) => {
  const me = await operator(page, "Ginevra Ferri");
  const one = await add("Avviso della mensa", 3, has(me, "Ginevra", 2));
  await open(page, "#/inbox?tab=mine");
  const longest = shownAt(page).locator(".ib-none").getByRole("link", { name: "Apri quella in attesa da più tempo" });
  await expect(longest).toBeVisible();
  await withTestDatabase((sql) => sql`
    INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind, title, created_at, updated_at, handoff_at, handoff_asked_at, handoff_notified_at, mode, assignee_id, assignee_name, assigned_at)
    SELECT id || lpad(n::text, 4, '0'), tenant_id, assistant_id, widget_id, subject_id || n, subject_kind, 'Richiesta ' || n, created_at, updated_at, handoff_at, handoff_asked_at, handoff_notified_at, mode, assignee_id, assignee_name, assigned_at
    FROM conversations, generate_series(1, 110) n WHERE id = ${one}`);
  await open(page, "#/inbox?tab=mine");
  await expect(shownAt(page).getByRole("button", { name: "Carica altri" })).toBeVisible();
  await expect(longest).toBeHidden();
});

test("passing a request on: nobody is chosen beforehand, the window keeps its place at a choice, and only a note written is asked about", async ({ page, request }) => {
  await page.setViewportSize({ width: 1526, height: 790 });
  const admin = api(request);
  const group = await admin("POST", "/teams", { name: `Tributi ${randomBytes(3).toString("hex")}`, description: "", hours: null, contacts: null, memberIds: [] });
  try {
    const me = await operator(page, "Ginevra Ferri");
    await colleague("Ottavio Rinaldi");
    const cid = await add("Rimborso di un doppio pagamento", 6, has(me, "Ginevra", 5));
    await open(page, `#/inbox?tab=mine&c=${cid}`);
    const dialog = await passWindow(page);
    const [note, submit, says] = [dialog.getByLabel("Nota (facoltativa)"), dialog.getByRole("button", { name: "Trasferisci" }), dialog.getByRole("status")];
    await expect(says).toHaveText("Scegli a chi passarla.");
    expect(await dialog.getByRole("radio").evaluateAll((els) => els.filter((el) => el.checked).length)).toBe(0);
    // The room of the longest sentence is kept, and the ground is only as tall as the one it says.
    expect((await says.boundingBox()).height).toBeLessThan((await dialog.locator(".ib-outcome").boundingBox()).height);
    const before = await place(dialog, note, submit);
    await dialog.getByRole("radio", { name: group.name }).check();
    await expect(says).toContainText("La richiesta non è più tua");
    expect(await place(dialog, note, submit), "an office chosen").toEqual(before);
    await dialog.getByRole("radio", { name: /^Ottavio Rinaldi/ }).check();
    await expect(says).toHaveText("La richiesta passa subito a Ottavio Rinaldi. Chi ha scritto vede il suo nome. In questo momento non risulta collegato: finché non la apre, l'elenco dice che non l'ha aperta.");
    expect(await place(dialog, note, submit), "a colleague chosen").toEqual(before);
    // Nothing is being edited: no «unsaved changes», and nothing asked for a choice given up.
    await expect(dialog.getByText("Modifiche non salvate")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    // Sent with nobody chosen, it goes nowhere.
    await passWindow(page);
    await submit.click();
    await expect(dialog).toBeVisible();
    expect((await admin("GET", `/conversations/${cid}`)).assignee.id).toBe(me);
    // A note written is asked about: Escape stays with it, the button throws it away.
    await note.fill("Ha già il modulo firmato.");
    await expect(dialog.getByText("Modifiche non salvate")).toHaveCount(0);
    await page.keyboard.press("Escape");
    const question = page.getByRole("dialog", { name: "Buttare la nota?" });
    await question.getByRole("button", { name: "Continua a scrivere" }).click();
    await expect(note).toHaveValue("Ha già il modulo firmato.");
    await page.keyboard.press("Escape");
    await question.getByRole("button", { name: "Butta la nota" }).click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    // The same beside an internal note: whom to alert is a choice, the note a text.
    await shownAt(page).getByRole("button", { name: "Nota interna" }).click();
    const inner = page.getByRole("dialog", { name: "Nota interna" });
    await inner.getByRole("checkbox", { name: /^Ottavio Rinaldi/ }).check();
    await expect(inner.getByText("Modifiche non salvate")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    // Passed: the focus is on the request's title, and the row says who has not opened it.
    await passWindow(page);
    await dialog.getByRole("radio", { name: /^Ottavio Rinaldi/ }).check();
    await submit.click();
    await expect(page).toHaveURL(/tab=active/);
    await expect(shownAt(page).locator(".ib-head h2")).toBeFocused();
    await expect(rowOf(page, cid).locator(".ib-unopened")).toHaveText("Ottavio non l'ha aperta");
    await expect(rowOf(page, cid).locator(".ib-unopened")).toHaveAttribute("title", "Ottavio · Passata da Ginevra Ferri");
    await expect(rowOf(page, cid).locator(".ib-by")).toHaveCount(0);
  } finally {
    await admin("DELETE", `/teams/${group.id}`);
  }
});

test("a request passed to me says who passed it until I open it", async ({ page }) => {
  await page.setViewportSize({ width: 1526, height: 790 });
  const me = await operator(page, "Ottavio Rinaldi");
  const cid = await add("Rimborso di un doppio pagamento", 6, has(me, "Ottavio", 2));
  await withTestDatabase((sql) => sql`INSERT INTO team_events (id, tenant_id, conversation_id, kind, actor_name, to_user_id, to_user_name, created_at) SELECT ${id("tev")}, tenant_id, id, 'passed', 'Ginevra Ferri', assignee_id, 'Ottavio Rinaldi', assigned_at FROM conversations WHERE id = ${cid}`);
  await open(page, "#/inbox?tab=mine");
  const mark = rowOf(page, cid).locator(".ib-mark");
  await expect(mark).toHaveText("Passata da Ginevra Ferri");
  await open(page, "#/inbox?tab=active");
  await expect(rowOf(page, cid).locator(".ib-by")).toHaveText("Tu");
  await expect(mark).toHaveText("Passata da Ginevra Ferri");
  expect(await mark.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), "whole").toBe(true);
  const read = page.waitForResponse((r) => r.url().endsWith("/v1/admin/me/reads") && r.ok());
  await rowOf(page, cid).locator(".ib-open").click();
  await read;
  await readAgain(page);
  await expect(mark).toHaveCount(0);
});

test("opened by the colleague it was passed to: both lists say so at once, and what one reads is read in one's own row", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const other = await browser.newContext({ baseURL: `http://localhost:${process.env.E2E_PORT ?? 8788}`, viewport: { width: 1526, height: 790 } });
  try {
    await page.setViewportSize({ width: 1526, height: 790 });
    await operator(page, "Ginevra Ferri");
    const his = await other.newPage();
    const ottavio = await operator(his, "Ottavio Rinaldi");
    const [passed, own] = [await add("Rimborso di un doppio pagamento", 6, has(ottavio, "Ottavio", 2)), await add("Orari della palestra", 5, has(ottavio, "Ottavio", 3))];
    await withTestDatabase((sql) => sql`INSERT INTO team_events (id, tenant_id, conversation_id, kind, actor_name, to_user_id, to_user_name, created_at) SELECT ${id("tev")}, tenant_id, id, 'passed', 'Ginevra Ferri', assignee_id, 'Ottavio Rinaldi', assigned_at FROM conversations WHERE id = ${passed}`);
    await open(page, "#/inbox?tab=active");
    const hers = rowOf(page, passed).locator(".ib-mark");
    await expect(hers).toHaveText("Ottavio non l'ha aperta");
    await open(his, "#/inbox?tab=mine");
    await expect(rowOf(his, passed).locator(".ib-mark")).toHaveText("Passata da Ginevra Ferri");
    // Read by the one who has it: nobody else is told, so only his own page can say it before the next round.
    await expect(rowOf(his, own).locator(".ib-mark")).toHaveText("Da leggere");
    await his.bringToFront();
    await rowOf(his, own).locator(".ib-open").click();
    await expect(rowOf(his, own).locator(".ib-mark")).toHaveCount(0, { timeout: 4000 });
    await expect(hers).toHaveText("Ottavio non l'ha aperta");
    // The one passed to him: gone from his row, and from hers without a round of her list being due.
    await rowOf(his, passed).locator(".ib-open").click();
    await expect(rowOf(his, passed).locator(".ib-mark")).toHaveCount(0, { timeout: 4000 });
    await page.bringToFront();
    await expect(hers).toHaveCount(0, { timeout: 15_000 });
    await expect(rowOf(page, passed).locator(".ib-by")).toHaveText("Ottavio");
    await his.goto("about:blank");
  } finally {
    await other.close();
  }
});

test("a colleague takes the request while I write: said by name, the header as it is now, and taking it from them is not the main button", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1526, height: 790 });
  await operator(page, "Ottavio Rinaldi");
  const ginevra = await colleague("Ginevra Ferri");
  const cid = await add("Rimborso di un doppio pagamento", 6);
  await open(page, `#/inbox?tab=waiting&c=${cid}`);
  const shown = shownAt(page);
  const take = shown.locator(".ib-head").getByRole("button", { name: "Prendi in carico" });
  const ground = (l) => l.evaluate((el) => getComputedStyle(el).backgroundColor);
  const [main, size] = [await ground(take), await place(take, shown.locator(".ib-composer"))];
  await shown.locator(".ib-input").fill("Buongiorno, controllo");
  await change(cid, has(ginevra, "Ginevra", 0));
  const notice = shown.locator(".ib-stale");
  await expect(notice).toContainText("Nel frattempo Ginevra ha preso in carico la richiesta.", { timeout: 20_000 });
  await expect(shown.locator(".ib-head")).toContainText("in carico a Ginevra");
  expect(await ground(take), "no longer what one is asked to do").not.toBe(main);
  expect(await place(take, shown.locator(".ib-composer")), "nothing moved").toEqual(size);
  await notice.getByRole("button", { name: "Chiudi" }).click();
  // Answering in her place asks first; what one usually wants is the main button, and the text stays.
  allowConsoleError(page, /status of 409 .*\/reply/);
  await shown.locator(".ib-composer").getByRole("button", { name: "Invia", exact: true }).click();
  const question = page.getByRole("dialog", { name: "Vuoi prenderla in carico comunque?" });
  await expect(question).toContainText("Ginevra sta già seguendo questa conversazione.");
  await expect(question.getByRole("button", { name: "Annulla" })).toHaveClass(/\bprimary\b/);
  await expect(question.getByRole("button", { name: "Prendi in carico comunque" })).not.toHaveClass(/primary|danger/);
  await question.getByRole("button", { name: "Annulla" }).click();
  await expect(shown.locator(".ib-input")).toHaveValue("Buongiorno, controllo");
  // She closes it while I go on writing: said in its own words, not as a request nobody joined.
  await shown.locator(".ib-input").click();
  await change(cid, { mode: "assistant", assignee_id: null, assignee_name: null, assigned_at: null, handoff_resolved_at: new Date(), handoff_resolved_by: "Ginevra Ferri" });
  await readAgain(page);
  await expect(notice).toContainText("Nel frattempo Ginevra Ferri ha risolto la richiesta.", { timeout: 20_000 });
  await shown.locator(".ib-input").fill("");
});

test("of two colleagues with the same first name, the one who took the request I have open is named as in the other rows: on its row and in the question", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1526, height: 790 });
  await operator(page, "Ottavio Rinaldi");
  const [rossi] = [await colleague("Zelinda Rossi"), await colleague("Zelinda Bianchi")];
  const cid = await add("Rimborso di un doppio pagamento", 6);
  await open(page, `#/inbox?tab=waiting&c=${cid}`);
  const shown = shownAt(page);
  const row = rowOf(page, cid);
  await expect(row.locator(".ib-by")).toHaveCount(0);
  const before = await place(row);
  await shown.locator(".ib-input").fill("Buongiorno, controllo");
  await change(cid, has(rossi, "Zelinda", 0));
  // No longer among those waiting, its row stays while I have it open, and says whose it is now.
  await expect(shown.locator(".ib-stale")).toContainText("Zelinda", { timeout: 20_000 });
  await expect(row.locator(".ib-by")).toHaveText("Zelinda R.");
  await readAgain(page);
  await expect(row.locator(".ib-by")).toHaveText("Zelinda R.");
  expect(await place(row)).toEqual(before);
  allowConsoleError(page, /status of 409 .*\/reply/);
  await shown.locator(".ib-composer").getByRole("button", { name: "Invia", exact: true }).click();
  const question = page.getByRole("dialog", { name: "Vuoi prenderla in carico comunque?" });
  await expect(question).toContainText("Zelinda R. sta già seguendo questa conversazione.");
  await question.getByRole("button", { name: "Annulla" }).click();
  await shown.locator(".ib-input").fill("");
});

test("beside the number a long name ends where the words after it begin, on a computer and on a phone with larger text", async ({ page }) => {
  test.setTimeout(150_000);
  const me = await operator(page, "Ottavia Serra");
  const named = { ...has(me, "Ottavia", 10), subject_kind: "user" };
  const asked = "Iscrizione alla mensa scolastica e al trasporto per due bambini";
  const long = await add(asked, 20, { ...named, subject_id: "maria.antonietta.quattrocchi.della.valle" });
  const address = await add(asked, 21, { ...named, subject_id: "nome.cognome@example.org" });
  const short = await add("Cambio del medico", 22, { ...named, subject_id: "anna.example" });
  const text = await page.context().newCDPSession(page);
  for (const [width, height, size] of [[1920, 1000, 16], [1526, 790, 16], [1366, 768, 16], [1280, 720, 16], [1100, 720, 16], [390, 844, 16], [360, 740, 20]]) {
    const what = `${width} px, text ${size}`;
    await page.setViewportSize({ width, height });
    await text.send("Page.setFontSizes", { fontSizes: { standard: size, fixed: 13 } });
    for (const cid of [long, address, short]) {
      await open(page, `#/inbox?tab=mine&c=${cid}`);
      const line = await shownAt(page).locator(".ib-head-lines").evaluate((lines) => {
        const box = (el) => el.getBoundingClientRect();
        const parts = [...lines.querySelectorAll(".ib-head-meta>span,.ib-head-why>span")].filter((el) => box(el).width > 0);
        const meet = (a, b) => a !== b && box(a).left < box(b).right - 0.5 && box(b).left < box(a).right - 0.5 && box(a).top < box(b).bottom - 3 && box(b).top < box(a).bottom - 3;
        const isCut = (el) => el.scrollWidth > el.clientWidth + 1;
        const [no, person] = [".ib-head-no", ".ib-head-person"].map((x) => lines.querySelector(x));
        return {
          over: parts.filter((el) => parts.some((x) => meet(el, x))).map((el) => el.textContent),
          out: parts.filter((el) => box(el).right > box(lines.closest(".ib-head-info, .ib-head")).right + 0.5).length,
          number: isCut(no),
          person: Math.round(box(person).width),
          personCut: isCut(person),
        };
      });
      expect(line.over, `${what}: written over each other`).toEqual([]);
      expect(line.out, `${what}: past the header's edge`).toBe(0);
      expect(line.number, `${what}: the number is whole`).toBe(false);
      expect(line.person, `${what}: the name is there`).toBeGreaterThan(40);
      // Where from gives way first: a name that fits is whole.
      if (cid === short || width === 1920) expect(line.personCut, `${what}: a name that fits`).toBe(false);
    }
  }
});
