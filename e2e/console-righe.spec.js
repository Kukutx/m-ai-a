// A list's row actions (1.0.56, lib/ui.js rowAction): icons at every width, each one's word as its name. API keys keep Rename and Revoke on one line. The Settings cards that
// the server's operator sets show their values as text. A topic's suggested article shows two points, the rest behind
// «Show all». The operator-set cards and the topics are answered here (page.route): nothing on the server changes for
// them.
import { allowConsoleError, expect, fromSources, openPage, seed, signIn, signInAs, test } from "./helpers.js";
import { openCards, openRow } from "./dialog-actions.js";

test.describe.configure({ timeout: 120_000 });

const auth = () => ({ authorization: `Bearer ${seed().adminKey}` });
const shownPage = (page) => page.locator("section.page:not(.pending)");
const stamp = () => Date.now().toString(36);

/** How each row action of `rows` is drawn: an icon, or its word in sight, and its name. */
const drawn = (rows) =>
  rows.locator(".row-act").evaluateAll((els) =>
    els.map((b) => {
      const word = b.querySelector(".row-act-name");
      const svg = b.querySelector("svg");
      return {
        name: word.textContent,
        icon: !!svg?.checkVisibility(),
        // One pixel for the eyes: there for a screen reader.
        word: word.getBoundingClientRect().width > 1,
        width: Math.round(b.getBoundingClientRect().width),
      };
    }),
  );

test("row actions: icons with their words as names, at every width", async ({ page, request }) => {
  const made = await (await request.post("/v1/admin/actions", { headers: auth(), data: { name: `righe_${stamp()}`, title: "Look up a request", description: "Finds a request by its number.", url: "https://api.example.com/requests", enabled: true, confirm: false, requireUser: false } })).json();
  try {
    await page.setViewportSize({ width: 1366, height: 900 });
    await signIn(page);
    await openPage(page, "actions");
    const row = shownPage(page).locator("tr", { hasText: "Look up a request" });
    // No rule: an empty cell, with no title over it on a phone.
    await expect(row.locator("td").nth(2)).toHaveText("");
    await expect(row.locator("td").nth(2)).toHaveAttribute("data-label", "");
    let acts = await drawn(row);
    expect(acts.map((a) => a.name)).toEqual(["Edit", "Test", "Delete"]);
    expect(acts.every((a) => a.icon && !a.word && a.width <= 48), JSON.stringify(acts)).toBe(true);
    await expect(row.getByRole("button", { name: "Edit", exact: true })).toBeVisible();

    // Knowledge: the demo source's actions, Delete behind «⋯».
    await openPage(page, "knowledge");
    const source = shownPage(page).locator("tbody tr").first();
    acts = await drawn(source);
    expect(acts.length, JSON.stringify(acts)).toBeGreaterThan(1);
    expect(acts.every((a) => a.icon), JSON.stringify(acts)).toBe(true);
    await source.getByRole("button", { name: /^More actions for / }).click();
    await expect(page.getByRole("menuitem", { name: "Delete" })).toBeVisible();
    await page.keyboard.press("Escape");

    // The same on a large screen.
    await page.setViewportSize({ width: 1600, height: 900 });
    acts = await drawn(source);
    expect(acts.every((a) => a.icon && !a.word), JSON.stringify(acts)).toBe(true);
  } finally {
    await request.delete(`/v1/admin/actions/${made.id}`, { headers: auth() });
  }
});

test("API keys: Rename and Revoke on one line at every width", async ({ page, request }) => {
  const made = await (await request.post("/v1/admin/keys", { headers: auth(), data: { name: `Agent checks ${stamp()}` } })).json();
  const { id } = made.apiKey;
  try {
    await signIn(page);
    // Opened from the menu at a laptop's width (on a phone the menu folds away), then each width.
    await page.setViewportSize({ width: 1366, height: 900 });
    await openPage(page, "settings");
    for (const [width, height] of [[2576, 1300], [1366, 900], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await openCards(page);
      const row = shownPage(page).locator(".set-keys tr", { hasText: "Agent checks" });
      await openRow(row);
      const rename = row.getByRole("button", { name: "Rename" });
      const revoke = row.getByRole("button", { name: "Revoke" });
      const [a, b] = [await rename.boundingBox(), await revoke.boundingBox()];
      expect(Math.abs(a.y - b.y), `${width}: ${JSON.stringify([a, b])}`).toBeLessThanOrEqual(1);
    }
  } finally {
    await request.delete(`/v1/admin/keys/${id}`, { headers: auth() });
  }
});

/** The operator-set answers of Settings: every card not editable, with a few values set. */
async function operatorSet(page) {
  const edit = (path, change) =>
    page.route(`**/v1/admin/settings/${path}`, async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const res = await route.fetch();
      await route.fulfill({ response: res, json: change(await res.json()) });
    });
  await edit("vendor", (v) => ({ ...v, editable: false, vendor: { ...v.vendor, legalName: "Example S.r.l.", privacyContact: "dpo@example.com", hostingCountry: "IT", supportPeriodMonths: 24 } }));
  await edit("console-theme", (v) => ({ ...v, editable: false }));
  await edit("sign-in-page", (v) => ({ ...v, editable: false, page: { ...v.page, title: "Manage the assistant", serviceText: "A service of the example office", serviceLogo: "/admin/icon.svg" } }));
  await edit("console-frame", (v) => ({ ...v, editable: false, frame: { ...v.frame, enabled: false, footerText: "A project of", bandColor: "#0b5c6b" } }));
  await edit("installation", (v) => ({ ...v, editable: false, organization: "Example office" }));
}

test("Settings: the cards the server's operator sets show their values as text; an editor gets the forms", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await signIn(page);
  await operatorSet(page);
  await openPage(page, "settings");
  const card = (cls) => shownPage(page).locator(`section.${cls}`);
  const value = (cls, label) => card(cls).locator(".readout > div", { has: page.locator("dt", { hasText: label }) }).locator("dd");
  for (const cls of ["set-vendor", "set-theme", "set-signin", "set-frame", "set-installation"]) {
    await expect(card(cls).locator(".readout")).toBeVisible();
    await expect(card(cls).locator("input, select, textarea"), cls).toHaveCount(0);
    await expect(card(cls)).toContainText("Set by the operator of this server.");
  }
  await expect(value("set-vendor", "Legal name")).toHaveText("Example S.r.l.");
  await expect(value("set-vendor", "Support period (months)")).toHaveText("24");
  await expect(value("set-vendor", "Hosting country")).toContainText("EU");
  // Empty ones are left out.
  await expect(card("set-vendor").locator("dt", { hasText: "Registered address" })).toHaveCount(0);
  await expect(value("set-signin", "Title")).toHaveText("Manage the assistant");
  await expect(value("set-signin", "Logo of the service line").locator("img")).toHaveAttribute("src", "/admin/icon.svg");
  await expect(value("set-frame", "Show the frame")).toHaveText("No");
  await expect(value("set-frame", "Band colour")).toContainText("#0b5c6b");
  await expect(value("set-installation", "Organization name")).toHaveText("Example office");

  // Without the operator's answers: the forms, with their Save.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.reload();
  await expect(shownPage(page).locator("#page-title")).toBeVisible();
  await expect(card("set-vendor").locator("input[name=legalName]")).toBeEditable();
  await expect(card("set-theme").locator("select[name=theme]")).toBeEnabled();
  await expect(card("set-vendor").locator(".readout")).toHaveCount(0);
});

test("Analytics: a suggested article shows two points, the rest behind «Show all», no word cut at 1366", async ({ page }) => {
  await page.route("**/v1/admin/insights/topics", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const now = new Date().toISOString();
    const outline = Array.from({ length: 6 }, (_, i) => `Point ${i + 1}: where to find the calendar of events, how to filter it by period and whom to ask`);
    const topic = { name: "Events in the next weeks", questions: 12, conversations: 12, unanswered: 4, downvoted: 1, handoffs: 0, problemRate: 0.42, examples: ["What events are there in the next 90 days?"], relatedDocuments: [{ title: "Events" }], suggestion: { action: "write", title: "Events calendar", outline } };
    const report = { id: "rep_e2e_righe", assistantId: null, days: 30, from: now, to: now, status: "completed", trigger: "manual", method: "model", questionCount: 12, topics: [topic], summary: null, error: null, createdAt: now, completedAt: now };
    await route.fulfill({ json: { items: [report] } });
  });
  await page.setViewportSize({ width: 1366, height: 900 });
  await signIn(page);
  await openPage(page, "insights");
  const cell = shownPage(page).locator("td", { hasText: "Events calendar" });
  const points = cell.locator("li");
  await expect(points).toHaveCount(6);
  await expect(cell.locator("li:visible")).toHaveCount(2);
  const all = cell.getByRole("button", { name: "Show all" });
  await expect(all).toHaveAttribute("aria-expanded", "false");
  await all.click();
  await expect(cell.locator("li:visible")).toHaveCount(6);
  const less = cell.getByRole("button", { name: "Show less" });
  await expect(less).toBeFocused();
  await expect(less).toHaveAttribute("aria-expanded", "true");
  // No word broken across two lines anywhere in the table.
  const broken = await cell.locator("xpath=ancestor::table").evaluate((table) => {
    const out = [];
    const walk = document.createTreeWalker(table, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      for (const m of n.textContent.matchAll(/\S+/g)) {
        const r = document.createRange();
        r.setStart(n, m.index);
        r.setEnd(n, m.index + m[0].length);
        const lines = new Set([...r.getClientRects()].filter((x) => x.width > 0).map((x) => Math.round(x.top)));
        if (lines.size > 1) out.push(m[0]);
      }
    }
    return out;
  });
  expect(broken).toEqual([]);
  await less.click();
  await expect(cell.locator("li:visible")).toHaveCount(2);
  await expect(cell.getByRole("button", { name: "Show all" })).toBeFocused();
});

test("Operator hours: a day's «Add a range» is a «+» named with its day", async ({ page }) => {
  // A schedule as the page reads it, answered here.
  const week = { mon: [{ from: "09:00", to: "13:00" }], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] };
  await page.route("**/v1/admin/operator-hours", (route) => (route.request().method() === "GET" ? route.fulfill({ json: { hours: { timeZone: "Europe/Rome", weekly: week, exceptions: [], outsideHours: "contact", message: null }, status: null } }) : route.fallback()));
  await page.setViewportSize({ width: 1366, height: 900 });
  await signIn(page);
  await openPage(page, "hours");
  const add = shownPage(page).getByRole("button", { name: "Add a range to Monday" });
  await expect(add).toBeVisible();
  const [how] = await drawn(shownPage(page).locator(".hours-ranges").first());
  expect(how).toMatchObject({ icon: true, word: false });
  expect(how.width).toBeLessThanOrEqual(48);
});

test("Analytics' top questions: what «Add» does said once under the title, no heading over the buttons, its name whole", async ({ page }) => {
  await page.route("**/v1/admin/insights?*", async (route) => {
    const res = await route.fetch();
    const topQuestions = Array.from({ length: 5 }, (_, i) => ({ question: `What are the registry office's hours, case ${i + 1}?`, count: 5 - i }));
    await route.fulfill({ response: res, json: { ...(await res.json()), topQuestions } });
  });
  await page.setViewportSize({ width: 1600, height: 900 });
  await signIn(page);
  await openPage(page, "insights");
  const card = shownPage(page).locator(".card", { has: page.getByRole("heading", { name: "Top questions" }) });
  // The buttons' column has no visible heading, its name for screen readers only, as in every list.
  await expect(card.locator("thead th")).toHaveText(["Question", "Times asked", "Row actions"]);
  expect(await card.locator("thead th").last().evaluate((th) => getComputedStyle(th.firstElementChild).position)).toBe("absolute");
  await expect(card.locator("h2 + p")).toHaveText("Add a question to those the chat suggests to people.");
  const add = card.getByRole("button", { name: "Add to suggested questions" });
  await expect(add).toHaveCount(5);
  for (const width of [1600, 1366]) {
    await page.setViewportSize({ width, height: 900 });
    expect((await drawn(card.locator("tbody tr").first()))[0]).toMatchObject({ word: false, icon: true });
  }
});

/**
 * A schedule with two special days, one closed and one with a range, as the page reads it (answered here); `more`:
 * that many closed days after them.
 */
async function hoursWithSpecialDays(page, more = 0) {
  const weekly = { mon: [{ from: "09:00", to: "13:00" }, { from: "14:00", to: "17:30" }], tue: [{ from: "09:00", to: "17:00" }], wed: [], thu: [], fri: [], sat: [], sun: [] };
  const exceptions = [
    { date: "2026-12-25", yearly: true, ranges: [], note: "Christmas" },
    { date: "2026-12-31", yearly: false, ranges: [{ from: "09:00", to: "12:00" }], note: "" },
    ...Array.from({ length: more }, (_, i) => ({ date: `2027-0${i + 1}-15`, yearly: false, ranges: [], note: "" })),
  ];
  await page.route("**/v1/admin/operator-hours", (route) => (route.request().method() === "GET" ? route.fulfill({ json: { hours: { timeZone: "Europe/Rome", weekly, exceptions, outsideHours: "contact", message: null }, status: null } }) : route.fallback()));
}

