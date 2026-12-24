// The Inbox stays still under one's own hands (1.0.57): a transfer or a reply that takes a request over shows no notice
// that it changed; a second press on the same place does not undo the first; what is read stays where it is when a
// message comes in; the header, the buttons and the rows keep their size when a request is taken over; an empty list says
// whose requests it looked at; filters open over the list; and the focus and the place in the list are kept from page to
// page. What moves is read on every frame, once painted: a still picture cannot show it.
import { randomBytes } from "node:crypto";
import { expect, expectAccessible, readAgain, seed, signInAs, test, withTestDatabase } from "./helpers.js";
import { pressAction } from "./request-actions.js";

const MIN = 60_000;
const LOGO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFElEQVR4nGPkyipkwAaYsIoOWgkAt78A9QnOwwEAAAAASUVORK5CYII=";
const FRAME = { enabled: true, bandLogo: LOGO, bandLogoName: "Example City", footerText: "A project of", footerLogo: LOGO, footerLogoName: "Example Foundation", legalName: "Example S.r.l. - VAT 00000000000" };
const NO_FRAME = { ...Object.fromEntries(Object.keys(FRAME).map((k) => [k, null])), enabled: false };
const LAPTOP = { width: 1509, height: 790 };
const PHONE = { width: 390, height: 844 };
const id = (prefix) => `${prefix}_E2EIS${randomBytes(8).toString("hex").toUpperCase()}`;
const made = { assistant: null, widgets: [], teams: [], colleague: null, tenantId: null };

const api = (request) => async (method, path, data) => {
  const res = await request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed().adminKey}` }, ...(data === undefined ? {} : { data }) });
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
};

/** A request waiting since `minutes`, with `messages` messages of a line each: its id. */
async function add(title, minutes, { widget = 0, messages = 14, reason = "Vorrei parlare con una persona", ...row } = {}) {
  const at = new Date(Date.now() - minutes * MIN);
  const cid = id("conv");
  await withTestDatabase(async (sql) => {
    await sql`INSERT INTO conversations ${sql({ id: cid, tenant_id: made.tenantId, assistant_id: made.assistant.id, widget_id: made.widgets[widget].id, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title, created_at: at, updated_at: at, handoff_at: at, handoff_asked_at: at, handoff_notified_at: at, handoff_reason: reason, ...row })}`;
    for (let k = 0; k < messages; k++)
      await sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: made.tenantId, conversation_id: cid, role: k % 2 ? "assistant" : "user", content: `Messaggio ${k + 1} allo sportello.`, status: "complete", created_at: new Date(at.getTime() + k * 1000) })}`;
  });
  return cid;
}
/** The person writes again. */
const writes = (cid, content) =>
  withTestDatabase((sql) => sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: made.tenantId, conversation_id: cid, role: "user", content, status: "complete", created_at: new Date() })}`);
const change = (cid, to) => withTestDatabase((sql) => sql`UPDATE conversations SET ${sql(to)} WHERE id = ${cid}`);
const state = async (cid) => (await withTestDatabase((sql) => sql`SELECT mode, assignee_id, handoff_resolved_at FROM conversations WHERE id = ${cid}`))[0];
const clear = () => withTestDatabase((sql) => sql`DELETE FROM conversations WHERE widget_id IN ${sql(made.widgets.map((w) => w.id))}`);

test.beforeAll(async ({ request }) => {
  const admin = api(request);
  made.assistant = await admin("POST", "/assistants", { name: `Sportello fermo ${Date.now()}`, mainLanguage: "it" });
  for (const name of ["Sito fermo", "Portale fermo"]) made.widgets.push((await admin("POST", "/widgets", { name, assistantId: made.assistant.id, allowedOrigins: [], defaultLocale: "it" })).widget);
  await admin("PUT", "/team-settings", { label: "offices" });
  made.colleague = (await admin("POST", "/users", { email: `collega-${Date.now()}@example.com`, name: "Collega Example", role: "agent" })).id;
  for (const name of ["Tributi", "Anagrafe"]) made.teams.push(await admin("POST", "/teams", { name, description: "", memberIds: [made.colleague] }));
  await withTestDatabase(async (sql) => {
    [{ tenant_id: made.tenantId }] = await sql`SELECT tenant_id FROM widgets WHERE id = ${made.widgets[0].id}`;
  });
});
// The page first: it goes on reading its request.
test.afterEach(async ({ page }) => {
  await page.goto("about:blank");
  await clear();
});
test.afterAll(async ({ request }) => {
  const admin = api(request);
  await admin("PATCH", "/settings/console-frame", NO_FRAME);
  for (const t of made.teams) await admin("DELETE", `/teams/${t.id}`);
  await admin("PUT", "/team-settings", { label: "groups" });
  for (const w of made.widgets) await admin("DELETE", `/widgets/${w.id}`);
  if (made.assistant) await admin("DELETE", `/assistants/${made.assistant.id}`);
});

const shownPage = (page) => page.locator("section.page:not(.pending):not([aria-busy])");
/** The Inbox at `hash`, loaded anew. */
async function inboxAt(page, hash) {
  await page.goto("about:blank");
  await page.goto(`/admin/${hash}`);
  const shown = shownPage(page);
  await expect(shown.locator(".ib")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return shown;
}
const open = (page, cid, more = "") => inboxAt(page, `#/inbox?tab=waiting&site=${made.widgets[0].id}&groups=all${more}&c=${cid}`);
/** Answers of the server that come late: what a page shows meanwhile is then on screen for many frames. */
const late = (page, path, ms) =>
  page.route(path, async (route) => {
    if (route.request().method() === "GET") await new Promise((go) => setTimeout(go, ms));
    await route.continue().catch(() => {});
  });

/**
 * What POST `what` changes on the request `cid` (now `mode`) is heard on its events before the POST is answered. The event
 * is told here: the server's own comes when no other transaction is open, sooner or later than the answer.
 */
