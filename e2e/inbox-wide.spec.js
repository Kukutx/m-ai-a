// The Inbox on a laptop and on wide external screens (1.0.53): the list column holds its rows without a sideways scroll
// and grows a little with the screen, the conversation reads in a column of bounded width, and the column of views lists
// the channels with requests waiting first, eight in sight and the idle others behind «More channels», open from the
// start when the channel chosen is among them. Then, after the review of the screens: a row's channel is one unit on a
// line of its own; every number on screen refreshes together and no channel moves; the channel chosen stays named on
// narrow screens; the header keeps who asks and why to a line each, with the rest on demand, and leaves the messages
// their room on a laptop; the bar of a narrower screen holds two rows of channels; the focus follows the work; the
// dialogs end in Cancel and Save.
import { randomBytes } from "node:crypto";
import { adminKeyForm, expect, seed, signIn, signInAs, test, title, withTestDatabase } from "./helpers.js";

const MIN = 60_000;
const SCREENS = [
  [1366, 768],
  [1920, 1080],
  [2560, 1440],
];
// Wider than this the conversation does not grow (inbox.css: 52rem at the console's 16 px).
const COLUMN = 52 * 16;

const id = (prefix) => `${prefix}_E2EB2${randomBytes(8).toString("hex").toUpperCase()}`;
const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const made = { assistant: null, widgets: [], open: null, resolved: null, newest: null, longReason: null, toSend: null, tenantId: null };

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  const admin = async (method, path, data) => {
    const res = await request.fetch(`/v1/admin${path}`, { method, headers: headers(), ...(data === undefined ? {} : { data }) });
    expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
    return res.json();
  };
  made.assistant = await admin("POST", "/assistants", { name: `Sportello ${Date.now()}`, mainLanguage: "it" });
  // Eleven channels besides those the server has: «Zz … 01» to «Zz … 11», so the last ones sort after every other; the
  // last with a long name, as real offices give them.
  for (let i = 1; i <= 11; i++) {
    const name = `Zz canale e2e ${String(i).padStart(2, "0")}${i === 11 ? " – Servizi demografici: Anagrafe, Stato civile ed Elettorale del Comune" : ""}`;
    const { widget } = await admin("POST", "/widgets", { name, assistantId: made.assistant.id, allowedOrigins: [], defaultLocale: "it" });
    made.widgets.push(widget);
  }
  await withTestDatabase(async (sql) => {
    const [{ tenant_id: tenantId }] = await sql`SELECT tenant_id FROM widgets WHERE id = ${made.widgets[0].id}`;
    made.tenantId = tenantId;
    const now = Date.now();
    const conversation = async (widgetId, age, title, extra = {}) => {
      const cid = id("conv");
      const at = new Date(now - age);
      await sql`INSERT INTO conversations ${sql({ id: cid, tenant_id: tenantId, assistant_id: made.assistant.id, widget_id: widgetId, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title, created_at: at, updated_at: at, handoff_at: at, handoff_notified_at: at, ...extra })}`;
      return { id: cid, at };
    };
    // Requests waiting on two channels that sort last by name: 25 on «10», 15 on «09». They come first, in that order.
    for (let i = 0; i < 25; i++) {
      const c = await conversation(made.widgets[9].id, (i + 1) * MIN, `Richiesta in attesa ${i + 1}`);
      if (i === 0) made.newest = c;
    }
    // On «01»: one whose reason takes more than three lines of the header, and one to answer.
    const reason = Array.from({ length: 14 }, (_, i) => `motivo dettagliato numero ${i + 1} della richiesta allo sportello`).join(", ");
    made.longReason = await conversation(made.widgets[0].id, 40 * MIN, "Richiesta con un motivo lungo", { handoff_reason: reason });
    made.toSend = await conversation(made.widgets[0].id, 35 * MIN, "Richiesta a cui rispondere");
    for (let i = 0; i < 15; i++) await conversation(made.widgets[8].id, (i + 1) * MIN, `Altra richiesta ${i + 1}`);
    // One to open: a long title and a reason, a question and the assistant's answer.
    const long = "Vorrei sapere quali documenti servono per il rinnovo della carta d'identità elettronica di un minore residente all'estero";
    made.open = await conversation(made.widgets[9].id, 30 * MIN, long, { handoff_reason: `${long}, con appuntamento allo sportello` });
    for (const [role, content, after] of [
      ["user", long, 0],
      ["assistant", "Ho passato la richiesta a una persona dell'ufficio.", 1000],
    ]) {
      await sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: tenantId, conversation_id: made.open.id, role, content, status: "complete", created_at: new Date(made.open.at.getTime() + after) })}`;
    }
    // Resolved: ended at the wait limit after five minutes, its reason only repeating the title.
    const asked = new Date(now - 90 * MIN);
    const ended = new Date(asked.getTime() + 5 * MIN);
    made.resolved = await conversation(made.widgets[9].id, 90 * MIN, "Nessuno mi ha risposto per il certificato di residenza storico", {
      handoff_reason: "nessuno mi ha risposto per il certificato di residenza storico ",
      handoff_resolved_at: ended,
      handoff_expired_at: ended,
      handoff_wait_ended_at: ended,
    });
  });
});

test.afterAll(async ({ request }) => {
  await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE widget_id IN ${sql(made.widgets.map((w) => w.id))}`);
  for (const w of made.widgets) await request.delete(`/v1/admin/widgets/${w.id}`, { headers: headers() });
  if (made.assistant) await request.delete(`/v1/admin/assistants/${made.assistant.id}`, { headers: headers() });
});

/**
 * Goes to an address of the Inbox and gives its page once drawn and on screen: not the page it replaces, which stays
 * until then (measured too early, it is the old one).
 */
async function inboxAt(page, hash) {
  await page.goto(`/admin/${hash}`);
  const shown = page.locator(`section.page:not(.pending)[data-route="${hash}"]`);
  await expect(shown.locator(".ib")).toBeVisible();
  return shown;
}

/** How far the list column and each of its rows run past their width, in pixels (0: nothing hidden sideways). */
const overflow = (shown) =>
  shown.locator(".ib-list").evaluate((list) => ({
    list: list.scrollWidth - list.clientWidth,
    rows: Math.max(0, ...[...list.querySelectorAll(".ib-open, .ib-line3")].map((el) => el.scrollWidth - el.clientWidth)),
    width: list.getBoundingClientRect().width,
  }));

