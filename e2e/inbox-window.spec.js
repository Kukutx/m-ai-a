// The Inbox in its window (1.0.56), with and without the installation's frame: it stays where it is, and in it only the list
// and the conversation scroll, each with a thin bar that takes nothing from the text (the page scrolls for a menu taller
// than the window and for the frame's footer, as every page: menu-place.js); the column of views fits whole, its foot
// always in sight; on a narrower window the views are a panel that the list's title opens; and nothing moves while a
// request is opened, a view changed, a control pressed, the window resized or another page left for this one. The frames
// are recorded: a still picture cannot show that. With the browser's own scroll bars, which take room.
import { randomBytes } from "node:crypto";
import { expect, expectAccessible, seed, signInAs, test, withTestDatabase } from "./helpers.js";
import { expectPageStays } from "./menu-place.js";

test.use({ launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined, ignoreDefaultArgs: ["--hide-scrollbars"] } });
test.describe.configure({ mode: "serial" });

const MIN = 60_000;
const LOGO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFElEQVR4nGPkyipkwAaYsIoOWgkAt78A9QnOwwEAAAAASUVORK5CYII=";
const FRAME = { enabled: true, bandLogo: LOGO, bandLogoName: "Example City", footerText: "A project of", footerLogo: LOGO, footerLogoName: "Example Foundation", legalName: "Example S.r.l. - VAT 00000000000" };
const NO_FRAME = { ...Object.fromEntries(Object.keys(FRAME).map((k) => [k, null])), enabled: false };
const id = (prefix) => `${prefix}_E2EWI${randomBytes(8).toString("hex").toUpperCase()}`;
const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const made = { assistant: null, widgets: [], team: null, open: [] };

const api = (request) => async (method, path, data) => {
  const res = await request.fetch(`/v1/admin${path}`, { method, headers: headers(), ...(data === undefined ? {} : { data }) });
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
};

test.beforeAll(async ({ request }) => {
  const admin = api(request);
  made.assistant = await admin("POST", "/assistants", { name: `Sportello ${Date.now()}`, mainLanguage: "it" });
  // Channels: requests wait on four, two of them with names of two lines in the column. As many idle ones as a large
  // organization has: the list of every channel is longer than its box.
  for (let i = 1; i <= 40; i++) {
    const name = i === 2 ? "Portale dei servizi online del Comune" : i === 4 ? "Sportello unico per l'edilizia privata" : `Canale finestra ${i}`;
    made.widgets.push((await admin("POST", "/widgets", { name, assistantId: made.assistant.id, allowedOrigins: [], defaultLocale: "it" })).widget);
  }
  await admin("PUT", "/team-settings", { label: "offices" });
  made.team = await admin("POST", "/teams", { name: "Anagrafe", description: "Certificati e residenza", memberIds: [] });
  await withTestDatabase(async (sql) => {
    const [{ tenant_id: tenantId }] = await sql`SELECT tenant_id FROM widgets WHERE id = ${made.widgets[0].id}`;
    for (let i = 0; i < 16; i++) {
      const at = new Date(Date.now() - (50 - i) * MIN);
      const cid = id("conv");
      await sql`INSERT INTO conversations ${sql({ id: cid, tenant_id: tenantId, assistant_id: made.assistant.id, widget_id: made.widgets[i < 10 ? 0 : (i % 3) + 1].id, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title: `Richiesta di appuntamento ${i + 1}`, created_at: at, updated_at: at, handoff_at: at, handoff_notified_at: at, handoff_reason: "La superficie indicata nell'avviso non è quella della casa e la persona chiede a chi scrivere" })}`;
      for (let k = 0; k < 8; k++)
        await sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: tenantId, conversation_id: cid, role: k % 2 ? "assistant" : "user", content: `Messaggio ${k + 1} allo sportello.`, status: "complete", created_at: new Date(at.getTime() + k * 1000) })}`;
      made.open.push(cid);
    }
  });
});

test.afterAll(async ({ request }) => {
  const admin = api(request);
  await admin("PATCH", "/settings/console-frame", NO_FRAME);
  if (made.widgets.length) await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE widget_id IN ${sql(made.widgets.map((w) => w.id))}`);
  if (made.team) await admin("DELETE", `/teams/${made.team.id}`);
  await admin("PUT", "/team-settings", { label: "groups" });
  for (const w of made.widgets) await admin("DELETE", `/widgets/${w.id}`);
  if (made.assistant) await admin("DELETE", `/assistants/${made.assistant.id}`);
});

const shownAt = (page, hash) => page.locator(`section.page:not(.pending):not([aria-busy])[data-route="${hash}"]`);
async function inboxAt(page, hash) {
  await page.goto(`/admin/${hash}`);
  const shown = shownAt(page, hash);
  await expect(shown.locator(".ib")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return shown;
}

/** What scrolls up and down on the page, and the page itself where the Inbox makes it longer than the menu does. */
const scrollers = (page) =>
  page.evaluate(() => {
    const root = document.scrollingElement;
    const own = [...document.querySelectorAll("section.page:not(.pending) *")].filter((el) => el.getClientRects().length && /auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1);
    // The console's box: down to the window's bottom, or as tall as the menu. The frame's footer comes after it.
    const [box, menu] = [".layout", ".side"].map((s) => document.querySelector(s).getBoundingClientRect());
    const longer = box.bottom + scrollY > Math.max(innerHeight, box.top + scrollY + menu.height) + 3;
    return [...(longer || root.scrollWidth > innerWidth + 1 ? [`the page: ${root.scrollWidth} x ${root.scrollHeight}`] : []), ...own.map((el) => el.classList[0])];
  });

/** The elements of `selector` that are not whole on screen, or have something over their middle. */
const covered = (shown, selector) =>
  shown.locator(selector).evaluateAll((els) =>
    els
      .filter((el) => el.checkVisibility())
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.top < 0 || r.left < 0 || r.bottom > innerHeight || r.right > innerWidth || !el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      })
      .map((el) => el.textContent),
  );

