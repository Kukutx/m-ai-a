// The #257 review's fixes in Actions, Vendor details, Knowledge, Operator hours and Channels (1.0.56): a format said
// under its field, not only in an error; «All optional» in sight; one size for adding and editing a source; examples
// that say so («ad es.» in Italian too); one line on what the hours apply to, after the legend that names them; a range and
// its remove button on one line on a phone with larger text; button names that start with what they show; the time
// zone picker shared (lib/timezones.js); typographic quotes; Save at the foot of the channel dialog, and no link to
// Channels inside Channels. Operator hours are answered here (page.route): nothing changes the server's schedule.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { audit } from "./form-audit.js";
import { expect, fromSources, openPage, seed, signIn, test } from "./helpers.js";

test.describe.configure({ timeout: 120_000 });

const auth = () => ({ authorization: `Bearer ${seed().adminKey}` });
const shownPage = (page) => page.locator("section.page:not(.pending)");

/** A phone with larger text: 390 px wide, the text at 125 %. */
async function phone(page) {
  await page.setViewportSize({ width: 390, height: 844 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
}

/** Operator hours as the page reads them, answered here. */
async function stubHours(page, hours) {
  await page.route("**/v1/admin/operator-hours", (route) => route.fulfill({ json: { hours, status: null } }));
}

const WEEK = { mon: [{ from: "09:00", to: "13:00" }, { from: "14:00", to: "17:30" }], tue: [{ from: "09:00", to: "17:00" }], wed: [], thu: [], fri: [], sat: [], sun: [] };
const HOURS = { timeZone: "Europe/Rome", weekly: WEEK, exceptions: [{ date: "2026-12-25", yearly: true, ranges: [], note: "" }, { date: "2026-12-31", yearly: false, ranges: [{ from: "09:00", to: "12:00" }], note: "" }], outsideHours: "contact", message: null };

/** Buttons on screen whose accessible name does not contain the text they show (WCAG 2.5.3, axe label-content-name-mismatch). */
const nameMismatch = (root) =>
  root.locator("button").evaluateAll((els) =>
    els
      // Text a person reads: not a lone sign such as the «?» of a hint (axe skips those too).
      .filter((b) => b.getClientRects().length && b.getAttribute("aria-label") && /[\p{L}\p{N}]{2,}/u.test(b.textContent))
      .filter((b) => !b.getAttribute("aria-label").toLowerCase().includes(b.textContent.replace(/\s+/g, " ").trim().toLowerCase()))
      .map((b) => `«${b.textContent.trim()}» named «${b.getAttribute("aria-label")}»`),
  );

test("Actions and MCP servers: a name's format under it, said once: the error takes the hint's place while the name breaks it", async ({ page }) => {
  await signIn(page);
  for (const [route, open, label, bad, rule] of [
    ["actions", "New action", "Tool name", "1 bad name", "Letters, digits, _ and -, starting with a letter (up to 64)."],
    ["mcp", "Connect MCP server", "Name", "Bad-Name", "Lowercase letters, digits and _, starting with a letter (up to 24), for example helpdesk."],
  ]) {
    await openPage(page, route);
    await shownPage(page).getByRole("button", { name: open }).click();
    const dlg = page.locator("dialog[open]");
    const name = dlg.getByRole("textbox", { name: label, exact: true });
    // The field around it (a «has» locator is read from inside the field, so not through the dialog's).
    const box = dlg.locator(".fm-field", { has: page.getByRole("textbox", { name: label, exact: true }) });
    const hint = box.locator(".hint:not([data-field-error])");
    // Before anything is typed: the format in sight under the field.
    await expect(hint, route).toBeVisible();
    await expect(hint, route).toContainText(route === "mcp" ? "lowercase letters, digits and _" : rule);
    await name.fill(bad);
    await dlg.locator(".form-actions .btn.primary").click();
    await expect(name, route).toBeFocused();
    // The format once: in the error, the hint gone meanwhile.
    await expect(box.locator("[data-field-error]"), route).toHaveText([rule]);
    await expect(hint, route).toBeHidden();
    await name.fill("fixed_name");
    await expect(hint, route).toBeVisible();
    await page.keyboard.press("Escape");
    const leave = page.getByRole("button", { name: /Leave without saving|Discard/ });
    if (await leave.count()) await leave.first().click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
  }
});

test("Actions: the name's format is said under it, and a new action saved without parameters has none", async ({ page, request }) => {
  await signIn(page);
  await openPage(page, "actions");
  await shownPage(page).getByRole("button", { name: "New action" }).click();
  const dlg = page.locator("dialog[open]");
  const name = dlg.getByRole("textbox", { name: "Tool name", exact: true });
  // In sight under the field, not only in the error once it is typed wrong.
  await expect(name).toHaveAccessibleDescription("Letters, digits, _ and -, starting with a letter (up to 64).");
  await expect(dlg.locator(".fm-field", { has: page.getByRole("textbox", { name: "Tool name", exact: true }) }).locator(".hint")).toBeVisible();
  await expect(name).toHaveAttribute("placeholder", /^e\.g\. /);
  expect.soft(await audit(dlg, { only: "fields" })).toEqual([]);
  // Saved with Parameters left empty: no arguments, and none made up by the model.
  const tool = `forms_g_${Date.now()}`;
  await name.fill(tool);
  await dlg.getByRole("textbox", { name: "Label", exact: true }).fill("Forms G action");
  await dlg.getByRole("textbox", { name: "Description", exact: true }).fill("A test action, never called.");
  await dlg.getByRole("textbox", { name: "URL", exact: true }).fill("https://api.example.com/check");
  const parameters = dlg.getByRole("textbox", { name: "Parameters (optional)", exact: true });
  await expect(parameters).toHaveValue("");
  await dlg.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  const made = (await (await request.get("/v1/admin/actions", { headers: auth() })).json()).find((a) => a.name === tool);
  try {
    expect(made?.parameters).toEqual({ type: "object", properties: {}, additionalProperties: false });
    // Opened again: still empty, and saved again unchanged.
    await shownPage(page).locator("tr", { hasText: "Forms G action" }).getByRole("button", { name: "Edit", exact: true }).click();
    const again = page.locator("dialog[open]");
    await expect(again.getByRole("textbox", { name: "Parameters (optional)", exact: true })).toHaveValue("");
    await again.getByRole("textbox", { name: "Description", exact: true }).fill("A test action, never called, saved again.");
    await again.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    const saved = (await (await request.get("/v1/admin/actions", { headers: auth() })).json()).find((a) => a.name === tool);
    expect(saved.parameters).toEqual({ type: "object", properties: {}, additionalProperties: false });
  } finally {
    if (made) await request.delete(`/v1/admin/actions/${made.id}`, { headers: auth() });
  }
});

test("Vendor details: that every field is optional is said in sight, before the fields", async ({ page }) => {
  await signIn(page);
  await openPage(page, "settings");
  const card = shownPage(page).locator(".set-vendor");
  const line = card.getByText("Every field is optional: leave one empty until you know it.", { exact: false });
  await expect(line).toBeVisible();
  const first = card.getByRole("textbox", { name: "Legal name", exact: true });
  expect((await line.boundingBox()).y).toBeLessThan((await first.boundingBox()).y);
  expect.soft(await audit(card.locator("form"), { only: "fields" })).toEqual([]);
});

test("Knowledge: adding and editing a source open at one size, whatever its type", async ({ page }) => {
  const made = [];
  const source = async (data) => {
    const res = await page.request.post("/v1/admin/sources", { headers: auth(), data: { access: ["public"], maxPages: 1, url: null, ...data } });
    expect(res.ok(), await res.text()).toBe(true);
    made.push((await res.json()).id);
  };
  const stamp = Date.now();
  await source({ name: `Forms-g site ${stamp}`, type: "website", url: "https://forms-g.invalid/", syncIntervalHours: null });
  await source({ name: `Forms-g API ${stamp}`, type: "api", url: "https://forms-g.invalid/news", syncIntervalHours: null, config: { itemsPath: "data.items", fields: { title: "title", body: "body" } } });
  try {
    await signIn(page);
    await page.setViewportSize({ width: 1366, height: 900 });
    await openPage(page, "knowledge");
    const width = async () => {
      const box = await page.locator("dialog[open]").boundingBox();
      await page.locator("dialog[open]").getByRole("button", { name: "Close" }).first().click();
      await expect(page.locator("dialog[open]")).toHaveCount(0);
      return Math.round(box.width);
    };
    await shownPage(page).getByRole("button", { name: "Add knowledge" }).click();
    const add = await width();
    const edits = [];
    for (const what of ["site", "API"]) {
      await shownPage(page).locator("tr", { hasText: `Forms-g ${what} ${stamp}` }).getByRole("button", { name: "Edit", exact: true }).click();
      edits.push(await width());
    }
    expect([add, ...edits]).toEqual([edits[1], edits[1], edits[1]]);
  } finally {
    for (const id of made) await page.request.delete(`/v1/admin/sources/${id}`, { headers: auth() });
  }
});

test("Knowledge: Test search's examples say they are examples, «ad es.» in Italian", async ({ page }) => {
  await signIn(page, { lang: "it" });
  await openPage(page, "knowledge");
  const card = shownPage(page).locator(".card", { has: page.locator("input[name=q]") });
  await expect(card.locator("input[name=q]")).toHaveAttribute("placeholder", /^ad es\. /);
  await expect(card.locator("input[name=access]")).toHaveAttribute("placeholder", /^ad es\. /);
  expect.soft(await audit(card, { only: "fields" })).toEqual([]);
  // The Italian examples of these pages (Knowledge, Test sets) start with «ad es.», as every other one.
  const it = JSON.parse(readFileSync(join(import.meta.dirname, "../apps/server/static/admin/i18n/it.json"), "utf8"));
  const keys = ["e.g. What are the opening hours?", "e.g. Offices: opening hours, addresses, phone numbers and e-mail addresses", "e.g. customers, staff"];
  expect(keys.map((k) => it[k]).filter((v) => !/^ad es\. /.test(v))).toEqual([]);
});

test("Operator hours: one line on what they apply to, button names that start with what they show, the zone picker shared", async ({ page }) => {
  await stubHours(page, HOURS);
  // It reads the zone picker's module itself: the console from its sources, not a second copy beside the bundle.
  await fromSources(page);
  await signIn(page);
  await openPage(page, "hours");
  const card = shownPage(page).locator(".card", { has: page.locator("legend", { hasText: "When requests for a person are answered" }) });
  await expect(card).toHaveCount(1);
  // Not «When your team answers requests.» again above it: what the hours apply to, the details behind «?».
  await expect(card).not.toContainText("When your team answers requests.");
  await expect(card.locator(".hint-line").first()).toHaveText(/^Applies to every assistant with handoff to a person on\./);
  expect(await nameMismatch(card)).toEqual([]);
  await expect(card.getByRole("button", { name: /^Remove the day: Special day 1/ })).toBeVisible();
  // A range's remove button is named for the range; its × shows the name on hover.
  const remove = card.getByRole("button", { name: "Remove range 1 of Monday", exact: true });
  await expect(remove).toHaveAttribute("title", "Remove");
  // The picker other pages use for a time zone, from one place.
  const zone = await page.evaluate(async () => {
    const m = await import("/admin/lib/timezones.js");
    const el = m.zoneSelect("Europe/Rome", { name: "zone" }, { empty: "None" });
    return { value: el.value, first: [el.options[0].value, el.options[0].text], rome: [...el.options].find((o) => o.value === "Europe/Rome")?.text, utc: m.offsetOf("UTC"), kolkata: m.offsetOf("Asia/Kolkata") };
  });
  expect(zone).toEqual({ value: "Europe/Rome", first: ["", "None"], rome: expect.stringMatching(/^Europe\/Rome \(UTC\+[12]\)$/), utc: "UTC+0", kolkata: "UTC+5:30" });
  await expect(card.getByRole("combobox", { name: "Time zone" })).toHaveValue("Europe/Rome");
});

/**
 * Operator hours as drawn now: ranges not on one line (each part within the band of the tallest), controls past their
 * group's border (the fieldset's padding edge: a parent that grows with its content cannot see an overflow), and times
 * cut in their list.
 */
const hoursLayout = (page) =>
  shownPage(page).evaluate((root) => {
    const shown = (el) => el.getClientRects().length > 0;
    const name = (el) => el.getAttribute("aria-label") ?? el.getAttribute("name") ?? el.textContent.trim().slice(0, 40);
    const split = [];
    for (const r of [...root.querySelectorAll(".hours-range")].filter(shown)) {
      const parts = [...r.children].filter(shown).map((c) => c.getBoundingClientRect());
      const tallest = Math.max(...parts.map((p) => p.height));
      if (Math.max(...parts.map((p) => p.bottom)) - Math.min(...parts.map((p) => p.top)) > tallest + 2) split.push(name(r.querySelector("select")));
    }
    const outside = [];
    for (const box of [...root.querySelectorAll("fieldset.box")].filter(shown)) {
      const b = box.getBoundingClientRect();
      const cs = getComputedStyle(box);
      const left = b.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft);
      const right = b.right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight);
      for (const el of [...box.querySelectorAll("input:not([type=checkbox],[type=radio]), select, textarea, button, label.check")].filter(shown)) {
        const r = el.getBoundingClientRect();
        if (r.right > right + 1 || r.left < left - 1) outside.push(`${name(el)}: ${Math.round(r.left - left)}..${Math.round(r.right - right)} px`);
      }
    }
    const cut = [...root.querySelectorAll(".hours-range select")]
      .filter(shown)
      .filter((el) => {
        const cs = getComputedStyle(el);
        const ctx = document.createElement("canvas").getContext("2d");
        ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        // Chromium keeps about 4 px before the text and draws its arrow mostly over the padding after it (the 1.0.56
        // shots at 3x): the text has the inner width less about 10 px.
        const room = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 10;
        return ctx.measureText(el.selectedOptions[0]?.textContent ?? "").width > room;
      })
      .map((el) => `${name(el)}: ${el.selectedOptions[0]?.textContent}`);
    // A × on a line of its own, away from the end time it goes with.
    const alone = [...root.querySelectorAll(".hours-range")]
      .filter(shown)
      .filter((r) => {
        const x = r.querySelector("button");
        const end = [...r.querySelectorAll("select, .hours-typed")].filter(shown).at(-1);
        if (!x || !end) return false;
        const mid = (el) => (el.getBoundingClientRect().top + el.getBoundingClientRect().bottom) / 2;
        return Math.abs(mid(x) - mid(end)) > 4;
      })
      .map((r) => name(r.querySelector("select")));
    const ranges = root.querySelectorAll(".hours-range").length;
    return { ranges, split, outside, cut, alone };
  });