test("the list fits its column and the conversation keeps a readable width, on a laptop and on wide screens", async ({ page }) => {
  await signIn(page);
  const widths = [];
  for (const [width, height] of SCREENS) {
    await page.setViewportSize({ width, height });
    let shown;
    for (const tab of ["waiting", "resolved"]) {
      shown = await inboxAt(page, `#/inbox?tab=${tab}`);
      await expect(shown.locator(".ib-item").first()).toBeVisible();
      const o = await overflow(shown);
      expect(o.list, `${width}: the ${tab} list scrolls sideways`).toBeLessThanOrEqual(0);
      expect(o.rows, `${width}: a ${tab} row runs past the column`).toBeLessThanOrEqual(0);
      if (tab === "waiting") widths.push(o.width);
    }
    // The empty conversation pane says what to do, in its middle.
    await expect(shown.locator(".ib-none")).toContainText("Choose a request on the left.");

    const open = await inboxAt(page, `#/inbox?tab=waiting&c=${made.open.id}`);
    const thread = open.locator(".ib-thread");
    await expect(thread.locator(".ib-msg")).toHaveCount(2);
    const box = await thread.evaluate((el) => {
      const s = getComputedStyle(el);
      const msgs = [...el.querySelectorAll(".ib-msg")].map((m) => m.getBoundingClientRect());
      const input = el.closest(".ib-pane").querySelector(".ib-input").getBoundingClientRect();
      return {
        content: el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight),
        span: Math.max(...msgs.map((r) => r.right)) - Math.min(...msgs.map((r) => r.left)),
        input: input.width,
        pane: el.getBoundingClientRect().width,
      };
    });
    // The question at the left and the answer at the right stay within one readable column; the reply box too.
    expect(box.content, `${width}: the transcript's width`).toBeLessThanOrEqual(COLUMN + 1);
    expect(box.span, `${width}: from the question to the answer`).toBeLessThanOrEqual(COLUMN + 1);
    expect(box.input, `${width}: the reply box`).toBeLessThanOrEqual(COLUMN + 1);
    // Nor narrower than the pane allows: on a wide screen the column is used.
    expect(box.content).toBeGreaterThanOrEqual(Math.min(COLUMN, box.pane - 2 * 18) - 20);
    // The row's title is cut with «…» and whole in its tip.
    const row = open.locator(`.ib-open[href*="${made.open.id}"]`);
    await expect(row.locator(".ib-title")).toHaveAttribute("title", /residente all'estero$/);
  }
  // The list column grows with the screen, within bounds.
  expect(widths[0]).toBeGreaterThanOrEqual(300);
  expect(widths[1]).toBeGreaterThan(widths[0]);
  expect(widths[2]).toBeGreaterThanOrEqual(widths[1]);
  expect(widths[2]).toBeGreaterThan(400);
  expect(widths[2]).toBeLessThanOrEqual(441);
});

test("a reason that only repeats the title gives way to who asked; the channel is one unit on its line, the rest wraps below, in Italian on a laptop", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await signIn(page, { lang: "it" });
  const shown = await inboxAt(page, "#/inbox?tab=resolved");
  const row = shown.locator(`.ib-open[href*="${made.resolved.id}"]`);
  await expect(row.locator(".ib-line2")).toHaveText("Persona anonima");
  await expect(row.locator(".ib-line3")).toContainText("Nessuno ha risposto in tempo");
  await expect(row.locator(".ib-waited")).toContainText("ha atteso 5");
  // The channel's mark and name are one unit, side by side; the assistant is only in its tip.
  const from = row.locator(".ib-from");
  await expect(from.locator(".ib-dot")).toHaveCount(1);
  await expect(from).toHaveText(made.widgets[9].name);
  await expect(from).toHaveAttribute("title", `${made.widgets[9].name} · ${made.assistant.name}`);
  await expect(row).not.toContainText(made.assistant.name);
  const dot = await from.locator(".ib-dot").boundingBox();
  const name = await from.locator(".ib-from-site").boundingBox();
  expect(Math.abs(dot.y + dot.height / 2 - (name.y + name.height / 2))).toBeLessThan(6);
  // The line is the channel's, even when its name is short: nothing else beside it.
  const line = await row.locator(".ib-line3").boundingBox();
  expect((await from.boundingBox()).width).toBeGreaterThanOrEqual(line.width - 1);
  // How it ended and the wait go below the channel's line; nothing is cut and nothing runs past the column (1.0.51
  // scrolled sideways here).
  const badge = await row.locator(".ib-line3 .badge").first().boundingBox();
  expect(badge.y).toBeGreaterThanOrEqual(name.y + name.height - 1);
  const cut = await row.locator(".ib-line3 > :not(.ib-from)").evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.textContent));
  expect(cut).toEqual([]);
  expect((await overflow(shown)).list).toBeLessThanOrEqual(0);
  expect((await overflow(shown)).rows).toBeLessThanOrEqual(0);
});

test("channels with requests waiting come first; «More channels» counts and lists only the idle others", async ({ page, request }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signIn(page);
  const all = await (await request.get("/v1/admin/widgets", { headers: headers() })).json();
  expect(all.length).toBeGreaterThan(8);
  const shown = await inboxAt(page, "#/inbox");
  const group = shown.locator(".ib-sites");
  await expect(group.locator(".ib-rail-label")).toHaveText("Channels");
  const inSight = group.locator(":scope > .ib-views > .ib-site");
  await expect(inSight).toHaveCount(8);
  await expect(inSight.nth(0)).toContainText("Zz canale e2e 10");
  // A channel's number is of the requests waiting there: said in its tip and to screen readers.
  await expect(inSight.nth(0).locator(".ib-count")).toHaveText("26");
  await expect(inSight.nth(0).locator(".ib-count")).toHaveAttribute("title", "26 waiting");
  await expect(inSight.nth(0).locator(".ib-count")).toHaveAttribute("aria-label", "26 waiting");
  // Its kind, by an icon in its colour.
  await expect(inSight.nth(0).locator(".ib-kind")).toHaveAttribute("title", "Website");
  await expect(inSight.nth(0).locator(".ib-kind svg")).toHaveCount(1);
  await expect(inSight.nth(1)).toContainText("Zz canale e2e 09");
  const more = group.locator("details.ib-more");
  await expect(more.locator("summary")).toHaveText(`More channels (${all.length - 8})`);
  await expect(more).not.toHaveAttribute("open", /.*/);
  await expect(more.locator(".ib-site")).toHaveCount(all.length - 8);
  // Behind it only idle channels.
  await expect(more.locator(".ib-site .ib-count")).toHaveCount(0);
  // Every channel once: none in sight is repeated behind the expander.
  const names = [...(await inSight.allTextContents()), ...(await more.locator(".ib-site").allTextContents())];
  expect(new Set(names).size).toBe(all.length);
});

