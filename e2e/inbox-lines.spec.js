// Nothing cut and no empty line in the Inbox: a row keeps the lines it was drawn with, whatever comes into them; a
// request with one button has its title beside it and its facts whole, and one that waits for nobody says its channel; on a
// phone one line parts the head from the messages; «Invia» ends the reply box's row at every width; and under the notice of
// a new version the Inbox still ends inside the window. That a request is late is said by a sign with its words.
import { randomBytes } from "node:crypto";
import { expect, readAgain, seed, signInAs, test, withTestDatabase } from "./helpers.js";
import { upgradable } from "./upgrade.js";

const LOGO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFElEQVR4nGPkyipkwAaYsIoOWgkAt78A9QnOwwEAAAAASUVORK5CYII=";
const FRAME = { enabled: true, bandLogo: LOGO, bandLogoName: "Example City", footerText: "A project of", footerLogo: LOGO, footerLogoName: "Example Foundation", legalName: "Example S.r.l. - VAT 00000000000" };
const NO_FRAME = { ...Object.fromEntries(Object.keys(FRAME).map((k) => [k, null])), enabled: false };
const id = (prefix) => `${prefix}_E2ELN${randomBytes(8).toString("hex").toUpperCase()}`;
const made = { assistant: null, widgets: [], tenantId: null, colleague: null };
const api = (request) => async (method, path, data) => {
  const res = await request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed().adminKey}` }, ...(data === undefined ? {} : { data }) });
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
};
const change = (cid, to) => withTestDatabase((sql) => sql`UPDATE conversations SET ${sql(to)} WHERE id = ${cid}`);

/** A request that waits since `minutes`, with a few messages: its id. */
async function add(title, minutes, row = {}) {
  const from = new Date(Date.now() - minutes * 60_000);
  const cid = id("conv");
  await withTestDatabase(async (sql) => {
    await sql`INSERT INTO conversations ${sql({ id: cid, tenant_id: made.tenantId, assistant_id: made.assistant.id, widget_id: made.widgets[0].id, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title, created_at: from, updated_at: from, handoff_at: from, handoff_asked_at: from, handoff_notified_at: from, ...row })}`;
    for (let k = 0; k < 8; k++) await sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: made.tenantId, conversation_id: cid, role: k % 2 ? "assistant" : "user", content: `Messaggio ${k + 1} allo sportello.`, status: "complete", created_at: new Date(from.getTime() + k * 1000) })}`;
  });
  return cid;
}