async function heardFirst(page, cid, what, mode) {
  let done;
  const changed = new Promise((go) => (done = go));
  let told = false;
  await page.route(`**/v1/admin/conversations/${cid}/events*`, async (route) => {
    if (told) return route.continue().catch(() => {});
    told = true;
    await changed;
    const event = { id: `evt_${cid}`, conversationId: cid, type: "conversation.updated", ts: new Date().toISOString(), data: { conversation: { id: cid, mode } } };
    await route.fulfill({ contentType: "text/event-stream", body: `: ready\nid: 1\n\nid: 2\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n` }).catch(() => {});
  });
  await page.route(`**/v1/admin/conversations/${cid}/${what}`, async (route) => {
    const response = await route.fetch();
    done();
    await new Promise((go) => setTimeout(go, 600));
    await route.fulfill({ response }).catch(() => {});
  });
}

/** From now on, on every painted frame: the place of each of `what` (a selector on the page shown), or its text (`text`). */
const watch = (page, what) =>
  page.evaluate((what) => {
    const w = (window.__steady = { on: true, seen: {} });
    const paint = new MessageChannel();
    paint.port1.onmessage = () => {
      if (!w.on) return;
      const shown = document.querySelector("section.page:not(.pending)");
      for (const [name, { at, text }] of Object.entries(what)) {
        const el = [...(shown?.querySelectorAll(at) ?? [])].find((x) => x.checkVisibility({ visibilityProperty: true }));
        const r = el?.getBoundingClientRect();
        const now = !el ? "" : text ? el.textContent.trim() : `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}×${Math.round(r.height)}`;
        const seen = (w.seen[name] ??= []);
        if (seen.at(-1) !== now) seen.push(now);
      }
      next();
    };
    const next = () => requestAnimationFrame(() => paint.port2.postMessage(0));
    next();
  }, what);
/** What each of them was in turn; the watch ends. */
const seen = (page) => page.evaluate(() => ((window.__steady.on = false), window.__steady.seen));
const PLACES = { head: { at: ".ib-head-top" }, thread: { at: ".ib-thread" }, box: { at: ".ib-composer" } };

test("a request transferred by whoever handles it, and one taken over with a reply, show no notice that it changed: the page is drawn again once and nothing moves", async ({ page }) => {
  test.setTimeout(90_000);
  const mine = await signInAs(page, "agent", { lang: "it" });
  await page.setViewportSize(LAPTOP);
  await late(page, "**/v1/admin/conversations/counts*", 800);
  const taken = { mode: "human", assignee_id: mine, assignee_name: "Agent", assigned_at: new Date() };
  const notice = { at: ".ib-pane .notice", text: true };
  /** The dialog «Trasferisci a…» of the request open, an office chosen. */
  const choose = async (shown) => {
    await shown.locator(".ib-head").getByRole("button", { name: "Trasferisci a…" }).click();
    const dialog = page.locator("dialog[open]");
    await dialog.getByLabel("Tributi").check();
    return dialog.getByRole("button", { name: "Trasferisci", exact: true });
  };
  const moved = async (shown, what) => {
    await expect(shown.locator(".ib-head-top .ib-main"), what).toHaveText("Prendi in carico", { timeout: 15_000 });
    await page.waitForTimeout(500);
    const was = await seen(page);
    expect(was.notice, `${what}: a notice about one's own transfer`).toEqual([""]);
    expect([was.head.length, was.thread.length, was.box.length], `${what}: ${JSON.stringify(was)}`).toEqual([1, 1, 1]);
  };

  // The page was already asking how the request is: the answer comes once it is transferred, before the page shows it.
  const one = await add("Avviso TARI", 30, taken);
  let shown = await open(page, one);
  let answer;
  const answered = new Promise((go) => (answer = go));
  const asked = new Promise((go) =>
    page.route(`**/v1/admin/conversations/${one}`, async (route) => {
      go();
      await answered;
      await route.continue().catch(() => {});
    }),
  );
  await asked;
  let send = await choose(shown);
  await watch(page, { ...PLACES, notice });
  const done = page.waitForResponse("**/transfer");
  await send.click();
  await done;
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  answer();
  await moved(shown, "asked before");

  // A second press on «Trasferisci» counts once: what stands there once the dialog has closed does not hear it.
  shown = await open(page, await add("Trasferita con un doppio clic", 30, taken));
  send = await choose(shown);
  const at = await send.boundingBox();
  const [x, y] = [at.x + at.width / 2, at.y + at.height / 2];
  await page.evaluate(() => {
    window.__heard = 0;
    document.querySelector("main").addEventListener("click", () => window.__heard++);
  });
  await watch(page, { ...PLACES, notice });
  await page.mouse.click(x, y);
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await page.mouse.click(x, y);
  expect(await page.evaluate(() => window.__heard), "the second press").toBe(0);
  await moved(shown, "pressed twice");
  await page.waitForTimeout(1100);
  await page.mouse.click(x, y);
  expect(await page.evaluate(() => window.__heard), "a later press").toBe(1);

  // The change is heard before the server answers.
  const two = await add("Ricevuta non arrivata", 29, taken);
  await heardFirst(page, two, "transfer", "assistant");
  shown = await open(page, two);
  send = await choose(shown);
  const countDrawn = () =>
    page.evaluate(() => {
      window.__drawn = 0;
      new MutationObserver((all) => all.forEach((m) => (window.__drawn += [...m.addedNodes].filter((n) => n.matches?.(".page")).length))).observe(document.querySelector("main"), { childList: true });
    });
  await countDrawn();
  await watch(page, { ...PLACES, notice });
  await send.click();
  await moved(shown, "heard first");
  const drawn = () => page.evaluate(() => window.__drawn);
  expect(await drawn(), "times the page was drawn again").toBe(1);

  const three = await add("Cambio di residenza", 28);
  await heardFirst(page, three, "reply", "human");
  shown = await open(page, three);
  await countDrawn();
  await shown.locator(".ib-input").fill("Buongiorno, la aiuto io.");
  await watch(page, { notice, thread: PLACES.thread });
  await shown.getByRole("button", { name: "Invia" }).click();
  await expect(shown.locator(".ib-head-top .ib-main")).toHaveText("Segna come risolta", { timeout: 15_000 });
  const was = await seen(page);
  expect(was.notice, "a notice about one's own reply").toEqual([""]);
  expect(await drawn(), "times the page was drawn again").toBe(1);
  expect(was.thread.length, JSON.stringify(was.thread)).toBe(1);
});