test("choosing a channel behind «More channels» keeps it open, marks the channel and scrolls it into sight", async ({ page }) => {
  await page.setViewportSize({ width: 2560, height: 1440 });
  await signIn(page);
  // «Zz … 11» sorts last and has nothing waiting: behind the expander.
  const last = made.widgets[10];
  const shown = await inboxAt(page, "#/inbox");
  const more = shown.locator(".ib-sites details.ib-more");
  await more.locator("summary").click();
  await more.locator(".ib-site", { hasText: last.name }).click();
  await expect(page).toHaveURL(new RegExp(`site=${last.id}`));
  const now = page.locator("section.page:not(.pending) .ib-sites details.ib-more");
  await expect(now).toHaveAttribute("open", "");
  await expect(now.locator(".ib-site.current")).toHaveText(last.name);
  await expect(now.locator(".ib-site.current")).toBeVisible();
  // Straight from an address too.
  const direct = await inboxAt(page, `#/inbox?tab=resolved&site=${last.id}`);
  await expect(direct.locator(".ib-sites details.ib-more")).toHaveAttribute("open", "");
  // On a short screen the column scrolls to the channel chosen, which would otherwise sit below its fold.
  await page.setViewportSize({ width: 1366, height: 600 });
  const short = await inboxAt(page, `#/inbox?site=${last.id}`);
  const rail = short.locator(".ib-rail");
  await expect(rail.locator(".ib-site.current")).toHaveText(last.name);
  await expect
    .poll(() =>
      rail.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const a = el.querySelector(".ib-site.current").getBoundingClientRect();
        return { scrolls: el.scrollHeight > el.clientHeight, inSight: a.top >= r.top && a.bottom <= r.bottom };
      }),
    )
    .toEqual({ scrolls: true, inSight: true });
  // A channel in sight leaves it closed.
  const other = await inboxAt(page, `#/inbox?site=${made.widgets[9].id}`);
  await expect(other.locator(".ib-sites details.ib-more")).not.toHaveAttribute("open", /.*/);
  // With a channel chosen its name leaves the rows: every row would repeat it.
  await expect(other.locator(".ib-item .ib-from-site")).toHaveCount(0);
});

test("requests that start waiting on an idle channel: every number refreshes together, nothing moves, and the channel comes in sight", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signIn(page);
  const shown = await inboxAt(page, "#/inbox?tab=waiting");
  const sites = (on) => on.locator(".ib-sites > .ib-views > .ib-site .ib-view-name").allTextContents();
  const before = await sites(shown);
  const idle = made.widgets[10];
  expect(before).not.toContain(idle.name);
  const viewCount = shown.locator('.ib-view[data-view="waiting"] .ib-count');
  const menuCount = page.locator('.nav [data-view="inbox"] .nav-count > [aria-hidden="true"]');
  await expect(menuCount).toHaveText(await viewCount.textContent());
  const was = Number(await viewCount.textContent());
  const ids = [];
  await withTestDatabase(async (sql) => {
    for (let i = 0; i < 3; i++) {
      const cid = id("conv");
      const at = new Date(Date.now() - (i + 1) * 1000);
      await sql`INSERT INTO conversations ${sql({ id: cid, tenant_id: made.tenantId, assistant_id: made.assistant.id, widget_id: idle.id, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title: `Nuova richiesta ${i + 1}`, created_at: at, updated_at: at, handoff_at: at, handoff_notified_at: at })}`;
      ids.push(cid);
    }
  });
  try {
    // Within a refresh: the view, the list's own number, the menu and «More channels» all say it, at once.
    await expect(viewCount).toHaveText(String(was + 3), { timeout: 20_000 });
    await expect(shown.locator(".ib-listtitle > .muted")).toHaveText(String(was + 3));
    await expect(menuCount).toHaveText(String(was + 3), { timeout: 10_000 });
    await expect(shown.locator(".ib-more > summary")).toHaveText(/· 3 waiting$/);
    await expect(shown.locator(`.ib-item .ib-open[href*="${ids[0]}"]`)).toHaveCount(1);
    // Nothing in the column moved under the pointer.
    expect(await sites(shown)).toEqual(before);
    // The next page drawn (a click, the console still open) brings that channel in sight, after the others, which
    // keep their places.
    await shown.locator('.ib-view[data-view="resolved"]').click();
    const next = page.locator('section.page:not(.pending)[data-route="#/inbox?tab=resolved"]');
    await expect(next.locator(".ib")).toBeVisible();
    expect(await sites(next)).toEqual([...before, idle.name]);
  } finally {
    await withTestDatabase((sql) => sql`DELETE FROM conversations WHERE id IN ${sql(ids)}`);
  }
});

test("on a narrower screen the channel chosen is named above the list, and removed there", async ({ page }) => {
  const last = made.widgets[10];
  await page.setViewportSize({ width: 1024, height: 768 });
  await signIn(page);
  const shown = await inboxAt(page, `#/inbox?tab=waiting&site=${last.id}`);
  const chip = shown.locator(".ib-chip");
  await expect(chip).toBeVisible();
  await expect(chip).toContainText(`Channel: ${last.name}`);
  // Its whole name in its tip; a long one takes two lines before «…».
  await expect(chip).toHaveAttribute("title", last.name);
  expect(await chip.locator("span[dir]").evaluate((el) => getComputedStyle(el).webkitLineClamp)).toBe("2");
  await chip.getByRole("button", { name: "Remove the channel filter" }).click();
  await expect(page).toHaveURL(/#\/inbox\?tab=waiting$/);
  // A channel the bar above shows, marked there: no chip.
  const inBar = await inboxAt(page, `#/inbox?tab=waiting&site=${made.widgets[9].id}`);
  await expect(inBar.locator(".ib-sites .ib-site.current")).toBeVisible();
  await expect(inBar.locator(".ib-chip")).toBeHidden();
  // On a phone too.
  await page.setViewportSize({ width: 390, height: 844 });
  const phone = await inboxAt(page, `#/inbox?tab=resolved&site=${last.id}`);
  await expect(phone.locator(".ib-chip")).toBeVisible();
  // A long name is shortened inside the chip: the chip, its ×, and the search box stay within the column.
  const within = await phone.locator(".ib-listhead").evaluate((head) => {
    const box = head.getBoundingClientRect();
    return [...head.querySelectorAll(".ib-chip, .ib-chip-x, .ib-search")].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.left < box.left - 1 || r.right > box.right + 1;
    }).map((el) => el.className);
  });
  expect(within).toEqual([]);
  // Wide, the column of views marks it: no chip.
  await page.setViewportSize({ width: 1920, height: 1080 });
  const wide = await inboxAt(page, `#/inbox?tab=waiting&site=${last.id}`);
  await expect(wide.locator(".ib-sites .ib-site.current")).toBeVisible();
  await expect(wide.locator(".ib-chip")).toBeHidden();
});