test.beforeAll(async ({ request }) => {
  const admin = api(request);
  made.assistant = await admin("POST", "/assistants", { name: `Righe ${Date.now()}`, mainLanguage: "it" });
  for (const name of ["Sito righe", "Portale righe"]) made.widgets.push((await admin("POST", "/widgets", { name, assistantId: made.assistant.id, allowedOrigins: [], defaultLocale: "it" })).widget);
  // Who may answer: a request in charge of nobody goes back to its queue.
  made.colleague = (await admin("POST", "/users", { email: `righe-${Date.now()}@example.com`, name: "Collega Righe", role: "agent" })).id;
  await withTestDatabase(async (sql) => {
    [{ tenant_id: made.tenantId }] = await sql`SELECT tenant_id FROM widgets WHERE id = ${made.widgets[0].id}`;
  });
});
// The page first: it goes on reading its request.
test.afterEach(async ({ page }) => {
  await page.goto("about:blank");
  await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE widget_id IN ${sql(made.widgets.map((w) => w.id))}`);
});
test.afterAll(async ({ request }) => {
  const admin = api(request);
  await admin("PATCH", "/settings/console-frame", NO_FRAME);
  for (const w of made.widgets) await admin("DELETE", `/widgets/${w.id}`);
  if (made.assistant) await admin("DELETE", `/assistants/${made.assistant.id}`);
  if (made.colleague) await admin("DELETE", `/users/${made.colleague}`);
});

const at = (page) => page.locator("section.page:not(.pending):not([aria-busy])");
async function inboxAt(page, hash) {
  await page.goto("about:blank");
  await page.goto(`/admin/${hash}`);
  await expect(at(page).locator(".ib")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return at(page);
}
/** `text` made as wide as `el`'s line has room for, but for less than a letter, in `el`'s letters. */
const filling = (el, text) =>
  el.evaluate((el, text) => {
    const ruler = document.createElement("canvas").getContext("2d");
    const { fontWeight, fontSize, fontFamily } = getComputedStyle(el);
    ruler.font = `${fontWeight} ${fontSize} ${fontFamily}`;
    while (ruler.measureText(`${text}i`).width < el.clientWidth - 1) text += "i";
    return text;
  }, text);
const lines = (el) => el.evaluate((el) => Math.round(el.clientHeight / parseFloat(getComputedStyle(el).lineHeight)));
const cut = (el) => el.evaluate((el) => el.scrollHeight > el.clientHeight + 1);
const cutAcross = (el) => el.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
const box = (el) => el.evaluate((el) => (({ x, y, width, height }) => [x, y, width, height].map(Math.round).join())(el.getBoundingClientRect()));

test("a longer wait, and the name of who takes a request over, come into the lines a row has: neither it nor the rows under it move", async ({ page }) => {
  test.setTimeout(120_000);
  await signInAs(page, "agent", { lang: "it" });
  await page.setViewportSize({ width: 1366, height: 768 });
  const [first, second] = [await add("Domanda", 9.2, { handoff_reason: "Chiede aiuto" }), await add("Orari", 3)];
  const hash = `#/inbox?tab=waiting&groups=all&assistant=${made.assistant.id}&c=${first}`;
  await inboxAt(page, hash);
  const row = (cid) => at(page).locator(`.ib-item[data-id="${cid}"]`);
  // A title and a question of one line each, with room for hardly a letter more.
  await change(first, { title: await filling(row(first).locator(".ib-title"), "Una domanda "), handoff_reason: await filling(row(first).locator(".ib-said"), "Chiede aiuto ") });
  await inboxAt(page, hash);
  await expect(row(first).locator(".ib-time")).toHaveText("9 min");
  for (const line of [".ib-title", ".ib-line2"]) expect(await lines(row(first).locator(line)), `${line} on one line`).toBe(1);
  expect([await cut(row(first).locator(".ib-title")), await cutAcross(row(first).locator(".ib-said"))], "both whole").toEqual([false, false]);
  const was = [await box(row(first)), await box(row(second))];
  // The wait has a figure more: the title would take a second line.
  await expect(row(first).locator(".ib-time")).toHaveText("10 min", { timeout: 75_000 });
  expect(await cut(row(first).locator(".ib-title")), "the title has less room").toBe(true);
  expect([await box(row(first)), await box(row(second))]).toEqual(was);
  // Taken over: who handles it stands before the question, which would take a second line.
  await at(page).locator(".ib-head").getByRole("button", { name: "Prendi in carico" }).click();
  await expect(row(first).locator(".ib-by")).toHaveText("Tu");
  expect(await cutAcross(row(first).locator(".ib-said")), "the question has less room").toBe(true);
  expect([await box(row(first)), await box(row(second))]).toEqual(was);
});

test("that a request is over its time is said by a sign with its words, not by colour alone, on the lines the row has, also while a colleague has it", async ({ page }) => {
  test.setTimeout(90_000);
  await signInAs(page, "admin", { lang: "it" });
  const human = { mode: "human", assignee_id: made.colleague, assignee_name: "Collega Righe con un cognome lungo", assigned_at: new Date() };
  const long = "Quali documenti servono per il rinnovo della carta d'identità di un minore residente all'estero";
  await add("Orari della palestra", 30 * 60, { handoff_reason: "Vorrei parlare con una persona" });
  await add(long, 29 * 60);
  await add("Passo carrabile", 3);
  await add("Avviso TARI", 50, human);
  await add(long, 40, human);
  await add("Cambio di residenza", 31 * 60, human);
  const at390 = { width: 390, height: 844 };
  for (const [size, folded] of [[at390, false], [{ width: 1366, height: 768 }, false], [{ width: 1366, height: 768 }, true], [{ width: 1526, height: 790 }, false], [{ width: 1526, height: 790 }, true]]) {
    await page.setViewportSize(size);
    for (const [tab, sign, count] of [["waiting", "Senza risposta da 24 h", 2], ["active", "Senza risposta da 24 h", 1]]) {
      const what = `${tab}, ${size.width} px, menu ${folded ? "folded" : "open"}`;
      const shown = await inboxAt(page, `#/inbox?tab=${tab}&groups=all&assistant=${made.assistant.id}`);
      const fold = page.getByRole("button", { name: "Riduci il menu" });
      if (folded && (await fold.isVisible())) await fold.click();
      await expect(shown.locator(".ib-item"), what).toHaveCount(3);
      await expect(shown.locator(".ib-list").getByRole("img", { name: sign }), what).toHaveCount(count);
      for (const row of await shown.locator(".ib-item:has([role=img])").all()) {
        // Read with the row, and in the tip of what it stands before.
        await expect(row.locator(".ib-open"), what).toHaveAccessibleName(new RegExp(sign));
        await expect(row.locator(".ib-time"), what).toHaveAttribute("title", new RegExp(sign));
        const seen = await row.evaluate((row) => {
          const box = (s) => row.querySelector(s).getBoundingClientRect();
          const [mark, words] = [box("[role=img]"), row.querySelector(".ib-time")];
          return { size: mark.width >= 10 && mark.height >= 10, oneLine: words.getBoundingClientRect().height < 1.8 * parseFloat(getComputedStyle(words).fontSize), inside: mark.left >= box(".ib-open").left && words.getBoundingClientRect().right <= box(".ib-open").right + 1, lines: Math.round(box(".ib-title").height / parseFloat(getComputedStyle(row.querySelector(".ib-title")).lineHeight)) + Math.round(box(".ib-line2").height / parseFloat(getComputedStyle(row.querySelector(".ib-line2")).lineHeight)) };
        });
        expect(seen, what).toEqual({ size: true, oneLine: true, inside: true, lines: expect.any(Number) });
        expect(seen.lines, what).toBeLessThanOrEqual(3);
      }
    }
  }
});

