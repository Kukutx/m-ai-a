// Several requests chosen on a phone (1.0.57): a row has no tick box until «Select» asks for them; it moves no row, a tap
// anywhere on a row ticks it, «×» ends it. And two requests with the same title say who asked.
import { randomBytes } from "node:crypto";
import { expect, expectAccessible, readAgain, seed, signIn, signInAs, test, withTestDatabase } from "./helpers.js";

const LOGO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFElEQVR4nGPkyipkwAaYsIoOWgkAt78A9QnOwwEAAAAASUVORK5CYII=";
const FRAME = { enabled: true, bandLogo: LOGO, bandLogoName: "Example City", footerText: "A project of", footerLogo: LOGO, footerLogoName: "Example Foundation", legalName: "Example S.r.l. - VAT 00000000000" };
const NO_FRAME = { ...Object.fromEntries(Object.keys(FRAME).map((k) => [k, null])), enabled: false };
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
      // Where that line may write to, against the tick box at its end.
      const clear = box(last).right - parseFloat(getComputedStyle(last).paddingRight) <= check.left;
      return { box: Math.round(Math.abs(check.y + check.height / 2 - end)), clear, over: Math.round(first.top - row.top), under: Math.round(row.bottom - box(last).bottom) };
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
    expect(ends.every((r) => r.clear), `the words end before the box: ${JSON.stringify(ends)}`).toBe(true);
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

test("requests ticked beside an open one stay ticked when a colleague takes the open one over; the page says so, and a row is ticked, never opened", async ({ page }) => {
  test.setTimeout(90_000);
  const [a, b, c, d] = [await add("Certificato di residenza", 60), await add("Carta d'identità", 50), await add("Avviso TARI", 40), await add("Iscrizione alla mensa", 30)];
  await signInAs(page, "agent", { lang: "it" });
  await page.setViewportSize({ width: 1024, height: 768 });
  const shown = await inboxAt(page, "waiting", `site=${made.widget.id}&c=${a}`);
  const row = (cid) => shown.locator(`.ib-item[data-id="${cid}"]`);
  const bar = shown.locator(".ib-bulk");
  await shown.getByRole("button", { name: "Seleziona", exact: true }).tap();
  await row(b).tap({ position: { x: 60, y: 20 } });
  await row(c).tap({ position: { x: 60, y: 20 } });
  await expect(row(c).locator(".ib-check")).toBeFocused();
  await expect(bar).toContainText("Selezionate: 2");
  // Wherever the focus is.
  await page.evaluate(() => document.activeElement.blur());
  await api(page.request)("POST", `/conversations/${a}/assign`, { force: true, displayName: "Collega" });
  await expect(shown.locator(".ib-stale")).toBeVisible({ timeout: 25_000 });
  await expect(bar).toContainText("Selezionate: 2");
  await expect(shown.locator(".ib-item.picked")).toHaveCount(2);
  await row(d).tap({ position: { x: 60, y: 20 } });
  await expect(bar).toContainText("Selezionate: 3");
  // With the keyboard or a screen reader, on the row's link.
  await row(d).locator(".ib-open").press("Enter");
  await expect(bar).toContainText("Selezionate: 2");
  await expect(row(d).locator(".ib-check")).toBeFocused();
  expect(new URL(page.url()).hash).toContain(`c=${a}`);
});

test("choosing goes on when a colleague takes the open request over before anything is ticked", async ({ page }) => {
  const [a, b] = [await add("Certificato di residenza", 60), await add("Carta d'identità", 50), await add("Avviso TARI", 40)];
  await signInAs(page, "agent", { lang: "it" });
  await page.setViewportSize({ width: 1024, height: 768 });
  const shown = await inboxAt(page, "waiting", `site=${made.widget.id}&c=${a}`);
  await shown.getByRole("button", { name: "Seleziona", exact: true }).tap();
  await page.evaluate(() => document.activeElement.blur());
  await api(page.request)("POST", `/conversations/${a}/assign`, { force: true, displayName: "Collega" });
  await expect(shown.locator(".ib-stale")).toBeVisible({ timeout: 25_000 });
  await expect(shown.locator(".ib-list")).toHaveClass(/picking/);
  await shown.locator(`.ib-item[data-id="${b}"]`).tap({ position: { x: 60, y: 20 } });
  await expect(shown.locator(".ib-bulk")).toContainText("Selezionate: 1");
});

