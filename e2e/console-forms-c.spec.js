// The #257 review's fixes in Operator hours, Knowledge, Channels, Quick setup and Conversations (1.0.55): real labels
// instead of placeholders; times in the 24-hour clock whatever the browser's language, and the time zone picked from a
// list; how many pages or items and how often in the same place for every kind of source; options short enough not to
// be cut on a phone; one question per step; «(optional)» only in a label, on every field that may be left empty (the
// shared form audit, folded settings open); no native ▸ disclosure; a list row's main
// action and «⋯» on a narrower screen; a channel's name in two lines at most. Operator hours are answered here
// (page.route): nothing changes the server's schedule, which other specs use.
import { audit } from "./form-audit.js";
import { handoffWidget } from "./handoff-widget.js";
import { expect, openPage, seed, signIn, test } from "./helpers.js";

// Each test makes its data, reads a page or two and resizes: more than the default 30 s on a busy machine.
test.describe.configure({ timeout: 120_000 });

const auth = () => ({ authorization: `Bearer ${seed().adminKey}` });
const shownPage = (page) => page.locator("section.page:not(.pending)");

/** A source made through the API, deleted at the end (`made`). */
async function source(page, made, data) {
  const res = await page.request.post("/v1/admin/sources", { headers: auth(), data: { access: ["public"], maxPages: 1, url: null, ...data } });
  expect(res.ok(), await res.text()).toBe(true);
  const { id } = await res.json();
  made.push(id);
  return id;
}

/** Closes the dialog on screen, leaving what was typed. */
async function closeDialog(page) {
  await page.locator("dialog[open]").last().getByRole("button", { name: "Close" }).first().click();
  const leave = page.getByRole("button", { name: "Leave without saving" });
  if (await leave.isVisible().catch(() => false)) await leave.click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
}

/** Operator hours as the page reads them, answered here; `put` gets each body the page saves. */
async function stubHours(page, hours, put = () => {}) {
  await page.route("**/v1/admin/operator-hours", async (route) => {
    if (route.request().method() === "PUT") {
      const body = route.request().postDataJSON();
      put(body);
      return route.fulfill({ json: { hours: body.hours, status: null } });
    }
    return route.fulfill({ json: { hours, status: null } });
  });
}

const WEEK = { mon: [{ from: "08:50", to: "13:00" }, { from: "14:00", to: "24:00" }], tue: [{ from: "09:00", to: "17:00" }], wed: [], thu: [], fri: [], sat: [], sun: [] };

test("Operator hours: times in the 24-hour clock with midnight as 24:00, and the time zone from a list", async ({ page }) => {
  const saved = [];
  await stubHours(page, { timeZone: "Europe/Rome", weekly: WEEK, exceptions: [], outsideHours: "contact", message: null }, (b) => saved.push(b));
  await signIn(page);
  await openPage(page, "hours");
  const monday = shownPage(page).locator(".hours-day").first();
  // A list of times, not a time field that follows the browser's language (09:00 AM in an English one).
  const times = monday.getByRole("combobox");
  await expect(times).toHaveCount(4);
  const shown = await times.evaluateAll((els) => els.map((el) => el.selectedOptions[0]?.textContent));
  expect(shown).toEqual(["08:50", "13:00", "14:00", "24:00"]);
  // The times, then «Other time…» for one to the minute.
  const [other, ...options] = (await times.nth(1).locator("option").allTextContents()).reverse();
  options.reverse();
  expect(other).toBe("Other time…");
  for (const t of options) expect(t).toMatch(/^([01]\d|2[0-4]):[0-5]\d$/);
  expect(options.at(-1)).toBe("24:00");
  expect(options).toContain("17:45");
  // A saved time between quarters stays in the start's list at its place.
  const starts = await times.nth(0).locator("option").allTextContents();
  expect(starts.indexOf("08:50")).toBe(starts.indexOf("08:45") + 1);
  // The time zone: a list of the zones the browser knows, with their offset, the saved one chosen; its hint does not
  // repeat the name.
  const zone = shownPage(page).getByLabel("Time zone");
  await expect(zone).toHaveJSProperty("tagName", "SELECT");
  await expect(zone).toHaveValue("Europe/Rome");
  expect(await zone.locator("option").count()).toBeGreaterThan(300);
  await expect(zone.locator("option:checked")).toHaveText(/^Europe\/Rome \(UTC\+[12]\)$/);
  await expect(zone).not.toHaveAccessibleDescription(/Europe\/Rome/);
  await zone.selectOption("America/New_York");
  // Midnight goes back as the server's 24:00, the time between quarters as it was.
  await times.nth(2).selectOption("15:00");
  // The hours' own Save (the e-mail to the office has its own form below).
  await shownPage(page).locator("form").first().getByRole("button", { name: "Save" }).click();
  await expect.poll(() => saved.length).toBe(1);
  expect(saved[0].hours.timeZone).toBe("America/New_York");
  expect(saved[0].hours.weekly.mon).toEqual([{ from: "08:50", to: "13:00" }, { from: "15:00", to: "24:00" }]);
});