/** The rows of the column's foot whose text is not whole: a word broken in two, or a text past its row or over its switch. */
const torn = (shown) =>
  shown.locator(".ib-foot-link").evaluateAll((els) =>
    els
      .filter((el) => el.checkVisibility())
      .flatMap((el) => {
        const [row, end] = [el.getBoundingClientRect(), el.querySelector("input")?.getBoundingClientRect().left ?? Infinity];
        const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const bad = [];
        for (let t = texts.nextNode(); t; t = texts.nextNode()) {
          // A line of text, not its letters' box, which is taller.
          const half = parseFloat(getComputedStyle(t.parentElement).lineHeight) / 2;
          for (const m of t.data.matchAll(/\S+/g)) {
            const word = document.createRange();
            word.setStart(t, m.index);
            word.setEnd(t, m.index + m[0].length);
            const r = word.getBoundingClientRect();
            const [top, bottom] = [(r.top + r.bottom) / 2 - half, (r.top + r.bottom) / 2 + half];
            const lines = new Set([...word.getClientRects()].map((x) => Math.round(x.top))).size;
            if (lines > 1 || top < row.top - 1 || bottom > row.bottom + 1 || r.right > Math.min(row.right, end)) bad.push(`${m[0]}: ${lines} lines, ${Math.round(r.left)}-${Math.round(r.right)} in ${Math.round(row.left)}-${Math.round(Math.min(row.right, end))}, ${(top - row.top).toFixed(1)} from the top, ${(row.bottom - bottom).toFixed(1)} from the bottom`);
          }
        }
        return bad;
      }),
  );

/** The browser's text size: 16 px, 20 at 125 %. */
const textAt = async (page, px) => (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: px, fixed: Math.round(px * 0.8125) } });

const LAPTOPS = [
  [1509, 790],
  [1366, 768],
  [1366, 650],
  [1280, 720],
  [1920, 1080],
];
const NARROW = [
  [1200, 800],
  [1093, 614],
  [944, 656],
];

for (const frame of [false, true]) {
  const how = frame ? "in the installation's frame" : "without the frame";

  test(`${how} the Inbox fits the window and stays in it, only the list and the conversation scroll, and the footer is under it`, async ({ page, request }) => {
    test.setTimeout(180_000);
    await api(request)("PATCH", "/settings/console-frame", frame ? FRAME : NO_FRAME);
    await signInAs(page, "admin", { lang: "it" });
    for (const [width, height] of [...LAPTOPS, ...NARROW]) {
      const what = `${width} × ${height}`;
      await page.setViewportSize({ width, height });
      for (const hash of ["#/inbox?tab=waiting", `#/inbox?tab=waiting&c=${made.open[2]}`]) {
        const shown = await inboxAt(page, hash);
        if (hash.includes("&c=")) await expect(shown.locator(".ib-thread .ib-msg")).toHaveCount(8);
        await expect.poll(async () => (await scrollers(page)).filter((s) => s !== "ib-list" && s !== "ib-thread"), { message: `${what} ${hash}` }).toEqual([]);
        // To the window's bottom, less the page's own margin.
        const under = await shown.locator(".ib").evaluate((el) => innerHeight - el.getBoundingClientRect().bottom);
        expect(under, `${what}: the space under the Inbox`).toBeGreaterThan(8);
        expect(under, `${what}: the space under the Inbox`).toBeLessThan(24);
        // The menu and the footer go by with the page; the Inbox, its reply box and its last button stay.
        const inSight = hash.includes("&c=") ? [".ib-head-top h2", ".ib-input", '.ib-tools [type="submit"]'] : [".ib-search", ".ib-list"];
        await expectPageStays(page, shown, { inSight, list: ".ib-list", label: `${what} ${hash}` });
        await expect(page.locator(".cf-foot"), what).toHaveCount(frame ? 1 : 0);
        if (!frame) continue;
        await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
        await expect(page.locator(".cf-foot"), what).toBeInViewport({ ratio: 0.99 });
        await page.evaluate(() => scrollTo(0, 0));
      }
    }
    // Also with the browser's text at 125 %, on a laptop.
    await textAt(page, 20);
    await page.setViewportSize({ width: 1526, height: 790 });
    const large = await inboxAt(page, `#/inbox?tab=waiting&c=${made.open[2]}`);
    await expect(large.locator(".ib-thread .ib-msg")).toHaveCount(8);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe("20px");
    await expect.poll(async () => (await scrollers(page)).filter((s) => s !== "ib-list" && s !== "ib-thread"), { message: "text at 125 %" }).toEqual([]);
    expect(await covered(large, ".ib-rail .ib-view, .ib-rail .ib-foot-link, .ib-more > summary"), "text at 125 %").toEqual([]);
  });

  test(`${how} the column of views fits whole on a laptop, its foot in sight; «Canali» counts what waits where it has no room, and lists every channel in the column, whole rows only`, async ({ page, request }) => {
    test.setTimeout(120_000);
    await api(request)("PATCH", "/settings/console-frame", frame ? FRAME : NO_FRAME);
    await signInAs(page, "admin", { lang: "it" });
    const all = (await api(request)("GET", "/widgets")).length;
    for (const [width, height] of LAPTOPS) {
      const what = `${width} × ${height}`;
      await page.setViewportSize({ width, height });
      const shown = await inboxAt(page, "#/inbox?tab=waiting");
      expect(await covered(shown, ".ib-rail .ib-view, .ib-rail .ib-foot-link, .ib-more > summary, .ib-teams > .ib-rail-label"), what).toEqual([]);
      await expect(shown.locator(".ib-foot-link"), what).toHaveCount(4);
      expect(await torn(shown), what).toEqual([]);
      // The offices under their word, and what one's own also has.
      expect((await shown.locator(".ib-teams > .ib-rail-label").boundingBox()).height, what).toBeGreaterThan(12);
      await expect(shown.locator('[data-team="mine"]'), what).toHaveText("I miei uffici e quelle senza ufficio");
      const inSight = shown.locator(".ib-sites > .ib-views > .ib-site").filter({ visible: true });
      // The one with the most waiting is always in the column; none idle is, and what waits where there is no room is
      // counted by the group's name.
      await expect(inSight.first(), what).toHaveText(new RegExp(`^${made.widgets[0].name}10$`));
      const numbers = async (at) => (await at.locator(".ib-count").allTextContents()).map(Number);
      const seen = await numbers(inSight);
      expect(seen, what).toHaveLength(await inSight.count());
      const summary = shown.locator(".ib-more > summary");
      await summary.click();
      const every = shown.locator(".ib-more .ib-site");
      await expect(every, what).toHaveCount(all);
      const waits = (await numbers(every)).reduce((sum, n) => sum + n, 0) - seen.reduce((sum, n) => sum + n, 0);
      await expect(summary.locator(".ib-count"), what).toHaveText(waits ? [String(waits)] : []);
      if (waits) await expect(summary.locator(".ib-count"), what).toHaveAttribute("aria-label", `${waits} in attesa`);
      // The list lies over what is under it in the column, to its end and no further, and ends with a whole row.
      const box = await shown.locator(".ib-more-box").evaluate((el) => {
        const b = el.getBoundingClientRect();
        const rail = el.closest(".ib-rail").getBoundingClientRect();
        const list = el.querySelector(".ib-views").getBoundingClientRect();
        const under = [];
        for (let y = b.top + 4; y < b.bottom - 4; y += 8) for (const x of [b.left + 12, b.left + b.width / 2]) if (!el.contains(document.elementFromPoint(x, y))) under.push(`${Math.round(x)},${Math.round(y)}`);
        const cut = [...el.querySelectorAll(".ib-site")].map((a) => a.getBoundingClientRect()).filter((r) => r.top < list.bottom - 1 && r.bottom > list.bottom + 1).length;
        return { under, cut, inside: b.left >= rail.left && b.right <= rail.right && b.bottom <= rail.bottom, end: Math.round(rail.bottom - b.bottom), wide: el.scrollWidth - el.clientWidth };
      });
      expect(box, what).toEqual({ under: [], cut: 0, inside: true, end: expect.any(Number), wide: 0 });
      expect(box.end, `${what}: to the column's end`).toBeLessThan(24);
      await page.keyboard.press("Escape");
      await expect(shown.locator(".ib-more"), what).not.toHaveAttribute("open", /.*/);
    }
  });
}