/** In `root`: controls past their group's padding edge, and times cut in their list. */
const scheduleFit = (root) =>
  root.evaluate((r) => {
    // How wide the browser draws a list that shows its times (every HH:MM choice, the widest decides) or, for another
    // list, its chosen one, with the list's own font, padding, border and arrow: a copy at its natural width. Its
    // scrollWidth does not tell, and the arrow's room is the browser's own.
    const needs = (sel) => {
      const probe = sel.cloneNode(false);
      for (const a of ["id", "name", "aria-label", "required"]) probe.removeAttribute(a);
      for (const o of sel.options) if (/^\d{2}:\d{2}$/.test(o.textContent) || o === sel.selectedOptions[0]) probe.append(new Option(o.textContent));
      // Its own width whatever its container does (a grid or a column stretches a child to the line).
      Object.assign(probe.style, { width: "max-content", minWidth: "0", maxWidth: "none", flex: "none", justifySelf: "start", alignSelf: "start" });
      sel.after(probe);
      const w = probe.getBoundingClientRect().width;
      probe.remove();
      return w;
    };
    const shown = (el) => el.getClientRects().length > 0;
    const name = (el) => el.getAttribute("aria-label") ?? el.getAttribute("name") ?? el.textContent.trim().slice(0, 40);
    const outside = [];
    for (const box of [...r.querySelectorAll("fieldset.box")].filter(shown)) {
      const b = box.getBoundingClientRect();
      const cs = getComputedStyle(box);
      const left = b.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft);
      const right = b.right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight);
      for (const el of [...box.querySelectorAll("input:not([type=checkbox],[type=radio]), select, textarea, button")].filter(shown)) {
        const e = el.getBoundingClientRect();
        if (e.right > right + 1 || e.left < left - 1) outside.push(`${name(el)}: ${Math.round(e.left - left)}..${Math.round(e.right - right)} px`);
      }
    }
    // The times, and the time zone's name with its offset: each list as wide as the browser makes it for them (needs()).
    const cut = [...r.querySelectorAll('.hours-range select, select[name="hours.timeZone"]')]
      .filter(shown)
      .filter((el) => el.getBoundingClientRect().width + 0.5 < needs(el))
      .map((el) => `${name(el)}: ${el.selectedOptions[0]?.textContent}`);
    // A button's words past its own border («Add a range» in a column too narrow for them).
    const spill = [...r.querySelectorAll("button")].filter(shown).filter((b) => b.scrollWidth > b.clientWidth + 1).map(name);
    return { outside, cut, spill, ranges: r.querySelectorAll(".hours-range").length };
  });

test("Operator hours: a day's name on its first range's baseline; special days in the same columns, one line where there is room", async ({ page }) => {
  await hoursWithSpecialDays(page);
  await page.setViewportSize({ width: 1366, height: 900 });
  await signIn(page);
  await openPage(page, "hours");
  const card = shownPage(page).locator(".card").first();
  await expect(card.locator(".hours-special")).toHaveCount(2);
  for (const width of [1366, 1526, 1920, 2576]) {
    await page.setViewportSize({ width, height: 1100 });
    const at = await card.evaluate((c) => {
      // The baseline of a text: the bottom of its first line's box, read from a range around it.
      const base = (el) => {
        const r = document.createRange();
        r.selectNodeContents(el);
        const rects = [...r.getClientRects()].filter((x) => x.width > 0);
        return rects.length ? rects[0].bottom : el.getBoundingClientRect().bottom;
      };
      // A select draws its text centred: where a line of its font ends, from its middle.
      const selectBase = (s) => {
        const b = s.getBoundingClientRect();
        const lh = parseFloat(getComputedStyle(s).fontSize) * 1.2;
        return b.top + b.height / 2 + lh / 2;
      };
      const days = [...c.querySelectorAll('fieldset[name="hours.weekly"] .hours-day')]
        .filter((d) => d.querySelector(".hours-range select"))
        .map((d) => Math.round(Math.abs(base(d.querySelector("strong")) - selectBase(d.querySelector(".hours-range select")))));
      const left = (el) => (el ? Math.round(el.getBoundingClientRect().left) : null);
      const rows = [...c.querySelectorAll(".hours-special")].map((r) => ({
        date: left(r.querySelector("input[type=date]")),
        hours: left(r.querySelector(".hours-ranges")),
        note: left(r.querySelector(".hours-note")),
        remove: left(r.querySelector(".hours-remove")),
        oneLine: Math.abs(r.querySelector(".hours-note").getBoundingClientRect().top - r.querySelector("input[type=date]").getBoundingClientRect().top) < 2,
      }));
      return { days, rows };
    });
    const size = `${width} px`;
    expect(Math.max(...at.days), `${size}: ${at.days}`).toBeLessThanOrEqual(3);
    const [a, b] = at.rows;
    expect({ date: b.date, hours: b.hours, note: b.note, remove: b.remove }, size).toEqual({ date: a.date, hours: a.hours, note: a.note, remove: a.remove });
    if (width === 1526 || width === 2576) expect(at.rows.every((r) => r.oneLine), `${size}: one line each`).toBe(true);
    expect(await scheduleFit(card), size).toMatchObject({ outside: [], cut: [], spill: [] });
  }
});

test("Operator hours: a range that overlaps another is refused with its day and number, and gets the focus", async ({ page }) => {
  allowConsoleError(page, /status of 400 .*\/v1\/admin\/operator-hours/);
  await hoursWithSpecialDays(page);
  await page.setViewportSize({ width: 1366, height: 900 });
  await signIn(page);
  await openPage(page, "hours");
  const second = shownPage(page).getByRole("group", { name: "Monday, range 2", exact: true });
  await second.getByRole("combobox", { name: "Monday, range 2: from" }).selectOption("12:00");
  // The server refuses it (the page's PUT is not answered here): nothing is saved.
  await shownPage(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(shownPage(page).getByRole("alert")).toContainText("Monday, range 2: overlaps another range of the same day.");
  await expect(second).toBeFocused();
  await expect(second).toHaveAttribute("aria-invalid", "true");
  await expect(second.locator("xpath=following-sibling::*[1]")).toContainText("overlaps another range");
});

test("Operator hours: a special day saved without its date says so right under the date, the date and its message in sight, five days, at 1526, 1024 and 390 px", async ({ page }) => {
  // Five special days, the last added without its date: on a phone the group is taller than the window, and its name
  // («Special days») far above the date.
  await hoursWithSpecialDays(page, 2);
  await page.setViewportSize({ width: 1526, height: 900 });
  await signIn(page);
  await openPage(page, "hours");
  await shownPage(page).getByRole("button", { name: "Add a special day" }).click();
  const date = shownPage(page).locator("input[type=date]").last();
  await expect(shownPage(page).locator(".hours-special")).toHaveCount(5);
  await expect(date).toHaveValue("");
  for (const [width, height] of [[1526, 900], [1024, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    // From the page's top, the date out of sight and not focused: the console brings it into view.
    await date.evaluate((el) => {
      el.blur();
      let s = el.parentElement;
      while (s && !/auto|scroll/.test(getComputedStyle(s).overflowY)) s = s.parentElement;
      (s ?? document.scrollingElement).scrollTop = 0;
    });
    // The browser refuses the empty date: nothing is sent.
    await shownPage(page).getByRole("button", { name: "Save", exact: true }).click();
    await expect(date).toHaveAttribute("aria-invalid", "true");
    await expect(date).toBeFocused();
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    const at = await date.evaluate((el) => {
      const msg = document.getElementById(el.dataset.errorId) ?? el.closest(".hours-special").querySelector("[data-field-error]");
      const [d, m] = [el.getBoundingClientRect(), msg.getBoundingClientRect()];
      // The window less what stays over it: the phone's bar at the top, the form's bar at the bottom.
      const bar = document.querySelector(".mobilebar");
      const top = bar && getComputedStyle(bar).display !== "none" ? bar.getBoundingClientRect().bottom : 0;
      const foot = el.closest("form")?.querySelector(".save-bar");
      const end = foot && getComputedStyle(foot).position === "sticky" ? foot.getBoundingClientRect().top : innerHeight;
      return { left: Math.round(m.left - d.left), below: Math.round(m.top - d.bottom), top: Math.round(d.top - top), end: Math.round(end - m.bottom) };
    });
    expect(at.left, `${width} px: from the date's left edge`).toBe(0);
    expect(at.below, `${width} px: right under the date`).toBeGreaterThanOrEqual(0);
    expect(at.below, `${width} px: right under the date`).toBeLessThanOrEqual(8);
    expect(at.top, `${width} px: the date below the window's top`).toBeGreaterThanOrEqual(0);
    expect(at.end, `${width} px: its message above the window's foot`).toBeGreaterThanOrEqual(0);
  }
});

test("Operator hours on a wide screen: two columns that end close together, the two choices over them, the e-mail's words beside its fields", async ({ page }) => {
  await hoursWithSpecialDays(page);
  await page.setViewportSize({ width: 1920, height: 1100 });
  await signIn(page);
  await openPage(page, "hours");
  await expect(shownPage(page).locator(".hours-special")).toHaveCount(2);
  for (const width of [1920, 2576]) {
    await page.setViewportSize({ width, height: 1300 });
    const at = await shownPage(page).evaluate((p) => {
      const r = (sel) => p.querySelector(sel).getBoundingClientRect();
      const week = r('fieldset[name="hours.weekly"]');
      const special = r('fieldset[name="hours.exceptions"]');
      const outside = r(".hours-schedule > fieldset:not([name])");
      const zone = r(".hours-schedule > :first-child");
      const choices = [...p.querySelectorAll(".hours-mode label.choice")].map((c) => c.getBoundingClientRect());
      const mail = p.querySelector("#handoff-mail");
      return {
        widths: [Math.round(week.width), Math.round(special.width)],
        ends: [Math.round(week.bottom), Math.round(outside.bottom)],
        tops: [Math.round(zone.top), Math.round(special.top)],
        choicesOver: [Math.round(choices[0].left - week.left), Math.round(choices[1].right - special.right)],
        mailSide: Math.round(mail.querySelector("form").getBoundingClientRect().left - mail.querySelector("h2").getBoundingClientRect().left),
        mailTop: Math.round(mail.querySelector("form").getBoundingClientRect().top - mail.querySelector("h2").getBoundingClientRect().top),
      };
    });
    const size = `${width} px: ${JSON.stringify(at)}`;
    expect(Math.abs(at.widths[0] - at.widths[1]), size).toBeLessThanOrEqual(2);
    // The special days start level with the time zone, and neither column ends far below the other.
    expect(Math.abs(at.tops[0] - at.tops[1]), size).toBeLessThanOrEqual(24);
    expect(Math.abs(at.ends[0] - at.ends[1]), size).toBeLessThanOrEqual(220);
    expect(at.choicesOver.map((d) => Math.abs(d) <= 2), size).toEqual([true, true]);
    expect(at.mailSide, size).toBeGreaterThan(200);
    expect(Math.abs(at.mailTop), size).toBeLessThanOrEqual(12);
  }
  // Two columns from a 1600 px window, as on 1.0.55; one column below (a 1526 px window).
  const sideBySide = () => shownPage(page).evaluate((p) => p.querySelector('fieldset[name="hours.exceptions"]').getBoundingClientRect().top < p.querySelector('fieldset[name="hours.weekly"]').getBoundingClientRect().bottom);
  await page.setViewportSize({ width: 1600, height: 1100 });
  await expect.poll(sideBySide, "1600 px").toBe(true);
  await page.setViewportSize({ width: 1526, height: 1100 });
  await expect.poll(sideBySide, "1526 px").toBe(false);
});

test("A group's own hours, in Italian: one column in its dialog, each range on one line, every control inside its box, each time whole, phone to 2576 px", async ({ page, request }) => {
  expect((await request.put("/v1/admin/team-settings", { headers: auth(), data: { label: "groups" } })).ok()).toBe(true);
  await page.setViewportSize({ width: 1366, height: 900 });
  await signIn(page, { lang: "it" });
  await openPage(page, "teams");
  await shownPage(page).getByRole("button", { name: "Nuovo gruppo" }).click();
  const dlg = page.getByRole("dialog", { name: "Nuovo gruppo" });
  await dlg.getByRole("radio", { name: "Orari propri" }).check();
  const box = dlg.locator("fieldset.box", { has: page.getByRole("combobox", { name: "Fuso orario" }) });
  await expect(box.locator(".hours-range").first()).toBeVisible();
  const cdp = await page.context().newCDPSession(page);
  for (const [width, text] of [[390, 20], [768, 16], [1366, 16], [1920, 16], [2576, 16]]) {
    await cdp.send("Page.setFontSizes", { fontSizes: { standard: text, fixed: 16 } });
    await page.setViewportSize({ width, height: 900 });
    const size = `${width} px, text ${(text / 16) * 100} %`;
    await expect.poll(async () => (await scheduleFit(box)).outside, size).toEqual([]);
    expect(await scheduleFit(box), size).toMatchObject({ cut: [], spill: [] });
    const at = await box.evaluate((b) => {
      const s = b.querySelector(".hours-schedule");
      const week = s.querySelector('fieldset[name="hours.weekly"]');
      // Each range with its × on one line: the × level with the end time.
      const split = [...week.querySelectorAll(".hours-range")].filter((r) => {
        const [from] = r.querySelectorAll("select");
        const x = r.querySelector("button");
        return Math.abs(from.getBoundingClientRect().top - x.getBoundingClientRect().top) > from.getBoundingClientRect().height / 2;
      }).length;
      return { columns: getComputedStyle(s).gridTemplateColumns.split(" ").length, split, week: Math.round(week.getBoundingClientRect().width), room: Math.round(s.getBoundingClientRect().width), framed: getComputedStyle(week).borderTopWidth };
    });
    // The week alone: one column across the dialog's room, at every width, without a frame inside the group's.
    expect(at.columns, size).toBe(1);
    expect(at.week, size).toBe(at.room);
    expect(at.framed, size).toBe("0px");
    expect(at.split, size).toBe(0);
  }
});

test("Playbooks: «3 steps» and «1 step» on one line at 1366 and 1526 px; «disabled» a gap from the title", async ({ page, request }) => {
  const post = async (data) => (await request.post("/v1/admin/playbooks", { headers: auth(), data: { name: `righe_${stamp()}${Math.random().toString(36).slice(2, 6)}`, description: "When someone asks to change an appointment they booked on the website or by phone, and gives its number.", ...data } })).json();
  const made = [await post({ title: "Righe playbook with a longer title", instructions: "1. Ask for the number.\n2. Look it up.\n3. Offer the new times." }), await post({ title: "Righe one step", instructions: "Ask for the number.", enabled: false })];
  try {
    await page.setViewportSize({ width: 1526, height: 900 });
    await signIn(page);
    await openPage(page, "playbooks");
    const lines = (cell) =>
      cell.evaluate((td) => {
        const r = document.createRange();
        r.selectNodeContents(td);
        return new Set([...r.getClientRects()].filter((x) => x.width > 1).map((x) => Math.round(x.top))).size;
      });
    for (const width of [1526, 1366]) {
      await page.setViewportSize({ width, height: 900 });
      for (const [title, steps] of [["Righe playbook", "3 steps"], ["Righe one step", "1 step"]]) {
        const cell = shownPage(page).locator("tr", { hasText: title }).locator('td[data-label="Steps"]');
        await expect(cell).toHaveText(steps);
        expect(await lines(cell), `${width} px, ${steps}`).toBe(1);
      }
    }
    const name = shownPage(page).locator("tr", { hasText: "Righe one step" }).locator("td").first();
    const gap = await name.evaluate((td) => td.querySelector(".badge").getBoundingClientRect().left - td.querySelector("strong").getBoundingClientRect().right);
    expect(gap).toBeGreaterThanOrEqual(4);
    // Wrapped to a line of its own, «disabled» starts where the title does (the room is after the title, not before it).
    const flush = await name.evaluate((td) => {
      const strong = td.querySelector("strong");
      td.style.width = `${Math.ceil(strong.getBoundingClientRect().width) + 4}px`;
      const badge = td.querySelector(".badge").getBoundingClientRect();
      const title = strong.getBoundingClientRect();
      const out = { below: badge.top >= title.bottom - 1, from: Math.round(badge.left - title.left) };
      td.style.removeProperty("width");
      return out;
    });
    expect(flush).toEqual({ below: true, from: 0 });
    // On a phone «disabled» is said once, closed or open: in the row's head, not again under it.
    await page.setViewportSize({ width: 390, height: 844 });
    const row = shownPage(page).locator("tr", { hasText: "Righe one step" });
    const said = () => row.getByText("disabled", { exact: true }).filter({ visible: true }).count();
    await expect(row.locator(".row-head")).toBeVisible();
    expect(await said(), "closed").toBe(1);
    await openRow(row);
    expect(await said(), "open").toBe(1);
  } finally {
    for (const x of made) if (x?.id) await request.delete(`/v1/admin/playbooks/${x.id}`, { headers: auth() });
  }
});

test("On a phone «disabled» is said once beside a second chip, closed or open: an action that asks first, an MCP server for signed-in people", async ({ page, request }) => {
  const action = await (await request.post("/v1/admin/actions", { headers: auth(), data: { name: `righe_${stamp()}`, title: "Righe chips action", description: "Finds a request by its number.", url: "https://api.example.com/requests", enabled: false, confirm: true, requireUser: false } })).json();
  const server = await (await request.post("/v1/admin/mcp-servers", { headers: auth(), data: { name: `chips${stamp().slice(-6)}`, title: "Righe chips desk", url: "http://127.0.0.1:9/mcp" } })).json();
  try {
    await page.route("**/v1/admin/mcp-servers", async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const res = await route.fetch();
      await route.fulfill({ response: res, json: (await res.json()).map((x) => (x.id === server.id ? { ...x, enabled: false, requireUser: true } : x)) });
    });
    await page.setViewportSize({ width: 1366, height: 900 });
    await signIn(page);
    await page.setViewportSize({ width: 390, height: 844 });
    for (const [view, title] of [["actions", "Righe chips action"], ["mcp", "Righe chips desk"]]) {
      await page.evaluate((v) => (location.hash = `#/${v}`), view);
      await expect(page.locator("section.page:not(.pending)")).toHaveAttribute("data-route", new RegExp(`^#/${view}`));
      const row = shownPage(page).locator("tr", { hasText: title });
      const said = () => row.getByText("disabled", { exact: true }).filter({ visible: true }).count();
      await expect(row.locator(".row-head")).toBeVisible();
      expect(await said(), `${view}, closed`).toBe(1);
      await openRow(row);
      expect(await said(), `${view}, open`).toBe(1);
      // The second chip is still said, once.
      await expect(row.getByText(view === "actions" ? "asks first" : "signed-in only", { exact: true }).filter({ visible: true })).toHaveCount(1);
    }
  } finally {
    await request.delete(`/v1/admin/actions/${action.id}`, { headers: auth() });
    await request.delete(`/v1/admin/mcp-servers/${server.id}`, { headers: auth() });
  }
});

test("MCP servers: a connected server says «Connected» in its chip and its protocol on a grey line; its chips a gap apart", async ({ page, request }) => {
  const made = await (await request.post("/v1/admin/mcp-servers", { headers: auth(), data: { name: `chip${stamp().slice(-6)}`, title: "Chip desk", url: "http://127.0.0.1:9/mcp" } })).json();
  try {
    await page.route("**/v1/admin/mcp-servers", async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const res = await route.fetch();
      const list = (await res.json()).map((x) => (x.id === made.id ? { ...x, lastError: null, protocolVersion: "2025-11-25", enabled: false, requireUser: true } : x));
      await route.fulfill({ response: res, json: list });
    });
    await page.setViewportSize({ width: 1366, height: 900 });
    await signIn(page);
    await openPage(page, "mcp");
    const status = shownPage(page).locator("tr", { hasText: "Chip desk" }).locator('td[data-label="Status"]');
    await expect(status.locator(".badge.ok")).toHaveText("Connected");
    await expect(status.getByText("Protocol 2025-11-25")).toHaveClass(/muted/);
    const [off, signedIn] = [await status.getByText("disabled").boundingBox(), await status.getByText("signed-in only").boundingBox()];
    expect(signedIn.x - (off.x + off.width) >= 4 || signedIn.y >= off.y + off.height, JSON.stringify([off, signedIn])).toBe(true);
    // The version whole: a narrow column breaks the line before it, never inside the date.
    for (const width of [768, 1024]) {
      await page.setViewportSize({ width, height: 1024 });
      const version = status.locator("span", { hasText: "2025-11-25" });
      await expect(version).toBeVisible();
      expect(await version.evaluate((el) => new Set([...el.getClientRects()].map((r) => Math.round(r.top))).size), `${width} px`).toBe(1);
    }
  } finally {
    await request.delete(`/v1/admin/mcp-servers/${made.id}`, { headers: auth() });
  }
});

test("Insights on a phone: a long question whole, not cut after three lines", async ({ page }) => {
  const long = "When is the registry office open on Saturday mornings in December, and do I need to book an appointment first or can I just come with my identity card and the form already filled in at home?";
  await page.route("**/v1/admin/insights?*", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), topQuestions: [{ question: long, count: 3 }] } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await page.evaluate(() => (location.hash = "#/insights"));
  const row = await openRow(shownPage(page).locator("tr", { hasText: "registry office" }).first());
  const q = row.locator(".row-head-name");
  await expect(q).toBeVisible();
  expect(await q.evaluate((d) => d.scrollHeight - d.clientHeight)).toBeLessThanOrEqual(1);
  // More than three lines of it in view.
  expect(await q.evaluate((d) => d.getBoundingClientRect().height / (parseFloat(getComputedStyle(d).lineHeight) || parseFloat(getComputedStyle(d).fontSize) * 1.3))).toBeGreaterThan(3.2);
});