test("the conversation's header: who asks whole, the wait first, a line each with the rest on demand; buttons never over the title, in Italian", async ({ page }) => {
  // At 1920 the details are in the header (wider, they have a column of their own: the next test).
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signIn(page, { lang: "it" });
  const shown = await inboxAt(page, `#/inbox?tab=waiting&c=${made.longReason.id}`);
  const head = shown.locator(".ib-head");
  const person = head.locator(".ib-head-person");
  await expect(person).toHaveText("Persona anonima");
  // The person whole; where from on the same line.
  expect(await person.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const oneLine = (loc) => loc.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
  // The channel's mark goes with its name, as in the rows; the «·» after the person ends their part.
  await expect(head.locator(".ib-head-from")).toHaveText(new RegExp(`^${made.widgets[0].name} · `));
  await expect(head.locator(".ib-head-from .ib-dot")).toHaveCount(1);
  expect(await person.evaluate((el) => getComputedStyle(el, "::after").content)).toBe('"\u00a0·"');
  // The wait first, then the reason: one line, cut, «Mostra tutto» beside it opens it whole.
  const why = head.locator(".ib-head-why");
  await expect(why).toHaveText(/^in attesa da /);
  expect(await oneLine(why)).toBe(1);
  const all = head.getByRole("button", { name: "Mostra tutto" });
  await expect(all).toBeVisible();
  const [w, a] = [await why.boundingBox(), await all.boundingBox()];
  expect(a.x).toBeGreaterThanOrEqual(w.x + w.width - 1);
  expect(Math.abs(a.y + a.height - (w.y + w.height))).toBeLessThan(4);
  await all.click();
  expect(await oneLine(why)).toBeGreaterThan(3);
  await expect(head.getByRole("button", { name: "Mostra meno" })).toHaveAttribute("aria-expanded", "true");
  // A short reason: no «Show all».
  const short = await inboxAt(page, `#/inbox?tab=waiting&c=${made.toSend.id}`);
  await expect(short.locator(".ib-head-all")).toBeHidden();
  // As at 200 % zoom on a 1920 screen: the buttons go under a long title, never over it nor out of their box.
  await page.setViewportSize({ width: 960, height: 540 });
  const zoomed = await inboxAt(page, `#/inbox?tab=waiting&c=${made.open.id}`);
  const layout = await zoomed.locator(".ib-head-top").evaluate((top) => {
    const t = top.querySelector("h2").getBoundingClientRect();
    const a = top.querySelector(".ib-actions").getBoundingClientRect();
    const buttons = [...top.querySelectorAll(".ib-actions .btn")].map((b) => b.getBoundingClientRect());
    return {
      overTitle: buttons.some((b) => b.left < t.right && b.right > t.left && b.top < t.bottom && b.bottom > t.top),
      outOfBox: buttons.some((b) => b.right > a.right + 1 || b.left < a.left - 1),
    };
  });
  expect(layout).toEqual({ overTitle: false, outOfBox: false });
});

test("on a 1366 × 768 laptop the header leaves the messages their room, at 16 and 20 px text: title and buttons on one row, the name under the buttons, a line each for who and why", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  // The console's text at 20 px, as with a larger default font size in the browser, in the second pass.
  await page.addInitScript(() => {
    const px = sessionStorage.getItem("e2e-root-px");
    if (px) document.addEventListener("DOMContentLoaded", () => (document.documentElement.style.fontSize = `${px}px`));
  });
  await signInAs(page, "owner", { lang: "it" });
  for (const px of [16, 20]) {
    await page.evaluate((v) => sessionStorage.setItem("e2e-root-px", String(v)), px);
    await page.reload();
    const shown = await inboxAt(page, `#/inbox?tab=waiting&c=${made.open.id}`);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe(`${px}px`);
    const m = await shown.locator(".ib-pane").evaluate((pane) => {
      const r = (sel) => pane.querySelector(sel).getBoundingClientRect();
      const t = r(".ib-head-top h2");
      const acts = r(".ib-actions");
      const buttons = [...pane.querySelectorAll(".ib-actions .btn")].map((b) => b.getBoundingClientRect());
      const as = r(".ib-actions .ib-as");
      const line = (sel) => {
        const el = pane.querySelector(sel);
        return Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight || "0") || 0);
      };
      return {
        besideTitle: acts.left >= t.right - 1 && acts.top < t.bottom,
        nameUnderButtons: as.top >= Math.max(...buttons.map((b) => b.bottom)) - 1 && as.left >= t.right - 1,
        metaLines: Math.round(r(".ib-head-meta").height / r(".ib-head-person").height),
        whyLines: line(".ib-head-why"),
        head: Math.round(r(".ib-head").height),
        row: Math.round(r(".ib-head-top").height),
        rowSpare: Math.round(r(".ib-head-top").bottom - Math.max(t.bottom, acts.bottom)),
        info: Math.round(r(".ib-head-info").height),
        thread: Math.round(r(".ib-thread").height),
        send: r('.ib-tools [type="submit"]').bottom <= innerHeight,
      };
    });
    // As before 1.0.53 on this laptop: the title's row, then a line for who and one for why, nothing more (the pixels
    // depend on the fonts of the system: 194 and 233 px here on Windows against 195 and 234 before).
    expect(m, `${px} px`).toMatchObject({ besideTitle: true, nameUnderButtons: true, metaLines: 1, whyLines: 1, send: true });
    expect(m.rowSpare, `${px} px: the title's row ends with the title or the buttons`).toBeLessThanOrEqual(2);
    expect(m.head, `${px} px: nothing but the row and the two lines`).toBeLessThanOrEqual(m.row + m.info + 32);
    expect(m.thread, `${px} px`).toBeGreaterThanOrEqual(px === 16 ? 240 : 150);
  }
  // The buttons get their room before the title grows: side by side as soon as the title keeps 12em beside them (at
  // 1366 that is within a pixel or two, so it is checked a little wider, where the title alone could take the rest).
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => sessionStorage.setItem("e2e-root-px", "16"));
  await page.reload();
  const wider = await inboxAt(page, `#/inbox?tab=waiting&c=${made.open.id}`);
  const row = await wider.locator(".ib-pane").evaluate((pane) => {
    const fs = parseFloat(getComputedStyle(pane.querySelector(".ib-head-top h2")).fontSize);
    const room = pane.querySelector(".ib-head-top").getBoundingClientRect().width - 12 * fs - 12;
    const buttons = [...pane.querySelectorAll(".ib-actions .btn")].map((b) => b.getBoundingClientRect());
    return { need: Math.ceil(buttons.reduce((sum, b) => sum + b.width, 0) + 6 * (buttons.length - 1)), room: Math.floor(room), inRow: buttons.every((b) => Math.abs(b.top - buttons[0].top) < 2) };
  });
  expect(row.need, "room for the buttons beside 12em of title").toBeLessThanOrEqual(row.room);
  expect(row.inRow, "the buttons side by side").toBe(true);
});