test("what is ticked stays ticked when one's own action, or the way to the latest, draws the page again; what was handled together does not", async ({ page }) => {
  test.setTimeout(90_000);
  const [a, b, c] = [await add("Certificato di residenza", 60), await add("Carta d'identità", 50), await add("Avviso TARI", 40)];
  await add("Iscrizione alla mensa", 30);
  await signInAs(page, "agent", { lang: "it" });
  await page.setViewportSize({ width: 1024, height: 768 });
  const shown = await inboxAt(page, "waiting", `site=${made.widget.id}&c=${a}`);
  const bar = shown.locator(".ib-bulk");
  const ticked = async () => {
    await expect(bar).toContainText("Selezionate: 2");
    for (const cid of [b, c]) await expect(shown.locator(`.ib-item.picked[data-id="${cid}"] .ib-check`)).toBeChecked();
    await expect(shown.locator(".ib-item.picked")).toHaveCount(2);
  };
  await shown.getByRole("button", { name: "Seleziona", exact: true }).tap();
  for (const cid of [b, c]) await shown.locator(`.ib-item[data-id="${cid}"]`).tap({ position: { x: 60, y: 20 } });
  await ticked();
  await shown.locator(".ib-head-top").getByRole("button", { name: "Prendi in carico" }).tap();
  await expect(shown.locator(".ib-head-top .ib-main")).toHaveText("Segna come risolta");
  await ticked();
  await api(page.request)("POST", `/conversations/${a}/assign`, { force: true, displayName: "Collega" });
  await shown.locator(".ib-stale .btn").tap({ timeout: 25_000 });
  await expect(shown.locator(".ib-stale")).toHaveCount(0);
  await ticked();
  await bar.getByRole("button", { name: "Prendi in carico" }).tap();
  await expect(shown.locator(`.ib-item[data-id="${b}"]`)).toHaveCount(0);
  await expect(bar).toBeHidden();
  await expect(shown.locator(".ib-list")).not.toHaveClass(/picking/);
});

test("«Seleziona» takes no room from the name of the view, with a channel chosen, on every touch screen", async ({ page }) => {
  test.setTimeout(90_000);
  const mine = await add("Certificato di residenza", 3000);
  for (const [i, title] of ["Carta d'identità", "Avviso TARI"].entries()) await add(title, 2900 - i);
  await signInAs(page, "agent", { lang: "it" });
  await page.setViewportSize({ width: 360, height: 800 });
  let shown = await inboxAt(page, "waiting");
  await shown.getByRole("button", { name: "Seleziona", exact: true }).tap();
  await shown.locator(`.ib-item[data-id="${mine}"]`).tap({ position: { x: 60, y: 20 } });
  await shown.locator(".ib-bulk").getByRole("button", { name: "Prendi in carico" }).tap();
  await expect(shown.locator(".ib-item")).toHaveCount(2);
  for (const tab of ["waiting", "unanswered", "mine", "active"]) {
    shown = await inboxAt(page, tab);
    for (const width of [320, 360, 390, 430, 447, 448, 768, 900, 901, 1024, 1180]) {
      await page.setViewportSize({ width, height: 800 });
      const select = await shown.locator(".ib-pick").boundingBox();
      const at = await shown.locator(".ib-listtop").evaluate((top) => {
        const [name, button, bell] = [".ib-views-name", ".ib-views-btn", ".ib-bell"].map((x) => top.querySelector(x));
        const right = (el) => Math.round(el.getBoundingClientRect().right);
        const pick = top.querySelector(".ib-pick");
        const over = () => name.scrollWidth - name.clientWidth;
        const shown = { name: name.textContent, over: over(), button: right(button), bell: Math.round(bell.getBoundingClientRect().left) };
        pick.hidden = true;
        const alone = over();
        pick.hidden = false;
        return { ...shown, alone };
      });
      // What does not fit even without it («Senza risposta da 24 h» on the narrowest lists) is cut no more than that.
      expect(at.over, `${width} px: ${JSON.stringify(at)}`).toBeLessThanOrEqual(at.alone);
      expect(select.x, `«Seleziona» at ${width} px: ${JSON.stringify(at)}`).toBeGreaterThanOrEqual(at.button);
      expect(select.x + select.width, `«Seleziona» at ${width} px: ${JSON.stringify(at)}`).toBeLessThanOrEqual(at.bell + 1);
      expect(Math.min(select.width, select.height)).toBeGreaterThanOrEqual(44);
    }
  }
});