test("what a colleague changes while one writes is said over the messages: the header, the messages and the reply box stay where they are", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  for (const size of [LAPTOP, PHONE]) {
    await page.setViewportSize(size);
    const cid = await add("Richiesta seguita da due persone", 30);
    const shown = await open(page, cid);
    await shown.locator(".ib-input").fill("Sto scrivendo");
    await watch(page, PLACES);
    await change(cid, { mode: "human", assignee_id: made.colleague, assignee_name: "Collega", assigned_at: new Date() });
    const notice = shown.locator(".ib-stale");
    await expect(notice, `${size.width}`).toContainText(/Nel frattempo Collega( \S\.)? ha preso in carico la richiesta\./, { timeout: 20_000 });
    await expect(notice).toBeInViewport({ ratio: 1 });
    await page.waitForTimeout(300);
    const was = await seen(page);
    expect([was.head.length, was.thread.length, was.box.length], `${size.width}: ${JSON.stringify(was)}`).toEqual([1, 1, 1]);
    await expectAccessible(page, { include: ".ib-head-top" });
    await notice.getByRole("button", { name: "Mostra la versione aggiornata" }).click();
    await expect(notice).toHaveCount(0);
    await expect(shown.locator(".ib-input")).toHaveValue("Sto scrivendo");
    await shown.locator(".ib-input").fill("");
  }
});