test("Operator hours: a new schedule starts at 09:00–17:00, a new range asks for its times", async ({ page }) => {
  await stubHours(page, null);
  await signIn(page);
  await openPage(page, "hours");
  await shownPage(page).getByRole("radio", { name: /On a weekly schedule/ }).check();
  const monday = shownPage(page).locator(".hours-day").first();
  await expect(monday.getByRole("combobox").nth(0).locator("option:checked")).toHaveText("09:00");
  await expect(monday.getByRole("combobox").nth(1).locator("option:checked")).toHaveText("17:00");
  // The message outside hours: optional in its label, its hint without «Optional».
  const message = shownPage(page).getByLabel("Message outside hours (optional)");
  await expect(message).toBeVisible();
  await expect(message).toHaveAccessibleDescription("Empty: a built-in text in the visitor's language.");
  await expect(shownPage(page)).toContainText("end the day at 24:00");
  // A special day's note may be left empty, and says so.
  await shownPage(page).getByRole("button", { name: "Add a special day" }).click();
  expect.soft(await audit(shownPage(page).locator("form").first(), { only: "fields" })).toEqual([]);
});

test("Operator hours: a time to the minute, the next range proposed, and a range to fix said under it", async ({ page }) => {
  const saved = [];
  // Saturday is taken from 00:00 to 24:00.
  const weekly = { ...WEEK, sat: [{ from: "00:00", to: "24:00" }] };
  await stubHours(page, { timeZone: "Europe/Rome", weekly, exceptions: [], outsideHours: "contact", message: null }, (b) => saved.push(b));
  await signIn(page);
  await openPage(page, "hours");
  // On a phone with larger text, where the times have the least room.
  await page.setViewportSize({ width: 390, height: 844 });
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
  const day = (i) => shownPage(page).locator(".hours-day").nth(i);
  const shown = (i) => day(i).getByRole("combobox").evaluateAll((els) => els.map((el) => el.selectedOptions[0]?.textContent));
  // «Add a range» proposes the next free hours, never an empty «--:--»: after 09:00–17:00 the two hours after it.
  await day(1).getByRole("button", { name: "Add a range to Tuesday" }).click();
  await day(1).getByRole("button", { name: "Add a range to Tuesday" }).click();
  expect(await shown(1)).toEqual(["09:00", "17:00", "17:00", "19:00", "19:00", "21:00"]);
  await expect(day(1).getByRole("combobox").nth(4)).toBeFocused();
  // A closed day gets the morning; a day that ends at 24:00 the free time before its first range; a day taken from
  // 00:00 to 24:00 has no room, and says so.
  await day(2).getByRole("button", { name: "Add a range to Wednesday" }).click();
  expect(await shown(2)).toEqual(["09:00", "13:00"]);
  await day(0).getByRole("button", { name: "Add a range to Monday" }).click();
  expect(await shown(0)).toEqual(["08:50", "13:00", "14:00", "24:00", "06:50", "08:50"]);
  await day(5).getByRole("button", { name: "Add a range to Saturday" }).click();
  await expect(day(5).getByRole("status")).toHaveText("No free time left on this day for another range.");
  await expect(day(5).getByRole("combobox")).toHaveCount(2);

  // A time to the minute: «Other time…» opens a field in the list's place; typed and Enter, it joins the list.
  const end = day(1).getByRole("combobox", { name: "Tuesday, range 2: to" });
  await end.selectOption("Other time…");
  const typed = day(1).getByRole("textbox", { name: "Tuesday, range 2: to" });
  await expect(typed).toBeFocused();
  await expect(typed).toHaveAttribute("placeholder", "e.g. 17:55");
  await typed.fill("18.55");
  await typed.press("Enter");
  await expect(typed).toHaveCount(0);
  await expect(end).toBeVisible();
  await expect(end).toBeFocused();
  await expect(end.locator("option:checked")).toHaveText("18:55");
  // Esc puts the list back as it was.
  const start = day(1).getByRole("combobox", { name: "Tuesday, range 3: from" });
  await start.selectOption("Other time…");
  await day(1).getByRole("textbox", { name: "Tuesday, range 3: from" }).fill("7");
  await day(1).getByRole("textbox", { name: "Tuesday, range 3: from" }).press("Escape");
  await expect(start.locator("option:checked")).toHaveText("19:00");
  // A time that is none: Save sends nothing and says what to type under its range, with the field focused.
  await start.selectOption("Other time…");
  const wrong = day(1).getByRole("textbox", { name: "Tuesday, range 3: from" });
  await wrong.fill("25:70");
  await shownPage(page).locator("form").first().getByRole("button", { name: "Save" }).click();
  const error = day(1).locator("[data-field-error]");
  await expect(error).toHaveText("Type a time from 00:00 to 23:59, for example 08:55.");
  await expect(wrong).toBeFocused();
  await expect(wrong).toHaveAccessibleDescription("Type a time from 00:00 to 23:59, for example 08:55.");
  expect(saved).toHaveLength(0);
  // The range and its error fit the phone's width.
  const over = await day(1).evaluate((el) => [...el.querySelectorAll(".hours-range, .hours-range *, [data-field-error]")].filter((x) => x.getBoundingClientRect().right > document.documentElement.clientWidth + 0.5).map((x) => x.outerHTML.slice(0, 60)));
  expect(over).toEqual([]);
  await wrong.fill("19:05");
  await wrong.press("Enter");
  await expect(error).toHaveCount(0);
  await shownPage(page).locator("form").first().getByRole("button", { name: "Save" }).click();
  await expect.poll(() => saved.length).toBe(1);
  expect(saved[0].hours.weekly.tue).toEqual([{ from: "09:00", to: "17:00" }, { from: "17:00", to: "18:55" }, { from: "19:05", to: "21:00" }]);
  expect(saved[0].hours.weekly.wed).toEqual([{ from: "09:00", to: "13:00" }]);
  expect(saved[0].hours.weekly.mon).toEqual([...WEEK.mon, { from: "06:50", to: "08:50" }]);
});