test("a request with one button has it beside its title, both whole with the facts under them, down to a window of 950 px", async ({ page, request }) => {
  test.setTimeout(90_000);
  await signInAs(page, "admin", { lang: "it" });
  const ago = new Date(Date.now() - 3600_000);
  const cid = await add("Come richiedo la palestra comunale?", 240, { handoff_wait_ended_at: ago, handoff_resolved_at: ago, handoff_reason: "Chiede i costi" });
  const beside = [];
  for (const frame of [false, true]) {
    await api(request)("PATCH", "/settings/console-frame", frame ? FRAME : NO_FRAME);
    for (const width of [1509, 1366, 1100, 950]) {
      const what = `${width} px${frame ? ", in the frame" : ""}`;
      await page.setViewportSize({ width, height: 768 });
      const shown = await inboxAt(page, `#/inbox?tab=resolved&groups=all&c=${cid}`);
      const head = shown.locator(".ib-head");
      await expect(head.getByRole("button", { name: "Riapri" }), what).toBeVisible();
      expect(await cut(head.locator("h2")), `${what}: the title is cut`).toBe(false);
      expect(await cut(head.locator(".ib-head-lines")), `${what}: the facts are cut`).toBe(false);
      const [heading, button, pane] = [await head.locator("h2").boundingBox(), await head.getByRole("button", { name: "Riapri" }).boundingBox(), await shown.locator(".ib-pane").boundingBox()];
      expect(button.y, `${what}: the button is beside the title`).toBeLessThan(heading.y + heading.height);
      expect(button.x, what).toBeGreaterThan(heading.x + heading.width - 1);
      expect(pane.x + pane.width - button.x - button.width, `${what}: at the end of the line`).toBeLessThan(24);
      // How it ended, then why: a «·» between them on a line they share, none left at the end of a line.
      const facts = await head.locator(".ib-head-why").evaluate((el) => {
        const [ended, why] = [".ib-head-wait", ".ib-head-reason"].map((s) => el.querySelector(s));
        return { sameLine: Math.abs(why.getClientRects()[0].top - [...ended.getClientRects()].at(-1).top) < 3, dot: getComputedStyle(ended, "::after").visibility === "visible" };
      });
      expect(facts.dot, `${what}: the «·» before the reason`).toBe(facts.sameLine);
      beside.push(facts.sameLine);
    }
  }
  expect(beside, "the reason beside how it ended, somewhere").toContain(true);
});

test("the reason beside the wait is there with its first letter and its «…», or not at all: never a piece of a letter", async ({ page }) => {
  test.setTimeout(90_000);
  await signInAs(page, "admin", { lang: "it" });
  await page.setViewportSize({ width: 1600, height: 768 });
  const taken = new Date(Date.now() - 60 * 60_000);
  const cid = await add("Tariffa della sala civica", 71, { subject_id: "nome.cognome@example.org", subject_kind: "user", handoff_reason: "Vorrei parlare con una persona dell'ufficio", mode: "human", assignee_id: made.colleague, assignee_name: "Maria", assigned_at: taken, handoff_wait_ended_at: taken });
  const shown = await inboxAt(page, `#/inbox?tab=active&groups=all&c=${cid}`);
  const why = shown.locator(".ib-head-why");
  await expect(why).toContainText("Vorrei parlare");
  const seen = { drawn: 0, little: 0 };
  for (let width = 1600; width >= 1280; width -= 5) {
    await page.setViewportSize({ width, height: 768 });
    // Measured again with the frame after the one of the new width.
    const now = await why.evaluate(async (el) => {
      for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
      const [wait, reason] = [el.querySelector(".ib-head-wait"), el.querySelector(".ib-head-reason")];
      const all = el.closest(".ib-head").querySelector(".ib-head-all");
      return { room: reason.getBoundingClientRect().width, drawn: getComputedStyle(reason).opacity === "1", dot: getComputedStyle(wait, "::after").visibility === "visible", all: all.checkVisibility({ visibilityProperty: true }) };
    });
    const what = `${width} px: ${Math.round(now.room)} px for the reason`;
    expect({ drawn: now.drawn, dot: now.dot }, what).toEqual({ drawn: now.room >= 24, dot: now.room >= 24 });
    if (now.drawn) seen.drawn++;
    else {
      expect(now.all, `${what}, with «Mostra tutto»`).toBe(true);
      if (now.room > 1) seen.little++;
    }
  }
  expect(Math.min(seen.drawn, seen.little), `with room and with too little: ${JSON.stringify(seen)}`).toBeGreaterThan(0);
});