for (const [size, name, then] of [
  [LAPTOP, "a laptop", "Restituisci all'assistente"],
  [PHONE, "a phone", "Segna come risolta"],
]) {
  test(`on ${name} a second press on «Prendi in carico» counts once, whatever button takes its place; a later one works, and so do the other buttons`, async ({ page }) => {
    test.setTimeout(90_000);
    const mine = await signInAs(page, "agent", { lang: "it" });
    await page.setViewportSize(size);
    for (const gap of [80, 250, 400, 600, 900]) {
      const cid = await add("Presa con un doppio clic", 30);
      const shown = await open(page, cid);
      const at = await shown.locator(".ib-head").getByRole("button", { name: "Prendi in carico" }).boundingBox();
      const [x, y] = [at.x + at.width / 2, at.y + at.height / 2];
      await page.mouse.click(x, y);
      await page.waitForTimeout(gap);
      await page.mouse.click(x, y);
      await expect(shown.locator(".ib-head-top .ib-main"), `${gap} ms`).toHaveText("Segna come risolta");
      await page.waitForTimeout(400);
      expect(await state(cid), `${gap} ms`).toEqual({ mode: "human", assignee_id: mine, handoff_resolved_at: null });
      // The reply box keeps the focus the first press gave it.
      await expect(shown.locator(".ib-input"), `${gap} ms`).toBeFocused();
    }
    // Pressed on purpose, a moment later: what the button says.
    const cid = await add("Presa e poi lasciata", 30);
    const shown = await open(page, cid);
    await shown.locator(".ib-head").getByRole("button", { name: "Prendi in carico" }).click();
    await expect(shown.locator(".ib-head-top .ib-main")).toHaveText("Segna come risolta");
    // Another place answers at once.
    await shown.locator(".ib-head").getByRole("button", { name: "Trasferisci a…" }).click();
    await expect(page.locator("dialog[open]")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(1100);
    await shown.locator(".ib-head").getByRole("button", { name: then }).click();
    await expect.poll(async () => (await state(cid)).mode).toBe("assistant");
    // Another request opened at once: its «Prendi in carico», on the same place, answers to the first press.
    const [first, second] = [await add("Presa per prima", 30), await add("Presa subito dopo", 29)];
    await open(page, first);
    for (const one of [first, second]) {
      if (one === second) await page.evaluate((c) => (location.hash = location.hash.replace(/c=[^&]+/, `c=${c}`)), second);
      await page.locator(`section.page:not(.pending)[data-route$="c=${one}"] .ib-head`).getByRole("button", { name: "Prendi in carico" }).click();
      await expect.poll(async () => (await state(one)).assignee_id, { message: one === first ? "the first" : "the second" }).toBe(mine);
    }
  });
}

test("after «Restituisci all'assistente» the focus is on the request's title, on a laptop and on a phone", async ({ page }) => {
  const mine = await signInAs(page, "agent", { lang: "it" });
  for (const size of [LAPTOP, PHONE]) {
    await page.setViewportSize(size);
    const cid = await add("Restituita all'assistente", 30, { mode: "human", assignee_id: mine, assignee_name: "Agent", assigned_at: new Date() });
    const shown = await open(page, cid);
    await expect(shown.locator(".ib-head-top .ib-main"), `${size.width} px`).toHaveText("Segna come risolta");
    await pressAction(shown, "Restituisci all'assistente");
    await expect(shown.locator(".ib-head-top .ib-main"), `${size.width} px`).toHaveText("Prendi in carico", { timeout: 15_000 });
    await expect(shown.locator(".ib-head-top h2"), `${size.width} px`).toBeFocused();
    expect((await state(cid)).mode, `${size.width} px`).toBe("assistant");
  }
});

for (const [size, name] of [
  [LAPTOP, "a laptop"],
  [PHONE, "a phone"],
]) {
  test(`on ${name} a message that comes in while one reads further up moves nothing: a button counts it and goes to it, also after «Prendi in carico» and a colleague's change`, async ({ page }) => {
    test.setTimeout(120_000);
    await signInAs(page, "agent", { lang: "it" });
    await page.setViewportSize(size);
    const cid = await add("Conversazione da rileggere", 30, { messages: 40 });
    const shown = await open(page, cid);
    const more = shown.locator(".ib-newmsg");
    const line = shown.locator(".ib-msg", { hasText: "Messaggio 12 allo sportello." });
    // Where the newest is read, a new one comes in sight and nothing counts it.
    await writes(cid, "Scrivo ancora.");
    await expect(shown.locator(".ib-msg", { hasText: "Scrivo ancora." })).toBeInViewport({ ratio: 1, timeout: 15_000 });
    await expect(more).toBeHidden();
    await line.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(300);
    const at = async () => Math.round((await line.boundingBox()).y);
    const y = await at();
    await watch(page, { read: { at: ".ib-msg:nth-of-type(13)" } });
    await writes(cid, "Ho anche il modulo.");
    await expect(more).toHaveText("1 nuovo messaggio ↓", { timeout: 15_000 });
    await writes(cid, "E la fototessera.");
    await expect(more).toHaveText("2 nuovi messaggi ↓", { timeout: 15_000 });
    await expect(more).toBeInViewport({ ratio: 1 });
    expect(await more.evaluate((b) => ((r) => (r.selectNodeContents(b), r.getClientRects().length))(document.createRange())), "lines of the button").toBe(1);
    const read = (await seen(page)).read;
    expect(read, "the line read, frame by frame").toHaveLength(1);
    await expectAccessible(page, { include: ".ib-composer" });

    // One's own action: the greeting it writes is not counted, what is still to read is.
    await shown.locator(".ib-head").getByRole("button", { name: "Prendi in carico" }).click();
    await expect(shown.locator(".ib-head-top .ib-main")).toHaveText("Segna come risolta");
    await expect(more).toHaveText("2 nuovi messaggi ↓");
    expect(Math.abs((await at()) - y), "after «Prendi in carico»").toBeLessThanOrEqual(1);
    // A colleague's change, with nobody writing: the page is drawn again where it was read.
    await page.evaluate(() => document.activeElement.blur());
    await change(cid, { assignee_id: made.colleague, assignee_name: "Collega", assigned_at: new Date(Date.now() + 1000) });
    await expect(shown.locator(".ib-head-wait")).toContainText("Collega", { timeout: 20_000 });
    await expect(more).toHaveText("2 nuovi messaggi ↓");
    expect(Math.abs((await at()) - y), "after a colleague's change").toBeLessThanOrEqual(1);

    await more.click();
    await expect(more).toBeHidden();
    for (const text of ["Ho anche il modulo.", "E la fototessera."]) await expect(shown.locator(".ib-msg", { hasText: text })).toBeInViewport({ ratio: 1 });
  });
}

test("taking a request over keeps the header's height, two rows of buttons at most and the other buttons in their place, at every width, in the installation's frame too; on a phone «Trasferisci a…» stays where it was", async ({ page, request }) => {
  test.setTimeout(180_000);
  await api(request)("PATCH", "/settings/console-frame", FRAME);
  const words = { it: ["Prendi in carico", "Trasferisci a…", "Segna come risolta", "Restituisci all'assistente"], en: ["Take over", "Transfer to…", "Resolve", "Hand back to assistant"], zh: ["接管", "转给…", "标为已解决", "交还给助手"] };
  await signInAs(page, "agent", { lang: "it" });
  const cid = await add("Avviso TARI", 30);
  const read = (shown, names) =>
    shown.locator(".ib-head").evaluate((head, names) => {
      // On a phone the header goes by with the messages (inbox.css): its places are those in the conversation.
      const [phone, pane] = [innerWidth <= 900, head.closest(".ib-pane").getBoundingClientRect().y];
      const box = (el) => el && ((r) => [Math.round(r.x), Math.round(r.y - (phone ? pane : 0))].join())(el.getBoundingClientRect());
      const buttons = [...head.querySelectorAll(".ib-buttons > .btn")].filter((b) => b.checkVisibility());
      const of = (name) => buttons.find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
      return { height: Math.round(head.getBoundingClientRect().height), rows: new Set(buttons.map((b) => Math.round(b.getBoundingClientRect().y))).size, transfer: box(of(names[1])), resolve: box(of(names[2])) };
    }, names);
  try {
    for (const lang of ["it", "en", "zh"]) {
      await page.evaluate((l) => localStorage.setItem("m-ai-a-admin-lang", l), lang);
      const names = words[lang];
      for (const width of lang === "it" ? [1920, 1509, 1408, 1366, 1280, 1100, 1024, 944, 919, 905, 900, 390] : [1408, 919, 390]) {
        await page.setViewportSize({ width, height: 790 });
        await change(cid, { mode: "assistant", assignee_id: null, assignee_name: null, assigned_at: null });
        const shown = await open(page, cid);
        const what = `${lang}, ${width} px`;
        const before = await read(shown, names);
        await shown.locator(".ib-head").getByRole("button", { name: names[0] }).click();
        const phone = width <= 900;
        if (phone) await expect(shown.locator(".ib-head-top .ib-main"), what).toHaveText(names[2]);
        else await expect(shown.locator(".ib-head").getByRole("button", { name: names[3] }), what).toBeVisible();
        const after = await read(shown, names);
        expect(before.rows, what).toBeLessThanOrEqual(phone ? 1 : 2);
        for (const button of phone ? ["transfer"] : ["transfer", "resolve"]) expect(before[button], `${what}: ${button}`).toBeTruthy();
        // On a phone the next step comes first: Resolve comes there, the other button keeps its place.
        if (phone) before.resolve = after.resolve;
        expect(after, what).toEqual(before);
      }
    }
  } finally {
    await api(request)("PATCH", "/settings/console-frame", NO_FRAME);
  }
});

test("a row is as tall as what it says, with no empty line in it or under it, and keeps its height when the request is taken over", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  await page.setViewportSize(LAPTOP);
  const titles = ["Avviso TARI", "Pratica SCIA", "Iscrizione alla mensa scolastica per l'anno prossimo: quali documenti servono", "Orari"];
  const reasons = ["Vorrei un operatore", "Vorrei parlare con una persona dell'ufficio perché la domanda risulta incompleta e non so come proseguire", "Vorrei un operatore", "Chiedo aiuto"];
  const ids = [];
  for (const [i, title] of titles.entries()) ids.push(await add(title, 60 - i, { reason: reasons[i] }));
  await page.goto("about:blank");
  await page.goto(`/admin/#/inbox?tab=waiting&groups=all&q=&c=${ids[0]}`);
  const shown = shownPage(page);
  const read = () =>
    shown.locator(".ib-list").evaluate((list, ids) => {
      const rows = ids.map((x) => list.querySelector(`.ib-item[data-id="${x}"]`));
      const box = (el) => el.getBoundingClientRect();
      // Where what is written ends: its box may be taller.
      const end = (el) => {
        const written = document.createRange();
        written.selectNodeContents(el);
        return Math.min(box(el).bottom, box(written).bottom);
      };
      return {
        heights: rows.map((r) => Math.round(box(r).height)),
        // From the title to what was asked, from that to the channel, and from the channel to the row's end.
        gaps: rows.map((r) => Math.round(box(r.querySelector(".ib-line2")).top - end(r.querySelector(".ib-title")))),
        channel: rows.map((r) => Math.round(box(r.querySelector(".ib-line3")).top - end(r.querySelector(".ib-line2")))),
        ends: rows.map((r) => Math.round(box(r).bottom - box(r.querySelector(".ib-line3")).bottom)),
      };
    }, ids);
  await expect(shown.locator(`.ib-item[data-id="${ids[3]}"]`)).toHaveCount(1);
  const before = await read();
  // A row of three lines of text for one with a long title or a long question, of two for the others.
  expect(before.heights[1], `rows of ${before.heights}`).toBeGreaterThan(before.heights[0] + 10);
  expect(before.heights[2], `rows of ${before.heights}`).toBeGreaterThan(before.heights[0] + 10);
  expect(before.heights[3], `rows of ${before.heights}`).toBe(before.heights[0]);
  for (const at of ["gaps", "channel", "ends"]) expect(Math.max(...before[at]) - Math.min(...before[at]), `${at}: ${before[at]}`).toBeLessThanOrEqual(1);
  await watch(page, { next: { at: `.ib-item[data-id="${ids[1]}"]` }, last: { at: `.ib-item[data-id="${ids[3]}"]` } });
  await shown.locator(".ib-head").getByRole("button", { name: "Prendi in carico" }).click();
  await expect(shown.locator(".ib-item.current .ib-by")).toHaveText("Tu");
  await page.waitForTimeout(300);
  const was = await seen(page);
  expect([was.next.length, was.last.length], JSON.stringify(was)).toEqual([1, 1]);
  const after = await read();
  expect(after.heights).toEqual(before.heights);
  for (const at of ["gaps", "channel", "ends"]) after[at].forEach((n, i) => expect(Math.abs(n - before[at][i]), `${at}: ${before[at]}, then ${after[at]}`).toBeLessThanOrEqual(1));
});