test("Operator hours: a schedule left half-done does not stop saving «At any time»", async ({ page }) => {
  const saved = [];
  await stubHours(page, { timeZone: "Europe/Rome", weekly: WEEK, exceptions: [], outsideHours: "contact", message: null }, (b) => saved.push(b));
  await signIn(page);
  await openPage(page, "hours");
  // A special day without its date, and a time typed wrong.
  await shownPage(page).getByRole("button", { name: "Add a special day" }).click();
  const start = shownPage(page).getByRole("combobox", { name: "Tuesday, range 1: from" });
  await start.selectOption("Other time…");
  await shownPage(page).getByRole("textbox", { name: "Tuesday, range 1: from" }).fill("25:70");
  await shownPage(page).getByRole("radio", { name: /At any time/ }).check();
  await shownPage(page).locator("form").first().getByRole("button", { name: "Save" }).click();
  await expect.poll(() => saved.length).toBe(1);
  expect(saved[0]).toEqual({ hours: null });
});

test("Knowledge: Test search has labels, and an optional field is said so in its label", async ({ page }) => {
  await signIn(page);
  await openPage(page, "knowledge");
  const card = shownPage(page).locator(".card", { has: page.getByRole("heading", { name: "Test search" }) });
  await expect(card.getByLabel("Assistant", { exact: true })).toBeVisible();
  await expect(card.getByLabel("Question", { exact: true })).toBeVisible();
  await expect(card.getByLabel("Access groups (optional)", { exact: true })).toBeVisible();
  // Every control named by a label on screen, not by a placeholder or an aria-label alone.
  const unlabelled = await card.locator("input, select").evaluateAll((els) =>
    els.filter((el) => !el.labels?.length && !(el.getAttribute("aria-labelledby") && document.getElementById(el.getAttribute("aria-labelledby").split(" ")[0])?.offsetParent)).map((el) => el.outerHTML.slice(0, 80)),
  );
  expect(unlabelled).toEqual([]);
  const optional = await card.locator("[placeholder]").evaluateAll((els) => els.map((el) => el.placeholder).filter((p) => /optional/i.test(p)));
  expect(optional).toEqual([]);
});