test("«Seleziona» with no bell beside it (signed in with a key) ends where the search and the cards do", async ({ page }) => {
  await add("Certificato di residenza", 60);
  await signIn(page, { lang: "it" });
  for (const width of [320, 360, 390, 448, 600, 768, 1024]) {
    await page.setViewportSize({ width, height: 800 });
    const shown = await inboxAt(page, "waiting");
    await expect(shown.locator(".ib-bell")).toHaveCount(0);
    const at = await shown.locator(".ib-listtop").evaluate((top) => {
      const pick = top.querySelector(".ib-pick");
      const sign = [...pick.children].find((el) => el.getClientRects().length).getBoundingClientRect();
      const [name, box] = [top.querySelector(".ib-views-btn").getBoundingClientRect(), pick.getBoundingClientRect()];
      return { sign: Math.round(sign.right), edge: Math.round(top.getBoundingClientRect().right), over: name.right - box.left, size: Math.min(box.width, box.height), out: box.right - innerWidth };
    });
    expect(Math.abs(at.sign - at.edge), `${width} px: ${JSON.stringify(at)}`).toBeLessThanOrEqual(1);
    expect(at.over, `${width} px: ${JSON.stringify(at)}`).toBeLessThanOrEqual(0);
    expect(at.out, `${width} px: ${JSON.stringify(at)}`).toBeLessThanOrEqual(0);
    expect(at.size, `${width} px: ${JSON.stringify(at)}`).toBeGreaterThanOrEqual(44);
  }
});