test("with only one's own offices shown, an empty view or filter says so and how many there are in all; «Assegnate a me» says none anywhere", async ({ page, request }) => {
  await page.setViewportSize(LAPTOP);
  const mine = await signInAs(page, "agent", { lang: "it" });
  const admin = api(request);
  const t = (await admin("GET", "/teams")).teams.find((x) => x.id === made.teams[0].id);
  await admin("PUT", `/teams/${t.id}`, { name: t.name, description: t.description, hours: t.hours, contacts: t.contacts, memberIds: [made.colleague, mine], revision: t.revision });
  // The answers of a day with nothing for one's own offices, and some for the others.
  await page.route(/\/v1\/admin\/conversations\?/, (r) => (new URL(r.request().url()).searchParams.get("team") === "mine" ? r.fulfill({ json: { items: [], nextCursor: null } }) : r.continue()));
  await page.route(/\/v1\/admin\/conversations\/counts/, (r) => {
    const own = new URL(r.request().url()).searchParams.get("team") === "mine";
    const n = (x) => (own ? 0 : x);
    return r.fulfill({ json: { waiting: n(4), unanswered: n(1), mine: 0, active: n(3), resolved: n(12), staleHours: 24, waitingBySite: {} } });
  });
  for (const [hash, text, all] of [
    ["tab=waiting", "Nessuno in attesa nei tuoi uffici.", "Tutti gli uffici (4)"],
    ["tab=active", "Nessuna richiesta in corso nei tuoi uffici.", "Tutti gli uffici (3)"],
    ["tab=resolved", "Nessuna richiesta risolta nei tuoi uffici negli ultimi 30 giorni.", "Tutti gli uffici (12)"],
    [`tab=active&site=${made.widgets[0].id}`, "Nessuna richiesta nei tuoi uffici con questi filtri.", "Tutti gli uffici (3)"],
    ["tab=mine", "Nessuna richiesta assegnata a te, in nessun ufficio.", null],
  ]) {
    const shown = await inboxAt(page, `#/inbox?${hash}&team=mine`);
    await expect(shown.locator(".ib-empty > span"), hash).toHaveText(text);
    if (all) await expect(shown.locator(".ib-empty > .btn"), hash).toHaveText(all);
    else await expect(shown.locator(".ib-empty > .btn"), hash).toBeHidden();
  }
  // Every office shown: nothing left out, nothing said about offices.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  const shown = await inboxAt(page, "#/inbox?tab=active&q=nessuna-con-questo-testo&groups=all");
  await expect(shown.locator(".ib-empty > span")).toHaveText("Nessuna richiesta con questi filtri.");
});

test("a request opened by its address on a slow connection shows once, in its place, at its newest message", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  const cid = await add("Aperta dal suo indirizzo", 30, { messages: 30 });
  await late(page, /\/v1\/admin\/(conversations|me\/presence|saved-replies|widgets|assistants)/, 500);
  for (const size of [LAPTOP, PHONE]) {
    await page.setViewportSize(size);
    await page.goto("about:blank");
    // From the page's first frame.
    await page.addInitScript(() => {
      const w = (window.__opened = []);
      const read = () => {
        const [box, last] = [".ib", ".ib-msg:last-child"].map((s) => document.querySelector(`section.page:not(.pending) ${s}`));
        const y = (el) => (el?.checkVisibility({ visibilityProperty: true }) ? Math.round(el.getBoundingClientRect().top) : null);
        const now = `${y(box)} ${y(last)}`;
        if (w.at(-1)?.join(" ") !== now) w.push([y(box), y(last)]);
        requestAnimationFrame(read);
      };
      requestAnimationFrame(read);
    });
    await page.goto(`/admin/#/inbox?tab=waiting&site=${made.widgets[0].id}&groups=all&c=${cid}`);
    const shown = shownPage(page);
    await expect(shown.locator(".ib-msg").last()).toBeInViewport({ ratio: 1, timeout: 20_000 });
    await page.waitForTimeout(500);
    const was = (await page.evaluate(() => window.__opened)).filter(([box]) => box !== null);
    expect(new Set(was.map(([box]) => box)).size, `${size.width} px, the box: ${JSON.stringify(was)}`).toBe(1);
    expect(new Set(was.map(([, last]) => last).filter((y) => y !== null)).size, `${size.width} px, its newest message: ${JSON.stringify(was)}`).toBe(1);
  }
});