test("Channels: «Switch on» is quiet while fields are missing and the main action once they are typed; the missing line has no gap of its own", async ({ page, request }) => {
  const name = `Righe channel ${stamp()}`;
  const [assistant] = await (await request.get("/v1/admin/assistants", { headers: auth() })).json();
  const { widget } = await (await request.post("/v1/admin/widgets", { headers: auth(), data: { kind: "channel", name, assistantId: assistant.id, defaultLocale: "en" } })).json();
  try {
    expect((await request.put(`/v1/admin/widgets/${widget.id}/channel`, { headers: auth(), data: { provider: "telegram", settings: {} } })).status()).toBe(200);
    await page.setViewportSize({ width: 1600, height: 900 });
    await signIn(page);
    await openPage(page, "channels");
    const row = shownPage(page).locator("tr", { hasText: name });
    // In the list: the badge says what is missing; «Switch on» is a quiet button until it can work.
    await expect(row.getByText("Off: fields to fill in")).toBeVisible();
    await expect(row.getByRole("button", { name: "Switch on" })).not.toHaveClass(/primary/);
    // Find a person: its label says what it takes, no placeholder repeats it.
    const find = shownPage(page).getByRole("searchbox", { name: "Number or chat id" });
    if (await find.count()) expect(await find.getAttribute("placeholder")).toBeNull();
    await row.getByRole("button", { name: "Set up" }).click();
    const dlg = page.locator("dialog[open]");
    const on = dlg.getByRole("button", { name: "Switch on" });
    await expect(on).not.toHaveClass(/primary/);
    const missing = dlg.locator("p.bad", { hasText: "To fill in before switching on" });
    await expect(missing).toBeVisible();
    // The group's own gap to the next line: no margins of the line's own.
    const gap = await missing.evaluate((p) => p.nextElementSibling.getBoundingClientRect().top - p.getBoundingClientRect().bottom);
    expect(gap).toBeLessThanOrEqual(12);
    const token = dlg.locator('input[name="secrets.botToken"]');
    await token.fill("123456:righe-test-token");
    await expect(on).toHaveClass(/primary/);
    await token.fill("");
    await expect(on).not.toHaveClass(/primary/);
    // Quiet, it still answers from the keyboard: it saves, says what to fill in and takes the focus there, the reason
    // read with the field.
    await on.focus();
    await page.keyboard.press("Enter");
    await expect(token).toBeFocused();
    await expect(token).toHaveAccessibleDescription(/Required to switch the channel on\./);
    await expect(missing).toContainText("Bot token");
  } finally {
    await request.delete(`/v1/admin/widgets/${widget.id}`, { headers: auth() });
  }
});

/**
 * A channel of `provider` saved with `connection` (settings, secrets), off; removed by `done`, in a `finally` whose `try`
 * holds every check, the first too: a channel left over changes what other tests count (an assistant's texts).
 */
async function channelWith(request, provider, connection) {
  const name = `Righe channel ${stamp()}${Math.random().toString(36).slice(2, 6)}`;
  const [assistant] = await (await request.get("/v1/admin/assistants", { headers: auth() })).json();
  const { widget } = await (await request.post("/v1/admin/widgets", { headers: auth(), data: { kind: "channel", name, assistantId: assistant.id, defaultLocale: "en" } })).json();
  const saved = await request.put(`/v1/admin/widgets/${widget.id}/channel`, { headers: auth(), data: { provider, settings: {}, ...connection } });
  expect(saved.status()).toBe(200);
  return { name, widget, missing: (await saved.json()).missing, done: () => request.delete(`/v1/admin/widgets/${widget.id}`, { headers: auth() }) };
}

test("Channels: a row's «Switch on» with fields to fill in opens the window at the first of them, marked; nothing is saved or switched on", async ({ page, request }) => {
  const ch = await channelWith(request, "telegram", {});
  try {
    await page.setViewportSize({ width: 1600, height: 900 });
    await signIn(page);
    await openPage(page, "channels");
    const writes = [];
    page.on("request", (r) => r.method() !== "GET" && r.url().includes(ch.widget.id) && writes.push(`${r.method()} ${new URL(r.url()).pathname}`));
    await shownPage(page).locator("tr", { hasText: ch.name }).getByRole("button", { name: "Switch on" }).click();
    const dlg = page.locator("dialog[open]");
    const token = dlg.locator('input[name="secrets.botToken"]');
    await expect(token).toBeFocused();
    await expect(token).toHaveAccessibleDescription(/Required to switch the channel on\./);
    await expect(dlg.locator("p.bad", { hasText: "To fill in before switching on" })).toContainText("Bot token");
    // The field's name in words, never its code name, and no error's title.
    await expect(page.getByText("botToken")).toHaveCount(0);
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    expect(writes).toEqual([]);
    // Closed, the focus is back on the row's button that opened it.
    await page.keyboard.press("Escape");
    await expect(dlg).toHaveCount(0);
    await expect(shownPage(page).locator("tr", { hasText: ch.name }).getByRole("button", { name: "Switch on" })).toBeFocused();
  } finally {
    await ch.done();
  }
});

test("Channels: «Switch on» in the window follows the choice of how calls are checked: with the header check no app secret is needed", async ({ page, request }) => {
  const ch = await channelWith(request, "whatsapp", {});
  try {
    expect(ch.missing).toContain("appSecret");
    await page.setViewportSize({ width: 1600, height: 900 });
    await signIn(page);
    await openPage(page, "channels");
    await shownPage(page).locator("tr", { hasText: ch.name }).getByRole("button", { name: "Set up" }).click();
    const dlg = page.locator("dialog[open]");
    const on = dlg.getByRole("button", { name: "Switch on" });
    // The line above names what is missing now, as the button counts it.
    const line = dlg.locator("p.bad", { hasText: "To fill in before switching on" });
    await expect(line).toContainText("Phone number ID");
    await dlg.locator('input[name="settings.phoneNumberId"]').fill("1234567890");
    await dlg.locator('input[name="secrets.accessToken"]').fill("righe-test-token");
    // With Meta's signature the app secret is still to fill in, and only it.
    await expect(on).not.toHaveClass(/primary/);
    await expect(line).toHaveText("To fill in before switching on: App secret");
    const how = dlg.locator('select[name="settings.verification"]');
    await how.evaluate((s) => (s.closest("details").open = true));
    await how.selectOption("header");
    await expect(on).toHaveClass(/primary/);
    await expect(line).toBeHidden();
    await how.selectOption("signature");
    await expect(on).not.toHaveClass(/primary/);
    await expect(line).toHaveText("To fill in before switching on: App secret");
  } finally {
    await ch.done();
  }
});

test("Channels: «Switch on» in the window goes quiet when a required field saved before is emptied", async ({ page, request }) => {
  const ch = await channelWith(request, "whatsapp", { settings: { phoneNumberId: "1234567890", verification: "header" }, secrets: { accessToken: "righe-test-token" } });
  try {
    expect(ch.missing).toEqual([]);
    await page.setViewportSize({ width: 1600, height: 900 });
    await signIn(page);
    await openPage(page, "channels");
    await shownPage(page).locator("tr", { hasText: ch.name }).getByRole("button", { name: "Set up" }).click();
    const dlg = page.locator("dialog[open]");
    const on = dlg.getByRole("button", { name: "Switch on" });
    await expect(on).toHaveClass(/primary/);
    // A saved secret's empty box keeps it: still the main action.
    await dlg.locator('input[name="secrets.accessToken"]').fill("");
    await expect(on).toHaveClass(/primary/);
    const phone = dlg.locator('input[name="settings.phoneNumberId"]');
    await phone.fill("");
    await expect(on).not.toHaveClass(/primary/);
    await phone.fill("1234567890");
    await expect(on).toHaveClass(/primary/);
  } finally {
    await ch.done();
  }
});