test("over the conversation how long a person waited is there whole or left to «Mostra tutto», never a part of its number, on a computer and on a phone with larger text", async ({ page }) => {
  test.setTimeout(150_000);
  await signInAs(page, "admin", { lang: "it" });
  const taken = new Date(Date.now() - 60 * 60_000);
  const inCharge = (name, after, subject) => add("Tariffa della sala civica", 60 + after, { subject_id: subject, subject_kind: "user", handoff_reason: "Vorrei parlare con una persona dell'ufficio", mode: "human", assignee_id: made.colleague, assignee_name: name, assigned_at: taken, handoff_wait_ended_at: taken });
  const all = [
    [await inCharge("Maria", 10, "maria.antonietta.quattrocchi.della.valle"), "active", "presa dopo 10 min"],
    [await inCharge("Marco", 5, "nome.cognome@example.org"), "active", "presa dopo 5 min"],
    [await add("Orari", 12, { handoff_reason: "Vorrei parlare con una persona dell'ufficio" }), "waiting", "in attesa da 12 min"],
  ];
  const text = await page.context().newCDPSession(page);
  const seen = { whole: 0, left: 0 };
  for (const [width, height, size] of [[1366, 768, 16], [1280, 720, 16], [1100, 720, 16], [390, 844, 16], [360, 740, 20]]) {
    await page.setViewportSize({ width, height });
    await text.send("Page.setFontSizes", { fontSizes: { standard: size, fixed: 13 } });
    for (const [cid, tab, words] of all) {
      const what = `${width} px, text ${size}, «${words}»`;
      const shown = await inboxAt(page, `#/inbox?tab=${tab}&groups=all&c=${cid}`);
      const wait = shown.locator(".ib-head-wait");
      await expect(wait).toContainText(words);
      const look = () =>
        wait.evaluate((el, words) => {
          const box = (x) => x.getBoundingClientRect();
          const lines = el.closest(".ib-head-lines");
          const [person, button] = [lines.querySelector(".ib-head-person"), lines.parentElement.querySelector(".ib-head-all")];
          const part = [...el.children].find((x) => x.textContent.endsWith(words));
          const has = box(el).width;
          el.style.maxWidth = "none";
          const takes = box(el).width;
          el.style.maxWidth = "";
          const [w, b] = [box(el), box(button)];
          return {
            left: part.classList.contains("visually-hidden"),
            cut: takes > has + 0.01,
            button: button.checkVisibility({ visibilityProperty: true }),
            over: w.left < b.right && b.left < w.right - 0.5 && w.top < b.bottom - 3 && b.top < w.bottom - 3,
            // One line for all of it, on a computer: the room it leaves is the person's.
            person: person.scrollWidth <= person.clientWidth + 1 || box(lines).right - box(el).right < 8,
          };
        }, words);
      // The buttons and the words are measured with the frame after the page's own.
      await expect.poll(async () => (await look()).cut, what).toBe(false);
      const now = await look();
      expect(now, what).toMatchObject({ cut: false, over: false, person: true });
      if (now.left) expect(now.button, `${what}: «Mostra tutto»`).toBe(true);
      // A phone's line has the room of «Mostra tutto» too: these are whole there.
      if (width < 900) expect(now.left, what).toBe(false);
      seen[now.left ? "left" : "whole"]++;
      if (now.left) {
        await shown.locator(".ib-head-all").click();
        await expect(wait.locator("span", { hasText: words })).not.toHaveClass(/visually-hidden/);
      }
    }
  }
  expect(Math.min(seen.whole, seen.left), JSON.stringify(seen)).toBeGreaterThan(0);
});