test("«Filtri» opens over the list, which does not move, and stays open while one chooses in it; Escape and a click elsewhere close it", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  for (let i = 0; i < 6; i++) await add(`Richiesta ${i + 1}`, 60 - i, { widget: i % 2 });
  for (const size of [LAPTOP, { width: 1093, height: 614 }, PHONE]) {
    await page.setViewportSize(size);
    const shown = await inboxAt(page, "#/inbox?tab=waiting&groups=all");
    const [button, box] = [shown.locator(".ib-filters-btn"), shown.locator(".ib-filters")];
    await expect(shown.locator(".ib-item").first()).toBeVisible();
    await watch(page, { row: { at: ".ib-item" }, list: { at: ".ib-list" }, search: { at: ".ib-search" } });
    await button.click();
    await expect(box).toBeInViewport({ ratio: 1 });
    await page.waitForTimeout(100);
    const was = await seen(page);
    expect([was.row.length, was.list.length, was.search.length], `${size.width}: ${JSON.stringify(was)}`).toEqual([1, 1, 1]);
    await expectAccessible(page, { include: ".ib-listpane" });
    const channel = box.getByLabel("Canale");
    await channel.focus();
    await channel.selectOption({ label: "Sito fermo" });
    await expect(button).toHaveText("Filtri (1)");
    await expect(box).toBeVisible();
    await expect(channel).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(box).toBeHidden();
    await expect(button).toBeFocused();
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await button.click();
    await expect(box).toBeVisible();
    await page.mouse.click(size.width - 4, 4);
    await expect(box).toBeHidden();
  }
});

test("on a phone «Indietro» goes back to the list where it was left, the focus on the request that was open", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  await page.setViewportSize(PHONE);
  const ids = [];
  for (let i = 0; i < 16; i++) ids.push(await add(`Richiesta in fondo ${i + 1}`, 60 - i, { messages: 20 }));
  const shown = await inboxAt(page, `#/inbox?tab=waiting&site=${made.widgets[0].id}&groups=all`);
  const row = shown.locator(`.ib-item[data-id="${ids[11]}"]`);
  await row.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(200);
  const y = Math.round((await row.boundingBox()).y);
  for (const how of ["the button", "the browser"]) {
    await row.locator(".ib-open").click();
    await expect(shown.locator(".ib-msg").last()).toBeInViewport({ timeout: 15_000 });
    await watch(page, { row: { at: `.ib-item[data-id="${ids[11]}"]` } });
    if (how === "the button") await shown.locator(".ib-back").click();
    else await page.goBack();
    await expect(row, how).toBeInViewport({ ratio: 1 });
    await page.waitForTimeout(200);
    const was = (await seen(page)).row.filter(Boolean);
    expect(was, `${how}: ${was}`).toHaveLength(1);
    expect(Math.abs((await row.boundingBox()).y - y), how).toBeLessThanOrEqual(1);
    await expect(row.locator(".ib-open"), how).toBeFocused();
  }
});