test("Channels: the window's badge says what its line and «Switch on» say as it is typed, never announced; the list keeps the saved state", async ({ page, request }) => {
  const ch = await channelWith(request, "telegram", {});
  try {
    expect(ch.missing).toEqual(["botToken"]);
    await page.setViewportSize({ width: 1600, height: 900 });
    await signIn(page);
    await openPage(page, "channels");
    const row = shownPage(page).locator("tr", { hasText: ch.name });
    await row.getByRole("button", { name: "Set up" }).click();
    const dlg = page.locator("dialog[open]");
    const on = dlg.getByRole("button", { name: "Switch on" });
    // The badge beside the window's «Switch on» (a `has` locator is looked for inside the row, so from the page).
    const badge = dlg.locator("div.row").filter({ has: page.getByRole("button", { name: "Switch on" }) }).locator(".badge");
    const line = dlg.locator("p.bad", { hasText: "To fill in before switching on" });
    await expect(badge).toHaveText("Off: fields to fill in");
    const token = dlg.locator('input[name="secrets.botToken"]');
    await token.fill("123456:righe-test-token");
    // Nothing missing now: the line goes, «Switch on» is the main action, and the badge no longer says fields to fill in.
    await expect(on).toHaveClass(/primary/);
    await expect(line).toBeHidden();
    await expect(badge).toHaveText("Switched off");
    // The list behind the window: the state as saved.
    await expect(row.getByText("Off: fields to fill in")).toHaveCount(1);
    // Emptied again: the three say it again.
    await token.fill("");
    await expect(on).not.toHaveClass(/primary/);
    await expect(line).toBeVisible();
    await expect(badge).toHaveText("Off: fields to fill in");
    // Read with the window, not at each key: no live region around it.
    expect(await badge.evaluate((b) => !!b.closest("[aria-live], [role=status], [role=alert], output"))).toBe(false);
  } finally {
    await ch.done();
  }
});

test("Channels: what a setting requires is counted as the window is typed: the signature's app secret, a template's language, the header's name", async ({ page, request }) => {
  // Saved complete with the header check: nothing missing.
  const ch = await channelWith(request, "whatsapp", { settings: { phoneNumberId: "1234567890", verification: "header" }, secrets: { accessToken: "righe-test-token" } });
  try {
    expect(ch.missing).toEqual([]);
    await page.setViewportSize({ width: 1600, height: 900 });
    await signIn(page);
    await openPage(page, "channels");
    await shownPage(page).locator("tr", { hasText: ch.name }).getByRole("button", { name: "Set up" }).click();
    const dlg = page.locator("dialog[open]");
    const on = dlg.getByRole("button", { name: "Switch on" });
    const line = dlg.locator("p.bad", { hasText: "To fill in before switching on" });
    await expect(on).toHaveClass(/primary/);
    // The line is what the button is described by, empty while nothing is missing.
    await expect(on).toHaveAttribute("aria-describedby", `missing-${ch.widget.id}`);
    await expect(dlg.locator(`#missing-${ch.widget.id}`)).toBeHidden();
    // Its label says whether the app secret is needed, as the line counts it.
    const appSecret = dlg.locator('input[name="secrets.appSecret"]');
    const named = () => appSecret.evaluate((el) => document.getElementById(el.getAttribute("aria-labelledby")).textContent);
    await expect.poll(named).toBe("App secret (optional)");
    await expect(appSecret).not.toHaveAttribute("aria-required");
    // Meta's signature chosen: the app secret is needed now.
    const how = dlg.locator('select[name="settings.verification"]');
    await how.evaluate((s) => (s.closest("details").open = true));
    await how.selectOption("signature");
    await expect(on).not.toHaveClass(/primary/);
    await expect(line).toHaveText("To fill in before switching on: App secret");
    await expect.poll(named).toBe("App secret");
    await expect(appSecret).toHaveAttribute("aria-required", "true");
    await how.selectOption("header");
    await expect(on).toHaveClass(/primary/);
    await expect(line).toBeHidden();
    await expect.poll(named).toBe("App secret (optional)");
    await expect(appSecret).not.toHaveAttribute("aria-required");
    // A template without its language: the language is needed; emptied, no more.
    const template = dlg.locator('input[name="settings.reopenTemplate"]');
    await template.fill("riapri_chat");
    await expect(on).not.toHaveClass(/primary/);
    await expect(line).toHaveText("To fill in before switching on: Template language");
    // Both missing, the header chosen: the language stays named.
    await how.selectOption("signature");
    await expect(line).toHaveText("To fill in before switching on: App secret, Template language");
    await how.selectOption("header");
    await expect(line).toHaveText("To fill in before switching on: Template language");
    await template.fill("");
    await expect(on).toHaveClass(/primary/);
    await expect(line).toBeHidden();
    // The header's name emptied: needed with the header check, as the server counts it.
    await dlg.locator('input[name="settings.verifyHeader"]').fill("");
    await expect(on).not.toHaveClass(/primary/);
    await expect(line).toHaveText("To fill in before switching on: Header with the verify token");
  } finally {
    await ch.done();
  }
});

test("Channels: opened by the row's «Switch on», a field marked as missing loses its mark once a setting no longer needs it", async ({ page, request }) => {
  const ch = await channelWith(request, "whatsapp", {});
  try {
    await page.setViewportSize({ width: 1600, height: 900 });
    await signIn(page);
    await openPage(page, "channels");
    await shownPage(page).locator("tr", { hasText: ch.name }).getByRole("button", { name: "Switch on" }).click();
    const dlg = page.locator("dialog[open]");
    const secret = dlg.locator('input[name="secrets.appSecret"]');
    await expect(secret).toHaveAttribute("aria-invalid", "true");
    await dlg.locator('input[name="settings.phoneNumberId"]').fill("1234567890");
    await dlg.locator('input[name="secrets.accessToken"]').fill("righe-test-token");
    const how = dlg.locator('select[name="settings.verification"]');
    await how.evaluate((s) => (s.closest("details").open = true));
    await how.selectOption("header");
    await expect(dlg.getByRole("button", { name: "Switch on" })).toHaveClass(/primary/);
    await expect(secret).not.toHaveAttribute("aria-invalid");
    await expect(dlg.getByText("Required to switch the channel on.")).toHaveCount(0);
  } finally {
    await ch.done();
  }
});

test("Channels: secrets the server cannot read are to enter again; what it makes itself is not named", async ({ page, request }) => {
  const ch = await channelWith(request, "whatsapp", { settings: { phoneNumberId: "1234567890", verification: "header" }, secrets: { accessToken: "righe-test-token" } });
  try {
    // As the server answers when its key changed: every secret to enter again, the verify token too.
    await page.route(`**/v1/admin/widgets/${ch.widget.id}/channel`, async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const res = await route.fetch();
      const json = await res.json();
      await route.fulfill({ response: res, json: { ...json, secretsUnreadable: true, secrets: {}, missing: ["accessToken", "verifyToken"] } });
    });
    await page.setViewportSize({ width: 1600, height: 900 });
    await signIn(page);
    await openPage(page, "channels");
    await shownPage(page).locator("tr", { hasText: ch.name }).getByRole("button", { name: "Set up" }).click();
    const dlg = page.locator("dialog[open]");
    const on = dlg.getByRole("button", { name: "Switch on" });
    const line = dlg.locator("p.bad", { hasText: "To fill in before switching on" });
    await expect(line).toHaveText("To fill in before switching on: Access token");
    await expect(on).not.toHaveClass(/primary/);
    await dlg.locator('input[name="secrets.accessToken"]').fill("righe-test-token");
    await expect(on).toHaveClass(/primary/);
    await expect(line).toBeHidden();
  } finally {
    await ch.done();
  }
});

test("Channels: a moved provider address names the saved secrets it clears, judged against the address last saved, both ways", async ({ page, request }) => {
  // Instagram's two hosts, both allowed in production: another origin. Saved with its token and without its app secret,
  // «Switch on» saves, then stops at the app secret with the window open.
  const ch = await channelWith(request, "instagram", { settings: { accountId: "17841400000000000" }, secrets: { accessToken: "righe-test-token" } });
  try {
    expect(ch.missing).toEqual(["appSecret"]);
    await page.setViewportSize({ width: 1600, height: 900 });
    await signIn(page);
    await openPage(page, "channels");
    await shownPage(page).locator("tr", { hasText: ch.name }).getByRole("button", { name: "Set up" }).click();
    const dlg = page.locator("dialog[open]");
    const on = dlg.getByRole("button", { name: "Switch on" });
    const line = dlg.locator(`#missing-${ch.widget.id}`);
    const address = dlg.locator('input[name="settings.apiBaseUrl"]');
    await address.evaluate((el) => (el.closest("details").open = true));
    const warn = dlg.locator("p.warn", { hasText: "With this address" });
    await expect(line).toHaveText("To fill in before switching on: App secret");
    // Before a save: another origin clears the saved token, so it is to enter again; back to the default, kept.
    await address.fill("https://graph.facebook.com");
    await expect(warn).toBeVisible();
    await expect(warn).toContainText("Access token");
    await expect(line).toHaveText("To fill in before switching on: Access token, App secret");
    // (An emptied box would be the address to fill in: required.)
    await address.fill("https://graph.instagram.com");
    await expect(warn).toBeHidden();
    await expect(line).toHaveText("To fill in before switching on: App secret");
    // Saved with the moved address and its token typed again: that address is the saved one now, and the token kept.
    await address.fill("https://graph.facebook.com");
    await dlg.locator('input[name="secrets.accessToken"]').fill("righe-test-token-2");
    await on.click();
    await expect(dlg.locator('input[name="secrets.appSecret"]')).toHaveAttribute("aria-invalid", "true");
    await expect(warn).toBeHidden();
    await expect(line).toHaveText("To fill in before switching on: App secret");
    await address.fill("https://graph.facebook.com/");
    await expect(warn).toBeHidden();
    // The old address typed back moves it again: the server would clear the token just saved, so it says so.
    await address.fill("https://graph.instagram.com");
    await expect(warn).toBeVisible();
    await expect(warn).toContainText("Access token");
    await expect(line).toHaveText("To fill in before switching on: Access token, App secret");
    await address.fill("https://graph.instagram.com/");
    await expect(warn).toBeVisible();
  } finally {
    await ch.done();
  }
});

test("Channels: a provider address saved empty is asked for, and its default typed in moves nothing: no warning, the token kept", async ({ page, request }) => {
  // Required, so saved empty it is missing; for what saving clears the server reads it as its default.
  const ch = await channelWith(request, "whatsapp", { settings: { phoneNumberId: "1234567890", verification: "header", apiBaseUrl: null }, secrets: { accessToken: "righe-test-token" } });
  try {
    expect(ch.missing).toEqual(["apiBaseUrl"]);
    await page.setViewportSize({ width: 1600, height: 900 });
    await signIn(page);
    await openPage(page, "channels");
    await shownPage(page).locator("tr", { hasText: ch.name }).getByRole("button", { name: "Set up" }).click();
    const dlg = page.locator("dialog[open]");
    const on = dlg.getByRole("button", { name: "Switch on" });
    const line = dlg.locator(`#missing-${ch.widget.id}`);
    const address = dlg.locator('input[name="settings.apiBaseUrl"]');
    await address.evaluate((el) => (el.closest("details").open = true));
    await expect(address).toHaveValue("");
    await expect(on).not.toHaveClass(/primary/);
    await expect(line).toHaveText("To fill in before switching on: Provider address");
    await address.fill("https://graph.facebook.com");
    await expect(dlg.locator("p.warn", { hasText: "With this address" })).toBeHidden();
    await expect(line).toBeHidden();
    await expect(on).toHaveClass(/primary/);
  } finally {
    await ch.done();
  }
});

test("Channels: a simulator whose only unreadable secret is the one the server makes: «Switch on» the main action, nothing named or marked", async ({ page, request }) => {
  const ch = await channelWith(request, "simulator", {});
  try {
    await page.route(`**/v1/admin/widgets/${ch.widget.id}/channel`, async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const res = await route.fetch();
      const json = await res.json();
      await route.fulfill({ response: res, json: { ...json, secretsUnreadable: true, secrets: {}, missing: ["secret"] } });
    });
    await page.setViewportSize({ width: 1600, height: 900 });
    await signIn(page);
    await openPage(page, "channels");
    await shownPage(page).locator("tr", { hasText: ch.name }).getByRole("button", { name: "Set up" }).click();
    const dlg = page.locator("dialog[open]");
    await expect(dlg.getByRole("button", { name: "Switch on" })).toHaveClass(/primary/);
    await expect(dlg.locator(`#missing-${ch.widget.id}`)).toBeHidden();
    await expect(dlg.locator("[aria-invalid]")).toHaveCount(0);
  } finally {
    await ch.done();
  }
});

test("Playbooks: who may only read sees a playbook's fields without typing in them, and leaves without a question", async ({ page, request }) => {
  const made = await (await request.post("/v1/admin/playbooks", { headers: auth(), data: { name: `righe_${stamp()}`, title: "Righe read-only playbook", description: "When someone asks to change an appointment.", instructions: "Ask for the number." } })).json();
  try {
    await page.setViewportSize({ width: 1366, height: 768 });
    await signInAs(page, "viewer");
    await openPage(page, "playbooks");
    await shownPage(page).locator("tr", { hasText: "Righe read-only playbook" }).getByRole("button", { name: /^View/ }).click();
    const dlg = page.locator("dialog[open]");
    for (const label of ["Title", "When to use", "Steps"]) await expect(dlg.getByLabel(label, { exact: true })).not.toBeEditable();
    await expect(dlg.getByLabel("Playbook enabled")).toBeDisabled();
    // Typed into: nothing changes, so leaving asks nothing.
    await dlg.getByLabel("Title", { exact: true }).press("x");
    await dlg.getByLabel("Steps", { exact: true }).press("Enter");
    await expect(dlg.getByLabel("Title", { exact: true })).toHaveValue("Righe read-only playbook");
    await page.keyboard.press("Escape");
    await expect(page.getByText("Leave without saving your changes?")).toHaveCount(0);
    await expect(dlg).toHaveCount(0);
  } finally {
    await request.delete(`/v1/admin/playbooks/${made.id}`, { headers: auth() });
  }
});