test("beside a mark, what was asked is in a row with its first letter and its «…», or not at all", async ({ page }) => {
  const me = await signInAs(page, "agent", { lang: "it" });
  await page.setViewportSize({ width: 1280, height: 790 });
  const when = new Date(Date.now() - 3 * 60_000);
  // Names longer by a narrow letter each, so the room left goes from some letters to none.
  for (let k = 0; k < 16; k++) {
    const cid = await add("Domanda", 30 - k, { handoff_reason: "Chiede aiuto", mode: "human", assignee_id: me, assignee_name: "Agent", assigned_at: when, handoff_wait_ended_at: when });
    await withTestDatabase((sql) => sql`INSERT INTO team_events ${sql({ id: id("tev"), tenant_id: made.tenantId, conversation_id: cid, kind: "passed", actor_name: `Marco Ri${"i".repeat(k)}`, to_user_id: me, to_user_name: "Agent", note: "Tocca a te.", created_at: when })}`);
  }
  const shown = await inboxAt(page, "#/inbox?tab=mine");
  await expect(shown.locator(".ib-item .ib-handed")).toHaveCount(16);
  const texts = await shown.locator(".ib-said").evaluateAll((all) => all.map((el) => ({ room: Math.round(el.getBoundingClientRect().width), drawn: getComputedStyle(el).opacity === "1" })));
  for (const text of texts) expect(text.drawn, `${text.room} px for what was asked`).toBe(text.room >= 24);
  expect([texts.some((t) => t.drawn), texts.some((t) => t.room > 1 && t.room < 24)], `with room and with too little: ${texts.map((t) => t.room)}`).toEqual([true, true]);
});

test("«Invia» ends the row of the reply box, beside its other buttons, at every width; what the row says gives way", async ({ page }) => {
  test.setTimeout(90_000);
  await signInAs(page, "admin", { lang: "it" });
  const ago = new Date(Date.now() - 3600_000);
  // The row says how to send, or, in a request resolved, a longer sentence: that the person may no longer see it.
  const waiting = `#/inbox?tab=waiting&groups=all&c=${await add("Orari della palestra", 5)}`;
  const resolved = `#/inbox?tab=resolved&groups=all&c=${await add("Palestra comunale", 240, { handoff_wait_ended_at: ago, handoff_resolved_at: ago })}`;
  for (const [hash, folded] of [[waiting, false], [resolved, false], [waiting, true], [resolved, true]]) {
    await page.setViewportSize({ width: 1366, height: 768 });
    await inboxAt(page, hash);
    const fold = page.locator(".side").getByRole("button", { name: "Riduci il menu" });
    if (folded && (await fold.isVisible())) await fold.click();
    if (hash === resolved) await expect(at(page).locator(".ib-hint")).toHaveText("La persona la vede solo se ha ancora la chat aperta.");
    for (const width of [950, 1100, 1200, 1280, 1366, 1375, 1400, 1441, 1509, 1600, 1680, 1920]) {
      const what = `${hash === resolved ? "resolved" : "waiting"}, ${width} px, menu ${folded ? "folded" : "open"}`;
      await page.setViewportSize({ width, height: 768 });
      const seen = await at(page).locator(".ib-tools").evaluate(async (row) => {
        // The longest it says, of a reply on a messaging channel, where it says a sentence; the row makes its room before it is drawn.
        const sentence = row.querySelector(".ib-hint.ib-sentence");
        if (sentence) sentence.textContent = "Ctrl+Invio per inviare. La persona riceve la tua risposta su WhatsApp.";
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        const middle = (el) => el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2;
        const parts = [...row.children].filter((el) => el.checkVisibility());
        const send = row.querySelector("[type=submit]");
        const hint = row.querySelector(".ib-hint");
        // Two lines of what the row says are as tall as its buttons.
        const tall = hint?.checkVisibility() ? Math.round(hint.getBoundingClientRect().height / parseFloat(getComputedStyle(hint).lineHeight)) : 0;
        return {
          // A sentence stays while the conversation is wide enough for it: the tools' words go first.
          said: !sentence || row.closest(".ib-conv").getBoundingClientRect().width <= 544 || sentence.checkVisibility(),
          lines: parts.some((el) => Math.abs(middle(el) - middle(send)) > 3),
          end: Math.round(row.getBoundingClientRect().right - parseFloat(getComputedStyle(row).paddingRight) - send.getBoundingClientRect().right),
          cut: !!hint?.checkVisibility() && (hint.scrollWidth > hint.clientWidth + 1 || hint.scrollHeight > hint.clientHeight + 1 || tall > 2),
        };
      });
      expect(seen, what).toEqual({ said: true, lines: false, end: 0, cut: false });
    }
  }
});