test("an open request on a phone: right under the console's bar, everything at one left edge", async ({ page }) => {
  const a = await add("Certificato di residenza", 60);
  await withTestDatabase((sql) => sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: made.tenantId, conversation_id: a, role: "user", content: "Vorrei parlare con una persona.", status: "complete", created_at: new Date() })}`);
  await signInAs(page, "agent", { lang: "it" });
  for (const width of [360, 390, 768]) {
    await page.setViewportSize({ width, height: 800 });
    const shown = await inboxAt(page, "waiting", `site=${made.widget.id}&c=${a}`);
    await expect(shown.locator(".ib-msg")).toBeVisible();
    await page.evaluate(() => scrollTo(0, 0));
    // On a narrow phone the main button has a row of its own under the title.
    const at = await shown.evaluate((el) => {
      const box = (x) => (x instanceof Element ? x : document.querySelector(x)).getBoundingClientRect();
      const left = Object.fromEntries([...(innerWidth > 480 ? [] : [".ib-head-top .ib-main"]), ".ib-head-rest .ib-as", ".ib-head-info", ".ib-msg", ".ib-composer"].map((x) => [x, el.querySelector(x)]).map(([x, node]) => [x, Math.round(box(node).left + (x === ".ib-head-info" ? parseFloat(getComputedStyle(node).paddingLeft) : 0))]));
      return { left, gap: Math.round(box(el.querySelector(".ib-pane")).top - box(".mobilebar").bottom), wide: document.documentElement.scrollWidth - innerWidth };
    });
    expect(new Set(Object.values(at.left)).size, `${width} px: ${JSON.stringify(at)}`).toBe(1);
    expect([at.gap, at.wide], `${width} px`).toEqual([0, 0]);
  }
  // Under the notice of a new version it keeps its distance.
  await page.setViewportSize({ width: 390, height: 800 });
  const notes = { version: "9.9.9", sections: [{ heading: "Correzioni", items: ["**Telefono.** Le tabelle stanno nello schermo."] }] };
  await page.route("**/v1/admin/me/whats-new", (r) => r.fulfill({ json: { version: "9.9.9", current: notes, unseen: [notes] } }));
  const shown = await inboxAt(page, "waiting", `site=${made.widget.id}&c=${a}`);
  await expect(page.locator(".whats-new")).toBeVisible();
  const [over, pane] = [await page.locator(".whats-new").boundingBox(), await shown.locator(".ib-pane").boundingBox()];
  expect(pane.y - over.y - over.height).toBeGreaterThanOrEqual(12);
});

/** The saved replies the page reads: six, or one with a long title. */
const REPLY = { body: "Buongiorno, il suo appuntamento è confermato per lunedì mattina.", language: null, personal: false };
const REPLIES = Array.from({ length: 6 }, (_, i) => ({ ...REPLY, id: `srp_${i}`, title: `Risposta per i servizi demografici e lo sportello polifun 0${i + 1}` }));
const LONG = { ...REPLY, id: "srp_l", title: "Documenti da portare allo sportello per il rinnovo della carta d'identità elettronica di un minore, con la delega di chi non può esserci" };
/** Whether each part of the open list of quick replies is whole, in sight and with nothing over it. */
const wholeIn = (shown, parts) =>
  shown.locator(".qr-pop").evaluate(
    (pop, parts) =>
      parts.map((part) => {
        const el = pop.querySelector(part);
        const [r, list] = [el, el.closest(".qr-list") ?? pop].map((x) => x.getBoundingClientRect());
        const points = [r.top + 2, (r.top + r.bottom) / 2, r.bottom - 2].flatMap((y) => [r.left + 16, r.right - 16].map((x) => document.elementFromPoint(x, y)));
        return r.top >= list.top - 1 && r.bottom <= list.bottom + 1 && points.every((x) => x && el.contains(x));
      }),
    parts,
  );
const [FIRST, SECOND] = [".qr-item:nth-child(1)", ".qr-item:nth-child(2)"];

for (const px of [16, 20]) {
  test(`on a low phone with the installation's frame and the text at ${px} px «Risposte rapide» shows its search and two replies, nothing over them`, async ({ page, request }) => {
    await api(request)("PATCH", "/settings/console-frame", FRAME);
    try {
      const a = await add("Iscrizione alla mensa scolastica", 60);
      await withTestDatabase(async (sql) => {
        for (let k = 0; k < 8; k++) await sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: made.tenantId, conversation_id: a, role: k % 2 ? "assistant" : "user", content: `Messaggio ${k + 1} allo sportello, con una frase abbastanza lunga da andare a capo.`, status: "complete", created_at: new Date(Date.now() - 60_000 + k * 1000) })}`;
      });
      let replies = REPLIES;
      await page.route("**/v1/admin/saved-replies*", (r) => r.fulfill({ json: replies }));
      await signInAs(page, "agent", { lang: "it" });
      await page.setViewportSize({ width: 360, height: 640 });
      await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: px, fixed: Math.round(px * 0.8125) } });
      const shown = await inboxAt(page, "waiting", `site=${made.widget.id}&c=${a}`);
      await shown.locator(".ib-head-top").getByRole("button", { name: "Prendi in carico" }).tap();
      await expect(shown.locator(".ib-head-top .ib-main")).toHaveText("Segna come risolta");
      const rapid = shown.getByRole("button", { name: "Risposte rapide" });
      // At the newest message, and at the page's end, with the frame's footer in sight.
      for (const end of [false, true]) {
        if (end) await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
        await rapid.tap();
        await expect(shown.locator(".qr-item").nth(1)).toBeVisible();
        expect(await wholeIn(shown, [".qr-search", FIRST, SECOND, ".qr-foot a"]), `the search, two replies and «Gestisci», ${end ? "at the page's end" : "at the newest message"}`).toEqual([true, true, true, true]);
        await rapid.tap();
        await expect(shown.locator(".qr-pop")).toBeHidden();
      }
      // The title is back in its place once the list is closed.
      expect(await shown.locator(".ib-main").evaluate((b) => ((r) => b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)))(b.getBoundingClientRect()))).toBe(true);
      // Asked for with «/» in the reply box: the same room, without the search, and what one types stays in sight.
      await shown.locator(".ib-input").fill("/ris");
      await expect(shown.locator(".qr-item").nth(1)).toBeVisible();
      await expect(shown.locator(".qr-search")).toBeHidden();
      expect(await wholeIn(shown, [FIRST, SECOND, ".qr-foot a"]), "with «/»: two replies and «Gestisci»").toEqual([true, true, true]);
      expect(await shown.locator(".ib-input").evaluate((el) => ((r) => el === document.elementFromPoint(r.left + 20, r.top + 16))(el.getBoundingClientRect()))).toBe(true);
      await shown.locator(".qr-item").nth(1).tap();
      await expect(shown.locator(".ib-input")).toHaveValue(/^Buongiorno, il suo appuntamento/);
      // The only reply there is, with a title of several lines.
      await shown.locator(".ib-input").fill("");
      replies = [LONG];
      const again = await inboxAt(page, "waiting", `site=${made.widget.id}&c=${a}`);
      await again.getByRole("button", { name: "Risposte rapide" }).tap();
      await expect(again.locator(".qr-item")).toHaveCount(1);
      expect(await wholeIn(again, [".qr-search", FIRST, ".qr-foot a"]), "the search, the only reply and «Gestisci»").toEqual([true, true, true]);
    } finally {
      await api(request)("PATCH", "/settings/console-frame", NO_FRAME);
    }
  });
}

for (const px of [16, 20]) {
  test(`on a phone held sideways, with the text at ${px} px, the quick replies leave their button and those beside it in reach`, async ({ page }) => {
    const a = await add("Iscrizione alla mensa scolastica", 60);
    await page.route("**/v1/admin/saved-replies*", (r) => r.fulfill({ json: REPLIES }));
    await signInAs(page, "agent", { lang: "it" });
    await page.setViewportSize({ width: 640, height: 360 });
    await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: px, fixed: Math.round(px * 0.8125) } });
    const shown = await inboxAt(page, "waiting", `site=${made.widget.id}&c=${a}`);
    await shown.locator(".ib-head-top").getByRole("button", { name: "Prendi in carico" }).tap();
    await expect(shown.locator(".ib-head-top .ib-main")).toHaveText("Segna come risolta");
    const rapid = shown.getByRole("button", { name: "Risposte rapide" });
    // With nothing written, and with a reply begun, whose box is taller.
    for (const text of ["", "Buongiorno,"]) {
      await shown.locator(".ib-input").fill(text);
      await rapid.tap();
      await expect(shown.locator(".qr-item").first()).toBeVisible();
      const seen = await shown.locator(".ib-composer").evaluate((form) => {
        const box = (el) => el.getBoundingClientRect();
        const hit = (el) => el.contains(document.elementFromPoint(box(el).left + box(el).width / 2, box(el).top + box(el).height / 2));
        const pop = form.querySelector(".qr-pop");
        const buttons = [...form.querySelectorAll(".ib-tools button")].filter((b) => b.offsetWidth);
        return { reached: buttons.map(hit), search: hit(pop.querySelector(".qr-search")), down: pop.style.getPropertyValue("--qr-down"), height: Math.round(box(pop).height), limit: Math.round(innerHeight * 0.55) };
      });
      expect(seen.reached.length, JSON.stringify(seen)).toBeGreaterThanOrEqual(3);
      expect([...seen.reached, seen.search], JSON.stringify(seen)).not.toContain(false);
      // Moved down only where that gives it room.
      if (!text) expect([seen.height, seen.down], JSON.stringify(seen)).toEqual([seen.limit, "0px"]);
      await rapid.tap();
      await expect(shown.locator(".qr-pop")).toBeHidden();
    }
  });
}

test("the line that offers the alerts has controls for a finger, on a phone and on a tablet", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(Notification, "permission", { configurable: true, get: () => "default" }));
  await add("Certificato di residenza", 60);
  await signInAs(page, "agent", { lang: "it" });
  for (const width of [360, 390, 768, 1024]) {
    await page.setViewportSize({ width, height: 800 });
    const shown = await inboxAt(page, "waiting");
    const [turnOn, cross] = [await shown.locator(".ib-alerts-offer>.btn").boundingBox(), await shown.locator(".ib-alerts-offer>.ib-x").boundingBox()];
    expect(Math.min(turnOn.height, cross.width, cross.height), `${width} px`).toBeGreaterThanOrEqual(44);
  }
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
  await readAgain(page);
  await expect(shown.locator(".ib-empty")).toBeVisible();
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
  await expect(second.nth(0)).toHaveText(/^n\. \d+ maria\.example · Vorrei parlare/);
  await expect(second.nth(1)).toHaveText(/^n\. \d+ luca\.example · Vorrei parlare/);
  await expect(second.nth(2)).toHaveText(/^n\. \d+ Vorrei parlare/);
});