test("Operator hours on a phone with larger text, in Italian: each range on one line with its remove button, its times whole", async ({ page }) => {
  await stubHours(page, HOURS);
  await signIn(page, { lang: "it" });
  await openPage(page, "hours");
  await phone(page);
  await expect(shownPage(page).locator(".hours-range").first()).toBeVisible();
  // 390 px: each range, a special day's too, on one line, and nothing past its group's border.
  const at390 = await hoursLayout(page);
  expect(at390.ranges).toBeGreaterThan(2);
  expect(at390).toMatchObject({ split: [], outside: [], cut: [], alone: [] });
  // Narrower, and with text twice as large: a range that has not the room wraps, each time's text still within its
  // list's inner width, the week's and a special day's alike, and nothing past the border.
  const cdp = await page.context().newCDPSession(page);
  // One line also at 412 px with 125 % and at 360 px with the usual text, as on 1.0.56-g.
  for (const [width, text, oneLine] of [[412, 20, true], [360, 16, true], [375, 20, false], [360, 20, false], [390, 32, false]]) {
    await cdp.send("Page.setFontSizes", { fontSizes: { standard: text, fixed: 16 } });
    await page.setViewportSize({ width, height: 800 });
    const size = `${width} px, text ${(text / 16) * 100} %`;
    await expect.poll(async () => (await hoursLayout(page)).outside, size).toEqual([]);
    const now = await hoursLayout(page);
    expect(now.cut, size).toEqual([]);
    // Where a range wraps, its end goes under its start with the × beside it, never the × alone.
    expect(now.alone, size).toEqual([]);
    if (oneLine) expect(now.split, size).toEqual([]);
    expect(now.ranges, size).toBe(at390.ranges);
    // No card wider than itself: what runs past its right edge, by name.
    const over = await shownPage(page).evaluate((el) =>
      [...el.querySelectorAll(".card")]
        .filter((c) => c.scrollWidth > c.clientWidth + 1)
        .flatMap((c) => {
          const edge = c.getBoundingClientRect().right;
          return [...c.querySelectorAll("*")]
            .filter((x) => x.getClientRects().length && x.getBoundingClientRect().right > edge + 1 && ![...x.children].some((k) => k.getBoundingClientRect().right > edge + 1))
            .map((x) => `${x.tagName.toLowerCase()}.${[...x.classList].join(".")} «${(x.getAttribute("aria-label") ?? x.textContent).trim().slice(0, 40)}» +${Math.round(x.getBoundingClientRect().right - edge)} px`);
        }),
    );
    expect(over, size).toEqual([]);
  }
});