test("Knowledge: how many pages or items and how often are the first row of «Advanced settings» for every type", async ({ page }) => {
  const made = [];
  try {
    const api = await source(page, made, { name: `Forms-c API ${Date.now()}`, type: "api", url: "https://forms-c.invalid/news", syncIntervalHours: null, config: { itemsPath: "data.items", fields: { title: "title", body: "body" }, bodyFormat: "text", pagination: { type: "none" } } });
    const site = await source(page, made, { name: `Forms-c site ${Date.now()}`, type: "website", url: "https://forms-c.invalid/", syncIntervalHours: null });
    await signIn(page);
    await openPage(page, "knowledge");
    /** The form's own «Advanced settings» holds both, in its first row. */
    const firstRow = async (dialog, what) => {
      const fold = dialog.locator("form > details.fm-more");
      await expect(fold, what).toHaveCount(1);
      await expect(fold, what).toBeVisible();
      const first = fold.locator(".fm-more-body > :first-child");
      await expect(first.locator('[name="maxPages"]'), what).toHaveCount(1);
      await expect(first.locator('[name="syncIntervalHours"]'), what).toHaveCount(1);
      // Required, so never an empty box: a new source starts with the default, an edited one keeps its own.
      await expect(first.locator('[name="maxPages"]'), what).toHaveJSProperty("required", true);
      await expect(first.locator('[name="maxPages"]'), what).not.toHaveValue("");
    };
    await shownPage(page).getByRole("button", { name: "Add knowledge" }).click();
    const add = page.locator("dialog[open]");
    /** Every field that may be left empty says so, the folded ones too. */
    const fields = async (dialog, what) => {
      for (const fold of await dialog.locator("details.fm-more:visible:not([open]) > summary").all()) await fold.click();
      expect.soft(await audit(dialog, { only: "fields" }), what).toEqual([]);
    };
    for (const type of ["website", "sitemap", "url", "api", "suggestions"]) {
      await add.locator('select[name="type"]').selectOption(type);
      await firstRow(add, `Add knowledge, ${type}`);
      await fields(add, `Add knowledge, ${type}`);
    }
    await add.locator('select[name="type"]').selectOption("manual");
    await fields(add, "Add knowledge, files");
    // An API's test after all it reads, the folded fields included.
    await add.locator('select[name="type"]').selectOption("api");
    const order = await add.locator("form").evaluate((form) => {
      const kids = [...form.children].filter((el) => el.getClientRects().length);
      return { fold: kids.findIndex((el) => el.matches("details.fm-more")), test: kids.findIndex((el) => el.querySelector("button")?.textContent === "Test the API") };
    });
    expect(order.test).toBeGreaterThan(order.fold);
    await closeDialog(page);
    for (const [name, what] of [[site, "a site"], [api, "an API source"]]) {
      const label = (await (await page.request.get(`/v1/admin/sources/${name}`, { headers: auth() })).json()).name;
      await shownPage(page).locator("tr", { hasText: label }).getByRole("button", { name: "Edit", exact: true }).click();
      const dialog = page.locator("dialog[open]");
      await firstRow(dialog, `Edit ${what}`);
      await expect(dialog.locator('[name="maxPages"]'), `Edit ${what}`).toHaveValue("1");
      await fields(dialog, `Edit ${what}`);
      await closeDialog(page);
    }
  } finally {
    for (const id of made) await page.request.delete(`/v1/admin/sources/${id}`, { headers: auth() });
  }
});