test("on a 2560 screen the request's details have a column beside the conversation, said once; narrower they are in the header", async ({ page }) => {
  await page.setViewportSize({ width: 2560, height: 1440 });
  await signIn(page, { lang: "it" });
  const shown = await inboxAt(page, `#/inbox?tab=waiting&c=${made.longReason.id}`);
  const details = shown.locator(".ib-details");
  await expect(details).toBeVisible();
  await expect(details.locator("h3")).toHaveText("Dettagli");
  await expect(details.locator("dt")).toHaveText(["Chi chiede", "Canale", "Assistente", "Stato", "Motivo"]);
  const dd = details.locator("dd");
  await expect(dd.nth(0)).toHaveText("Persona anonima");
  await expect(dd.nth(1)).toHaveText(made.widgets[0].name);
  await expect(dd.nth(2)).toHaveText(made.assistant.name);
  await expect(dd.nth(3)).toHaveText(/^in attesa da /);
  // The reason whole, nothing cut.
  await expect(dd.nth(4)).toContainText("numero 14 della richiesta");
  expect(await dd.nth(4).evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  // Said once: the header keeps the title, the buttons and the name.
  await expect(shown.locator(".ib-head-info")).toBeHidden();
  // The conversation keeps its column of readable width, beside the details.
  const thread = await shown.locator(".ib-thread").boundingBox();
  const side = await details.boundingBox();
  expect(thread.x + thread.width).toBeLessThanOrEqual(side.x + 1);
  expect((await shown.locator(".ib-input").boundingBox()).width).toBeLessThanOrEqual(COLUMN + 1);
  // At 1920 the pane holds the conversation only: the details go back to the header, the reason cut with «Show all».
  await page.setViewportSize({ width: 1920, height: 1080 });
  await expect(details).toBeHidden();
  await expect(shown.locator(".ib-head-info")).toBeVisible();
  await expect(shown.locator(".ib-head-all")).toBeVisible();
});

test("with nothing open in Waiting, the request waiting longest is a click away, and its heading takes the focus", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signIn(page);
  const shown = await inboxAt(page, "#/inbox?tab=waiting");
  // The list is oldest first: its first row.
  const first = await shown.locator(".ib-open").first().getAttribute("href");
  const offer = shown.locator(".ib-none").getByRole("link", { name: "Open the one waiting longest" });
  await expect(offer).toHaveAttribute("href", first);
  await offer.click();
  await expect(page.locator(`section.page:not(.pending)[data-route="${first}"] .ib-head h2`)).toBeFocused();
  // Not in a view of requests no longer waiting (Resolved holds this file's resolved one).
  const resolved = await inboxAt(page, "#/inbox?tab=resolved");
  await expect(resolved.locator(".ib-item").first()).toBeVisible();
  await expect(resolved.locator(".ib-none")).toBeVisible();
  await expect(resolved.locator(".ib-none .btn")).toBeHidden();
});

test("the focus follows the work: the heading of a request opened with Enter, «Change» after saving the name, the reply box after sending", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signInAs(page, "owner");
  const shown = await inboxAt(page, "#/inbox?tab=waiting");
  await shown.locator(`.ib-open[href*="${made.toSend.id}"]`).focus();
  await page.keyboard.press("Enter");
  const open = page.locator(`section.page:not(.pending)[data-route="#/inbox?tab=waiting&c=${made.toSend.id}"]`);
  await expect(open.locator(".ib-head h2")).toBeFocused();
  // The name line, under the buttons: «· Change» on the name's line.
  const as = open.locator(".ib-as");
  await expect(as).toContainText("The person sees");
  // One line at 1920: not held to the buttons' width, where «· Change» went alone onto a second line.
  const oneLine = await as.evaluate((line) => line.getBoundingClientRect().height < 1.8 * line.querySelector(".ib-link").getBoundingClientRect().height);
  expect(oneLine).toBe(true);
  // In its dialog: Cancel and Save at its foot; typed and not saved, Escape asks first.
  await as.locator(".ib-link").click();
  const dlg = page.locator("dialog[open]", { hasText: "Your name in replies" });
  await expect(dlg.locator(".row.end .btn")).toHaveText(["Cancel", "Save"]);
  await expect(dlg.locator(".row.end .btn.primary")).toHaveText("Save");
  await dlg.locator('input[name="publicName"]').fill("Anna");
  await page.keyboard.press("Escape");
  const ask = page.locator("dialog[open]", { hasText: "Leave without saving your changes?" });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(dlg).toBeVisible();
  // Saved with Enter: the line is drawn again with the name and «Change» keeps the focus.
  await dlg.locator('input[name="publicName"]').press("Enter");
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(open.locator(".ib-as")).toContainText("The person sees you as Anna");
  await expect(open.locator(".ib-as .ib-link")).toBeFocused();
  const together = await open.locator(".ib-as").evaluate((line) => {
    const text = line.firstChild;
    const r = document.createRange();
    r.setStart(text, text.length - 1);
    r.setEnd(text, text.length);
    return Math.abs(r.getBoundingClientRect().top - line.querySelector(".ib-link").getBoundingClientRect().top) < 4;
  });
  expect(together).toBe(true);
  // Sent with Ctrl+Enter: taken over and still open, in Mine; the reply box keeps the focus.
  const input = open.locator(".ib-input");
  await input.fill("Buongiorno, me ne occupo io.");
  await input.press("Control+Enter");
  await expect(page).toHaveURL(new RegExp(`#/inbox\\?tab=mine&c=${made.toSend.id}$`));
  await expect(page.locator(`section.page:not(.pending)[data-route="#/inbox?tab=mine&c=${made.toSend.id}"] .ib-input`)).toBeFocused();
});