test("in the installation's frame, with a newer console offered in the menu, the Inbox still fits the window and stays in it", async ({ page, request }) => {
  await api(request)("PATCH", "/settings/console-frame", FRAME);
  await page.clock.install();
  let version = null;
  await page.route("**/readyz", async (r) => {
    const response = await r.fetch();
    const json = await response.json();
    await r.fulfill({ response, json: version ? { ...json, version } : json });
  });
  await page.setViewportSize({ width: 1366, height: 768 });
  await signInAs(page, "admin", { lang: "it" });
  const shown = await inboxAt(page, `#/inbox?tab=waiting&c=${made.open[2]}`);
  await expect(shown.locator(".ib-thread .ib-msg")).toHaveCount(8);
  await expect(page.locator(".cf-version")).toBeVisible();
  version = "999.0.0";
  await page.clock.fastForward("05:00");
  // (A row of the menu, or its icon where the menu has no room for one.)
  await expect(page.locator(".help-entry :is(.update-now,.update-open):visible")).toHaveCount(1);
  const under = () => shown.locator(".ib").evaluate((el) => Math.round(innerHeight - el.getBoundingClientRect().bottom));
  await expect.poll(under, "the space under the Inbox").toBeGreaterThan(8);
  expect(await under(), "the space under the Inbox").toBeLessThan(24);
  await expectPageStays(page, shown, { inSight: [".ib-input", '.ib-tools [type="submit"]'], list: ".ib-list", label: "with the offer" });
});

test("the channel chosen stays in the column, marked, also when nothing waits there and the window is low", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 650 });
  await signInAs(page, "admin", { lang: "it" });
  const last = made.widgets[11];
  const shown = await inboxAt(page, "#/inbox?tab=waiting");
  const summary = shown.locator(".ib-more > summary");
  await summary.click();
  const link = shown.locator(".ib-more .ib-site", { hasText: last.name });
  // Open and longer than its box, it scrolls inside, and it alone: its last channel is reached, the page stays.
  expect((await scrollers(page)).filter((s) => s !== "ib-list")).toEqual(["ib-views"]);
  await shown.locator(".ib-more .ib-site").last().scrollIntoViewIfNeeded();
  await expect(shown.locator(".ib-more .ib-site").last()).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await link.click();
  const chosen = shownAt(page, `#/inbox?tab=waiting&site=${last.id}`);
  await expect(chosen.locator(".ib-sites > .ib-views > .ib-site.current")).toHaveText(last.name);
  await expect(chosen.locator(".ib-sites > .ib-views > .ib-site.current")).toBeInViewport({ ratio: 1 });
  expect(await scrollers(page)).toEqual([]);
  await expect(chosen.locator(".ib-foot-link").last()).toBeInViewport({ ratio: 1 });
});

test("with the browser's text at 125 % no word of the views is broken, and where the column has no room they open from the list's title; every action on a request is in sight", async ({ page }) => {
  test.setTimeout(120_000);
  await signInAs(page, "admin", { lang: "it" });
  for (const [width, height, px, column] of [
    [1366, 768, 20, false],
    [1440, 900, 20, false],
    [1280, 720, 20, false],
    [1509, 790, 20, true],
    [1526, 790, 20, true],
    [1920, 1080, 24, true],
    [2576, 1290, 32, true],
    [3840, 2160, 40, true],
    [1440, 900, 16, true],
    [1280, 720, 16, true],
    [944, 656, 16, false],
  ]) {
    const what = `${width} × ${height}, text at ${px} px`;
    await textAt(page, px);
    await page.setViewportSize({ width, height });
    await page.goto("about:blank");
    const shown = await inboxAt(page, `#/inbox?tab=waiting&c=${made.open[2]}`);
    await expect(shown.locator(".ib-thread .ib-msg")).toHaveCount(8);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe(`${px}px`);
    for (const name of ["Prendi in carico", "Segna come risolta", "Trasferisci a…"]) await expect(shown.locator(".ib-head").getByRole("button", { name }), `${what}: ${name}`).toBeInViewport({ ratio: 1 });
    await expect(shown.locator(".ib-views-btn"), what).toHaveCount(column ? 0 : 1);
    if (!column) await shown.locator(".ib-views-btn").click();
    await expect(shown.locator(".ib-foot-link").last(), what).toBeInViewport({ ratio: 1 });
    expect(await torn(shown), what).toEqual([]);
    expect(await covered(shown, ".ib-rail .ib-view, .ib-rail .ib-foot-link"), what).toEqual([]);
  }
});