test("the bell stands at the end of the head's row, over the end of the search, with «Filters» and without; what comes before it moves nothing", async ({ page }) => {
  const me = await signInAs(page, "agent", { lang: "it" });
  const mine = { mode: "human", assignee_id: me, assignee_name: "Agent", assigned_at: new Date(Date.now() - 3 * 60_000) };
  const first = await add("Orari della palestra", 5, mine);
  await add("Passo carrabile", 30, mine);
  await add("Avviso TARI", 4);
  const answer = (cid) => withTestDatabase((sql) => sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: made.tenantId, conversation_id: cid, role: "assistant", author_name: "Agent", content: "Fatto.", status: "complete", created_at: new Date() })}`);
  for (const filters of [true, false]) {
    if (!filters) for (const [list, one] of [["widgets", made.widgets[0]], ["assistants", made.assistant]]) await page.route(`**/v1/admin/${list}`, (route) => route.fulfill({ json: [one] }));
    for (const [width, height] of [[1280, 720], [1366, 768], [1526, 790], [1920, 1080]]) {
      const what = `${width} px, ${filters ? "with" : "without"} «Filters»`;
      await page.setViewportSize({ width, height });
      for (const tab of ["mine", "waiting"]) {
        const shown = await inboxAt(page, `#/inbox?tab=${tab}`);
        await expect(shown.locator(".ib-filters-btn"), what).toHaveCount(filters ? 1 : 0);
        const seen = await shown.locator(".ib-listtop").evaluate((el) => {
          const r = (s) => el.querySelector(s)?.getBoundingClientRect();
          const next = el.querySelector(".ib-next")?.checkVisibility() ? r(".ib-next") : null;
          return { bell: Math.round(r(".ib-bell .icon").right - r(".ib-search").right), next: next ? next.right <= r(".ib-filters-btn,.ib-bell").left + 1 && next.left >= r("h2").right : null };
        });
        expect(seen, `${what}, ${tab}`).toEqual({ bell: 0, next: tab === "mine" ? true : null });
      }
    }
  }
  // Nobody waits any more: the clock goes, the bell stays.
  await page.setViewportSize({ width: 1526, height: 790 });
  const shown = await inboxAt(page, "#/inbox?tab=mine");
  const bell = await box(shown.locator(".ib-bell"));
  await withTestDatabase((sql) => sql`SELECT id FROM conversations WHERE assignee_id = ${me}`).then((rows) => Promise.all(rows.map((r) => answer(r.id))));
  await expect(shown.locator(`.ib-item[data-id="${first}"]`)).toBeVisible();
  await readAgain(page);
  await expect(shown.locator(".ib-next")).toBeHidden();
  expect(await box(shown.locator(".ib-bell"))).toBe(bell);
});

test("under the notice of a new version the Inbox ends inside the window, «Invia» in sight; put away, it takes the room back", async ({ page, request }) => {
  await signInAs(page, "admin", { lang: "it" });
  const cid = await add("Orari della palestra", 5);
  await page.route("**/v1/admin/me/whats-new", (route) => route.fulfill({ json: { version: "9.9.9", unseen: [{ version: "9.9.9", sections: [] }], current: null } }));
  await page.route("**/v1/admin/me/whats-new/seen", (route) => route.fulfill({ status: 204 }));
  for (const [frame, width, height] of [[false, 1366, 768], [true, 1366, 768], [true, 1093, 614]]) {
    const what = `${width} px${frame ? ", in the frame" : ""}`;
    await api(request)("PATCH", "/settings/console-frame", frame ? FRAME : NO_FRAME);
    await page.setViewportSize({ width, height });
    const shown = await inboxAt(page, `#/inbox?tab=waiting&groups=all&c=${cid}`);
    const notice = page.locator(".whats-new");
    await expect(notice, what).toBeVisible();
    const under = () => shown.locator(".ib").evaluate((el) => Math.round(innerHeight - el.getBoundingClientRect().bottom));
    await expect.poll(under, `${what}: the space under the Inbox`).toBeGreaterThan(8);
    const before = await under();
    expect(before, `${what}: the space under the Inbox`).toBeLessThan(24);
    await expect(shown.locator('.ib-tools [type="submit"]'), what).toBeInViewport({ ratio: 1 });
    const tall = (await shown.locator(".ib").boundingBox()).height;
    await notice.getByRole("button").last().click();
    await expect(notice, what).toHaveCount(0);
    await expect.poll(async () => (await shown.locator(".ib").boundingBox()).height, `${what}: the room is back`).toBeGreaterThan(tall + 40);
    expect(await under(), what).toBe(before);
  }
});