test("Knowledge: a row keeps every action on one line on a narrower screen, as icons, and its error details use the console's disclosure", async ({ page }) => {
  const made = [];
  try {
    const name = `Forms-c files ${Date.now()}`;
    await source(page, made, { name, type: "manual" });
    // A site that cannot be read: its row shows «Technical details».
    const broken = `Forms-c broken ${Date.now()}`;
    const id = await source(page, made, { name: broken, type: "website", url: "https://forms-c-broken.invalid/", syncIntervalHours: null });
    await expect.poll(async () => (await (await page.request.get(`/v1/admin/sources/${id}`, { headers: auth() })).json()).status, { timeout: 30_000 }).toBe("failed");
    await signIn(page);
    // The page opened from the menu at the desktop's width (on a narrow screen the menu folds away), then made narrower.
    await openPage(page, "knowledge");
    for (const width of [1024, 768]) {
      await page.setViewportSize({ width, height: 1024 });
      const actions = shownPage(page).locator("tr", { hasText: name }).locator("td.row");
      // In a narrow card (a tablet): the main action and Edit as icons named by their word (lib/ui.js rowAction,
      // 1.0.56), «⋯» with Upload files and Delete.
      await expect(actions.locator(".btn:visible")).toHaveCount(3);
      for (const word of ["Documents", "Edit"]) await expect(actions.getByRole("button", { name: word, exact: true })).toBeVisible();
      await actions.getByRole("button", { name: /^More actions/ }).click();
      await expect(page.getByRole("menuitem")).toHaveText(["Upload files", "Delete"]);
      await page.keyboard.press("Escape");
      // One line.
      const tops = await actions.locator(".btn:visible").evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
      expect(Math.max(...tops) - Math.min(...tops), `${width} px`).toBeLessThanOrEqual(2);
    }
    // No native ▸ details: the chevron disclosure.
    const brokenRow = shownPage(page).locator("tr", { hasText: broken });
    await expect(brokenRow.locator("details")).toHaveCount(1);
    await expect(brokenRow.locator("details.fm-more")).toHaveCount(1);
    // On a large screen Upload files too is in the row, Delete behind «⋯».
    await page.setViewportSize({ width: 1920, height: 1080 });
    const files = shownPage(page).locator("tr", { hasText: name });
    await expect(files.locator("td.row .btn:visible:not(.row-more)")).toHaveText(["Upload files", "Documents", "Edit"]);
    // What only some rows have comes first, so the rest stands in one column down the list.
    await expect(brokenRow.locator("td.row .btn:visible:not(.row-more)")).toHaveText(["Sync", "Documents", "Edit"]);
    for (const word of ["Documents", "Edit"]) {
      const [a, b] = await Promise.all([files, brokenRow].map(async (row) => (await row.getByRole("button", { name: word, exact: true }).boundingBox()).x));
      expect(Math.abs(a - b), word).toBeLessThanOrEqual(1);
    }
  } finally {
    for (const id of made) await page.request.delete(`/v1/admin/sources/${id}`, { headers: auth() });
  }
});