test("choosing a view, a channel or an office keeps the focus on it, or on the button of the views; a search goes on being typed while the list is read", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  for (const [i, title] of ["Carta d'identità", "Carta geografica", "Residenza"].entries()) await add(title, 60 - i, { widget: i % 2 });
  await page.setViewportSize(LAPTOP);
  let shown = await inboxAt(page, "#/inbox?tab=waiting&groups=all");
  for (const at of ['[data-view="active"]', '[data-view="waiting"]', `[data-site="${made.widgets[0].id}"]`, '[data-team="mine"]', '[data-team="all"]']) {
    await shown.locator(`.ib-rail ${at}`).focus();
    await page.keyboard.press("Enter");
    // Drawn again: the choice is the one of the page shown.
    await expect(shown.locator(`.ib-rail ${at}.current`), at).toBeFocused();
  }
  await page.setViewportSize({ width: 1093, height: 614 });
  shown = await inboxAt(page, "#/inbox?tab=waiting&groups=all");
  await shown.locator(".ib-views-btn").click();
  await shown.locator('.ib-rail [data-view="active"]').click();
  await expect(shown.locator(".ib-views-btn")).toContainText("In corso");
  await expect(shown.locator(".ib-views-btn")).toBeFocused();

  // Typed with a pause in the middle, the list slow to come: nothing typed is lost, and the list is the whole text's.
  await page.setViewportSize(LAPTOP);
  shown = await inboxAt(page, "#/inbox?tab=waiting&groups=all");
  await late(page, /\/v1\/admin\/conversations\?/, 700);
  await shown.locator(".ib-search").click();
  await page.keyboard.type("carta");
  await page.waitForTimeout(700);
  await page.keyboard.type(" d'identità", { delay: 60 });
  await expect(page).toHaveURL(/q=carta(\+|%20)d(%27|')identit/, { timeout: 15_000 });
  await expect(shown.locator(".ib-item .ib-title")).toHaveText(["Carta d'identità"], { timeout: 15_000 });
  await expect(shown.locator(".ib-search")).toHaveValue("carta d'identità");
  await expect(shown.locator(".ib-search")).toBeFocused();
});

test("a search on a list that takes six seconds to read keeps the cursor, and what is typed after goes on", async ({ page }) => {
  test.setTimeout(90_000);
  await signInAs(page, "agent", { lang: "it" });
  for (const [i, title] of ["Carta d'identità", "Carta geografica", "Residenza"].entries()) await add(title, 60 - i, { widget: i % 2 });
  await page.setViewportSize(LAPTOP);
  const shown = await inboxAt(page, "#/inbox?tab=waiting&groups=all");
  await late(page, /\/v1\/admin\/conversations\?/, 6000);
  await shown.locator(".ib-search").click();
  await page.keyboard.type("carta");
  await expect(shown.locator(".ib-item")).toHaveCount(2, { timeout: 20_000 });
  await expect(shown.locator(".ib-search")).toBeFocused();
  await page.keyboard.type(" geo");
  await expect(shown.locator(".ib-search")).toHaveValue("carta geo");
  await expect(shown.locator(".ib-item .ib-title")).toHaveText(["Carta geografica"], { timeout: 20_000 });
  await expect(shown.locator(".ib-search")).toBeFocused();
});

/** The hours closed until `opensAt`; alerts not asked yet: the two lines an operator finds over the list. */
async function withNotices(page, opensAt = new Date(Date.now() + 5 * 24 * 60 * MIN).toISOString()) {
  await page.addInitScript(() => Object.defineProperty(Notification, "permission", { configurable: true, get: () => "default" }));
  await page.route("**/v1/admin/operator-hours", async (r) => {
    const response = await r.fetch();
    const now = await response.json();
    await r.fulfill({ response, json: { ...now, hours: { ...now.hours, timeZone: "Europe/Rome", outsideHours: "message" }, status: { open: false, opensAt, closesAt: null } } });
  });
}
const SMALL_PHONE = { width: 360, height: 640 };
const HALF = { width: 950, height: 990 };
/** The same window with the screen at 125 %. */
const HALF_ENLARGED = { width: 760, height: 790 };

test("a view with no request has no search and no filters over it, and says so near the top; the first request brings them back and moves nothing that stays", async ({ page }) => {
  test.setTimeout(120_000);
  await withNotices(page);
  // Whoever may read the hours.
  await signInAs(page, "admin", { lang: "it" });
  let empty = true;
  await page.route(/\/v1\/admin\/conversations\?/, (r) => (empty ? r.fulfill({ json: { items: [], nextCursor: null } }) : r.continue()));
  await add("La prima richiesta", 1);
  for (const size of [SMALL_PHONE, PHONE, HALF_ENLARGED, HALF, LAPTOP]) {
    empty = true;
    await page.setViewportSize(size);
    const shown = await inboxAt(page, "#/inbox?tab=waiting&groups=all");
    const what = `${size.width} px`;
    const says = shown.locator(".ib-empty");
    await expect(says, what).toHaveText(/^Nessuno in attesa\./);
    await expect(shown.locator(".ib-search"), what).toBeHidden();
    await expect(shown.locator(".ib-filters-btn"), what).toBeHidden();
    // The other views stay a click away.
    await expect(size === LAPTOP ? shown.locator('.ib-rail [data-view="active"]') : shown.locator(".ib-views-btn"), what).toBeVisible();
    const [head, line] = [await shown.locator(".ib-listhead").boundingBox(), await says.locator("span").first().boundingBox()];
    expect(line.y - head.y - head.height, `${what}: from the head of the list to what it says`).toBeLessThanOrEqual(48);
    // Said once: the column beside it is empty, no view or title has a «0», and «Risolte» alone may have a number.
    await expect(shown.locator(".ib-none"), what).toBeHidden();
    expect(await shown.locator('.ib-listtitle .muted, .ib-views-btn .muted, .ib-view:not([data-view="resolved"]) .ib-count').allTextContents(), what).not.toContain("0");
    await expectAccessible(page, { include: ".ib-listpane" });
    await watch(page, { title: { at: size === LAPTOP ? ".ib-listtitle h2" : ".ib-views-btn" }, bell: { at: ".ib-bell" }, offer: { at: ".ib-alerts-offer" }, hours: { at: ".ib-listhead > .notice.warn" } });
    empty = false;
    // A reading already on its way still finds it empty: asked again until the request is there.
    await expect(async () => {
      await readAgain(page);
      await expect(shown.locator(".ib-item").first(), what).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 30_000 });
    await expect(shown.locator(".ib-search"), what).toBeVisible();
    await expect(shown.locator(".ib-filters-btn"), what).toBeVisible();
    // The other column says what to do with it, near the top.
    if (size.width > 900) {
      const [pane, sign] = [await shown.locator(".ib-pane").boundingBox(), await shown.locator(".ib-none > .icon").boundingBox()];
      expect(sign.y - pane.y, `${what}: from the top of the other column to what it says`).toBeLessThanOrEqual(100);
    }
    const was = await seen(page);
    for (const [name, places] of Object.entries(was)) expect(places, `${what}, ${name}`).toHaveLength(1);
  }
  // A search or a filter that finds nothing keeps what one searches with.
  for (const by of ["tab=waiting&groups=all&q=nessuna-con-questo-testo", `tab=active&groups=all&site=${made.widgets[0].id}`]) {
    const shown = await inboxAt(page, `#/inbox?${by}`);
    await expect(shown.locator(".ib-empty"), by).toBeVisible();
    await expect(shown.locator(".ib-search"), by).toBeVisible();
    await expect(shown.locator(".ib-filters-btn"), by).toBeVisible();
  }
  // Emptied again, the search one is using stays under one's fingers, also once they are off it.
  empty = true;
  const shown = await inboxAt(page, "#/inbox?tab=waiting&groups=all&q=nessuna-con-questo-testo");
  await shown.locator(".ib-search").fill("");
  await expect(page).not.toHaveURL(/q=/);
  await expect(shown.locator(".ib-empty")).toHaveText(/^Nessuno in attesa\./);
  await expect(shown.locator(".ib-search")).toBeFocused();
  await shown.locator(".ib-search").blur();
  await readAgain(page);
  await page.waitForTimeout(500);
  await expect(shown.locator(".ib-search")).toBeVisible();
});

test("over the list the alerts are offered on one line and the closed hours said in two at most; on a phone they end where the cards end; with a mouse «Attiva» is as tall as the controls under it, and an icon says its name in the console's own hint", async ({ page }) => {
  await withNotices(page);
  await signInAs(page, "admin", { lang: "it" });
  await add("Richiesta di appuntamento per la carta d'identità", 5);
  for (const size of [SMALL_PHONE, PHONE]) {
    await page.setViewportSize(size);
    const shown = await inboxAt(page, "#/inbox?tab=waiting&groups=all");
    const what = `${size.width} px`;
    const box = async (at) => {
      const b = await shown.locator(at).first().boundingBox();
      return { ...b, right: b.x + b.width, middle: b.y + b.height / 2 };
    };
    const offer = shown.locator(".ib-alerts-offer");
    await expect(offer.locator(".ib-offer-text"), what).toHaveText("Avvisi per le nuove richieste");
    const [turnOn, cross] = [offer.getByRole("button", { name: "Attiva", exact: true }), offer.getByRole("button", { name: "Chiudi" })];
    const [t, a, x, o] = [await box(".ib-offer-text"), await turnOn.boundingBox(), await cross.boundingBox(), await offer.boundingBox()];
    for (const b of [a, x]) expect(Math.abs(b.y + b.height / 2 - t.middle), `${what}: on one line`).toBeLessThanOrEqual(1);
    expect(o.height, what).toBeLessThanOrEqual(56);
    const lines = await shown.locator(".ib-listhead > .notice.warn").evaluate((el) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      return new Set([...r.getClientRects()].map((c) => Math.round(c.bottom / 6))).size;
    });
    expect(lines, `${what}: the closed hours`).toBeLessThanOrEqual(2);
    // One right edge, one line: the arrow of «Filtri», the notices, the cards. The bell waits until the offer is gone (1.0.58).
    await expect(shown.locator(".ib-bell"), what).toBeHidden();
    const [views, search, filters, card] = [await box(".ib-views-btn"), await box(".ib-search"), await box(".ib-filters-btn"), await box(".ib-item")];
    expect(Math.abs(filters.middle - search.middle), what).toBeLessThanOrEqual(1);
    expect(Math.abs(o.x + o.width - card.right), `${what}: the offer`).toBeLessThanOrEqual(1);
    expect(Math.abs(views.right - search.right), `${what}: the fields`).toBeLessThanOrEqual(1);
    // No frame in a frame: a card is as wide as the page's title over it.
    const [wide, room] = await shown.evaluate((page) => [".ib-item", ".page-head"].map((at) => page.querySelector(at).getBoundingClientRect().width));
    expect(Math.abs(wide - room), what).toBeLessThanOrEqual(1);
  }
  const shown = shownPage(page);
  // A window half the screen, with a mouse (for a finger: inbox-pick-phone.spec.js).
  await page.setViewportSize(HALF_ENLARGED);
  const tall = async (at) => (await shown.locator(at).boundingBox()).height;
  expect(await tall(".ib-alerts-offer>.btn")).toBeLessThanOrEqual((await tall(".ib-views-btn")) + 1);
  const hint = page.locator(".tip:popover-open");
  const hinted = async (icon, name) => {
    await icon.hover();
    await expect(hint).toHaveText(name);
    await expect(icon).not.toHaveAttribute("title");
    await expect(icon).toHaveAccessibleName(name);
  };
  await hinted(page.locator(".mobilebar .help-open"), "Aiuto");
  await hinted(shown.locator(".ib-alerts-offer>.ib-x"), "Chiudi");
  // Refused by the browser: said under the line, and the offer stays.
  await page.evaluate(() => (Notification.requestPermission = async () => "default"));
  await shown.locator(".ib-alerts-offer").getByRole("button", { name: "Attiva", exact: true }).click();
  await expect(shown.locator(".ib-offer-note")).toHaveText("Il browser non ha consentito le notifiche. Riprova e scegli Consenti.");
  await expect(shown.locator(".ib-alerts-offer")).toBeVisible();
  // Closed: not offered again.
  await shown.locator(".ib-alerts-offer").getByRole("button", { name: "Chiudi" }).click();
  await expect(shown.locator(".ib-alerts-offer")).toHaveCount(0);
  // The bell in its place: on the views' line, its sign where the cards end.
  const [bell, views, card] = await Promise.all([".ib-bell .icon", ".ib-views-btn", ".ib-item"].map((at) => shown.locator(at).first().boundingBox()));
  expect(Math.abs(bell.y + bell.height / 2 - views.y - views.height / 2)).toBeLessThanOrEqual(1);
  expect(Math.abs(bell.x + bell.width - card.x - card.width)).toBeLessThanOrEqual(3);
  await hinted(shown.locator(".ib-bell"), /^Avvisi: /);
  await expect((await inboxAt(page, "#/inbox?tab=waiting&groups=all")).locator(".ib-alerts-offer")).toHaveCount(0);
});

