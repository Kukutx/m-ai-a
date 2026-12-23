// The reply box of the Inbox is as tall as what is written, up to a third of the window (six lines on a phone), then it
// scrolls by whole lines; the newest message stays right over it, and what one reads higher up stays where it is. What
// moves is read on every frame, once painted: a still picture cannot show it.
import { randomBytes } from "node:crypto";
import { expect, seed, signInAs, test, withTestDatabase } from "./helpers.js";

const id = (prefix) => `${prefix}_E2EIB${randomBytes(8).toString("hex").toUpperCase()}`;
const made = { assistant: null, widget: null, replies: [], tenantId: null };
const api = (request) => async (method, path, data) => {
  const res = await request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed().adminKey}` }, ...(data === undefined ? {} : { data }) });
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
};
const lines = (n, from = 1) => Array.from({ length: n }, (_, i) => `Riga ${i + from}`).join("\n");

/** A request with 24 messages of a line each, waiting or handled by `mine`: its id. */
async function add(mine = null) {
  const at = new Date(Date.now() - 30 * 60_000);
  const cid = id("conv");
  await withTestDatabase(async (sql) => {
    await sql`INSERT INTO conversations ${sql({ id: cid, tenant_id: made.tenantId, assistant_id: made.assistant.id, widget_id: made.widget.id, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title: "Certificato di residenza", created_at: at, updated_at: at, handoff_at: at, handoff_notified_at: at, handoff_reason: "Vorrei parlare con una persona", ...(mine ? { mode: "human", assignee_id: mine, assignee_name: "Agent", assigned_at: at } : {}) })}`;
    for (let k = 0; k < 24; k++)
      await sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: made.tenantId, conversation_id: cid, role: k % 2 ? "assistant" : "user", content: `Messaggio ${k + 1} allo sportello.`, status: "complete", created_at: new Date(at.getTime() + k * 1000) })}`;
  });
  return cid;
}