test("Channels: short options with what they are in the hint, and the test message behind a button", async ({ page, request }) => {
  const name = `Forms-c channel ${Date.now()}`;
  const [assistant] = await (await request.get("/v1/admin/assistants", { headers: auth() })).json();
  const { widget } = await (await request.post("/v1/admin/widgets", { headers: auth(), data: { kind: "channel", name, assistantId: assistant.id, defaultLocale: "en" } })).json();
  try {
    expect((await request.put(`/v1/admin/widgets/${widget.id}/channel`, { headers: auth(), data: { provider: "whatsapp", settings: {} } })).status()).toBe(200);
    await signIn(page);
    await openPage(page, "channels");
    // On a phone with larger text, no option of the channel's own lists is wider than its box (the assistants' names
    // are the person's own).
    const phone = async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
    };
    const desk = async () => {
      await page.setViewportSize({ width: 1280, height: 720 });
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Page.setFontSizes", { fontSizes: { standard: 16, fixed: 13 } });
    };
    const cut = (root) =>
      root.locator('select[name="provider"], select[name^="settings."]').evaluateAll((els) =>
        els
          .filter((el) => el.getClientRects().length)
          .flatMap((el) => {
            const cs = getComputedStyle(el);
            const ctx = document.createElement("canvas").getContext("2d");
            ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
            // The room for the text: the box less its padding and the arrow.
            const room = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 20;
            return [...el.options].filter((o) => ctx.measureText(o.textContent).width > room).map((o) => `${el.name}: ${o.textContent}`);
          }),
      );
    await shownPage(page).getByRole("button", { name: "New channel" }).click();
    const create = page.locator("dialog[open]");
    await phone();
    expect(await cut(create)).toEqual([]);
    await create.locator('select[name="provider"]').selectOption("whatsapp");
    await expect(create.getByLabel("Channel")).toHaveAccessibleDescription(/Meta Cloud API/);
    await closeDialog(page);
    await desk();
    await page.locator("tr", { hasText: name }).getByRole("button", { name: "Set up" }).click();
    const form = page.locator("dialog[open]");
    await form.locator("details.fm-more > summary").first().click();
    await phone();
    expect(await cut(form)).toEqual([]);
    // No native ▸ disclosure; the test message's recipient shows when asked.
    await expect(form.locator("details:not(.fm-more)")).toHaveCount(0);
    const send = form.getByRole("button", { name: "Send a test message" });
    await expect(send).toHaveAttribute("aria-expanded", "false");
    await expect(form.locator('input[name="testTo"]')).toBeHidden();
    await send.click();
    await expect(send).toHaveAttribute("aria-expanded", "true");
    await expect(form.locator('input[name="testTo"]')).toBeFocused();
    // Required settings carry no «*»: only those that may be left empty say so («(optional)»), as in every form.
    expect((await form.locator(".fm-label").allTextContents()).filter((t) => /\*\s*$/.test(t.trim()))).toEqual([]);
    await expect(form.getByLabel("Access token", { exact: true })).toHaveAttribute("aria-required", "true");
    expect.soft(await audit(form, { only: "fields" })).toEqual([]);
    // Nothing saved yet: Save asks for each required setting on its field, with the focus there, and saves nothing.
    const phoneId = form.locator('input[name="settings.phoneNumberId"]');
    const token = form.locator('input[name="secrets.accessToken"]');
    await form.getByRole("button", { name: "Save", exact: true }).click();
    await expect(phoneId).toBeFocused();
    expect(await phoneId.evaluate((el) => el.validity.valueMissing && el.validationMessage.length > 0)).toBe(true);
    await phoneId.fill("123456789012345");
    await form.getByRole("button", { name: "Save", exact: true }).click();
    await expect(token).toBeFocused();
    expect(await token.evaluate((el) => el.validity.valueMissing)).toBe(true);
    // The browser stopped the form before it was sent: the dialog stays, as typed.
    await expect(page.locator("dialog[open]")).toHaveCount(1);
    await expect(phoneId).toHaveValue("123456789012345");
  } finally {
    await request.delete(`/v1/admin/widgets/${widget.id}`, { headers: auth() });
  }
});

test("Quick setup: each step asks its question once, the optional one in its label", async ({ page }) => {
  await signIn(page);
  await openPage(page, "assistants");
  await page.getByRole("button", { name: "Quick setup" }).click();
  const dialog = page.locator("dialog[open]");
  await expect(dialog.getByLabel("Address of your website (optional)", { exact: true })).toBeVisible();
  await expect(dialog.getByLabel("Name of the assistant", { exact: true })).toBeVisible();
  await expect(dialog.getByText("2. Address of your website (optional)")).toBeVisible();
  // No heading over a label that says the same thing again.
  const repeats = await dialog.locator("fieldset").evaluateAll((sets) =>
    sets.flatMap((set) => {
      const legend = (set.querySelector(":scope > legend")?.textContent ?? "").replace(/^\d+\.\s*/, "").trim().toLowerCase();
      return [...set.querySelectorAll("label .fm-label")].map((l) => l.textContent.trim().toLowerCase()).filter((t) => legend && t.includes(legend.split(" ").at(-1)));
    }),
  );
  expect(repeats).toEqual([]);
  const hints = await dialog.locator(".hint").allTextContents();
  expect(hints.filter((t) => /^optional/i.test(t.trim()))).toEqual([]);
  expect.soft(await audit(dialog, { only: "fields" })).toEqual([]);
});