test("Quick setup: «Create» with no choice says so on a line above the cards; every card keeps its row and column, at 1366 and 390 px", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await signIn(page);
  await openPage(page, "assistants");
  const places = (dialog) =>
    dialog.locator(".choices").evaluate((grid) => {
      const cards = [...grid.children].filter((c) => !c.hasAttribute("data-field-error"));
      const boxes = cards.map((c) => c.getBoundingClientRect());
      const index = (values) => (v) => [...new Set(values.map(Math.round))].sort((a, b) => a - b).indexOf(Math.round(v));
      const [row, col] = [index(boxes.map((b) => b.top)), index(boxes.map((b) => b.left))];
      const error = grid.querySelector(":scope > [data-field-error]");
      return { cards: boxes.map((b) => `${row(b.top)},${col(b.left)}`), above: error ? error.getBoundingClientRect().bottom <= Math.min(...boxes.map((b) => b.top)) : null };
    });
  for (const width of [1366, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.getByRole("button", { name: "Quick setup" }).click();
    const dialog = page.getByRole("dialog", { name: "Quick setup" });
    const before = await places(dialog);
    expect(before.cards.length).toBeGreaterThan(1);
    await dialog.getByRole("button", { name: "Create" }).click();
    await expect(dialog.locator(".choices > [data-field-error]")).toBeVisible();
    const after = await places(dialog);
    expect(after, `${width} px`).toEqual({ cards: before.cards, above: true });
    await page.keyboard.press("Escape");
    const leave = page.locator("dialog[open]").getByRole("button", { name: "Leave without saving", exact: true });
    if (await leave.count()) await leave.click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
  }
});

test("Quick setup on a phone, text 125 %: Enter with no choice and the first card half under the head brings «Choose one of the options.» into view with the window's own room above it", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await signIn(page);
  await openPage(page, "assistants");
  // A phone hides the side menu: the page opened first.
  await page.setViewportSize({ width: 390, height: 844 });
  // Text 125 %: at 100 % the window holds every card without scrolling.
  const cdp = await page.context().newCDPSession(page);
  for (const text of [20]) {
    await cdp.send("Page.setFontSizes", { fontSizes: { standard: text, fixed: Math.round(text * 0.8) } });
    await page.getByRole("button", { name: "Quick setup" }).click();
    const dialog = page.getByRole("dialog", { name: "Quick setup" });
    // The first card reached with Tab and no choice made, then the window scrolled until its radio is half under the
    // head, and Enter: the radio keeps the focus without moving, and the message put above the cards comes into view
    // from above. (A click on «Create» focuses the radio again, which centres it and the message with it.)
    await dialog.locator(".dlg-body").evaluate((b) => {
      const radio = b.querySelector(".choices input[type=radio]");
      b.scrollTop += radio.getBoundingClientRect().top - b.getBoundingClientRect().top + radio.offsetHeight / 2;
      radio.focus({ preventScroll: true });
    });
    await page.keyboard.press("Enter");
    const message = dialog.locator(".choices > [data-field-error]");
    await expect(message).toHaveText("Choose one of the options.");
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    // Its distance from the top of the window's body, and the room the body leaves above its first thing (its padding).
    const at = await message.evaluate((m) => {
      const b = m.closest(".dlg-body");
      return { gap: Math.round(m.getBoundingClientRect().top - b.getBoundingClientRect().top), room: parseFloat(getComputedStyle(b).paddingTop), scrolled: Math.round(b.scrollTop) };
    });
    expect(at.room).toBeGreaterThan(8);
    expect(at.scrolled, `text ${text} px: the body was scrolled`).toBeGreaterThan(0);
    expect(at.gap, `text ${text} px: ${JSON.stringify(at)}`).toBeGreaterThanOrEqual(at.room - 1);
    await expect(message).toBeInViewport();
    await page.keyboard.press("Escape");
    const leave = page.locator("dialog[open]").getByRole("button", { name: "Leave without saving", exact: true });
    if (await leave.count()) await leave.click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
  }
});

test("A dialog saved with its first field empty and half out of sight: the field shows with its name, at 1526x790, text 100 and 125 %", async ({ page }) => {
  await page.setViewportSize({ width: 1526, height: 790 });
  await signIn(page);
  const cdp = await page.context().newCDPSession(page);
  for (const text of [16, 20]) {
    await cdp.send("Page.setFontSizes", { fontSizes: { standard: text, fixed: Math.round(text * 0.8) } });
    for (const [view, open] of [["playbooks", "New playbook"], ["mcp", "Connect MCP server"]]) {
      await openPage(page, view);
      await shownPage(page).getByRole("button", { name: open }).click();
      const dialog = page.locator("dialog[open]");
      const body = dialog.locator(".dlg-body");
      // Half of the first field under the dialog's head: focusing it scrolls it by the least (a field out of sight is
      // centred instead, and one in sight does not move).
      await body.evaluate((el) => {
        const first = el.querySelector("form :invalid");
        el.scrollTop += first.getBoundingClientRect().top - el.getBoundingClientRect().top + first.offsetHeight / 2;
      });
      await dialog.locator(".form-actions button[type=submit]").click();
      // The console focuses the first refused field once the browser has named them all, then fits it above the footer.
      await expect(dialog.locator(":is(input, textarea, select):focus")).toHaveCount(1);
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      const at = await dialog.evaluate((d) => {
        const el = document.activeElement;
        const field = el.closest(".fm-field") ?? el.labels?.[0] ?? null;
        const name = field?.querySelector(".fm-label") ?? field;
        const top = d.querySelector(".dlg-body").getBoundingClientRect().top;
        return { field: `${el.tagName} ${el.name || el.id || el.className}`, gap: name ? Math.round(name.getBoundingClientRect().top - top) : null };
      });
      expect(at.gap, `${view}, text ${text} px: ${at.field} is focused, with its name`).not.toBeNull();
      expect(at.gap, `${view}, text ${text} px: the name of ${at.field} under the dialog's head`).toBeGreaterThanOrEqual(0);
      await page.keyboard.press("Escape");
      const leave = page.locator("dialog[open]").getByRole("button", { name: "Leave without saving", exact: true });
      if (await leave.count()) await leave.click();
      await expect(page.locator("dialog[open]")).toHaveCount(0);
    }
  }
});

test("A dialog, text 125 %: a field reached with Tab while half under the dialog's head comes into view with its name", async ({ page }) => {
  await page.setViewportSize({ width: 1526, height: 790 });
  await signIn(page);
  await openPage(page, "playbooks");
  // At 100 % the window scrolls too little to put the field under its head.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
  await shownPage(page).getByRole("button", { name: "New playbook" }).click();
  const dialog = page.locator("dialog[open]");
  // A field with a name of its own after the first stop of Tab: half of it under the dialog's head, and what Tab leaves
  // before it focused without scrolling. The browser then scrolls only the field's caret into view.
  const before = await dialog.evaluate((d) => {
    const body = d.querySelector(".dlg-body");
    const stops = [...body.querySelectorAll("input, select, textarea, button, a[href], [tabindex]")].filter((x) => !x.disabled && x.tabIndex >= 0 && x.getClientRects().length);
    const i = stops.findIndex((x, k) => k > 0 && x.matches("input, textarea") && x.closest(".fm-field")?.querySelector(".fm-label"));
    const el = stops[i];
    el.dataset.tabProbe = "";
    body.scrollTop += el.getBoundingClientRect().top - body.getBoundingClientRect().top + el.offsetHeight / 2;
    stops[i - 1].focus({ preventScroll: true });
    return { field: `${el.tagName} ${el.name}`, top: Math.round(el.getBoundingClientRect().top - body.getBoundingClientRect().top) };
  });
  expect(before.top, `${before.field} under the head before Tab`).toBeLessThan(0);
  await page.keyboard.press("Tab");
  await expect(dialog.locator("[data-tab-probe]")).toBeFocused();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const at = await dialog.evaluate((d) => {
    const el = d.querySelector("[data-tab-probe]");
    const top = d.querySelector(".dlg-body").getBoundingClientRect().top;
    return { name: Math.round(el.closest(".fm-field").querySelector(".fm-label").getBoundingClientRect().top - top), field: Math.round(el.getBoundingClientRect().top - top) };
  });
  expect(at.name, `${before.field}: its name under the dialog's head`).toBeGreaterThanOrEqual(0);
  await page.keyboard.press("Escape");
  const leave = page.locator("dialog[open]").getByRole("button", { name: "Leave without saving", exact: true });
  if (await leave.count()) await leave.click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
});

test("A dialog in a short window: Tab into a text box taller than it, its name and top already in view, leaves the window where it is", async ({ page }) => {
  await page.setViewportSize({ width: 1093, height: 420 });
  await signIn(page);
  await openPage(page, "playbooks");
  await shownPage(page).getByRole("button", { name: "New playbook" }).click();
  const dialog = page.locator("dialog[open]");
  const look = () =>
    dialog.evaluate((d) => {
      const body = d.querySelector(".dlg-body");
      const el = d.querySelector("[data-tab-probe]");
      const view = body.getBoundingClientRect();
      const foot = d.querySelector(".form-actions").getBoundingClientRect();
      const label = (el.closest(".fm-field")?.querySelector(".fm-label") ?? el.labels[0]).getBoundingClientRect();
      const top = el.getBoundingClientRect().top;
      return { scroll: Math.round(body.scrollTop), name: Math.round(label.top - view.top), top: Math.round(foot.top - top), taller: el.offsetHeight > foot.top - view.top };
    });
  // The box and what Tab leaves before it, which is focused without scrolling; the box's name 60 px under the head.
  await dialog.evaluate((d) => {
    const body = d.querySelector(".dlg-body");
    const stops = [...body.querySelectorAll("input, select, textarea, button, a[href], [tabindex]")].filter((x) => !x.disabled && x.tabIndex >= 0 && x.getClientRects().length);
    const el = stops.filter((x) => x.matches("textarea")).sort((a, b) => b.offsetHeight - a.offsetHeight)[0];
    el.dataset.tabProbe = "";
    el.style.height = "600px";
    const label = el.closest(".fm-field")?.querySelector(".fm-label") ?? el.labels[0];
    body.scrollTop += label.getBoundingClientRect().top - body.getBoundingClientRect().top - 60;
    stops[stops.indexOf(el) - 1].focus({ preventScroll: true });
  });
  const before = await look();
  expect(before, JSON.stringify(before)).toMatchObject({ taller: true });
  expect(before.name, JSON.stringify(before)).toBeGreaterThan(0);
  expect(before.top, JSON.stringify(before)).toBeGreaterThan(20);
  await page.keyboard.press("Tab");
  await expect(dialog.locator("[data-tab-probe]")).toBeFocused();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  expect(await look()).toEqual(before);
});

test("A window with categories on a small screen: Tab into a text box taller than it, its name and top in view, leaves the window where it is", async ({ page }) => {
  await fromSources(page);
  await page.setViewportSize({ width: 740, height: 420 });
  await signIn(page);
  await page.evaluate(async () => {
    const { h, modal } = await import("/admin/lib/ui.js");
    const { field } = await import("/admin/lib/form.js");
    const { sections } = await import("/admin/lib/sections.js");
    const parts = sections({ items: [{ key: "a", label: "General", content: h("div", {}, field("Name", h("input", { name: "probe_name" })), field("Steps", h("textarea", { name: "probe_steps", style: "height:600px" }))) }] });
    modal("Edit", h("form", { class: "sf-form" }, parts.el, h("div", { class: "sf-foot" }, h("button", { class: "btn", type: "button", text: "Save" }))), { full: true });
  });
  const dialog = page.locator("dialog[open]");
  const look = () =>
    dialog.evaluate((d) => {
      const body = d.querySelector(".dlg-body");
      const box = body.querySelector("textarea");
      const view = body.getBoundingClientRect();
      const foot = body.querySelector(".sf-foot");
      const name = (box.closest(".fm-field")?.querySelector(".fm-label") ?? box.labels[0]).getBoundingClientRect();
      return { sticky: getComputedStyle(foot).position, scroll: Math.round(body.scrollTop), name: Math.round(name.top - view.top), over: Math.round(foot.getBoundingClientRect().top - box.getBoundingClientRect().top), taller: box.offsetHeight > view.height };
    });
  await dialog.evaluate((d) => {
    const body = d.querySelector(".dlg-body");
    body.scrollTop += body.querySelector("textarea").getBoundingClientRect().top - body.getBoundingClientRect().top - 120;
    body.querySelector("[name=probe_name]").focus({ preventScroll: true });
  });
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const before = await look();
  expect(before, JSON.stringify(before)).toMatchObject({ sticky: "sticky", taller: true });
  expect(before.name, JSON.stringify(before)).toBeGreaterThan(0);
  expect(before.over, JSON.stringify(before)).toBeGreaterThan(20);
  await page.keyboard.press("Tab");
  await expect(dialog.locator("textarea")).toBeFocused();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  expect(await look()).toEqual(before);
});

