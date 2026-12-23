// Nothing cut and no empty line in the Inbox: a row keeps the lines it was drawn with, whatever comes into them; a
// request with one button has its title beside it and its facts whole; «Invia» ends the reply box's row at every width; and
// under the notice of a new version the Inbox still ends inside the window. Who handles a request and that one is late are
// said by a sign with its words.
import { randomBytes } from "node:crypto";
import { expect, seed, signInAs, test, withTestDatabase } from "./helpers.js";

const LOGO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFElEQVR4nGPkyipkwAaYsIoOWgkAt78A9QnOwwEAAAAASUVORK5CYII=";
const FRAME = { enabled: true, bandLogo: LOGO, bandLogoName: "Example City", footerText: "A project of", footerLogo: LOGO, footerLogoName: "Example Foundation", legalName: "Example S.r.l. - VAT 00000000000" };
const NO_FRAME = { ...Object.fromEntries(Object.keys(FRAME).map((k) => [k, null])), enabled: false };
const id = (prefix) => `${prefix}_E2ELN${randomBytes(8).toString("hex").toUpperCase()}`;
const made = { assistant: null, widgets: [], tenantId: null };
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
  await change(first, { title: await filling(row(first).locator(".ib-title"), "Una domanda "), handoff_reason: await filling(row(first).locator(".ib-line2"), "Chiede aiuto ") });
  await inboxAt(page, hash);
  await expect(row(first).locator(".ib-time")).toHaveText("9 min");
  for (const line of [".ib-title", ".ib-line2"]) expect([await lines(row(first).locator(line)), await cut(row(first).locator(line))], `${line} whole on one line`).toEqual([1, false]);
  const was = [await box(row(first)), await box(row(second))];
  // The wait has a figure more: the title would take a second line.
  await expect(row(first).locator(".ib-time")).toHaveText("10 min", { timeout: 75_000 });
  expect(await cut(row(first).locator(".ib-title")), "the title has less room").toBe(true);
  expect([await box(row(first)), await box(row(second))]).toEqual(was);
  // Taken over: who handles it stands before the question, which would take a second line.
  await at(page).locator(".ib-head").getByRole("button", { name: "Prendi in carico" }).click();
  await expect(row(first).locator(".ib-by")).toHaveText("Agent");
  expect(await cut(row(first).locator(".ib-line2")), "the question has less room").toBe(true);
  expect([await box(row(first)), await box(row(second))]).toEqual(was);
});

test("who handles a request, and that one is over its time, are said by a sign with its words, not by colour alone, on the lines the row has", async ({ page }) => {
  test.setTimeout(90_000);
  await signInAs(page, "admin", { lang: "it" });
  const human = { mode: "human", assignee_id: null, assignee_name: "Collega Example con un cognome lungo", assigned_at: new Date() };
  const long = "Quali documenti servono per il rinnovo della carta d'identità di un minore residente all'estero";
  await add("Orari della palestra", 30 * 60, { handoff_reason: "Vorrei parlare con una persona" });
  await add(long, 29 * 60);
  await add("Passo carrabile", 3);
  await add("Avviso TARI", 50, human);
  await add(long, 40, human);
  const at390 = { width: 390, height: 844 };
  for (const [size, folded] of [[at390, false], [{ width: 1366, height: 768 }, false], [{ width: 1366, height: 768 }, true], [{ width: 1526, height: 790 }, false], [{ width: 1526, height: 790 }, true]]) {
    await page.setViewportSize(size);
    for (const [tab, sign, count] of [["waiting", "Senza risposta da 24 h", 2], ["active", "In carico a Collega Example con un cognome lungo", 2]]) {
      const what = `${tab}, ${size.width} px, menu ${folded ? "folded" : "open"}`;
      const shown = await inboxAt(page, `#/inbox?tab=${tab}&groups=all&assistant=${made.assistant.id}`);
      const fold = page.getByRole("button", { name: "Riduci il menu" });
      if (folded && (await fold.isVisible())) await fold.click();
      await expect(shown.locator(".ib-item"), what).toHaveCount(tab === "waiting" ? 3 : 2);
      await expect(shown.locator(".ib-list").getByRole("img", { name: sign }), what).toHaveCount(count);
      for (const row of await shown.locator(".ib-item:has([role=img])").all()) {
        // Read with the row, and in the tip of what it stands before.
        await expect(row.locator(".ib-open"), what).toHaveAccessibleName(new RegExp(sign));
        await expect(row.locator(":has(> [role=img])"), what).toHaveAttribute("title", new RegExp(sign));
        const seen = await row.evaluate((row) => {
          const box = (s) => row.querySelector(s).getBoundingClientRect();
          const [mark, words] = [box("[role=img]"), row.querySelector("[role=img]").parentElement];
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
      const seen = await at(page).locator(".ib-tools").evaluate((row) => {
        const middle = (el) => el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2;
        const parts = [...row.children].filter((el) => el.checkVisibility());
        const send = row.querySelector("[type=submit]");
        const hint = row.querySelector(".ib-hint");
        // The longest it says, of a reply on a messaging channel, where it says a sentence.
        if (hint.classList.contains("ib-sentence")) hint.textContent = "Ctrl+Invio per inviare. La persona riceve la tua risposta su WhatsApp.";
        // Two lines of what the row says are as tall as its buttons.
        const tall = hint?.checkVisibility() ? Math.round(hint.getBoundingClientRect().height / parseFloat(getComputedStyle(hint).lineHeight)) : 0;
        return {
          lines: parts.some((el) => Math.abs(middle(el) - middle(send)) > 3),
          end: Math.round(row.getBoundingClientRect().right - parseFloat(getComputedStyle(row).paddingRight) - send.getBoundingClientRect().right),
          cut: !!hint?.checkVisibility() && (hint.scrollWidth > hint.clientWidth + 1 || hint.scrollHeight > hint.clientHeight + 1 || tall > 2),
        };
      });
      expect(seen, what).toEqual({ lines: false, end: 0, cut: false });
    }
  }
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