test("«Unanswered after» in its dialog: Cancel and Save at its foot; a number typed and not saved asks first, Cancel drops it", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signIn(page);
  const shown = await inboxAt(page, "#/inbox?tab=waiting");
  const opener = shown.locator(".ib-rail-foot button", { hasText: "Unanswered after" });
  await opener.click();
  const dlg = page.locator("dialog[open]", { hasText: "goes to Unanswered" });
  await expect(dlg.locator(".row.end .btn")).toHaveText(["Cancel", "Save"]);
  await expect(dlg.locator(".row.end .btn.primary")).toHaveText("Save");
  const hours = dlg.getByRole("spinbutton", { name: "Hours" });
  const before = await hours.inputValue();
  await hours.fill(String(Number(before) + 1));
  await page.keyboard.press("Escape");
  const ask = page.locator("dialog[open]", { hasText: "Leave without saving your changes?" });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(dlg).toBeVisible();
  // Cancel is the choice to drop it: closed, nothing saved.
  await dlg.locator(".row.end .btn", { hasText: "Cancel" }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await opener.click();
  await expect(page.locator("dialog[open]", { hasText: "goes to Unanswered" }).getByRole("spinbutton", { name: "Hours" })).toHaveValue(before);
  await page.keyboard.press("Escape");
});

test("a link to a request brings its row into sight in the list", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await signIn(page);
  // The newest request waiting: at the end of a list sorted by the longest wait.
  const shown = await inboxAt(page, `#/inbox?tab=waiting&c=${made.newest.id}`);
  await expect
    .poll(() =>
      shown.locator(".ib-list").evaluate((list) => {
        const l = list.getBoundingClientRect();
        const r = list.querySelector(".ib-item.current").getBoundingClientRect();
        return { scrolls: list.scrollHeight > list.clientHeight, inSight: r.top >= l.top - 1 && r.bottom <= l.bottom + 1 };
      }),
    )
    .toEqual({ scrolls: true, inSight: true });
});

/** A request inserted for one test (waiting unless `extra` says otherwise), deleted by `drop`. */
async function oneRequest(widget, age, title, extra = {}) {
  const cid = id("conv");
  const at = new Date(Date.now() - age);
  await withTestDatabase((sql) => sql`INSERT INTO conversations ${sql({ id: cid, tenant_id: made.tenantId, assistant_id: made.assistant.id, widget_id: widget.id, subject_id: `anon:${id("anon")}`, subject_kind: "anonymous", title, created_at: at, updated_at: at, handoff_at: at, handoff_notified_at: at, ...extra })}`);
  return cid;
}
const drop = (ids) => withTestDatabase((sql) => sql`DELETE FROM conversations WHERE id IN ${sql(ids)}`);

test("the link to the request waiting longest keeps the focus across refreshes, its address following the oldest", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signIn(page);
  const shown = await inboxAt(page, "#/inbox?tab=waiting");
  const offer = shown.locator(".ib-none").getByRole("link", { name: "Open the one waiting longest" });
  await offer.focus();
  // An older one starts waiting: at the next refresh the link leads to it, and the focus has not moved.
  const older = await oneRequest(made.widgets[9], 30 * 24 * 60 * MIN, "La richiesta più vecchia");
  try {
    await expect(offer).toHaveAttribute("href", new RegExp(`c=${older}`), { timeout: 20_000 });
    await expect(offer).toBeFocused();
    // And through the refresh after it.
    await page.waitForResponse((r) => r.url().includes("/conversations/counts"), { timeout: 15_000 });
    await page.waitForTimeout(300);
    await expect(offer).toBeFocused();
  } finally {
    await drop([older]);
  }
});

test("Take over keeps the request open, in Mine, with the focus in the reply box", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signInAs(page, "owner");
  const cid = await oneRequest(made.widgets[9], 2 * MIN, "Richiesta da prendere in carico");
  try {
    const shown = await inboxAt(page, `#/inbox?tab=waiting&c=${cid}`);
    await shown.locator(".ib-actions").getByRole("button", { name: "Take over" }).click();
    await expect(page).toHaveURL(new RegExp(`#/inbox\\?tab=mine&c=${cid}$`));
    await expect(page.locator(`section.page:not(.pending)[data-route="#/inbox?tab=mine&c=${cid}"] .ib-input`)).toBeFocused();
  } finally {
    await drop([cid]);
  }
});

test("a request without a title is «(untitled)» in its row and in its heading", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signIn(page);
  const ended = new Date(Date.now() - 50 * MIN);
  const cid = await oneRequest(made.widgets[9], 60 * MIN, null, { handoff_resolved_at: ended });
  try {
    const shown = await inboxAt(page, `#/inbox?tab=resolved&c=${cid}`);
    await expect(shown.locator(".ib-item.current .ib-title")).toHaveText("(untitled)");
    await expect(shown.locator(".ib-head h2")).toHaveText("(untitled)");
  } finally {
    await drop([cid]);
  }
});

test("the channels' order comes from every request waiting, not from those a search found", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signIn(page);
  // First opened with a search that finds only «01»'s request: the order is not set from it.
  const searched = await inboxAt(page, `#/inbox?tab=waiting&q=${encodeURIComponent("Richiesta con un motivo lungo")}`);
  await expect(searched.locator(".ib-item")).toHaveCount(1);
  const all = await inboxAt(page, "#/inbox?tab=waiting");
  await expect(all.locator(".ib-sites > .ib-views > .ib-site .ib-view-name").first()).toHaveText(made.widgets[9].name);
  await expect(all.locator(".ib-sites > .ib-views > .ib-site .ib-view-name").nth(1)).toHaveText(made.widgets[8].name);
});

test("whoever signs in next in the same tab gets the channels in the order of the requests waiting now, not the one kept for whoever signed out", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signIn(page);
  const names = (on) => on.locator(".ib-sites > .ib-views > .ib-site .ib-view-name").allTextContents();
  const before = await names(await inboxAt(page, "#/inbox?tab=waiting"));
  const idle = made.widgets[10];
  expect(before).not.toContain(idle.name);
  const ids = [await oneRequest(idle, 1000, "Nuova richiesta 1"), await oneRequest(idle, 2000, "Nuova richiesta 2"), await oneRequest(idle, 3000, "Nuova richiesta 3")];
  try {
    await page.locator("details.account summary").click();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.locator(".login")).toBeVisible();
    const form = await adminKeyForm(page);
    await form.locator("input").fill(seed().adminKey);
    await form.locator('button[type="submit"]').click();
    await expect(title(page)).toBeVisible();
    // In the same page (no reload): the order is set afresh, the three requests putting the channel third.
    await page.evaluate(() => (location.hash = "#/inbox?tab=waiting"));
    const shown = page.locator('section.page:not(.pending)[data-route="#/inbox?tab=waiting"]');
    await expect(shown.locator(".ib")).toBeVisible();
    expect((await names(shown)).slice(0, 3)).toEqual([made.widgets[9].name, made.widgets[8].name, idle.name]);
  } finally {
    await drop(ids);
  }
});