test("Knowledge on a wide screen: Test search beside the search glossary, the sources' list across both; Analytics' cards keep one gap", async ({ page, request }) => {
  const made = await (await request.post("/v1/admin/sources", { headers: auth(), data: { name: `Righe files ${stamp()}`, type: "manual" } })).json();
  try {
    await page.setViewportSize({ width: 1920, height: 1100 });
    await signIn(page);
    await openPage(page, "knowledge");
    const tester = shownPage(page).locator(".card", { has: page.getByRole("heading", { name: "Test search" }) });
    const glossary = shownPage(page).locator(".card", { has: page.getByRole("heading", { name: "Search glossary" }) });
    await expect(tester).toBeVisible();
    await expect(glossary).toBeVisible();
    for (const width of [1920, 2576]) {
      await page.setViewportSize({ width, height: 1100 });
      await expect.poll(async () => Math.round((await tester.boundingBox()).y - (await glossary.boundingBox()).y), `${width} px: side by side`).toBe(0);
      expect((await glossary.boundingBox()).x).toBeGreaterThan((await tester.boundingBox()).x + 200);
      const list = shownPage(page).locator(".card", { has: page.locator("table") }).first();
      expect((await list.boundingBox()).width, `${width} px: the sources across both`).toBeGreaterThan((await tester.boundingBox()).width * 1.8);
    }
    // Read and reached with Tab in the page's order: Test search, then the glossary.
    const order = await shownPage(page).evaluate((p) => [...p.querySelectorAll(".card h2")].map((h) => h.textContent).filter((t) => t === "Test search" || t === "Search glossary"));
    expect(order).toEqual(["Test search", "Search glossary"]);
    // Below 1600 px: one under the other, as before.
    await page.setViewportSize({ width: 1366, height: 900 });
    await expect.poll(async () => (await glossary.boundingBox()).y >= (await tester.boundingBox()).y + (await tester.boundingBox()).height).toBe(true);
  } finally {
    await request.delete(`/v1/admin/sources/${made.id}`, { headers: auth() });
  }
  // Analytics: every card of the page has the same gap under it, the topics' included.
  await openPage(page, "insights");
  const cards = shownPage(page).locator(".content > .card");
  await expect(cards.first()).toBeVisible();
  const gaps = await cards.evaluateAll((els) => [...new Set(els.map((c) => getComputedStyle(c).marginBottom))]);
  expect(gaps).toHaveLength(1);
});

/** A server the MCP page lists with `tools`, as once connected (nothing to reach at its address); returns its id. */
async function serverWith(page, request, title, tools, over = {}) {
  const made = await (await request.post("/v1/admin/mcp-servers", { headers: auth(), data: { name: `many${stamp().slice(-6)}`, title, url: "http://127.0.0.1:9/mcp" } })).json();
  await page.route("**/v1/admin/mcp-servers", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const res = await route.fetch();
    await route.fulfill({ response: res, json: (await res.json()).map((x) => (x.id === made.id ? { ...x, lastError: null, protocolVersion: "2025-06-18", allowedTools: null, tools, ...over } : x)) });
  });
  return made.id;
}