test.beforeAll(async ({ request }) => {
  const admin = api(request);
  made.assistant = await admin("POST", "/assistants", { name: `Sportello riquadro ${Date.now()}`, mainLanguage: "it" });
  made.widget = (await admin("POST", "/widgets", { name: "Sito riquadro", assistantId: made.assistant.id, allowedOrigins: [], defaultLocale: "it" })).widget;
  [{ tenant_id: made.tenantId }] = await withTestDatabase((sql) => sql`SELECT tenant_id FROM widgets WHERE id = ${made.widget.id}`);
});
// The page first: it goes on reading its request.
test.afterEach(async ({ page }) => {
  await page.goto("about:blank");
  await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE widget_id = ${made.widget.id}`);
});
test.afterAll(async ({ request }) => {
  for (const r of made.replies) await api(request)("DELETE", `/saved-replies/${r.id}`);
  await api(request)("DELETE", `/widgets/${made.widget.id}`);
  await api(request)("DELETE", `/assistants/${made.assistant.id}`);
});

const shownPage = (page) => page.locator("section.page:not(.pending):not([aria-busy])");
/** The request `cid` open in a window of `width` × `height`, with the text at `px`. */
async function open(page, cid, { width, height, px = 16 }) {
  await page.setViewportSize({ width, height });
  if (px !== 16) await page.addInitScript((px) => document.addEventListener("DOMContentLoaded", () => (document.documentElement.style.fontSize = `${px}px`)), px);
  await page.goto("about:blank");
  await page.goto(`/admin/#/inbox?tab=${cid.tab ?? "waiting"}&site=${made.widget.id}&groups=all&c=${cid.id ?? cid}`);
  const shown = shownPage(page);
  await expect(shown.locator(".ib-input")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  // At the newest message, as every request opens.
  await expect.poll(() => gapOf(page)).toBeGreaterThanOrEqual(0);
  return shown;
}
/** From the newest message to the reply box under it. */
const gapOf = (page) =>
  page.evaluate(() => {
    const p = document.querySelector("section.page:not(.pending)");
    return Math.round(p.querySelector(".ib-composer").getBoundingClientRect().top - [...p.querySelectorAll(".ib-thread .ib-msg")].at(-1).getBoundingClientRect().bottom);
  });
/** The box in lines of text: how many it shows, how many are above, what is left under; its part of the window. */
const inLines = (box) =>
  box.evaluate((el) => {
    const line = parseFloat(getComputedStyle(el).lineHeight);
    // A line, give or take the two pixels a scroll is rounded by.
    const whole = (n) => (Math.abs(n - Math.round(n)) * line <= 2 ? Math.round(n) : Math.round(n * 100) / 100);
    return { shows: whole(el.clientHeight / line), above: whole(el.scrollTop / line), under: whole((el.scrollHeight - el.clientHeight - el.scrollTop) / line), part: el.offsetHeight / innerHeight };
  });

/** On every painted frame from now on: the room between the newest message and the box, the header, the box's lower edge, and the message `reading`. */
const watch = (page, reading = null) =>
  page.evaluate((reading) => {
    const seen = { gap: [], head: [], bottom: [], read: [], height: [] };
    window.__box = { on: true, seen };
    const paint = new MessageChannel();
    paint.port1.onmessage = () => {
      if (!window.__box.on) return;
      const p = document.querySelector("section.page:not(.pending)");
      const at = (el) => el.getBoundingClientRect();
      const [form, msgs] = [p.querySelector(".ib-composer"), [...p.querySelectorAll(".ib-thread .ib-msg")]];
      const now = { gap: at(form).top - at(msgs.at(-1)).bottom, head: at(p.querySelector(".ib-head-top")).top, bottom: at(form).bottom, height: at(form).height, read: reading === null ? 0 : at(msgs[reading]).top };
      for (const [k, v] of Object.entries(now)) if (seen[k].at(-1) !== Math.round(v)) seen[k].push(Math.round(v));
      next();
    };
    const next = () => requestAnimationFrame(() => paint.port2.postMessage(0));
    next();
  }, reading);
const seenBy = async (page) => {
  await page.waitForTimeout(150);
  return page.evaluate(() => ((window.__box.on = false), window.__box.seen));
};
/** How far apart the places seen are. */
const spread = (places) => Math.max(...places) - Math.min(...places);

const SCREENS = [
  { width: 1526, height: 740 },
  { width: 1280, height: 720 },
  { width: 1366, height: 768, px: 20 },
  { width: 390, height: 844 },
  { width: 360, height: 800, px: 20 },
];
const named = ({ width, height, px = 16 }) => `${width} × ${height}${px === 16 ? "" : `, text at ${px} px`}`;

for (const screen of SCREENS) {
  test(`at ${named(screen)} the reply box grows line by line to its limit, then scrolls by whole lines; the newest message stays right over it`, async ({ page }) => {
    const mine = await signInAs(page, "agent", { lang: "it" });
    const shown = await open(page, { id: await add(mine), tab: "mine" }, screen);
    const box = shown.locator(".ib-input");
    await box.click();
    // A phone keeps the room of the longest hint, three lines there.
    const least = (await inLines(box)).shows;
    expect(least).toBe(screen.width > 480 ? 2 : 3);
    await watch(page);
    const grown = [];
    for (let n = 1; n <= 16; n++) {
      await page.keyboard.type(`${n > 1 ? "\n" : ""}Riga ${n}`);
      grown.push(await inLines(box));
    }
    const was = await seenBy(page);
    const limit = grown.at(-1).shows;
    const said = JSON.stringify({ least, grown, was });
    expect(limit, said).toBe(Math.round(limit));
    if (screen.width > 900) expect(limit, said).toBeGreaterThan(6);
    else expect(limit, said).toBe(6);
    expect(grown.at(-1).part, said).toBeLessThanOrEqual(0.34);
    // Each line as it is written, all of them until the limit; past it, whole lines, the last one written in sight.
    expect(grown.map((g) => g.shows), said).toEqual(grown.map((_, i) => Math.min(limit, Math.max(least, i + 1))));
    expect(grown.map((g) => g.above), said).toEqual(grown.map((_, i) => Math.max(0, i + 1 - limit)));
    expect(Math.max(...grown.map((g) => g.under)), said).toBe(0);
    // On no frame does the newest message go under the box, nor anything else move.
    expect(Math.min(...was.gap), said).toBeGreaterThanOrEqual(0);
    for (const what of ["gap", "bottom", ...(screen.width > 900 ? ["head"] : [])]) expect(spread(was[what]), `${what}: ${said}`).toBeLessThanOrEqual(1);
    // An address longer than the box breaks in it: nothing is wider.
    const wide = () => shown.locator(".ib-composer").evaluate((f) => [Math.round(f.getBoundingClientRect().width), document.scrollingElement.scrollWidth > innerWidth]);
    const before = await wide();
    await box.fill(`https://example.com/${"modulo-".repeat(60)}`);
    expect(await wide()).toEqual(before);
    expect((await inLines(box)).shows).toBeGreaterThan(1);
    // Emptied, it is as it was.
    await box.fill("");
    expect((await inLines(box)).shows).toBe(least);
    expect(await gapOf(page)).toBeGreaterThanOrEqual(0);
  });

  test(`at ${named(screen)} the first letter written over the hint moves nothing, nor does the last one taken away`, async ({ page }) => {
    const mine = await signInAs(page, "agent", { lang: "it" });
    for (const at of [{ id: await add(), tab: "waiting" }, { id: await add(mine), tab: "mine" }]) {
      const shown = await open(page, at, screen);
      const box = shown.locator(".ib-input");
      await box.click();
      // The hint is whole.
      expect(await box.evaluate((el) => el.scrollHeight - el.clientHeight), at.tab).toBeLessThanOrEqual(1);
      await watch(page);
      await page.keyboard.type("B");
      await page.waitForTimeout(100);
      await page.keyboard.press("Backspace");
      const was = await seenBy(page);
      expect([was.gap.length, was.head.length, was.bottom.length, was.height.length], `${at.tab}: ${JSON.stringify(was)}`).toEqual([1, 1, 1, 1]);
    }
  });
}

for (const screen of [SCREENS[1], SCREENS[3]]) {
  test(`at ${named(screen)} what is read higher up stays where it is while one writes`, async ({ page }) => {
    const mine = await signInAs(page, "agent", { lang: "it" });
    const shown = await open(page, { id: await add(mine), tab: "mine" }, screen);
    const wide = screen.width > 900;
    await shown.locator(".ib-thread").evaluate((t, wide) => (wide ? (t.scrollTop = 120) : window.scrollTo(0, 260)), wide);
    await expect.poll(() => gapOf(page)).toBeLessThan(0);
    await shown.locator(".ib-input").evaluate((el) => el.focus({ preventScroll: true }));
    await watch(page, 6);
    await page.keyboard.type(lines(8));
    const was = await seenBy(page);
    expect(was.height.length, JSON.stringify(was)).toBeGreaterThan(3);
    expect([was.read.length, was.head.length, was.bottom.length], JSON.stringify(was)).toEqual([1, 1, 1]);
  });

  test(`at ${named(screen)} a draft of the assistant's and a quick reply show whole at once, and sent the box is as it was; the newest message in sight throughout`, async ({ page, request }) => {
    const mine = await signInAs(page, "agent", { lang: "it" });
    const cid = await add(mine);
    const title = `Orari ${id("r").slice(-6).toLowerCase()}`;
    made.replies.push(await api(request)("POST", "/saved-replies", { title, body: lines(5), personal: false }));
    await page.route(`**/v1/admin/conversations/${cid}/draft*`, (r) => r.fulfill({ json: { draft: lines(5), toFill: [], removed: 0, sources: [] } }));
    const shown = await open(page, { id: cid, tab: "mine" }, screen);
    const box = shown.locator(".ib-input");
    const least = (await inLines(box)).shows;
    const whole = { shows: 5, above: 0, under: 0 };
    await shown.locator(".ib-composer").getByRole("button", { name: /Bozza/ }).click();
    await expect(box).toHaveValue(lines(5));
    expect(await inLines(box)).toMatchObject(whole);
    await expect.poll(() => gapOf(page)).toBeGreaterThanOrEqual(0);
    await box.fill("");
    expect((await inLines(box)).shows).toBe(least);
    await box.pressSequentially(`/${title.split(" ")[1]}`);
    await expect(shown.locator(".qr-pop")).toContainText(title);
    await page.keyboard.press("Enter");
    await expect(box).toHaveValue(lines(5));
    expect(await inLines(box)).toMatchObject(whole);
    await expect.poll(() => gapOf(page)).toBeGreaterThanOrEqual(0);
    await watch(page);
    await shown.locator(".ib-composer [type=submit]").click();
    await expect(shown.locator(".ib-thread .ib-msg").last()).toContainText("Riga 5");
    await expect(box).toHaveValue("");
    expect((await inLines(box)).shows).toBe(least);
    await expect.poll(() => gapOf(page)).toBeGreaterThanOrEqual(0);
    const was = await seenBy(page);
    expect(spread(was.bottom), JSON.stringify(was)).toBeLessThanOrEqual(1);
  });

  test(`at ${named(screen)} a colleague's change draws the page again with the box as tall as it was, and the text in it`, async ({ page, request }) => {
    const mine = await signInAs(page, "agent", { lang: "it" });
    const cid = await add(mine);
    const shown = await open(page, { id: cid, tab: "mine" }, screen);
    const box = shown.locator(".ib-input");
    await box.fill(lines(9));
    const before = await inLines(box);
    await api(request)("POST", `/conversations/${cid}/assign`, { force: true, displayName: "Collega" });
    await shown.locator(".ib-stale").getByRole("button", { name: "Mostra la versione aggiornata" }).click({ timeout: 25_000 });
    await expect(shown.locator(".ib-stale")).toHaveCount(0);
    await expect(box).toHaveValue(lines(9));
    const after = await inLines(box);
    expect(after.shows).toBe(before.shows);
    expect(after.above).toBe(Math.round(after.above));
    await expect.poll(() => gapOf(page)).toBeGreaterThanOrEqual(0);
    await box.fill("");
  });
}

for (const [width, height] of [
  [844, 390],
  [360, 420],
]) {
  test(`in a short window (${width} × ${height}) the box in use shows whole lines too, scrolled or not`, async ({ page }) => {
    const mine = await signInAs(page, "agent", { lang: "it" });
    const shown = await open(page, { id: await add(mine), tab: "mine" }, { width, height: 800 });
    await page.setViewportSize({ width, height });
    const box = shown.locator(".ib-input");
    await box.click();
    const empty = await shown.locator(".ib-composer").boundingBox();
    expect(await inLines(box)).toMatchObject({ shows: 4, above: 0 });
    await page.keyboard.type(lines(7));
    expect(await inLines(box)).toMatchObject({ shows: 4, above: 3, under: 0 });
    expect(await shown.locator(".ib-composer").boundingBox()).toEqual(empty);
    await box.fill("");
  });
}