test("from 901 to 1180 px the channels take two rows of the bar at most, the others behind «More channels» with their requests waiting; the messages and Send keep their room", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await signIn(page);
  const shown = await inboxAt(page, `#/inbox?tab=waiting&c=${made.open.id}`);
  const group = shown.locator(".ib-sites");
  const more = group.locator("details.ib-more");
  await expect(more.locator("summary")).toBeVisible();
  const bar = await group.evaluate((g) => {
    const visible = [...g.querySelectorAll(":scope > .ib-views > .ib-site, :scope > .ib-more > summary")].filter((el) => el.getClientRects().length);
    // Rows by their middle: a link and the summary on one row differ by a pixel or two.
    const mids = visible.map((el) => el.getBoundingClientRect()).map((r) => r.top + r.height / 2).sort((x, y) => x - y);
    const rows = mids.filter((m, i) => i === 0 || m - mids[i - 1] > 8).length;
    return { rows, inBar: visible.filter((el) => el.matches(".ib-site")).map((el) => el.dataset.site) };
  });
  expect(bar.rows).toBeLessThanOrEqual(2);
  // In their order: the most waiting first.
  expect(bar.inBar[0]).toBe(made.widgets[9].id);
  // Behind it, counted, with how many wait there: every channel once, in the bar or in its list.
  const behind = await more.locator(".ib-views > .ib-site").evaluateAll((els) => els.map((el) => el.dataset.site));
  const all = await (await page.request.get("/v1/admin/widgets", { headers: headers() })).json();
  await expect(more.locator("summary")).toContainText(`More channels (${behind.length})`);
  expect(new Set([...bar.inBar, ...behind]).size).toBe(all.length);
  expect(bar.inBar.length + behind.length).toBe(all.length);
  const waitingBehind = await more.locator(".ib-views > .ib-site .ib-count").count();
  if (waitingBehind) await expect(more.locator("summary .ib-more-wait")).toHaveText(/· \d+ waiting$/);
  // A list that opens under it, over the page. Escape from inside it closes it and gives the focus back to «More
  // channels».
  const summary = more.locator("summary");
  await summary.click();
  const list = more.locator(".ib-views");
  await expect(list).toBeVisible();
  const [s, l] = [await summary.boundingBox(), await list.boundingBox()];
  expect(l.y).toBeGreaterThanOrEqual(s.y + s.height - 1);
  await list.locator(".ib-site").first().focus();
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  await expect(summary).toBeFocused();
  // The focus leaving it closes it: what it covers never takes the focus hidden under it.
  await summary.click();
  await list.locator(".ib-site").last().focus();
  await page.keyboard.press("Tab");
  await expect(list).toBeHidden();
  // Open with the focus elsewhere, Escape closes it and leaves the focus where it was.
  await summary.click();
  await page.evaluate(() => document.activeElement.blur());
  await expect(list).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  await expect(summary).not.toBeFocused();
  // The messages and the reply box keep their room: Send in sight, the thread not squeezed.
  const room = await shown.locator(".ib-pane").evaluate((pane) => ({
    send: pane.querySelector('.ib-tools [type="submit"]').getBoundingClientRect().bottom <= innerHeight,
    thread: Math.round(pane.querySelector(".ib-thread").getBoundingClientRect().height),
  }));
  expect(room.send).toBe(true);
  expect(room.thread).toBeGreaterThanOrEqual(60);
});

test("in the bar a long channel name gives way, whole in its tip, so the next channel still fits beside it", async ({ page }) => {
  // Thirty requests waiting put the channel with the long name first.
  const long = made.widgets[10];
  const ids = [];
  for (let i = 0; i < 30; i++) ids.push(await oneRequest(long, (i + 1) * 1000, `Richiesta ${i + 1}`));
  try {
    await page.setViewportSize({ width: 1024, height: 768 });
    await signIn(page);
    const shown = await inboxAt(page, "#/inbox?tab=waiting");
    const first = shown.locator(".ib-sites > .ib-views > .ib-site").first();
    await expect(first).toHaveAttribute("data-site", long.id);
    await expect(first).toHaveAttribute("title", `Only ${long.name}`);
    const m = await first.evaluate((a) => {
      const name = a.querySelector(".ib-view-name");
      return {
        width: a.getBoundingClientRect().width,
        rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
        cut: name.scrollWidth > name.clientWidth + 1,
        sameRow: Math.abs(a.nextElementSibling.getBoundingClientRect().top - a.getBoundingClientRect().top) < 4,
      };
    });
    expect(m.width).toBeLessThanOrEqual(24 * m.rem + 1);
    expect(m).toMatchObject({ cut: true, sameRow: true });
  } finally {
    await drop(ids);
  }
});

test("across 1180 px and back, «More channels» opened for the channel chosen behind it is open again", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signIn(page);
  const shown = await inboxAt(page, `#/inbox?tab=waiting&site=${made.widgets[10].id}`);
  const more = shown.locator(".ib-sites details.ib-more");
  await expect(more).toHaveAttribute("open", "");
  // Half the screen: a bar, its list closed.
  await page.setViewportSize({ width: 960, height: 1080 });
  await expect(more).not.toHaveAttribute("open", /.*/);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await expect(more).toHaveAttribute("open", "");
});

test("the header's reason in its own direction, its first words in sight; «Show all» as soon as anything on the two lines is cut", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await signIn(page, { lang: "it" });
  const reason = "يريد الشخص تجديد بطاقة الهوية لابنه المقيم في الخارج ويسأل عن الموعد في المكتب وعن الوثائق المطلوبة والرسوم وأوقات العمل";
  const rtl = await oneRequest(made.widgets[0], 20 * MIN, "أريد تجديد بطاقة الهوية", { handoff_reason: reason });
  // A short title and no reason, on the channel with the long name: only where from is cut.
  const longFrom = await oneRequest(made.widgets[10], 21 * MIN, "Orari");
  try {
    let shown = await inboxAt(page, `#/inbox?tab=waiting&c=${rtl}`);
    const r = await shown.locator(".ib-head-reason").evaluate((el) => {
      const box = el.getBoundingClientRect();
      const range = document.createRange();
      range.setStart(el.firstChild, 0);
      range.setEnd(el.firstChild, el.firstChild.data.indexOf(" "));
      const word = range.getBoundingClientRect();
      return { dir: getComputedStyle(el).direction, cut: el.scrollWidth > el.clientWidth + 1, firstInSight: word.width > 0 && word.left >= box.left - 1 && word.right <= box.right + 1 };
    });
    expect(r).toEqual({ dir: "rtl", cut: true, firstInSight: true });
    await expect(shown.locator(".ib-head-all")).toBeVisible();
    shown = await inboxAt(page, `#/inbox?tab=waiting&c=${longFrom}`);
    const cut = await shown.locator(".ib-head-lines").evaluate((lines) => {
      const over = (el) => el.scrollWidth > el.clientWidth + 1;
      return { from: over(lines.querySelector(".ib-head-from")), why: [...lines.querySelectorAll(".ib-head-why > span")].some(over) };
    });
    expect(cut).toEqual({ from: true, why: false });
    await expect(shown.locator(".ib-head-all")).toBeVisible();
  } finally {
    await drop([rtl, longFrom]);
  }
});