test("MCP servers: a row says how many tools are in use and names five, first those to approve, then those that run without asking; the others are in the Tools window its button opens", async ({ page, request }) => {
  const tools = Array.from({ length: 30 }, (_, i) => ({ name: `tool_${i}`, description: "", approval: "approved", confirm: true }));
  Object.assign(tools[29], { approval: "new", confirm: undefined });
  Object.assign(tools[20], { approval: "changed", confirm: undefined });
  Object.assign(tools[25], { confirm: false });
  // Hidden by Allowed tools: not to approve, and last.
  Object.assign(tools[0], { approval: "new", confirm: undefined });
  const id = await serverWith(page, request, "Many tools desk", tools, { allowedTools: tools.slice(1).map((t) => t.name), pendingTools: 2 });
  try {
    await page.setViewportSize({ width: 1366, height: 900 });
    await signIn(page);
    await openPage(page, "mcp");
    const row = shownPage(page).locator("tr", { hasText: "Many tools desk" });
    const cell = row.locator('td[data-label="Tools"]');
    await expect(cell.locator("code")).toHaveText(["tool_20", "tool_29", "tool_25", "tool_1", "tool_2"]);
    await expect(cell).toContainText("In use: 27 of 30");
    const more = cell.getByRole("button");
    await expect(more).toHaveText(/^25 more/);
    // The one that runs without asking is named: no count of them.
    await expect(cell.getByText(/tools? runs? without asking/)).toHaveCount(0);
    // A row stays a row, on a tablet too.
    for (const width of [768, 1024, 1366]) {
      await page.setViewportSize({ width, height: 1024 });
      expect(await row.evaluate((tr) => tr.getBoundingClientRect().height), `${width} px`).toBeLessThan(360);
      // As many heads as cells for a screen reader, also where the tools stand under the server.
      await expect(shownPage(page).locator("table.mcp-list").getByRole("columnheader"), `${width} px`).toHaveCount(4);
      await expect(row.getByRole("cell"), `${width} px`).toHaveCount(4);
    }
    const asked = page.waitForRequest(`**/v1/admin/mcp-servers/${id}/tools`);
    await more.click();
    await asked;
    const dialog = page.locator("dialog[open]");
    await expect(dialog.getByRole("heading", { name: "Tools of Many tools desk" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(more).toBeFocused();
    // On a phone the row opens on the same.
    await page.setViewportSize({ width: 390, height: 844 });
    await openRow(row);
    await expect(cell.locator("code").filter({ visible: true })).toHaveCount(5);
    await expect(more).toBeVisible();
  } finally {
    await request.delete(`/v1/admin/mcp-servers/${id}`, { headers: auth() });
  }
});

for (const [what, waiting, unasked, others, named] of [
  ["five to approve before them", 5, 3, 4, 0],
  ["more of them than are named", 0, 9, 0, 5],
])
  test(`MCP servers: tools that run without asking are among those not named (${what}): the row says how many there are`, async ({ page, request }) => {
    const tools = [
      ...Array.from({ length: others }, (_, i) => ({ name: `asks_${i}`, description: "", approval: "approved", confirm: true })),
      ...Array.from({ length: unasked }, (_, i) => ({ name: `reads_${i}`, description: "", approval: "approved", confirm: false })),
      ...Array.from({ length: waiting }, (_, i) => ({ name: `waits_${i}`, description: "", approval: "new" })),
    ];
    const id = await serverWith(page, request, "Unasked desk", tools, { pendingTools: waiting });
    try {
      await page.setViewportSize({ width: 1526, height: 790 });
      await signIn(page);
      await openPage(page, "mcp");
      const row = shownPage(page).locator("tr", { hasText: "Unasked desk" });
      const cell = row.locator('td[data-label="Tools"]');
      await expect(cell.locator("code")).toHaveCount(5);
      await expect(cell.getByText("runs without asking", { exact: true })).toHaveCount(named);
      const said = cell.locator(".badge.warn", { hasText: `${unasked} tools run without asking` });
      await expect(said).toBeVisible();
      await page.setViewportSize({ width: 390, height: 844 });
      await openRow(row);
      // Once, in sight: at the row's head when it is the row's first caution (lib/foldRows.js), else among its values.
      await expect(row.locator(".badge.warn", { hasText: `${unasked} tools run without asking` }).filter({ visible: true })).toHaveCount(1);
    } finally {
      await request.delete(`/v1/admin/mcp-servers/${id}`, { headers: auth() });
    }
  });

test("MCP servers: six tools are all named, with no button for one more; tool names of 64 characters stay in the card at 1366 px, and nothing scrolls sideways with the text at 200 %", async ({ page, request }) => {
  const long = "check_the_state_of_a_payment_for_waste_and_for_public_ground_use".padEnd(64, "x");
  const tools = [long, "asks_nothing", "tool_1", "tool_2", "tool_3", "tool_4"].map((name, i) => ({ name, description: "", approval: "approved", confirm: i !== 1 }));
  const id = await serverWith(page, request, "Long names desk of the whole town and of its districts", tools);
  try {
    expect(long).toHaveLength(64);
    await page.setViewportSize({ width: 1366, height: 900 });
    await signIn(page);
    const cdp = await page.context().newCDPSession(page);
    await openPage(page, "mcp");
    const row = shownPage(page).locator("tr", { hasText: "Long names desk" });
    await expect(row.locator('td[data-label="Tools"] code')).toHaveCount(6);
    await expect(row.locator('td[data-label="Tools"]').getByRole("button")).toHaveCount(0);
    for (const [width, height, text] of [[1366, 768, 16], [1366, 768, 32], [1024, 768, 32], [1526, 790, 32]]) {
      await page.setViewportSize({ width, height });
      await cdp.send("Page.setFontSizes", { fontSizes: { standard: text, fixed: 16 } });
      const at = await row.evaluate((tr) => {
        const card = tr.closest(".card");
        const code = tr.querySelector('td[data-label="Tools"] code');
        const pinned = tr.querySelector("td.row:last-child").getBoundingClientRect();
        // Beside the pinned buttons, or on a line under them.
        const under = [...tr.querySelectorAll("code, .badge")].filter((el) => [...el.getClientRects()].some((r) => r.right > pinned.left + 1 && r.top < pinned.bottom && r.bottom > pinned.top)).map((el) => el.textContent);
        // The server's name and address end before its state.
        const state = tr.querySelector('td[data-label="Status"]').getBoundingClientRect();
        const text = document.createRange();
        text.selectNodeContents(tr.cells[0]);
        const over = [...text.getClientRects()].filter((r) => r.right > state.left + 1 && r.top < state.bottom && r.bottom > state.top).length;
        return { sideways: card.scrollWidth - card.clientWidth, under, over, lines: new Set([...tr.querySelectorAll('td[data-label="Tools"] code')].flatMap((c) => (c === code ? [...c.getClientRects()].map((r) => Math.round(r.top)) : []))).size };
      });
      const where = `${width}x${height}, text ${text} px: ${JSON.stringify(at)}`;
      expect(at.sideways, where).toBeLessThanOrEqual(0);
      expect(at.under, where).toEqual([]);
      expect(at.over, where).toBe(0);
      expect(at.lines, where).toBeLessThanOrEqual(4);
    }
  } finally {
    await request.delete(`/v1/admin/mcp-servers/${id}`, { headers: auth() });
  }
});

test("MCP servers: «Remove» alone under «⋯», the row's actions on one line on a tablet and a laptop", async ({ page, request }) => {
  const made = await (await request.post("/v1/admin/mcp-servers", { headers: auth(), data: { name: `righe${stamp().slice(-6)}`, title: "Righe desk", url: "http://127.0.0.1:9/mcp" } })).json();
  try {
    await page.setViewportSize({ width: 1366, height: 900 });
    await signIn(page);
    await openPage(page, "mcp");
    const row = shownPage(page).locator("tr", { hasText: "Righe desk" });
    for (const width of [1024, 1366, 1526, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(row.getByRole("button", { name: "Remove" })).toHaveCount(0);
      const tops = await row.locator("td.row > *").evaluateAll((els) => [...new Set(els.filter((e) => e.getClientRects().length).map((e) => Math.round(e.getBoundingClientRect().top)))]);
      expect(tops, `${width} px: one line`).toHaveLength(1);
    }
    await row.getByRole("button", { name: /^More actions for / }).click();
    await expect(page.getByRole("menuitem")).toHaveText(["Remove"]);
    await page.keyboard.press("Escape");
  } finally {
    await request.delete(`/v1/admin/mcp-servers/${made.id}`, { headers: auth() });
  }
});

test("Channels: «Set up» has the sliders of Settings, not MCP servers' wrench; the State box's buttons stay inside it on a phone", async ({ page, request }) => {
  const name = `Righe state ${stamp()}`;
  const [assistant] = await (await request.get("/v1/admin/assistants", { headers: auth() })).json();
  const { widget } = await (await request.post("/v1/admin/widgets", { headers: auth(), data: { kind: "channel", name, assistantId: assistant.id, defaultLocale: "en" } })).json();
  try {
    expect((await request.put(`/v1/admin/widgets/${widget.id}/channel`, { headers: auth(), data: { provider: "telegram", settings: {} } })).status()).toBe(200);
    await page.setViewportSize({ width: 1366, height: 900 });
    await signIn(page);
    const icon = async (row, label) => row.getByRole("button", { name: label, exact: true }).locator("svg path").first().getAttribute("d");
    const settingsIcon = await page.locator('.nav [data-view="settings"] svg path').first().getAttribute("d");
    await openPage(page, "channels");
    const row = shownPage(page).locator("tr", { hasText: name });
    expect(await icon(row, "Set up")).toBe(settingsIcon);
    await row.getByRole("button", { name: "Set up" }).click();
    const dlg = page.locator("dialog[open]");
    const state = dlg.locator("fieldset.box", { has: page.getByRole("button", { name: "Send a test message" }) });
    await expect(state).toBeVisible();
    const cdp = await page.context().newCDPSession(page);
    for (const [width, text] of [[360, 16], [390, 20], [360, 20], [412, 24]]) {
      await cdp.send("Page.setFontSizes", { fontSizes: { standard: text, fixed: 16 } });
      await page.setViewportSize({ width, height: 844 });
      const past = await state.evaluate((box) => {
        const edge = box.getBoundingClientRect().right - parseFloat(getComputedStyle(box).paddingRight);
        return [...box.querySelectorAll("button")].filter((b) => b.getClientRects().length && b.getBoundingClientRect().right > edge + 0.5).map((b) => `${b.textContent.trim()} +${(b.getBoundingClientRect().right - edge).toFixed(1)}`);
      });
      expect(past, `${width} px, text ${(text / 16) * 100} %`).toEqual([]);
    }
  } finally {
    await request.delete(`/v1/admin/widgets/${widget.id}`, { headers: auth() });
  }
});

test("Operator hours: every choice's radio the same size and on one axis, phone to laptop, with larger text", async ({ page }) => {
  await hoursWithSpecialDays(page);
  await page.setViewportSize({ width: 1366, height: 900 });
  await signIn(page);
  await openPage(page, "hours");
  const card = shownPage(page).locator(".card", { has: page.getByRole("radio").first() }).first();
  await expect(card).toBeVisible();
  const cdp = await page.context().newCDPSession(page);
  for (const [width, text] of [[360, 16], [390, 20], [412, 24], [768, 16], [1366, 16]]) {
    await cdp.send("Page.setFontSizes", { fontSizes: { standard: text, fixed: 16 } });
    await page.setViewportSize({ width, height: 900 });
    const radios = await card.locator("label.choice > input").evaluateAll((els) =>
      els.map((r) => {
        const b = r.getBoundingClientRect();
        const label = r.closest("label").getBoundingClientRect();
        const words = r.nextElementSibling.getBoundingClientRect();
        return { w: Math.round(b.width * 10) / 10, h: Math.round(b.height * 10) / 10, x: Math.round((b.left - label.left) * 10) / 10, text: Math.round((words.left - label.left) * 10) / 10 };
      }),
    );
    const size = `${width} px, text ${(text / 16) * 100} %`;
    expect(radios.length, size).toBeGreaterThanOrEqual(4);
    // Each choice group's radios match: the hours' two and the outside hours' two.
    for (const key of ["w", "h", "x", "text"]) expect(new Set(radios.map((r) => r[key])).size, `${size}: ${key} ${JSON.stringify(radios)}`).toBe(1);
  }
});

test("Knowledge, Upload files: the files' results in the dialog's body under the field; its foot says how many were read", async ({ page, request }) => {
  const made = await (await request.post("/v1/admin/sources", { headers: auth(), data: { name: `Righe upload ${stamp()}`, type: "manual" } })).json();
  try {
    // Twelve files, one the server was too busy to read: its answer stubbed, nothing is stored.
    const results = Array.from({ length: 12 }, (_, i) => (i === 3 ? { name: `file-${i}.pdf`, code: "busy", error: "the server is busy reading other files" } : { name: `file-${i}.txt`, changed: true, title: `File ${i}` }));
    await page.route(`**/v1/admin/sources/${made.id}/files`, (route) => (route.request().method() === "POST" ? route.fulfill({ json: { results } }) : route.fallback()));
    await page.setViewportSize({ width: 1366, height: 768 });
    await signIn(page);
    await openPage(page, "knowledge");
    await shownPage(page).locator("tr", { hasText: made.name }).getByRole("button", { name: "Upload files", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.locator('input[type="file"]').setInputFiles(results.map((r) => ({ name: r.name, mimeType: "text/plain", buffer: Buffer.from("x") })));
    await dialog.getByRole("button", { name: "Upload", exact: true }).click();
    const foot = dialog.locator(".form-actions");
    await expect(foot.getByRole("alert")).toHaveText("11 of 12 files read: the list above says why the other one was not.");
    await expect(foot.locator("table")).toHaveCount(0);
    await expect(dialog.locator(".dlg-body table tbody tr")).toHaveCount(12);
    await expect(dialog.locator(".dlg-body table tbody .bad")).toHaveText("The server is busy. Try again in a moment.");
    // Under the field, above the foot.
    const [field, table, footTop] = await dialog.evaluate((d) => [
      d.querySelector('input[type="file"]').getBoundingClientRect().bottom,
      d.querySelector(".dlg-body table").getBoundingClientRect().top,
      d.querySelector(".form-actions").getBoundingClientRect().top,
    ]);
    expect(table).toBeGreaterThan(field);
    expect(table).toBeLessThan(footTop);
  } finally {
    await request.delete(`/v1/admin/sources/${made.id}`, { headers: auth() });
  }
});

test("Knowledge: the search glossary saves with the save bar of every page form", async ({ page, request }) => {
  const read = async () => (await request.get("/v1/admin/search-glossary", { headers: auth() })).json();
  const before = await read();
  try {
    await page.setViewportSize({ width: 1366, height: 900 });
    await signIn(page);
    await openPage(page, "knowledge");
    const card = shownPage(page).locator(".card", { has: page.getByRole("heading", { name: "Search glossary" }) });
    const bar = card.locator(".save-bar");
    await expect(bar).toHaveCount(1);
    await expect(bar.locator('button[type="submit"]')).toHaveText("No changes");
    await card.locator("textarea").last().fill(`righe ${stamp()}\nrighe two`);
    await expect(bar.locator(".save-status")).toHaveText("Unsaved changes");
    await bar.getByRole("button", { name: "Save" }).click();
    await expect(bar.locator(".save-status")).toHaveText(/^Saved at \d{1,2}[:.]\d{2}/);
    await expect(card.getByText("Saved. The next question uses it.")).toBeVisible();
    await expect(bar.locator('button[type="submit"]')).toHaveText("No changes");
  } finally {
    const now = await read();
    await request.put("/v1/admin/search-glossary", { headers: auth(), data: { groups: before.groups, revision: now.revision } });
  }
});

test("Knowledge, a source's answers: the two CSV buttons side by side, «Add an answer» by itself when the three do not fit", async ({ page, request }) => {
  const made = await (await request.post("/v1/admin/sources", { headers: auth(), data: { name: `Righe answers ${stamp()}`, type: "answers" } })).json();
  try {
    await page.setViewportSize({ width: 1366, height: 900 });
    await signIn(page);
    await openPage(page, "knowledge");
    await shownPage(page).locator("tr", { hasText: made.name }).getByRole("button", { name: "Answers", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: "Import CSV" })).toBeVisible();
    for (const [width, height] of [[1366, 900], [768, 1024], [390, 844], [360, 740]]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(150);
      const box = async (name) => dialog.getByRole("button", { name, exact: true }).evaluate((el) => { const r = el.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) }; });
      const [imp, exp, add] = [await box("Import CSV"), await box("Export CSV"), await box("Add an answer")];
      // Side by side, Import first.
      expect(Math.abs(imp.top - exp.top), `${width} px`).toBeLessThanOrEqual(1);
      expect(exp.left, `${width} px`).toBeGreaterThan(imp.right);
      // On their line, after them, or on a line of its own under them.
      if (Math.abs(add.top - exp.top) > 1) expect(add.top, `${width} px`).toBeGreaterThanOrEqual(exp.bottom);
      else expect(add.left, `${width} px`).toBeGreaterThan(exp.right);
      const body = await dialog.locator(".dlg-body").evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(body, `${width} px`).toBeLessThanOrEqual(0);
    }
  } finally {
    await request.delete(`/v1/admin/sources/${made.id}`, { headers: auth() });
  }
});

test("Channels at 360 px, in Italian, text 100 and 125 %, and at 320 px, text 200 %: no word of a hint takes a field of the channel's window past its box", async ({ page, request }) => {
  const [assistant] = await (await request.get("/v1/admin/assistants", { headers: auth() })).json();
  const made = [];
  try {
    for (const provider of ["telegram", "whatsapp"]) {
      const { widget } = await (await request.post("/v1/admin/widgets", { headers: auth(), data: { kind: "channel", name: `Righe ${provider} ${stamp()}`, assistantId: assistant.id, defaultLocale: "en" } })).json();
      made.push(widget);
      expect((await request.put(`/v1/admin/widgets/${widget.id}/channel`, { headers: auth(), data: { provider, settings: {} } })).status()).toBe(200);
    }
    await page.setViewportSize({ width: 1366, height: 900 });
    await signIn(page, { lang: "it" });
    await openPage(page, "channels");
    const cdp = await page.context().newCDPSession(page);
    for (const [widget, width, text] of made.flatMap((w) => [[w, 360, 16], [w, 360, 20], [w, 320, 32]])) {
      await page.setViewportSize({ width, height: 740 });
      await cdp.send("Page.setFontSizes", { fontSizes: { standard: text, fixed: Math.round(text * 0.8) } });
      // A phone's row shows its head only: opened, for its actions.
      const row = await openRow(shownPage(page).locator("tr", { hasText: widget.name }));
      await row.getByRole("button", { name: "Configura" }).click();
      const body = page.locator("dialog[open] .dlg-body");
      await expect(body).toBeVisible();
      // The advanced settings too.
      await body.evaluate((el) => el.querySelectorAll("details").forEach((d) => (d.open = true)));
      // Each control, hint and name inside the inner edge of its own box (the box's padding and border are not room).
      const past = await body.evaluate((el) => {
        const inner = (box) => {
          const r = box.getBoundingClientRect();
          const st = getComputedStyle(box);
          return r.right - parseFloat(st.borderRightWidth) - parseFloat(st.paddingRight) + 1;
        };
        return [...el.querySelectorAll("input:not([type=hidden]), select, textarea, .hint, label")]
          .filter((x) => x.getClientRects().length)
          .map((x) => [x, inner(x.parentElement.closest("fieldset") ?? el)])
          .filter(([x, edge]) => x.getBoundingClientRect().right > edge)
          .map(([x, edge]) => `${x.tagName.toLowerCase()}${x.name ? `[${x.name}]` : ""}: ${Math.round(x.getBoundingClientRect().right - edge)} px «${(x.textContent || "").trim().slice(0, 30)}»`);
      });
      expect(past, `${widget.name}, ${width} px, text ${text} px`).toEqual([]);
      await page.keyboard.press("Escape");
      await expect(page.locator("dialog[open]")).toHaveCount(0);
    }
  } finally {
    for (const w of made) await request.delete(`/v1/admin/widgets/${w.id}`, { headers: auth() });
  }
});

test("Times: every list holds its longest time at 390 and 360 px, text 100 and 125 %: Operator hours, a group's dialog, Settings' nightly update", async ({ page, request }) => {
  test.setTimeout(180_000);
  expect((await request.put("/v1/admin/team-settings", { headers: auth(), data: { label: "groups" } })).ok()).toBe(true);
  // Ranges in the week (answered here, as the other hours tests), and the nightly update's card: nothing on the server changes.
  await hoursWithSpecialDays(page);
  await page.route("**/v1/admin/settings/updates", (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ json: { version: "1.0.56", checking: false, night: { enabled: true, allowed: true, editable: true, from: "00:00", to: "04:00", timeZone: "Europe/Rome" } } })
      : route.fallback(),
  );
  await page.setViewportSize({ width: 1366, height: 900 });
  await signIn(page);
  const cdp = await page.context().newCDPSession(page);
  const measure = (root) =>
    root.evaluate((r) => {
      const needs = (sel) => {
        const probe = sel.cloneNode(false);
        for (const a of ["id", "name", "aria-label", "required"]) probe.removeAttribute(a);
        for (const o of sel.options) if (/^\d{2}:\d{2}$/.test(o.textContent)) probe.append(new Option(o.textContent));
        // Its own width whatever its container does (a grid or a column stretches a child to the line).
        Object.assign(probe.style, { width: "max-content", minWidth: "0", maxWidth: "none", flex: "none", justifySelf: "start", alignSelf: "start" });
        sel.after(probe);
        const w = probe.getBoundingClientRect().width;
        probe.remove();
        return w;
      };
      const lists = [...r.querySelectorAll("select.hours-time")].filter((el) => el.getClientRects().length);
      return { count: lists.length, cut: lists.filter((el) => el.getBoundingClientRect().width + 0.5 < needs(el)).map((el) => `${el.getAttribute("aria-label") ?? el.name}: ${Math.round(el.getBoundingClientRect().width)} < ${Math.round(needs(el))} px`) };
    });
  for (const [width, text] of [[390, 16], [390, 20], [360, 16], [360, 20]]) {
    await cdp.send("Page.setFontSizes", { fontSizes: { standard: text, fixed: 16 } });
    await page.setViewportSize({ width, height: 844 });
    const size = `${width} px, text ${(text / 16) * 100} %`;
    await page.evaluate(() => (location.hash = "#/hours"));
    await expect(shownPage(page)).toHaveAttribute("data-route", /^#\/hours/);
    await expect(page.locator("section.page[aria-busy]")).toHaveCount(0);
    let m = await measure(shownPage(page));
    expect(m.count, `hours, ${size}`).toBeGreaterThan(0);
    expect(m.cut, `hours, ${size}`).toEqual([]);
    // A range keeps its times whole (the measure above) and inside the card, its × beside the end time, never alone. At
    // 390 px start and end stand on one line; on a narrower phone with larger text the end may go under the start (hours.js).
    const ranges = await shownPage(page).locator(".hours-range").evaluateAll((rs) =>
      rs.filter((r) => r.getClientRects().length).map((r) => {
        const [from, to] = r.querySelectorAll("select");
        const x = r.querySelector("button");
        const box = r.closest(".card").getBoundingClientRect();
        const mid = (el) => el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2;
        return {
          times: Math.abs(from.getBoundingClientRect().top - to.getBoundingClientRect().top) < 2,
          beside: !x || Math.abs(mid(x) - mid(to)) < 4,
          inside: [from, to, x].filter(Boolean).every((el) => el.getBoundingClientRect().right <= box.right + 1),
        };
      }),
    );
    expect(ranges.length, `hours, ${size}`).toBeGreaterThan(0);
    expect(ranges.filter((r) => (width === 390 && !r.times) || !r.beside || !r.inside), `hours, ${size}`).toEqual([]);
    // A group's own hours, in its dialog.
    await page.evaluate(() => (location.hash = "#/teams"));
    await expect(shownPage(page)).toHaveAttribute("data-route", /^#\/teams/);
    await shownPage(page).getByRole("button", { name: "New group" }).click();
    const dlg = page.getByRole("dialog", { name: "New group" });
    await dlg.getByRole("radio", { name: "Its own hours" }).check();
    await expect(dlg.locator(".hours-range").first()).toBeVisible();
    m = await measure(dlg);
    expect(m.count, `group, ${size}`).toBeGreaterThan(0);
    expect(m.cut, `group, ${size}`).toEqual([]);
    await page.keyboard.press("Escape");
    const leave = page.locator("dialog[open]").getByRole("button", { name: "Leave without saving", exact: true });
    if (await leave.count()) await leave.click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    // Settings' nightly update: two lists, each on its own line.
    await page.evaluate(() => (location.hash = "#/settings"));
    await expect(shownPage(page)).toHaveAttribute("data-route", /^#\/settings/);
    await expect(page.locator("section.page[aria-busy]")).toHaveCount(0);
    await openCards(page);
    m = await measure(shownPage(page));
    expect(m.count, `settings, ${size}`).toBe(2);
    expect(m.cut, `settings, ${size}`).toEqual([]);
    // The measure tells: a list made too narrow on purpose is found.
    if (width === 390 && text === 16) {
      const night = shownPage(page).locator("select.hours-time").first();
      await night.evaluate((el) => (el.style.width = "60px"));
      expect((await measure(shownPage(page))).cut, "a list of 60 px").toHaveLength(1);
      await night.evaluate((el) => el.style.removeProperty("width"));
    }
  }
});

test("Actions on a phone: a name of 64 characters wraps inside its card", async ({ page, request }) => {
  const name = `righe_${stamp()}_`.padEnd(64, "abcdefghij");
  const made = await (await request.post("/v1/admin/actions", { headers: auth(), data: { name, title: "Look up a request", description: "Finds a request by its number.", url: "https://api.example.com/requests/{requestId}", method: "GET" } })).json();
  try {
    expect(made.name).toBe(name);
    await page.setViewportSize({ width: 1366, height: 900 });
    await signIn(page);
    await openPage(page, "actions");
    const cdp = await page.context().newCDPSession(page);
    for (const [width, text] of [[390, 20], [360, 20], [390, 16]]) {
      await cdp.send("Page.setFontSizes", { fontSizes: { standard: text, fixed: 16 } });
      await page.setViewportSize({ width, height: 844 });
      await openRow(shownPage(page).locator("tr", { hasText: name.slice(0, 20) }));
      const code = shownPage(page).locator("tr", { hasText: name.slice(0, 20) }).locator("code", { hasText: name.slice(0, 20) });
      await expect(code).toBeVisible();
      const past = await code.evaluate((el) => Math.round(el.getBoundingClientRect().right - el.closest(".card").getBoundingClientRect().right));
      expect(past, `${width} px, text ${(text / 16) * 100} %`).toBeLessThanOrEqual(0);
      expect(await shownPage(page).evaluate((p) => [...p.querySelectorAll(".card")].filter((c) => c.scrollWidth > c.clientWidth + 1).length), `${width} px`).toBe(0);
    }
  } finally {
    await request.delete(`/v1/admin/actions/${made.id}`, { headers: auth() });
  }
});

test("Actions: «Ask the visitor before each call» right under Method and URL, in sight where the method is chosen", async ({ page }) => {
  await page.setViewportSize({ width: 1526, height: 790 });
  await signIn(page);
  await openPage(page, "actions");
  await shownPage(page).getByRole("button", { name: "New action" }).click();
  const dialog = page.getByRole("dialog", { name: "New action" });
  const method = dialog.locator("select[name=method]");
  const asks = dialog.getByLabel("Ask the visitor before each call");
  const box = dialog.locator("label.fm-check-label", { hasText: "Ask the visitor before each call" });
  await expect(asks).toBeChecked();
  await dialog.locator(".dlg-body").evaluate((el) => el.scrollTo(0, 0));
  await method.selectOption("GET");
  await expect(asks).not.toBeChecked();
  // Seen without scrolling, above the dialog's foot, right after the URL's field.
  await expect(box).toBeInViewport({ ratio: 1 });
  const at = await asks.evaluate((input) => {
    const d = input.closest("dialog");
    const check = input.closest(".fm-check");
    const follows = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    return {
      aboveFoot: check.getBoundingClientRect().bottom <= d.querySelector(".form-actions").getBoundingClientRect().top,
      afterUrl: follows(d.querySelector('input[name="url"]'), check),
      beforeParameters: follows(check, d.querySelector('textarea[name="parameters"]')),
    };
  });
  expect(at).toEqual({ aboveFoot: true, afterUrl: true, beforeParameters: true });
});

test("Code names: whole in a table at 1366 and 1526 px (an MCP tool of 24 letters, an action's name), never under Actions' pinned buttons at 1024 px, inside the card at 390 px", async ({ page, request }) => {
  const tool = "cerca_pratica_anagrafica";
  const short = `righe_${stamp()}_polifunzionale`;
  const long = `righe_lungo_${stamp()}_`.padEnd(64, "polifunzionale");
  const server = await (await request.post("/v1/admin/mcp-servers", { headers: auth(), data: { name: `tools${stamp().slice(-6)}`, title: "Righe tools desk", url: "http://127.0.0.1:9/mcp" } })).json();
  const actions = [];
  for (const name of [short, long]) actions.push(await (await request.post("/v1/admin/actions", { headers: auth(), data: { name, title: `Righe ${name.length}`, description: "Finds a request by its number.", url: "https://api.example.com/requests/{requestId}", method: "GET" } })).json());
  try {
    await page.route("**/v1/admin/mcp-servers", async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const res = await route.fetch();
      const list = (await res.json()).map((x) => (x.id === server.id ? { ...x, allowedTools: null, tools: [{ name: tool, description: "Looks up a file." }, { name: "stato", description: "Says how a file stands." }] } : x));
      await route.fulfill({ response: res, json: list });
    });
    await page.setViewportSize({ width: 1366, height: 900 });
    await signIn(page);
    const lines = (code) => code.evaluate((el) => el.getClientRects().length);
    for (const width of [1366, 1526]) {
      await page.setViewportSize({ width, height: 900 });
      await openPage(page, "mcp");
      await expect.poll(() => lines(shownPage(page).locator("code", { hasText: tool })), `MCP tool, ${width} px`).toBe(1);
      await openPage(page, "actions");
      await expect.poll(() => lines(shownPage(page).locator("code", { hasText: short })), `action, ${width} px`).toBe(1);
    }
    // A narrow card: the long name wraps, and neither name passes under the row's pinned buttons.
    await page.setViewportSize({ width: 1024, height: 768 });
    for (const name of [short, long]) {
      const row = shownPage(page).locator("tr", { has: page.locator("code", { hasText: name }) });
      const under = await row.evaluate((tr, n) => {
        const code = [...tr.querySelectorAll("code")].find((c) => c.textContent === n);
        const pinned = tr.querySelector("td:last-child").getBoundingClientRect().left;
        return Math.round(Math.max(...[...code.getClientRects()].map((r) => r.right), tr.querySelector("strong").getBoundingClientRect().right) - pinned);
      }, name);
      expect(under, `${name.length} characters at 1024 px`).toBeLessThanOrEqual(0);
    }
    // A phone: inside the card, on both pages.
    await page.setViewportSize({ width: 390, height: 844 });
    for (const [view, name] of [["actions", long], ["mcp", tool]]) {
      // By its address: a phone hides the side menu.
      await page.evaluate((v) => (location.hash = `#/${v}`), view);
      await expect(shownPage(page)).toHaveAttribute("data-route", new RegExp(`^#/${view}`));
      await expect(page.locator("section.page[aria-busy]")).toHaveCount(0);
      await openRow(shownPage(page).locator("tr", { has: page.locator("code", { hasText: name }) }));
      const code = shownPage(page).locator("code", { hasText: name });
      await expect(code).toBeVisible();
      expect(await code.evaluate((el) => Math.round(Math.max(...[...el.getClientRects()].map((r) => r.right)) - el.closest(".card").getBoundingClientRect().right)), `${view} at 390 px`).toBeLessThanOrEqual(0);
    }
  } finally {
    await request.delete(`/v1/admin/mcp-servers/${server.id}`, { headers: auth() });
    for (const a of actions) await request.delete(`/v1/admin/actions/${a.id}`, { headers: auth() });
  }
});

test.describe("on a tablet, upright and sideways", () => {
  test.use({ viewport: { width: 768, height: 1024 }, hasTouch: true, isMobile: true });

  test("Knowledge: the main action, Edit and «⋯» with Upload and Sync, the last update under the status; no list scrolls sideways", async ({ page, request }) => {
    const made = [
      `/actions/${(await (await request.post("/v1/admin/actions", { headers: auth(), data: { name: `tablet_${stamp()}`, title: "Look up a request", description: "Finds a request by its number.", url: "https://api.example.com/requests" } })).json()).id}`,
      `/mcp-servers/${(await (await request.post("/v1/admin/mcp-servers", { headers: auth(), data: { name: `tab${stamp().slice(-6)}`, title: "Tablet desk", url: "http://127.0.0.1:9/mcp" } })).json()).id}`,
    ];
    try {
      await signIn(page);
      const go = async (view) => {
        await page.evaluate((v) => (location.hash = `#/${v}`), view);
        await expect(shownPage(page)).toHaveAttribute("data-route", new RegExp(`^#/${view}`));
        await expect(page.locator("section.page[aria-busy]")).toHaveCount(0);
      };
      for (const [width, height] of [[768, 1024], [1024, 768]]) {
        await page.setViewportSize({ width, height });
        await go("knowledge");
        const source = shownPage(page).locator("tbody tr").first();
        await expect(source).toBeVisible();
        const shown = await source.locator("td.row button:visible").evaluateAll((els) => els.map((b) => (b.matches(".row-more") ? "⋯" : b.querySelector(".row-act-name")?.textContent)));
        // At most the main action, Edit and «⋯»; Upload and Sync in the menu, with Delete last.
        expect(shown.length, `${width} px: ${shown}`).toBeLessThanOrEqual(3);
        expect(shown.at(-1), `${width} px`).toBe("⋯");
        expect(shown, `${width} px`).not.toContain("Upload files");
        expect(shown, `${width} px`).not.toContain("Sync");
        await source.getByRole("button", { name: /^More actions for / }).click();
        await expect(page.getByRole("menuitem").last()).toHaveText("Delete");
        await page.keyboard.press("Escape");
        // The last update under the status, not a column of its own; the date on one line.
        await expect(shownPage(page).locator("table.ks-list thead th").nth(4)).toBeHidden();
        const updated = shownPage(page).locator("tbody tr:has(.ks-when) td:nth-child(3) .ks-when").first();
        await expect(updated).toBeVisible();
        await expect(updated).toHaveText(/^Last update: /);
        expect(await updated.locator("span").evaluate((el) => el.getClientRects().length), `${width} px`).toBe(1);
        for (const view of ["knowledge", "actions", "channels", "mcp", "playbooks"]) {
          await go(view);
          const wide = await shownPage(page).evaluate((el) =>
            [...el.querySelectorAll(".card")].filter((c) => c.scrollWidth > c.clientWidth + 1).map((c) => `${c.querySelector("h2")?.textContent ?? "card"}: ${c.scrollWidth} in ${c.clientWidth}`),
          );
          expect(wide, `${view}, ${width} px`).toEqual([]);
          expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${view}, ${width} px`).toBeLessThanOrEqual(0);
        }
      }
    } finally {
      for (const path of made) await request.delete(`/v1/admin${path}`, { headers: auth() });
    }
  });
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true });
  test("MCP servers on a touch tablet: the list does not scroll sideways and no tool name passes under the row's pinned buttons or is cut inside a piece that fits, 1024x768 and 820x1180, text 100 and 125 %, and 1180x820, text 100 %", async ({ page, request }) => {
    const names = ["prenota_appuntamento_cie", "richiedi_certificato_di_residenza", "verifica_stato_pagamento_tassa_rifiuti_online"];
    const server = await (await request.post("/v1/admin/mcp-servers", { headers: auth(), data: { name: `touch${stamp().slice(-6)}`, title: "Righe touch desk", url: "http://127.0.0.1:9/mcp" } })).json();
    try {
      expect(names.map((n) => n.length)).toEqual([24, 33, 45]);
      // The server's tools as the list would show them once connected (nothing to reach at its address).
      await page.route("**/v1/admin/mcp-servers", async (route) => {
        if (route.request().method() !== "GET") return route.fallback();
        const res = await route.fetch();
        const tools = names.map((name) => ({ name, description: "", approval: "approved", confirm: true }));
        await route.fulfill({ response: res, json: (await res.json()).map((x) => (x.id === server.id ? { ...x, lastError: null, tools, allowedTools: null } : x)) });
      });
      await page.setViewportSize({ width: 1366, height: 900 });
      await signIn(page);
      const cdp = await page.context().newCDPSession(page);
      // By its address: an upright tablet hides the side menu.
      await page.evaluate(() => (location.hash = "#/mcp"));
      await expect(shownPage(page)).toHaveAttribute("data-route", /^#\/mcp/);
      await expect(page.locator("section.page[aria-busy]")).toHaveCount(0);
      const row = shownPage(page).locator("tr", { hasText: "Righe touch desk" });
      for (const [width, height, text] of [[1024, 768, 16], [1024, 768, 20], [820, 1180, 16], [820, 1180, 20], [1180, 820, 16]]) {
        await page.setViewportSize({ width, height });
        await cdp.send("Page.setFontSizes", { fontSizes: { standard: text, fixed: Math.round(text * 0.8) } });
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
        await expect(row).toBeVisible();
        const at = await row.evaluate((tr) => {
          const card = tr.closest(".card");
          // Only what stands beside the buttons: the tools are on a line of their own, under them.
          const pinned = tr.querySelector("td.row:last-child").getBoundingClientRect();
          const beside = [...tr.querySelectorAll("code")].flatMap((c) => [...c.getClientRects()]).filter((r) => r.top < pinned.bottom && r.bottom > pinned.top);
          // A name breaks after its «_»: a piece of it («appuntamento_») drawn on two lines though it fits its column is a cut.
          const cut = [...tr.querySelectorAll("td[data-label] code")].flatMap((c) => {
            const nodes = [];
            const walker = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
            while (walker.nextNode()) nodes.push(walker.currentNode);
            const at = (index) => {
              let left = index;
              for (const n of nodes) {
                if (left <= n.length) return [n, left];
                left -= n.length;
              }
            };
            const s = getComputedStyle(c.closest("td"));
            const room = c.closest("td").clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) - 10;
            return [...c.textContent.matchAll(/[^_]+_*/g)]
              .filter((m) => {
                const range = document.createRange();
                range.setStart(...at(m.index));
                range.setEnd(...at(m.index + m[0].length));
                const rects = [...range.getClientRects()].filter((r) => r.width > 0);
                return new Set(rects.map((r) => Math.round(r.top))).size > 1 && rects.reduce((sum, r) => sum + r.width, 0) <= room;
              })
              .map((m) => `${c.textContent}: ${m[0]}`);
          });
          return { coarse: matchMedia("(pointer: coarse)").matches, sideways: card.scrollWidth - card.clientWidth, under: Math.round(Math.max(0, ...beside.map((r) => r.right - pinned.left))), cut };
        });
        const where = `${width}x${height}, text ${text} px: ${JSON.stringify(at)}`;
        expect(at.coarse, where).toBe(true);
        expect(at.sideways, where).toBeLessThanOrEqual(0);
        expect(at.under, where).toBeLessThanOrEqual(0);
        expect(at.cut, where).toEqual([]);
      }
    } finally {
      await request.delete(`/v1/admin/mcp-servers/${server.id}`, { headers: auth() });
    }
  });
});