test("that a newer console is there takes no room from the Inbox; on a phone an open request starts right under the bar, and under a line said above it", async ({ page }) => {
  const server = await upgradable(page);
  await signInAs(page, "agent", { lang: "it" });
  const cid = await add("Orari della palestra", 5);
  for (const [i, [width, height]] of [[1526, 790], [390, 844]].entries()) {
    await page.setViewportSize({ width, height });
    const shown = await inboxAt(page, `#/inbox?tab=waiting&groups=all&c=${cid}`);
    await expect(shown.locator(".ib-composer")).toBeVisible();
    const places = () =>
      page.evaluate(() => {
        scrollTo(0, 0);
        const box = (at) => document.querySelector(at)?.getBoundingClientRect();
        const [ib, pane, bar] = [box("section.page:not(.pending) .ib"), box("section.page:not(.pending) .ib-pane"), box(".mobilebar")];
        return { top: Math.round(ib.top), height: Math.round(ib.height), pane: Math.round(pane.top), bar: Math.round(bar?.bottom ?? 0) };
      });
    const before = await places();
    if (width === 390) expect(before.pane, JSON.stringify(before)).toBe(before.bar);
    server.version = `99.0.${i}`;
    await server.later();
    await expect(page.locator(".update-now, .update-open").filter({ visible: true }).first()).toBeVisible();
    expect(await places(), `${width} px, with a newer version`).toEqual(before);
    if (width !== 390) continue;
    // A line between the bar and the page, or in the page before the Inbox.
    for (const at of ["main", "section.page:not(.pending) .ib"]) {
      const apart = await page.evaluate((at) => {
        const line = Object.assign(document.createElement("div"), { className: "notice", textContent: "Una riga sopra la richiesta." });
        document.querySelector(at).before(line);
        scrollTo(0, 0);
        const pane = document.querySelector("section.page:not(.pending) .ib-pane");
        const gap = Math.round(pane.getBoundingClientRect().top - line.getBoundingClientRect().bottom);
        const edge = getComputedStyle(pane).borderTopWidth;
        line.remove();
        return { gap, edge };
      }, at);
      // Its own upper edge again, as nothing else parts the two.
      expect(apart.edge, `under a line before ${at}`).toBe("1px");
      expect(apart.gap, `under a line before ${at}`).toBeGreaterThanOrEqual(0);
    }
  }
});

/** A conversation the assistant answered on the demo website, where nobody asked for a person: its id. */
async function answered(page, baseURL, question) {
  const post = async (path, data, token) => {
    const res = await page.request.post(path, { headers: { origin: baseURL, ...(token ? { authorization: `Bearer ${token}` } : {}) }, data });
    expect(res.ok(), `${path}: ${res.status()}`).toBe(true);
    return res.json();
  };
  const { token } = await post("/v1/sessions", { widgetId: seed().widgetId, anonymousId: `e2e-lines-${Date.now()}-abcdefghij` });
  const { id: cid } = await post("/v1/conversations", {}, token);
  const { run } = await post(`/v1/conversations/${cid}/runs`, { content: question }, token);
  await expect
    .poll(async () => (await (await page.request.get(`/v1/runs/${run.id}`, { headers: { origin: baseURL, authorization: `Bearer ${token}` } })).json()).status)
    .toBe("completed");
  return cid;
}