test("Channels: “typing…” in typographic quotes, Save at the dialog's foot, no link to Channels inside Channels", async ({ page, request }) => {
  const name = `Forms-g channel ${Date.now()}`;
  const [assistant] = await (await request.get("/v1/admin/assistants", { headers: auth() })).json();
  const { widget } = await (await request.post("/v1/admin/widgets", { headers: auth(), data: { kind: "channel", name, assistantId: assistant.id, defaultLocale: "en" } })).json();
  try {
    expect((await request.put(`/v1/admin/widgets/${widget.id}/channel`, { headers: auth(), data: { provider: "whatsapp", settings: {} } })).status()).toBe(200);
    await signIn(page);
    await openPage(page, "channels");
    await page.locator("tr", { hasText: name }).getByRole("button", { name: "Set up" }).click();
    const form = page.locator("dialog[open] form").first();
    const text = await form.textContent();
    expect(text).toContain("“typing…”");
    expect(text).not.toMatch(/"typing/);
    // Its readiness lists the channel's own item (not connected yet), with no «Open Channels»: this is Channels.
    const box = form.locator(".rd-box");
    await expect(box).not.toHaveAttribute("aria-busy", "true");
    await expect(box.locator('[data-check="channel"]')).toBeVisible();
    await expect(box.getByRole("link", { name: "Open Channels" })).toHaveCount(0);
    // Save last, at the foot, after the readiness check.
    expect(await form.evaluate((f) => [...f.children].filter((c) => c.getClientRects().length).at(-1).className)).toContain("form-actions");
    expect(await form.evaluate((f) => !!(f.querySelector(".rd-box").compareDocumentPosition(f.querySelector(".form-actions")) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
    expect.soft(await audit(form, { only: "fields" })).toEqual([]);
  } finally {
    await request.delete(`/v1/admin/widgets/${widget.id}`, { headers: auth() });
  }
});

test("Channels: Telegram's own sentence about “typing…” in typographic quotes", async ({ page, request }) => {
  const name = `Forms-g telegram ${Date.now()}`;
  const [assistant] = await (await request.get("/v1/admin/assistants", { headers: auth() })).json();
  const { widget } = await (await request.post("/v1/admin/widgets", { headers: auth(), data: { kind: "channel", name, assistantId: assistant.id, defaultLocale: "en" } })).json();
  try {
    expect((await request.put(`/v1/admin/widgets/${widget.id}/channel`, { headers: auth(), data: { provider: "telegram", settings: {} } })).status()).toBe(200);
    await signIn(page);
    await openPage(page, "channels");
    await page.locator("tr", { hasText: name }).getByRole("button", { name: "Set up" }).click();
    const text = await page.locator("dialog[open] form").first().textContent();
    // The label every channel with the setting shows, and the sentence only Telegram's shows (WhatsApp's says more).
    expect(text).toContain("Show “typing…”");
    expect(text).toContain("While an answer is written the person sees “typing…”.");
    expect(text).not.toMatch(/"typing/);
  } finally {
    await request.delete(`/v1/admin/widgets/${widget.id}`, { headers: auth() });
  }
});

test("Channels: what Save answers shows in the dialog's foot, in sight where Save was pressed, and is read out", async ({ page, request }) => {
  const name = `Forms-g foot ${Date.now()}`;
  const [assistant] = await (await request.get("/v1/admin/assistants", { headers: auth() })).json();
  const { widget } = await (await request.post("/v1/admin/widgets", { headers: auth(), data: { kind: "channel", name, assistantId: assistant.id, defaultLocale: "en" } })).json();
  try {
    expect((await request.put(`/v1/admin/widgets/${widget.id}/channel`, { headers: auth(), data: { provider: "whatsapp", settings: {} } })).status()).toBe(200);
    // Saved, and the provider refused the new settings: the longest answer Save has, with the provider's own words.
    let puts = 0;
    await page.route(`**/v1/admin/widgets/${widget.id}/channel`, async (route) => {
      if (route.request().method() !== "PUT") return route.fallback();
      puts += 1;
      const response = await route.fetch();
      const detail = "The provider answered: (#100) Invalid parameter. The phone number ID does not belong to this business account. ".repeat(3);
      await route.fulfill({ response, json: { ...(await response.json()), register: { ok: false, code: "refused", detail } } });
    });
    await signIn(page);
    // Opened from the menu at a laptop's width (on a phone the menu folds away), then on a phone.
    await page.setViewportSize({ width: 1366, height: 768 });
    await openPage(page, "channels");
    for (const size of [{ width: 1366 }, { width: 390, phone: true }]) {
      if (size.phone) await phone(page);
      await shownPage(page).locator("tr", { hasText: name }).getByRole("button", { name: "Set up" }).click();
      const dlg = page.locator("dialog[open]");
      // The fields the browser requires, filled (WhatsApp saves without calling Meta), so that Save sends the form.
      const number = dlg.locator('input[name="settings.phoneNumberId"]');
      if (!(await number.inputValue())) await number.fill("123456789012345");
      const token = dlg.locator('input[name="secrets.accessToken"]');
      if (await token.evaluate((i) => i.required)) await token.fill("forms-g-test-token");
      // Pressed from the top of the form, as after changing its first fields.
      await dlg.locator(".dlg-body").evaluate((b) => b.scrollTo(0, 0));
      const sent = puts;
      await dlg.getByRole("button", { name: "Save", exact: true }).click();
      await expect.poll(() => puts, `${size.width} px: Save sent the form`).toBe(sent + 1);
      const said = dlg.getByRole("alert");
      await expect(said).toContainText("Saved, but the provider did not accept the new settings");
      // Inside the dialog's foot with Save, and within what the dialog shows.
      await expect(dlg.locator(".form-actions").getByRole("alert")).toHaveCount(1);
      const [body, box, save] = await Promise.all([dlg.locator(".dlg-body").boundingBox(), said.boundingBox(), dlg.getByRole("button", { name: "Save", exact: true }).boundingBox()]);
      expect(box.y, `${size.width} px`).toBeGreaterThanOrEqual(body.y - 1);
      expect(box.y + box.height, `${size.width} px`).toBeLessThanOrEqual(body.y + body.height + 1);
      expect(box.y + box.height, `${size.width} px: above Save`).toBeLessThanOrEqual(save.y + 1);
      await page.keyboard.press("Escape");
      await expect(page.locator("dialog[open]")).toHaveCount(0);
    }
  } finally {
    await request.delete(`/v1/admin/widgets/${widget.id}`, { headers: auth() });
  }
});