test("going from another page to the Inbox, to a request and back moves nothing in the menu and in the band", async ({ page, request }) => {
  test.setTimeout(120_000);
  await api(request)("PATCH", "/settings/console-frame", FRAME);
  await signInAs(page, "admin", { lang: "it" });
  const MENU = { menu: ".side", account: ".side .account", help: ".side .help-open", pages: ".side .nav", band: ".cf-band", logo: ".cf-logos" };
  for (const [width, height] of [
    [1093, 614],
    [1366, 768],
    [1526, 790],
    [2576, 1290],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto("/admin/#/teams");
    await expect(page.locator('section.page:not(.pending):not([aria-busy])[data-route="#/teams"]')).toBeVisible();
    await page.waitForTimeout(300);
    await record(page, MENU);
    for (const hash of ["#/inbox", "#/replies", `#/inbox?tab=waiting&c=${made.open[2]}`, "#/conversations"]) {
      await page.goto(`/admin/${hash}`);
      await expect(page.locator(`section.page:not(.pending):not([aria-busy])[data-route="${hash}"]`)).toBeVisible();
    }
    expect(await moved(page), `${width} × ${height}`).toEqual({});
  }
});

test("while the Inbox is read, the page it was opened from stays where it is", async ({ page }) => {
  await page.setViewportSize({ width: 1526, height: 790 });
  await signInAs(page, "admin", { lang: "it" });
  await page.goto("/admin/#/teams");
  await expect(page.locator('section.page:not(.pending):not([aria-busy])[data-route="#/teams"]')).toBeVisible();
  // Less than the 200 ms after which the Inbox shows as it loads.
  await page.route("**/v1/admin/conversations?**", async (r) => (await new Promise((go) => setTimeout(go, 120)), r.continue()));
  await page.evaluate(() => {
    window.__left = { on: true, drawn: 0, places: new Set() };
    const frame = () => {
      const left = document.querySelector('section.page:not(.pending)[data-route="#/teams"] h1');
      if (left) {
        window.__left.places.add(left.getBoundingClientRect().top);
        if (document.querySelector("section.page.pending.ib-page")) window.__left.drawn++;
      }
      if (window.__left.on) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  await page.locator('.side .nav [data-view="inbox"]').click();
  await expect(shownAt(page, "#/inbox").locator(".ib")).toBeVisible();
  const { drawn, places } = await page.evaluate(() => ((window.__left.on = false), { drawn: window.__left.drawn, places: [...window.__left.places] }));
  expect(drawn, "frames with the Inbox drawn, hidden, beside the page left").toBeGreaterThan(1);
  expect(places).toHaveLength(1);
});

for (const [width, height] of [
  [1509, 790],
  [390, 844],
]) {
  test(`at ${width} × ${height} a request opened by its address, with a slow answer, is in its place from the first moment`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await signInAs(page, "admin", { lang: "it" });
    await page.goto("about:blank");
    // Where the Inbox is drawn, frame by frame from the start, and whether «Loading…» was there.
    await page.addInitScript(() => {
      window.__first = { places: [], loading: 0 };
      const frame = () => {
        const p = document.querySelector("section.page:not(.pending)");
        const el = p?.querySelector(".ib");
        const line = p?.querySelector(":scope > .loading");
        if (line?.getClientRects().length) window.__first.loading++;
        // Once it is seen: on a phone it is drawn hidden until its messages are there.
        const at = el?.checkVisibility({ visibilityProperty: true }) ? Math.round(el.getBoundingClientRect().top + scrollY) : null;
        if (at !== null && window.__first.places.at(-1) !== at) window.__first.places.push(at);
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
    const late = (ms) => async (r) => (await new Promise((go) => setTimeout(go, ms)), r.continue());
    await page.route(`**/v1/admin/conversations/${made.open[2]}`, late(700));
    await page.route(`**/v1/admin/conversations/${made.open[2]}/messages*`, late(900));
    const shown = await inboxAt(page, `#/inbox?tab=waiting&c=${made.open[2]}`);
    await expect(shown.locator(".ib-thread .ib-msg")).toHaveCount(8);
    const first = await page.evaluate(() => window.__first);
    expect(first.loading, "frames with «Loading…»").toBeGreaterThan(5);
    expect(first.places, "where the Inbox was").toHaveLength(1);
  });
}

test("on a phone «Mostra tutto» keeps its room while it is not needed: the head of a request holds still at every width, and is the same there however the window came to it", async ({ page, request }) => {
  test.setTimeout(120_000);
  const admin = api(request);
  // A reason that fits a line of its own but not beside the wait, and nothing else cut: with «Mostra tutto» taking its room
  // only when shown, it is cut without the button and whole with it at some of these widths, so each look changes it.
  const assistant = await admin("POST", "/assistants", { name: "Aiuto", mainLanguage: "it" });
  const { widget } = await admin("POST", "/widgets", { name: "Sito", assistantId: assistant.id, allowedOrigins: [], defaultLocale: "it" });
  const cid = id("conv");
  const at = new Date(Date.now() - 44 * MIN);
  try {
    await withTestDatabase(async (sql) => {
      const [{ tenant_id: tenantId }] = await sql`SELECT tenant_id FROM widgets WHERE id = ${widget.id}`;
      await sql`INSERT INTO conversations ${sql({ id: cid, tenant_id: tenantId, assistant_id: assistant.id, widget_id: widget.id, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title: "TARI", created_at: at, updated_at: at, handoff_at: at, handoff_notified_at: at, handoff_reason: "Vorrei parlare con una persona" })}`;
      await sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: tenantId, conversation_id: cid, role: "user", content: "Buongiorno.", status: "complete", created_at: at })}`;
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await signInAs(page, "agent", { lang: "it" });
    const shown = await inboxAt(page, `#/inbox?tab=waiting&c=${cid}`);
    await expect(shown.locator(".ib-thread .ib-msg")).toHaveCount(1);
    const look = () => shown.locator(".ib-head-info").evaluate((el) => `${el.querySelector(".ib-head-all").hidden ? "whole" : "with «Mostra tutto»"}, ${Math.round(el.querySelector(".ib-head-why").getBoundingClientRect().height)} px`);
    const [loops, looks] = [{}, {}];
    for (let width = 330; width <= 430; width += 4) {
      await page.setViewportSize({ width, height: 844 });
      await page.waitForTimeout(80);
      await record(page, { why: ".ib-head-why", reason: ".ib-head-reason", all: ".ib-head-all", thread: ".ib-thread" });
      await page.waitForTimeout(100);
      const after = await moved(page);
      if (Object.keys(after).length) loops[width] = after;
      const first = await look();
      // Three steps: a head that changes at each look would be as it was after two.
      for (const w of [width + 1, width + 2, width]) {
        await page.setViewportSize({ width: w, height: 844 });
        await page.waitForTimeout(60);
      }
      if ((await look()) !== first) looks[width] = [first, await look()];
    }
    expect(loops).toEqual({});
    expect(looks).toEqual({});
  } finally {
    // Left first: an open request is read again every few seconds.
    await page.goto("about:blank");
    await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE id = ${cid}`);
    await admin("DELETE", `/widgets/${widget.id}`);
    await admin("DELETE", `/assistants/${assistant.id}`);
  }
});

for (const [width, height] of [...NARROW, [390, 844]]) {
  test(`at ${width} × ${height} the list's title opens the views in a panel, whole on screen, and what narrows the list is named above it`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await signInAs(page, "admin", { lang: "it" });
    const shown = await inboxAt(page, "#/inbox?tab=waiting");
    // No strip: nothing on the page scrolls sideways.
    const sideways = await shown.evaluate((p) => [...p.querySelectorAll("*")].filter((el) => el.getClientRects().length && /auto|scroll/.test(getComputedStyle(el).overflowX) && el.scrollWidth > el.clientWidth + 1).map((el) => el.className));
    expect(sideways).toEqual([]);
    const button = shown.getByRole("button", { name: /^In attesa \d+$/ });
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await expect(shown.locator(".ib-rail")).toBeHidden();
    const before = await button.boundingBox();
    await button.click();
    const panel = shown.locator(".ib-rail");
    await expect(panel).toBeVisible();
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await expect(panel.locator('[data-view="waiting"]')).toBeFocused();
    // Clear of the room kept for the page's scroll bar.
    expect(await panel.evaluate((el) => el.getBoundingClientRect().right <= document.documentElement.getBoundingClientRect().width)).toBe(true);
    for (const name of [/^In attesa \d+$/, "Risolte", "Tutti gli uffici", "I miei uffici"]) await expect(panel.getByRole("link", { name })).toBeInViewport({ ratio: 1 });
    expect(await covered(shown, ".ib-rail .ib-view, .ib-rail .ib-foot-link")).toEqual([]);
    await expect(panel.locator(".ib-foot-link")).toHaveCount(4);
    // The switch works in it, and it stays open.
    await panel.getByRole("switch", { name: "Disponibile" }).click();
    await expect(panel).toBeVisible();
    await expect(panel.getByRole("switch", { name: "Disponibile" })).not.toBeChecked();
    await panel.getByRole("switch", { name: "Disponibile" }).click();
    await expect(panel.getByRole("switch", { name: "Disponibile" })).toBeChecked();
    // Escape gives the focus back; the page under it has not moved.
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(button).toBeFocused();
    expect(await button.boundingBox()).toEqual(before);
    // A setting's dialog opened from it gives the focus back to the button too.
    await button.click();
    await panel.locator("button.ib-foot-link", { hasText: "Senza risposta dopo" }).click();
    await expect(page.locator("dialog[open]")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await expect(button).toBeFocused();
    // A double click, at a hand's pace (the panel is placed by then), opens it and no more; also in a window so low that the
    // panel covers its button, where the second press lands on a view and chooses none.
    for (const low of height === 614 ? [height, 440] : [height]) {
      await page.setViewportSize({ width, height: low });
      const { x, y, width: wide, height: tall } = await button.boundingBox();
      const middle = [x + wide / 3, y + tall / 2];
      await page.mouse.move(...middle);
      for (const clickCount of [1, 2]) {
        await page.mouse.down({ clickCount });
        await page.mouse.up({ clickCount });
        await page.waitForTimeout(200);
      }
      await expect(page).toHaveURL(/#\/inbox\?tab=waiting$/);
      await expect(panel, `${low} px`).toBeVisible();
      if (low === 440) expect(await panel.evaluate((el, [x, y]) => el.contains(document.elementFromPoint(x, y)), middle), "the panel over its button").toBe(true);
      await page.keyboard.press("Escape");
      await expect(panel).toBeHidden();
    }
    await page.setViewportSize({ width, height });
    // One's own offices: chosen in the panel, named above the list, and removed there.
    await button.click();
    await panel.getByRole("link", { name: "I miei uffici" }).click();
    const mine = page.locator('section.page:not(.pending):not([aria-busy])[data-route*="team=mine"]');
    await expect(mine.locator(".ib-rail")).toBeHidden();
    await expect(mine.locator(".ib-chip")).toHaveText(/^I miei uffici/);
    await mine.getByRole("button", { name: "Tutti gli uffici" }).click();
    await expect(page).toHaveURL(/#\/inbox\?tab=waiting$/);
  });
}

for (const [width, height] of [
  [1093, 614],
  [944, 656],
]) {
  test(`at ${width} × ${height} an open request shows more than one message, under a short head`, async ({ page, request }) => {
    await api(request)("PATCH", "/settings/console-frame", FRAME);
    await page.setViewportSize({ width, height });
    await signInAs(page, "admin", { lang: "it" });
    const shown = await inboxAt(page, `#/inbox?tab=waiting&c=${made.open[2]}`);
    await expect(shown.locator(".ib-thread .ib-msg")).toHaveCount(8);
    const whole = () =>
      shown.locator(".ib-thread").evaluate((t) => {
        const b = t.getBoundingClientRect();
        return [...t.querySelectorAll(".ib-msg")].filter((m) => m.getBoundingClientRect().top >= b.top - 1 && m.getBoundingClientRect().bottom <= b.bottom + 1).length;
      });
    await expect.poll(whole).toBeGreaterThanOrEqual(2);
    expect((await shown.locator(".ib-head").boundingBox()).height).toBeLessThanOrEqual(150);
    // The name the person sees, the channel and the group are a press away.
    const name = shown.locator(".ib-head-from");
    await expect(name).toBeHidden();
    await shown.getByRole("button", { name: "Mostra tutto" }).click();
    await expect(name).toBeVisible();
    await shown.getByRole("button", { name: "Mostra meno" }).click();
    await expect(name).toBeHidden();
  });
}

test("the scroll bars take nothing from the text: a list or a conversation that scrolls is as wide as one that does not", async ({ page }) => {
  await page.setViewportSize({ width: 1509, height: 790 });
  await signInAs(page, "admin", { lang: "it" });
  const wide = async (hash) => {
    const shown = await inboxAt(page, hash);
    return shown.evaluate((p) => {
      const list = p.querySelector(".ib-list");
      const [l, i] = [list.getBoundingClientRect(), p.querySelector(".ib-item").getBoundingClientRect()];
      return { scrolls: list.scrollHeight > list.clientHeight, row: Math.round(i.width), left: Math.round(i.left - l.left), right: Math.round(l.right - i.right) };
    });
  };
  const long = await wide("#/inbox?tab=waiting");
  const short = await wide(`#/inbox?tab=waiting&site=${made.widgets[1].id}`);
  expect(long.scrolls).toBe(true);
  expect(short.scrolls).toBe(false);
  expect({ row: long.row, right: long.right }).toEqual({ row: short.row, right: short.right });
  // As much space on both sides of a row: the bar is in the one at its end.
  expect(Math.abs(long.right - long.left)).toBeLessThanOrEqual(2);
});

/** Starts recording, on every frame, the boxes of what must hold still: `what`, by name, a selector in the page shown. */
const record = (page, what) =>
  page.evaluate((sel) => {
    const boxes = () => {
      const p = document.querySelector("section.page:not(.pending)");
      return Object.fromEntries(
        Object.entries(sel).map(([k, s]) => {
          const el = p.querySelector(s) ?? document.querySelector(s);
          const r = el?.getClientRects().length ? el.getBoundingClientRect() : null;
          return [k, r ? [r.left, r.top, r.width, r.height].map((n) => Math.round(n * 2) / 2).join(" ") : "none"];
        }),
      );
    };
    const seen = Object.fromEntries(Object.keys(sel).map((k) => [k, []]));
    window.__frames = { on: true, n: 0, seen };
    const frame = () => {
      if (!window.__frames.on) return;
      window.__frames.n++;
      for (const [k, b] of Object.entries(boxes())) if (seen[k].at(-1) !== b) seen[k].push(b);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }, what);
/** Stops, and gives what was seen in more than one place, with its places in order. */
async function moved(page) {
  await page.waitForTimeout(400);
  const { n, seen } = await page.evaluate(() => ((window.__frames.on = false), window.__frames));
  expect(n, "frames recorded").toBeGreaterThan(5);
  return Object.fromEntries(Object.entries(seen).filter(([, places]) => places.length > 1));
}

const FIXED = { inbox: ".ib", list: ".ib-listpane", search: ".ib-search", conversation: ".ib-pane", menu: ".side", band: ".cf-band" };
const COLUMN = { views: ".ib-rail", available: ".ib-presence-switch", alerts: ".ib-foot-alerts", replies: ".ib-rail-foot > :last-child", more: ".ib-more > summary", offices: ".ib-teams" };

for (const [width, height] of [
  [1509, 790],
  [1093, 614],
]) {
  test(`at ${width} × ${height} nothing moves while a request is opened, a view changed and a control pressed`, async ({ page, request }) => {
    test.setTimeout(120_000);
    await api(request)("PATCH", "/settings/console-frame", FRAME);
    await page.setViewportSize({ width, height });
    // A request in «Resolved» too: a view with none has no search.
    const [resolved] = made.open;
    await withTestDatabase((sql) => sql`UPDATE conversations SET handoff_resolved_at = now(), handoff_wait_ended_at = now() WHERE id = ${resolved}`);
    await signInAs(page, "admin", { lang: "it" });
    const still = width >= 1280 ? { ...FIXED, ...COLUMN } : FIXED;
    const shown = await inboxAt(page, "#/inbox?tab=waiting");
    await expect.poll(() => shown.locator(".ib-list").evaluate((l) => l.scrollHeight > l.clientHeight)).toBe(true);
    // A request in the middle of a list scrolled down: its row stays under the pointer.
    await shown.locator(".ib-list").evaluate((l) => (l.scrollTop = 300));
    const row = await shown.locator(".ib-list").evaluate((l) => {
      const mid = l.getBoundingClientRect().top + l.clientHeight / 2;
      return [...l.querySelectorAll(".ib-open")].find((a) => a.closest(".ib-item").getBoundingClientRect().bottom > mid).getAttribute("href");
    });
    await page.waitForTimeout(200);
    await record(page, { ...still, row: `.ib-item:has([href="${row}"])` });
    await shown.locator(`.ib-open[href="${row}"]`).click();
    const open = shownAt(page, row);
    await expect(open.locator(".ib-thread .ib-msg")).toHaveCount(8);
    expect(await moved(page), "opening a request").toEqual({});

    // Its messages from the first frame they show: the newest in sight, not scrolled to it before the eyes.
    const other = open.locator(".ib-open").last();
    const next = await other.getAttribute("href");
    await record(page, { ...still, head: ".ib-head h2", reply: ".ib-composer" });
    await other.scrollIntoViewIfNeeded();
    await other.click();
    await expect(shownAt(page, next).locator(".ib-thread .ib-msg")).toHaveCount(8);
    const opened = await moved(page);
    // From one request to another only the title changes.
    expect(Object.keys(opened).filter((k) => k !== "head"), `another request: ${JSON.stringify(opened)}`).toEqual([]);

    // Another view, and back.
    await record(page, still);
    if (width >= 1280) await page.locator('section.page:not(.pending) .ib-view[data-view="resolved"]').click();
    else {
      await page.locator("section.page:not(.pending) .ib-views-btn").click();
      await page.locator('section.page:not(.pending) .ib-view[data-view="resolved"]').click();
    }
    await expect(shownAt(page, "#/inbox?tab=resolved").locator(".ib")).toBeVisible();
    expect(await moved(page), "another view").toEqual({});

    // Each control that opens something over the page, or in the list's own head.
    const now = await inboxAt(page, "#/inbox?tab=waiting");
    await record(page, still);
    if (width >= 1280) {
      await now.locator(".ib-more > summary").click();
      await page.keyboard.press("Escape");
      for (let i = 0; i < 2; i++) {
        await now.getByRole("switch", { name: "Disponibile" }).click();
        await page.waitForTimeout(250);
      }
    } else {
      await now.locator(".ib-views-btn").click();
      await page.waitForTimeout(250);
      await page.keyboard.press("Escape");
    }
    await now.locator(".ib-filters-btn").click();
    await page.waitForTimeout(100);
    await now.locator(".ib-filters-btn").click();
    await now.locator(".ib-bell").click();
    await page.keyboard.press("Escape");
    expect(await moved(page), "the controls").toEqual({});
  });
}

for (const [width, height] of [
  [1509, 790],
  [1093, 614],
  [390, 844],
]) {
  test(`at ${width} × ${height} ticking requests moves none of them: a second tick hits the next one`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await signInAs(page, "agent", { lang: "it" });
    const shown = await inboxAt(page, "#/inbox?tab=waiting");
    const rows = shown.locator(".ib-item");
    const [first, second] = [rows.nth(1), rows.nth(2)];
    const at = await second.locator(".ib-check").boundingBox();
    await record(page, { list: ".ib-list", rows: ".ib-item:nth-child(2)", next: ".ib-item:nth-child(3)", head: ".ib-listhead" });
    await first.locator(".ib-check").check();
    const bar = shown.locator(".ib-bulk");
    await expect(bar).toContainText("Selezionate: 1");
    // Where the next one was before the first tick.
    await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
    await expect(bar).toContainText("Selezionate: 2");
    await expect(second.locator(".ib-check")).toBeChecked();
    expect(await moved(page), "the list while requests are ticked").toEqual({});
    // Whole on screen, and over no request ticked.
    await expect(bar).toBeInViewport({ ratio: 1 });
    for (const name of ["Prendi in carico", "Segna come risolta"]) await expect(bar.getByRole("button", { name })).toBeInViewport({ ratio: 1 });
    if (width > 900) {
      const [b, l] = [await bar.boundingBox(), await shown.locator(".ib-list").boundingBox()];
      expect(b.y + b.height).toBeLessThanOrEqual(l.y + 1);
    }
    await expectAccessible(page, { include: ".ib-listpane" });
    // «×»: nothing ticked or marked any more, the focus on the last tick, what it stood in for back.
    await bar.getByRole("button", { name: "Annulla selezione" }).click();
    await expect(bar).toBeHidden();
    await expect(shown.locator(".ib-item.picked")).toHaveCount(0);
    await expect(second.locator(".ib-check")).toBeFocused();
    await expect(shown.getByRole("searchbox", { name: "Cerca nelle richieste" })).toBeVisible();
  });
}

for (const [width, height] of [
  [1526, 740],
  [1280, 720],
  [1093, 614],
]) {
  test(`at ${width} × ${height} a row's text begins at its edge: its tick box shows under the pointer, at the end of the last line, over no text`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await signInAs(page, "agent", { lang: "it" });
    const shown = await inboxAt(page, "#/inbox?tab=waiting");
    const row = shown.locator(".ib-item").nth(1);
    const box = row.locator(".ib-check");
    await expect(box).toHaveCSS("opacity", "0");
    await record(page, { list: ".ib-list", row: ".ib-item:nth-child(2)", title: ".ib-item:nth-child(2) .ib-title", last: ".ib-item:nth-child(2) .ib-line3" });
    await row.hover();
    await expect(box).toHaveCSS("opacity", "1");
    expect(await moved(page), "the row under the pointer").toEqual({});
    const at = await row.evaluate((el) => {
      const r = (x) => x.getBoundingClientRect();
      const [row, title, time, last, check] = [r(el), r(el.querySelector(".ib-title")), r(el.querySelector(".ib-time")), el.querySelector(".ib-line3"), r(el.querySelector(".ib-check"))];
      const line = [...last.children].at(-1).getBoundingClientRect();
      return { start: title.left - row.left, end: Math.abs(check.right - time.right), off: Math.abs(check.top + check.height / 2 - (line.top + line.height / 2)), over: Math.max(...[...last.children].map((c) => r(c).right)) - check.left };
    });
    expect(at.start, JSON.stringify(at)).toBeLessThanOrEqual(14);
    expect(at.end, JSON.stringify(at)).toBeLessThanOrEqual(2);
    expect(at.off, JSON.stringify(at)).toBeLessThanOrEqual(3);
    expect(at.over, JSON.stringify(at)).toBeLessThanOrEqual(0);
    // Pressed, it ticks the row and opens nothing.
    await box.click();
    await expect(shown.locator(".ib-bulk")).toContainText("Selezionate: 1");
    expect(page.url()).not.toContain("c=");
  });
}

for (const [width, height] of [
  [1509, 790],
  [1093, 614],
]) {
  test(`at ${width} × ${height} the actions for the requests ticked take the place of the title and the search only: a notice over them stays`, async ({ page }) => {
    await page.route("**/v1/admin/operator-hours", async (r) => {
      const response = await r.fetch();
      const now = await response.json();
      await r.fulfill({ response, json: { ...now, hours: { ...now.hours, timeZone: "Europe/Rome", outsideHours: "message" }, status: { open: false, opensAt: null } } });
    });
    await page.setViewportSize({ width, height });
    await signInAs(page, "admin", { lang: "it" });
    const shown = await inboxAt(page, "#/inbox?tab=waiting");
    const notice = shown.locator(".ib-listhead > .notice.warn");
    await expect(notice).toContainText("Fuori orario.");
    await shown.locator(".ib-item").first().locator(".ib-check").check();
    const bar = shown.locator(".ib-bulk");
    await expect(bar).toContainText("Selezionate: 1");
    await expect(notice).toBeVisible();
    const [b, n, s] = [await bar.boundingBox(), await notice.boundingBox(), await shown.locator(".ib-search").boundingBox()];
    expect(b.y, "the bar begins after the notice").toBeGreaterThanOrEqual(n.y + n.height - 1);
    expect(b.y + b.height, "and covers the search").toBeGreaterThanOrEqual(s.y + s.height);
    await expect(shown.locator(".ib-search")).toBeHidden();
  });
}

test("where nothing can be done to several requests at once, none can be ticked", async ({ page }) => {
  await withTestDatabase((sql) => sql`UPDATE conversations SET handoff_resolved_at = now(), handoff_wait_ended_at = now() WHERE id = ${made.open[15]}`);
  await page.setViewportSize({ width: 1509, height: 790 });
  await signInAs(page, "agent", { lang: "it" });
  const shown = await inboxAt(page, `#/inbox?tab=resolved&site=${made.widgets[1].id}`);
  await expect(shown.locator(".ib-item")).not.toHaveCount(0);
  await expect(shown.locator(".ib-check")).toHaveCount(0);
  await expect(shown.locator(".ib")).not.toContainText("null");
});

test("«Risposte rapide» opens at the height it keeps, and «Mostra tutto» stays under the pointer", async ({ page, request }) => {
  const admin = api(request);
  const reply = await admin("POST", "/saved-replies", { title: "Orari dello sportello", body: "Siamo aperti dal lunedì al venerdì, dalle 9 alle 12.", language: null, personal: false });
  const more = [reply.id];
  try {
    await page.setViewportSize({ width: 1509, height: 790 });
    await signInAs(page, "agent", { lang: "it" });
    const shown = await inboxAt(page, `#/inbox?tab=waiting&c=${made.open[2]}`);
    await expect(shown.locator(".ib-thread .ib-msg")).toHaveCount(8);
    // Also with a slow answer.
    await page.route("**/v1/admin/saved-replies*", async (r) => (await new Promise((go) => setTimeout(go, 400)), r.continue()));
    await record(page, { picker: ".qr-pop", reply: ".ib-composer" });
    await shown.getByRole("button", { name: "Risposte rapide" }).click();
    await expect(shown.locator(".qr-item").first()).toBeVisible();
    await expect(shown.locator(".qr-search")).toBeFocused();
    const { picker, ...rest } = await moved(page);
    expect(rest).toEqual({});
    // Not shown, then in its one place.
    expect(picker).toHaveLength(2);
    expect(picker[0]).toBe("none");
    await page.keyboard.press("Escape");

    const all = shown.locator(".ib-head-all");
    await expect(all).toHaveText("Mostra tutto");
    const before = await all.boundingBox();
    const point = [before.x + before.width / 2, before.y + before.height / 2];
    await page.mouse.click(...point);
    await expect(all).toHaveText("Mostra meno");
    expect(Math.abs((await all.boundingBox()).y - before.y)).toBeLessThanOrEqual(0.5);
    await page.mouse.click(...point);
    await expect(all).toHaveText("Mostra tutto");
    expect(await all.boundingBox()).toEqual(before);

    // In a low window with many replies, the list stays inside the conversation, its search field in sight.
    await page.setViewportSize({ width: 1093, height: 614 });
    for (let i = 0; i < 8; i++) more.push((await admin("POST", "/saved-replies", { title: `Risposta ${i + 1}`, body: "Grazie, ti rispondiamo a breve.", language: null, personal: false })).id);
    await page.reload();
    await expect(shown.locator(".ib-thread .ib-msg")).toHaveCount(8);
    await shown.getByRole("button", { name: "Risposte rapide" }).click();
    await expect(shown.locator(".qr-item").nth(8)).toBeAttached();
    const [list, pane] = [await shown.locator(".qr-pop").boundingBox(), await shown.locator(".ib-pane").boundingBox()];
    expect(list.y).toBeGreaterThanOrEqual(pane.y);
  } finally {
    for (const id of more) await admin("DELETE", `/saved-replies/${id}`);
  }
});

test("a window made smaller and larger: every part takes its place at once and holds it", async ({ page, request }) => {
  test.setTimeout(120_000);
  await api(request)("PATCH", "/settings/console-frame", FRAME);
  await page.setViewportSize({ width: 1600, height: 900 });
  await signInAs(page, "admin", { lang: "it" });
  await inboxAt(page, `#/inbox?tab=waiting&c=${made.open[2]}`);
  const late = {};
  for (const [width, height] of [
    [1509, 790],
    [1366, 768],
    [1200, 700],
    [1279, 700],
    [1093, 614],
    [944, 656],
    [1280, 800],
    [1920, 1080],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150);
    await record(page, { ...FIXED, ...COLUMN, head: ".ib-head", thread: ".ib-thread", reply: ".ib-composer" });
    const after = await moved(page);
    if (Object.keys(after).length) late[`${width} × ${height}`] = after;
    const scroll = (await scrollers(page)).filter((s) => s !== "ib-list" && s !== "ib-thread");
    if (scroll.length) late[`${width} × ${height} scrolls`] = scroll;
    // The request open stays in its list's sight.
    if (width > 900) await expect(page.locator("section.page:not(.pending) .ib-item.current"), `${width} × ${height}`).toBeInViewport({ ratio: 0.9 });
  }
  expect(late).toEqual({});
});