test("Conversations: a person asked for before any message shows the request and the step to the Inbox", async ({ page, request, baseURL }) => {
  const w = await handoffWidget(request);
  try {
    // A visitor who asks for a person at once, without writing.
    const origin = new URL(baseURL).origin;
    const call = async (path, data, token) => {
      const res = await request.post(path, { data, headers: { origin, ...(token ? { authorization: `Bearer ${token}` } : {}) } });
      expect(res.ok(), `${path}: ${await res.text()}`).toBe(true);
      return res.json();
    };
    const { token } = await call("/v1/sessions", { widgetId: w.widget.id, anonymousId: `e2e-forms-c-empty-${Date.now()}` });
    const conv = await call("/v1/conversations", {}, token);
    await call(`/v1/conversations/${conv.id}/handoff`, { reason: "a question for the office" }, token);
    await signIn(page);
    await openPage(page, "conversations");
    const row = shownPage(page).locator("tr", { has: page.locator(`td span[title*="${w.assistant.name}"]`) });
    await expect(row).toHaveCount(1, { timeout: 15_000 });
    await row.getByRole("button").first().click();
    const dialog = page.locator("dialog[open]");
    const asked = dialog.locator(".cv-request");
    await expect(asked).toContainText("Request for a person: waiting for");
    await expect(asked.getByRole("link", { name: "Open in the Inbox" })).toHaveAttribute("href", `#/inbox?tab=waiting&c=${conv.id}`);
    // Then that it has no messages, under the request.
    const none = dialog.getByText("This conversation has no messages.");
    await expect(none).toBeVisible();
    expect(await asked.evaluate((el, text) => !!(el.compareDocumentPosition([...el.parentElement.children].find((x) => x.textContent === text)) & Node.DOCUMENT_POSITION_FOLLOWING), "This conversation has no messages.")).toBe(true);
  } finally {
    await w.remove();
  }
});

test("Conversations: a long channel name takes two lines at most and shows whole on hover", async ({ page, request, baseURL }) => {
  const [assistant] = await (await request.get("/v1/admin/assistants", { headers: auth() })).json();
  const origin = new URL(baseURL).origin;
  const long = `Help desk of the example website, one-stop shop for business permits and certificates ${Date.now()}`;
  const made = await request.post("/v1/admin/widgets", { headers: auth(), data: { name: long, assistantId: assistant.id, allowedOrigins: [origin] } });
  expect(made.ok(), await made.text()).toBe(true);
  const { widget } = await made.json();
  try {
    // A visitor's conversation on it, as the widget makes one.
    const call = async (method, path, data, token) => {
      const res = await request.fetch(path, { method, data, headers: { origin, ...(token ? { authorization: `Bearer ${token}` } : {}) } });
      expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
      return res.json();
    };
    const { token } = await call("POST", "/v1/sessions", { widgetId: widget.id, anonymousId: `e2e-forms-c-${Date.now()}` });
    const conv = await call("POST", "/v1/conversations", {}, token);
    const { run } = await call("POST", `/v1/conversations/${conv.id}/runs`, { content: "Opening hours?" }, token);
    await expect.poll(async () => (await call("GET", `/v1/runs/${run.id}`, undefined, token)).status, { timeout: 30_000 }).not.toMatch(/^(queued|running)$/);
    await signIn(page);
    // Opened from the menu at the desktop's width (on a narrow screen the menu folds away), then made narrower.
    await openPage(page, "conversations");
    await page.setViewportSize({ width: 768, height: 1024 });
    const name = shownPage(page).locator("td span[title]", { hasText: "Help desk of the example website" }).first();
    await expect(name).toBeVisible({ timeout: 15_000 });
    // The whole name (the site's, then its assistant's) on hover.
    expect(await name.getAttribute("title")).toContain(long);
    const lines = await name.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
    expect(lines).toBeLessThanOrEqual(2);
  } finally {
    await request.delete(`/v1/admin/widgets/${widget.id}`, { headers: auth() });
  }
});