/** A phone of 390 × 844 with the console's text at 20 px, as with a larger default font size. */
async function phoneAt20(page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => (document.documentElement.style.fontSize = "20px")));
  await signIn(page, { lang: "it" });
}

test("on a phone at 20 px the reason takes its own line under the wait, most of the header's width, its first words in sight, in Arabic and in Italian", async ({ page }) => {
  await phoneAt20(page);
  const reasons = [
    "يريد الشخص تجديد بطاقة الهوية لابنه المقيم في الخارج ويسأل عن الموعد في المكتب وعن الوثائق المطلوبة",
    "La persona vuole rinnovare la carta d'identità del figlio residente all'estero e chiede quali documenti servono",
  ];
  const ids = [];
  for (const [i, reason] of reasons.entries()) ids.push(await oneRequest(made.widgets[0], (208 + i) * MIN, "Carta d'identità", { handoff_reason: reason }));
  try {
    for (const [i, cid] of ids.entries()) {
      const shown = await inboxAt(page, `#/inbox?tab=waiting&c=${cid}`);
      expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe("20px");
      const r = await shown.locator(".ib-head").evaluate((head) => {
        const el = head.querySelector(".ib-head-reason");
        const wait = head.querySelector(".ib-head-wait").getBoundingClientRect();
        const box = el.getBoundingClientRect();
        const range = document.createRange();
        range.setStart(el.firstChild, 0);
        range.setEnd(el.firstChild, el.firstChild.data.indexOf(" "));
        const word = range.getBoundingClientRect();
        const s = getComputedStyle(head);
        return {
          dir: getComputedStyle(el).direction,
          cut: el.scrollWidth > el.clientWidth + 1,
          under: box.top >= wait.bottom - 1,
          firstInSight: word.width > 0 && word.left >= box.left - 1 && word.right <= box.right + 1,
          // Of the header's width for text (inside its padding).
          share: box.width / (head.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)),
        };
      });
      expect(r, reasons[i]).toMatchObject({ dir: i ? "ltr" : "rtl", cut: true, under: true, firstInSight: true });
      expect(r.share, reasons[i]).toBeGreaterThanOrEqual(0.6);
      await expect(shown.locator(".ib-head-all")).toBeVisible();
    }
  } finally {
    await drop(ids);
  }
});

test("on a phone a request opened from the list shows the way back whole under the bar, or opens at its newest message with the header wholly scrolled away, never cut by the bar", async ({ page }) => {
  await phoneAt20(page);
  const q = "Una domanda sulla carta d'identità di mio figlio che vive all'estero, con i documenti da portare";
  const a = "Ho passato la richiesta a una persona dell'ufficio: ti risponderà qui appena possibile.";
  // Two to fourteen messages, two with a very long newest one, and two with a long question before a short answer: the
  // page a little or much taller than the screen.
  const threads = [[q, a], [q, a, q], [q, a, q, a], [q, a, q, a, q], Array.from({ length: 14 }, (_, i) => (i % 2 ? a : q)), [q, Array(30).fill(a).join(" ")], [[q, q, q, q].join(" "), "Sì, certo."]];
  const ids = [];
  for (const [n, texts] of threads.entries()) {
    const cid = await oneRequest(made.widgets[0], (208 + n) * MIN, `Carta d'identità ${n + 1}`);
    ids.push(cid);
    await withTestDatabase(async (sql) => {
      for (const [i, content] of texts.entries()) {
        await sql`INSERT INTO messages ${sql({ id: id("msg"), tenant_id: made.tenantId, conversation_id: cid, role: i % 2 ? "assistant" : "user", content, status: "complete", created_at: new Date(Date.now() - 200 * MIN + i * 1000) })}`;
      }
    });
  }
  const fromList = async (cid) => {
    const list = await inboxAt(page, `#/inbox?tab=waiting&site=${made.widgets[0].id}`);
    await list.locator(`.ib-open[href*="c=${cid}"]`).click();
    const shown = page.locator(`section.page:not(.pending)[data-route*="c=${cid}"]`);
    await expect(shown.locator(".ib-thread .ib-msg").last()).toBeAttached();
    return shown.evaluate((section) => {
      const bar = document.querySelector(".mobilebar").getBoundingClientRect().bottom;
      const back = section.querySelector(".ib-back").getBoundingClientRect();
      const head = section.querySelector(".ib-head").getBoundingClientRect();
      const last = [...section.querySelectorAll(".ib-thread .ib-msg")].at(-1).getBoundingClientRect();
      const form = section.querySelector(".ib-composer").getBoundingClientRect();
      return {
        taller: document.scrollingElement.scrollHeight > innerHeight,
        scrolled: scrollY > 0,
        backWhole: back.top >= bar - 0.5 && back.bottom <= innerHeight,
        headGone: head.bottom <= bar + 0.5,
        newestStarts: last.top < form.top - 20,
        newestWhole: last.bottom <= form.top + 1,
      };
    });
  };
  try {
    const seen = [];
    for (const [n, cid] of ids.entries()) {
      const r = await fromList(cid);
      seen.push(r);
      // At its top with the way back whole, or at its newest message with the header wholly gone: never between.
      if (r.scrolled) expect(r, `${threads[n].length} messages`).toMatchObject({ headGone: true, newestWhole: true });
      else expect(r, `${threads[n].length} messages`).toMatchObject({ backWhole: true });
    }
    // Three messages: at the top, the page taller than the screen (so the end would have cut the header).
    expect(seen[1]).toMatchObject({ taller: true, scrolled: false });
    // Fourteen: at the newest message.
    expect(seen[4]).toMatchObject({ scrolled: true });
    // A very long newest message: at the top, where it starts.
    expect(seen[5]).toMatchObject({ scrolled: false, newestStarts: true });
    // A short answer below the reply box on a page only a little taller: at the top too, as its end would cut the header.
    expect(seen[6]).toMatchObject({ taller: true, scrolled: false, newestStarts: false });
  } finally {
    await drop(ids);
  }
});