test("with no wait and no reason the head says the channel after who asks; the words of an answer's buttons end where the answer does", async ({ page, baseURL }) => {
  test.setTimeout(90_000);
  await signInAs(page, "admin", { lang: "it" });
  const cid = await answered(page, baseURL, "Fino a che ora è aperto lo sportello?");
  try {
    await page.setViewportSize({ width: 1526, height: 790 });
    const shown = await inboxAt(page, `#/inbox?tab=waiting&groups=all&c=${cid}`);
    const last = shown.getByRole("button", { name: "Correggi questa risposta" });
    await expect(last).toBeVisible();
    for (const width of [950, 1280, 1366, 1526, 1920, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 790 });
      const seen = await shown.locator(".ib-conv").evaluate((conv) => {
        // The words on screen, as they are drawn: past the end of a line that cuts them they are not.
        const words = [];
        const texts = document.createTreeWalker(conv.querySelector(".ib-head"), NodeFilter.SHOW_TEXT);
        for (let t = texts.nextNode(); t; t = texts.nextNode()) {
          const range = document.createRange();
          range.selectNodeContents(t);
          const r = range.getBoundingClientRect();
          const end = Math.min(r.right, ...[...conv.querySelectorAll(".ib-head *")].filter((el) => el.contains(t) && getComputedStyle(el).overflowX !== "visible").map((el) => el.getBoundingClientRect().right));
          if (t.data.trim() && end - r.left > 1 && t.parentElement.checkVisibility()) words.push({ text: t.data, left: r.left, right: end, middle: r.top + r.height / 2 });
        }
        const person = words.find((w) => w.text === "Persona anonima");
        const after = words.filter((w) => w.left >= person.right && Math.abs(w.middle - person.middle) < 8);
        const button = [...conv.querySelectorAll(".ib-msg-who button")].at(-1);
        const range = document.createRange();
        range.selectNodeContents(button);
        const [answer, thread] = [button.closest(".ib-msg").getBoundingClientRect(), conv.querySelector(".ib-thread")];
        // Where the thread cuts what goes past it: its own box but for the scroll bar's room, or the window on a phone.
        const edge = getComputedStyle(thread).overflowX === "visible" ? document.documentElement.clientWidth : thread.getBoundingClientRect().left + thread.clientLeft + thread.clientWidth;
        button.focus({ focusVisible: true, preventScroll: true });
        const { outlineOffset, outlineWidth } = getComputedStyle(button);
        thread.scrollLeft = 50;
        const aside = thread.scrollLeft;
        thread.scrollLeft = 0;
        return {
          after: Math.round(after.reduce((sum, w) => sum + w.right - w.left, 0)),
          off: Math.abs(range.getBoundingClientRect().right - answer.right),
          // Its ground when pointed at, and its ring, whole.
          room: edge - button.getBoundingClientRect().right - Math.max(0, parseFloat(outlineOffset) + parseFloat(outlineWidth)),
          aside,
        };
      });
      expect(seen.after, `${width} px: words after «Persona anonima ·»`).toBeGreaterThan(40);
      expect(seen.off, `${width} px: from the end of the button's words to the answer's`).toBeLessThanOrEqual(1);
      expect(seen.room, `${width} px: room for the button's ground and ring`).toBeGreaterThanOrEqual(0);
      expect(seen.aside, `${width} px: how far the messages scroll sideways`).toBe(0);
    }
  } finally {
    await page.goto("about:blank");
    await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE id = ${cid}`);
  }
});

test("on a phone no line parts a request's buttons while they stand together; once the page scrolls, one parts the row in sight from what goes under it", async ({ page }) => {
  await signInAs(page, "admin", { lang: "it" });
  await page.setViewportSize({ width: 390, height: 844 });
  const cid = await add("Orari della palestra comunale", 5);
  await withTestDatabase((sql) => sql`UPDATE messages SET content = repeat('Una frase del messaggio allo sportello. ', 6) WHERE conversation_id = ${cid}`);
  let shown = await inboxAt(page, `#/inbox?tab=waiting&groups=all&c=${cid}`);
  /** The lines drawn across the head, down to the first message, and where its buttons and the row in sight are. */
  const head = () =>
    shown.locator(".ib-conv").evaluate((conv) => {
      const drawn = (color) => !/(, 0\)|\/ 0\))$/.test(color) && color !== "transparent";
      const at = (el) => (({ top, bottom }) => ({ top: Math.round(top), bottom: Math.round(bottom) }))(el.getBoundingClientRect());
      const across = [...conv.querySelectorAll("*")].filter((el) => !el.closest(".ib-composer, .ib-msg") && el.checkVisibility() && el.getBoundingClientRect().width > innerWidth / 2);
      const lines = across.flatMap((el) => {
        const [s, r] = [getComputedStyle(el), at(el)];
        return [parseFloat(s.borderTopWidth) && drawn(s.borderTopColor) ? r.top : null, parseFloat(s.borderBottomWidth) && drawn(s.borderBottomColor) ? r.bottom : null].filter((y) => y !== null);
      });
      const [first, second] = [...conv.querySelectorAll(".ib-buttons button")].filter((b) => b.checkVisibility()).map(at);
      return { lines, first, second, row: at(conv.querySelector(".ib-head-top")), message: at(conv.querySelector(".ib-msg")) };
    });
  // It opens at its newest message: the row stays under the console's bar, with its line.
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(100);
  let seen = await head();
  expect(seen.lines, JSON.stringify(seen)).toContain(seen.row.bottom);
  expect(seen.first.top).toBeGreaterThan(0);
  // At its start the buttons stand together, over one line.
  await page.evaluate(() => scrollTo(0, 0));
  await page.waitForTimeout(100);
  seen = await head();
  expect(seen.lines.filter((y) => y >= seen.first.bottom && y <= seen.second.top), JSON.stringify(seen)).toEqual([]);
  expect(seen.lines.filter((y) => y >= seen.second.bottom && y <= seen.message.top), JSON.stringify(seen)).toHaveLength(1);
  // Drawn again after one's own action, scrolled: the line is there still.
  await page.evaluate(() => scrollTo(0, 400));
  await shown.locator(".ib-main").click();
  shown = at(page);
  await expect(shown.locator(".ib-main")).toHaveText("Segna come risolta");
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(100);
  seen = await head();
  expect(seen.lines, JSON.stringify(seen)).toContain(seen.row.bottom);
});