test("in a window of 950 px, or of 760, the page is one box, and the availability, the alerts and the quick replies are in one panel behind the list's title, each with its sign", async ({ page, request }) => {
  await signInAs(page, "admin", { lang: "it" });
  await add("Avviso TARI", 5);
  try {
    for (const [size, frame] of [[HALF, NO_FRAME], [HALF, FRAME], [HALF_ENLARGED, FRAME]]) {
      await page.setViewportSize(size);
      await api(request)("PATCH", "/settings/console-frame", frame);
      const shown = await inboxAt(page, "#/inbox?tab=waiting&groups=all");
      const names = ["Disponibile", "Avvisi", "Senza risposta dopo", "Risposte rapide"];
      const rail = shown.locator(".ib-rail");
      await expect(rail).toBeHidden();
      // The list and the conversation fill the one box there is; where only one of them shows, there is none.
      if (size === HALF_ENLARGED) expect(await shown.locator(".ib-listpane").evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe("0px");
      const boxes = size === HALF_ENLARGED ? { top: [], bottom: [], left: 0, right: 0, side: 0 } : await shown.locator(".ib").evaluate((ib) => {
        const r = (el) => el.getBoundingClientRect();
        const [b, l, p] = [r(ib), r(ib.querySelector(".ib-listpane")), r(ib.querySelector(".ib-pane"))];
        return { top: [l.top - b.top, p.top - b.top], bottom: [b.bottom - l.bottom, b.bottom - p.bottom], left: l.left - b.left, right: b.right - p.right, side: p.left - l.right };
      });
      for (const gap of [...boxes.top, ...boxes.bottom, boxes.left, boxes.right, boxes.side]) expect(Math.abs(gap), JSON.stringify(boxes)).toBeLessThanOrEqual(1.5);
      await shown.locator(".ib-views-btn").click();
      const foot = shown.locator(".ib-rail-foot");
      await expect(foot).toBeInViewport({ ratio: 1 });
      for (const name of names) await expect(foot.getByText(name, { exact: true }), name).toBeVisible();
      await expect(foot.locator(".ib-foot-link").filter({ has: page.locator(".icon") })).toHaveCount(names.length);
      // The panel begins where its button does, however wide the button is.
      for (const width of [size.width, 740, 768, 1000]) {
        await page.keyboard.press("Escape");
        await expect(rail).toBeHidden();
        await page.setViewportSize({ ...size, width });
        await shown.locator(".ib-views-btn").click();
        await expect(rail).toBeVisible();
        expect((await rail.boundingBox()).x - (await shown.locator(".ib-views-btn").boundingBox()).x, `${width} px`).toBeCloseTo(0, 0);
      }
      await page.keyboard.press("Escape");
      await expect(rail).toBeHidden();
    }
  } finally {
    await api(request)("PATCH", "/settings/console-frame", NO_FRAME);
  }
});
