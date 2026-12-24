// What a save says it did (1.0.55, lib/saving.js and form.js saveBar): «No changes» until something changes, «Unsaved
// changes» while it has, a refused save keeps what was typed with the reason, «Saved at …» once saved. Save stays in view
// on a long page form and in a dialog; leaving a changed form offers Save. A knowledge gap answered moves to «Answered»
// and a corrected reply says so in Conversations, also once the page is read again, its toast usable in the open dialog.
// An Inbox view is said saved only once stored. A Team row shows one action and «⋯».
import { allowConsoleError, expect, fromSources, openPage, seed, signIn, signInAs, test } from "./helpers.js";
import { openCards } from "./dialog-actions.js";

const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const shown = (page) => page.locator("section.page:not(.pending)");
const dataForm = (page) => shown(page).locator(".card.set-data form");
const toast = (page) => page.locator(".toast-text");
/** A time of day as the console writes it in English (3:32 PM) or with a 24-hour clock. */
const TIME = String.raw`\d{1,2}[:.]\d{2}(\s?[AP]M)?`;
/** Words no other spec's knowledge holds, with no digits (a run of digits could be masked as personal data). */
const unique = () => Date.now().toString().replace(/\d/g, (d) => "qwzxkvjyph"[d]);

async function adminApi(page, method, path, data) {
  const res = await page.request.fetch(`/v1/admin${path}`, { method, headers: headers(), data });
  expect(res.ok(), `${method} ${path}: ${res.status()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
}

/** A visitor asks `question` on the demo widget; returns once it is answered. */
async function askAsVisitor(page, baseURL, question) {
  const visitor = { origin: baseURL };
  const post = async (path, data, token) => (await page.request.post(path, { headers: { ...visitor, ...(token ? { authorization: `Bearer ${token}` } : {}) }, data })).json();
  const session = (await post("/v1/sessions", { widgetId: seed().widgetId, anonymousId: `e2e-save-${Date.now()}-abcdefghij` })).token;
  const conv = (await post("/v1/conversations", {}, session)).id;
  const run = (await post(`/v1/conversations/${conv}/runs`, { content: question }, session)).run.id;
  await expect.poll(async () => (await (await page.request.get(`/v1/runs/${run}`, { headers: { ...visitor, authorization: `Bearer ${session}` } })).json()).status).toBe("completed");
}

/**
 * Settings' saves held until the test answers them: returns `answer`, which lets the oldest one held reach the server.
 * `bodies` gets what each save sent.
 */
async function holdPatches(page, bodies = []) {
  const waiting = [];
  await page.route("**/v1/admin/settings", async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    bodies.push(route.request().postDataJSON());
    await new Promise((resolve) => waiting.push(resolve));
    return route.fallback();
  });
  return () => waiting.shift()?.();
}

/** Presses `button` where it stands, as a hand does: the page does not scroll to it first. */
async function press(page, button) {
  const box = await button.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

/**
 * Looks at the toast in every frame drawn from now on, as it is drawn: where its top was, one after the other, and how
 * much of a bar (a form's Save and what it says) it covered at most. Returns what was seen, and stops, when called.
 */
async function watchToast(page) {
  await page.evaluate(() => {
    const seen = { tops: [], covers: 0, frames: 0 };
    window.__toast = seen;
    const look = () => {
      const host = document.querySelector(".toast-host");
      if (host && !host.hidden && host.offsetHeight) {
        const t = host.getBoundingClientRect();
        seen.frames++;
        if (seen.tops.at(-1) !== Math.round(t.top)) seen.tops.push(Math.round(t.top));
        for (const el of document.querySelectorAll(".save-bar, .form-actions, .sf-foot")) {
          const b = el.getBoundingClientRect();
          if (Math.min(t.right, b.right) > Math.max(t.left, b.left)) seen.covers = Math.max(seen.covers, Math.round(Math.min(t.bottom, b.bottom) - Math.max(t.top, b.top)));
        }
      }
    };
    // An observer is told after the frame's own callbacks and layout, right before it is painted.
    const frame = () => {
      if (window.__toast !== seen) return;
      const drawn = new ResizeObserver(() => {
        drawn.disconnect();
        look();
      });
      drawn.observe(document.body);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  return () => page.evaluate(() => { const seen = window.__toast; window.__toast = null; return seen; });
}

test.describe.configure({ mode: "serial" });

test("a page form says what its save did: nothing to save, unsaved, refused with the change kept, saved at a time", async ({ page }) => {
  // Four saves and two page loads: more than the default 30 s on a busy machine.
  test.setTimeout(90_000);
  const before = await adminApi(page, "GET", "/settings");
  try {
    await signIn(page);
    await openPage(page, "settings");
    const form = dataForm(page);
    const save = form.locator('.save-bar button[type="submit"]');
    const status = form.locator(".save-bar .save-status");
    const digest = form.getByRole("checkbox", { name: "Weekly insights digest" });
    let patches = 0;
    await page.route("**/v1/admin/settings", (route) => {
      if (route.request().method() === "PATCH") patches++;
      return route.fallback();
    });

    // Nothing changed: there is nothing to press yet, and Enter in a field says so without sending anything.
    await expect(save).toHaveText("No changes");
    await expect(save).toHaveAttribute("aria-disabled", "true");
    await expect(status).toBeHidden();
    await expect(save).toBeHidden();
    await form.locator('input[name="dailyTokenBudget"]').press("Enter");
    await expect(toast(page)).toHaveText("No changes to save.");
    expect(patches).toBe(0);

    // Changed: Save, with the state beside it.
    await digest.click();
    await expect(save).toHaveText("Save");
    await expect(save).not.toHaveAttribute("aria-disabled");
    await expect(status).toHaveText("Unsaved changes");

    // Refused: the reason in the form, the change kept, still unsaved.
    allowConsoleError(page, /status of 500 .*\/v1\/admin\/settings$/);
    await page.route("**/v1/admin/settings", (route) =>
      route.request().method() === "PATCH" ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "internal", message: "not now" } }) }) : route.fallback(),
    );
    await save.click();
    await expect(form.locator(".notice.error")).toBeVisible();
    await expect(digest).toBeChecked({ checked: !before.weeklyDigest });
    await expect(status).toHaveText("Unsaved changes");
    await expect(save).toHaveText("Save");

    // Saved: the time by the button, «Saved.» at the bottom of the window, nothing left to save; the error is gone.
    await page.unroute("**/v1/admin/settings");
    await save.click();
    await expect(status).toHaveText(new RegExp(`^Saved at ${TIME}$`));
    await expect(toast(page)).toHaveText("Saved.");
    await expect(save).toHaveText("No changes");
    await expect(form.locator(".notice.error")).toHaveCount(0);
    expect((await adminApi(page, "GET", "/settings")).weeklyDigest).toBe(!before.weeklyDigest);

    // Drawn again from the server, the form has nothing to save.
    await openPage(page, "overview");
    await openPage(page, "settings");
    await expect(dataForm(page).locator('.save-bar button[type="submit"]')).toHaveText("No changes");
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await adminApi(page, "PATCH", "/settings", { weeklyDigest: before.weeklyDigest });
  }
});

test("the type of organization is saved as the other forms of Settings are, with its state beside Save", async ({ page }) => {
  await signIn(page);
  await openPage(page, "settings");
  const form = shown(page).locator(".set-sector form");
  const save = form.locator('.save-bar button[type="submit"]');
  await expect(save).toHaveText("No changes");
  const type = form.getByLabel("Type of organization");
  await type.selectOption((await type.inputValue()) === "public" ? "general" : "public");
  await expect(form.locator(".save-status")).toHaveText("Unsaved changes");
  await expect(save).toHaveText("Save");
  await page.route("**/v1/admin/settings", (route) => (route.request().method() === "PATCH" ? route.fulfill({ json: {} }) : route.fallback()));
  await save.click();
  await expect(form.locator(".save-status")).toHaveText(new RegExp(`^Saved at ${TIME}$`));
  await expect(toast(page)).toHaveText("Saved.");
});

test("a message goes with its page, not with the page's filters; one with a button stays", async ({ page }) => {
  await fromSources(page);
  await signIn(page);
  await openPage(page, "insights");
  /** What the message says right after the address changes to `hash`. */
  const after = (hash, action = false) =>
    page.evaluate(async ([hash, action]) => {
      const { toast, toastText } = await import("/admin/lib/saving.js");
      toast("Saved.", action ? { action: { label: "See the answer", run: () => {} } } : {});
      await new Promise((changed) => {
        addEventListener("hashchange", () => setTimeout(changed), { once: true });
        location.hash = hash;
      });
      return toastText();
    }, [hash, action]);
  expect(await after("#/insights?days=30")).toBe("Saved.");
  expect(await after("#/hours")).toBe("");
  await expect(shown(page)).toHaveAttribute("data-route", /^#\/hours/);
  expect(await after("#/settings", true)).toBe("Saved.");
});

test("a message that comes up under a pointer at rest goes by itself; one the pointer is moved onto stays until it leaves", async ({ page }) => {
  await page.clock.install();
  await fromSources(page);
  await signIn(page);
  const host = page.locator(".toast-host");
  const say = async (text) => {
    await page.evaluate(async (text) => (await import("/admin/lib/saving.js")).toast(text), text);
    await expect(toast(page)).toHaveText(text);
    await expect(host).toBeVisible();
  };
  // The pointer rests where the next one comes: it has just closed this one.
  await say("Saved.");
  await host.getByRole("button", { name: "Close" }).click();
  await expect(host).toBeHidden();
  await say("Deleted.");
  await expect.poll(() => host.evaluate((el) => el.matches(":hover")), "it stands under the pointer").toBe(true);
  await page.clock.fastForward(5_100);
  await expect(host).toBeHidden();
  // Moved onto it, to read it.
  await page.mouse.move(5, 5);
  await say("Sent.");
  const box = await host.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
  await page.clock.fastForward(20_000);
  await expect(host).toBeVisible();
  await page.mouse.move(5, 5);
  await page.clock.fastForward(5_100);
  await expect(host).toBeHidden();
});

test("leaving a changed form offers Save: a refused save stays on the page with the reason, Save saves and leaves", async ({ page }) => {
  const before = await adminApi(page, "GET", "/settings");
  const ask = page.getByRole("dialog", { name: "Save your changes before leaving?" });
  try {
    await signIn(page);
    await openPage(page, "settings");
    const form = dataForm(page);
    await form.getByRole("checkbox", { name: "Weekly insights digest" }).click();

    // The console's own dialog (not the browser's), Save first in focus: Enter saves, Escape stays.
    await page.locator('.nav [data-view="overview"]').click();
    await expect(ask).toBeVisible();
    await expect(ask.locator(".dlg-body").getByRole("button")).toHaveText(["Leave without saving", "Keep editing", "Save"]);
    await expect(ask.getByRole("button", { name: "Save" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(ask).toHaveCount(0);
    await expect(page).toHaveURL(/#\/settings$/);

    // Save refused: the page stays, with the reason and the change.
    allowConsoleError(page, /status of 500 .*\/v1\/admin\/settings$/);
    await page.route("**/v1/admin/settings", (route) =>
      route.request().method() === "PATCH" ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "internal", message: "not now" } }) }) : route.fallback(),
    );
    await page.locator('.nav [data-view="overview"]').click();
    await ask.getByRole("button", { name: "Save" }).click();
    await expect(form.locator(".notice.error")).toBeVisible();
    await expect(page).toHaveURL(/#\/settings$/);
    await expect(form.locator(".save-bar .save-status")).toHaveText("Unsaved changes");

    // Saved: the page stays until the server answers (the address changes first) and says so, then the next page
    // opens by itself, and the change is on the server.
    await page.unroute("**/v1/admin/settings");
    const answer = await holdPatches(page);
    await page.locator('.nav [data-view="overview"]').click();
    await ask.getByRole("button", { name: "Save" }).click();
    await expect(form.locator('.save-bar button[type="submit"]')).toHaveText("Saving…");
    const wait = page.getByRole("dialog", { name: "Still saving…" });
    await expect(wait).toBeVisible();
    await expect(shown(page)).toHaveAttribute("data-route", "#/settings");
    answer();
    await expect(wait).toHaveCount(0);
    await expect(shown(page)).toHaveAttribute("data-route", /^#\/overview/);
    // Said on the next page: the message belongs to the save made on the way out.
    await expect(toast(page)).toHaveText("Saved.");
    await expect(page).toHaveURL(/#\/overview$/);
    expect((await adminApi(page, "GET", "/settings")).weeklyDigest).toBe(!before.weeklyDigest);
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await adminApi(page, "PATCH", "/settings", { weeklyDigest: before.weeklyDigest });
  }
});

test("a change typed while Settings saves stays unsaved; leaving during a save waits for it and sends nothing twice", async ({ page }) => {
  const before = await adminApi(page, "GET", "/settings");
  const ask = page.getByRole("dialog", { name: "Save your changes before leaving?" });
  const bodies = [];
  let answer = () => {};
  try {
    await signIn(page);
    await openPage(page, "settings");
    const form = dataForm(page);
    const budget = form.locator('input[name="dailyTokenBudget"]');
    const save = form.locator('.save-bar button[type="submit"]');
    const status = form.locator(".save-bar .save-status");
    answer = await holdPatches(page, bodies);

    // 100 sent, 200 typed before the server answered: 100 is saved, 200 stays unsaved and leaving asks about it.
    await budget.fill("100");
    await save.click();
    await expect.poll(() => bodies.length).toBe(1);
    await budget.fill("200");
    answer();
    await expect(toast(page)).toHaveText("Saved. Changes made since are not saved yet.");
    await expect(status).toHaveText("Unsaved changes");
    await expect(save).toHaveText("Save");
    await expect(budget).toHaveValue("200");
    expect((await adminApi(page, "GET", "/settings")).dailyTokenBudget).toBe(100);
    await page.locator('.nav [data-view="overview"]').click();
    await expect(ask).toBeVisible();
    await ask.getByRole("button", { name: "Keep editing" }).click();
    await expect(shown(page)).toHaveAttribute("data-route", "#/settings");
    await expect(budget).toHaveValue("200");

    // Saved, then another page at once: «Still saving…», no question, the page stays until the server answers and then
    // changes by itself, sent once.
    await save.click();
    await expect.poll(() => bodies.length).toBe(2);
    await page.locator('.nav [data-view="overview"]').click();
    const wait = page.getByRole("dialog", { name: "Still saving…" });
    await expect(wait).toBeVisible();
    await expect(ask).toHaveCount(0);
    await expect(shown(page)).toHaveAttribute("data-route", "#/settings");
    answer();
    await expect(shown(page)).toHaveAttribute("data-route", /^#\/overview/);
    await expect(wait).toHaveCount(0);
    await expect(ask).toHaveCount(0);
    expect(bodies.map((b) => b.dailyTokenBudget)).toEqual([100, 200]);
    expect((await adminApi(page, "GET", "/settings")).dailyTokenBudget).toBe(200);
  } finally {
    answer();
    answer();
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await adminApi(page, "PATCH", "/settings", { dailyTokenBudget: before.dailyTokenBudget ?? null });
  }
});

test("Operator hours and single sign-on keep what is typed while they save: not drawn again, the new secret not emptied", async ({ page }) => {
  const held = [];
  const hold = () => new Promise((resolve) => held.push(resolve));
  const answer = () => held.shift()?.();
  // Both answered here: the server's hours and sign-on are not the point.
  const hours = { timeZone: "Europe/Rome", weekly: { mon: [{ from: "09:00", to: "13:00" }], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] }, exceptions: [], outsideHours: "contact", message: null };
  const puts = [];
  await page.route("**/v1/admin/operator-hours", async (route) => {
    if (route.request().method() !== "PUT") return route.fulfill({ json: { hours, status: null } });
    const body = route.request().postDataJSON();
    puts.push(body);
    await hold();
    return route.fulfill({ json: { hours: body.hours, status: null } });
  });
  await page.route("**/v1/admin/sso", async (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    puts.push(route.request().postDataJSON());
    await hold();
    return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
  try {
    await signIn(page);
    await openPage(page, "hours");
    const zone = shown(page).getByLabel("Time zone");
    const hoursForm = shown(page).locator("form", { has: page.getByLabel("Time zone") });
    await zone.selectOption("America/New_York");
    await hoursForm.locator('.save-bar button[type="submit"]').click();
    await expect.poll(() => puts.length).toBe(1);
    await zone.selectOption("Asia/Tokyo");
    answer();
    await expect(toast(page)).toHaveText("Saved. Changes made since are not saved yet.");
    await expect(zone).toHaveValue("Asia/Tokyo");
    await expect(hoursForm.locator(".save-bar .save-status")).toHaveText("Unsaved changes");
    expect(puts[0].hours.timeZone).toBe("America/New_York");
    await page.locator('.nav [data-view="team"]').click();
    const ask = page.getByRole("dialog", { name: "Save your changes before leaving?" });
    await expect(ask).toBeVisible();
    await ask.getByRole("button", { name: "Leave without saving" }).click();

    await expect(shown(page)).toHaveAttribute("data-route", /^#\/team/);
    const sso = shown(page).locator("form", { has: page.locator('input[name="clientSecret"]') });
    await sso.locator('input[name="issuer"]').fill("https://login.example.com/v2.0");
    await sso.locator('input[name="clientId"]').fill("client-e2e");
    const secret = sso.locator('input[name="clientSecret"]');
    const status = sso.locator(".save-bar .save-status");
    // Saved with nothing typed meanwhile: the secret box empties (stored, never shown). One line is read out for the
    // save, the notice with what to do next; the time by the button is only shown.
    await secret.fill("secret-one");
    await sso.locator('.save-bar button[type="submit"]').click();
    await expect.poll(() => puts.length).toBe(2);
    answer();
    await expect(sso.getByText(/^Saved\./)).toBeVisible();
    await expect(secret).toHaveValue("");
    await expect(status).toHaveText(new RegExp(`^Saved at ${TIME}$`));
    await expect(status).toHaveAttribute("aria-live", "off");
    // A new secret typed while the save runs is not the one saved: it stays, unsaved.
    await secret.fill("secret-two");
    await sso.locator('.save-bar button[type="submit"]').click();
    await expect.poll(() => puts.length).toBe(3);
    await secret.fill("secret-three");
    answer();
    await expect(toast(page)).toHaveText("Saved. Changes made since are not saved yet.");
    await expect(secret).toHaveValue("secret-three");
    await expect(status).toHaveText("Unsaved changes");
    expect(puts.slice(1).map((p) => p.clientSecret)).toEqual(["secret-one", "secret-two"]);
  } finally {
    while (held.length) answer();
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
});

test("the greeting on taking over: a changed text asks before leaving, and its save says when", async ({ page }) => {
  const before = await adminApi(page, "GET", "/saved-replies/greeting");
  try {
    await signIn(page);
    // Not in the menu: opened from the Inbox.
    await page.evaluate(() => (location.hash = "#/replies"));
    await expect(shown(page)).toHaveAttribute("data-route", "#/replies");
    const card = shown(page).locator(".card", { has: page.getByRole("heading", { name: "Greeting when taking over" }) });
    const form = card.locator("form");
    await card.getByText("Change the text", { exact: true }).click();
    const text = form.locator("textarea").first();
    await text.fill("Buongiorno, sono {operator}: la seguo io da qui.");
    await expect(form.locator(".save-bar .save-status")).toHaveText("Unsaved changes");
    await page.locator('.nav [data-view="overview"]').click();
    const ask = page.getByRole("dialog", { name: "Save your changes before leaving?" });
    await expect(ask).toBeVisible();
    await ask.getByRole("button", { name: "Keep editing" }).click();
    await expect(text).toHaveValue("Buongiorno, sono {operator}: la seguo io da qui.");
    await form.locator('.save-bar button[type="submit"]').click();
    await expect(form.locator(".save-bar .save-status")).toHaveText(new RegExp(`^Saved at ${TIME}$`));
    await expect(form.locator('.save-bar button[type="submit"]')).toHaveText("No changes");
    await openPage(page, "overview");
    await expect(ask).toHaveCount(0);
  } finally {
    await adminApi(page, "PUT", "/saved-replies/greeting", { enabled: before.enabled, texts: before.texts });
  }
});

test.describe("in a short window", () => {
  test.use({ viewport: { width: 1440, height: 600 } });

  test("a saved form's bar says when it was saved before it goes back to the form's end", async ({ page }) => {
    const before = await adminApi(page, "GET", "/settings");
    try {
      await signIn(page);
      await openPage(page, "settings");
      const form = dataForm(page);
      const bar = form.locator(".save-bar");
      await expect(bar).toHaveCSS("position", "static");
      await form.getByRole("checkbox", { name: "Weekly insights digest" }).click();
      await expect(bar).toHaveCSS("position", "sticky");
      const save = bar.locator('button[type="submit"]');
      await press(page, save);
      await expect(bar.locator(".save-status")).toHaveText(new RegExp(`^Saved at ${TIME}$`));
      await expect(bar).toHaveCSS("position", "sticky");
      await expect(save).toBeFocused();
      // With the focus still on Save the bar lets go too: nothing on the page moves for it, and the focus stays there.
      const places = () => page.evaluate(() => [scrollY, ...[...document.querySelectorAll("section.page:not(.pending) :is(input, select, .card)")].map((el) => Math.round(el.getBoundingClientRect().top))]);
      const before = await places();
      await expect(bar).toHaveCSS("position", "static", { timeout: 8000 });
      await expect(save).toBeFocused();
      expect(await places()).toEqual(before);
      await expect(bar.locator(".save-status")).toHaveText(new RegExp(`^Saved at ${TIME}$`));
    } finally {
      await adminApi(page, "PATCH", "/settings", { weeklyDigest: before.weeklyDigest });
    }
  });

  test("the field changed at the very bottom of the window stays above the bar its change brings up", async ({ page }) => {
    await signIn(page);
    await openPage(page, "settings");
    const form = dataForm(page);
    // A box ticked with the mouse: the browser scrolls to what is typed in, not to what is pressed.
    const box = form.getByRole("checkbox", { name: "Weekly insights digest" });
    // The box is near the page's start: the window ends right under it.
    const { y, height } = await box.boundingBox();
    await page.setViewportSize({ width: page.viewportSize().width, height: Math.round(y + height) + 3 });
    await expect(form.locator(".save-bar")).not.toBeInViewport();
    expect(await box.evaluate((el) => Math.round(innerHeight - el.getBoundingClientRect().bottom))).toBe(3);
    await press(page, box);
    await expect(form.locator(".save-bar")).toHaveCSS("position", "sticky");
    await expect.poll(() => form.evaluate((el) => Math.round(document.activeElement.getBoundingClientRect().bottom - el.querySelector(".save-bar").getBoundingClientRect().top))).toBeLessThanOrEqual(0);
    await expect(box).toBeFocused();
    await expect(box).toBeInViewport({ ratio: 1 });
  });

  test("Save stays in view: a changed page form's bar at the bottom of the window, a dialog's actions at the bottom of the dialog", async ({ page }) => {
    await signIn(page);
    await openPage(page, "settings");
    // The longest page form with a bar that stays in view.
    const forms = shown(page).locator("form:has(.save-bar.sticky)");
    const heights = await forms.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
    const longest = forms.nth(heights.indexOf(Math.max(...heights)));
    // With the page's head, which stays in view, more than the window.
    expect(Math.max(...heights)).toBeGreaterThan(530);
    await longest.evaluate((el) => el.scrollIntoView({ block: "start" }));
    const bar = longest.locator(".save-bar.sticky");
    const places = () => longest.evaluate((el) => [el.querySelector(".save-bar.sticky").getBoundingClientRect().bottom, el.getBoundingClientRect().bottom].map(Math.round));
    // With nothing changed there is no Save, over no field (1.0.60), and the form goes on below the window.
    await expect(bar.locator('button[type="submit"]')).toBeHidden();
    expect((await places())[1]).toBeGreaterThan(600);
    // A field at the window's very bottom: the bar that comes up with its first change does not cover it.
    const field = longest.locator("input:not([type=file], [type=color], [type=checkbox], [type=radio]):not(:disabled):not([readonly])").filter({ visible: true }).last();
    await field.evaluate((el) => (el.focus({ preventScroll: true }), scrollBy({ top: el.getBoundingClientRect().bottom - innerHeight + 2, behavior: "instant" })));
    const typed = (await field.getAttribute("type")) === "number" ? "7" : "x";
    await field.press(typed);
    await expect(bar.locator(".save-status")).toHaveText("Unsaved changes");
    await expect.poll(() => longest.evaluate((el) => Math.round(document.activeElement.getBoundingClientRect().bottom - el.querySelector(".save-bar.sticky").getBoundingClientRect().top))).toBeLessThanOrEqual(0);
    await expect(field).toBeInViewport({ ratio: 1 });
    // Changed: at the bottom of the window, while the form goes on below it.
    await longest.evaluate((el) => el.scrollIntoView({ block: "start" }));
    await expect(bar).toBeInViewport({ ratio: 1 });
    await expect(bar.locator('button[type="submit"]')).toBeInViewport({ ratio: 1 });
    const [barBottom, formBottom] = await places();
    expect(Math.abs(barBottom - 600)).toBeLessThanOrEqual(2);
    expect(formBottom).toBeGreaterThan(600);
    // As it was again: back at the form's end.
    await field.press("Backspace");
    await expect(bar.locator(".save-status")).toBeHidden();
    expect((await places())[0]).toBeGreaterThan(600);

    // A dialog whose form is longer than the window: its actions stay at the bottom of its body.
    await openPage(page, "models");
    await shown(page).getByRole("button", { name: "Connect a model" }).click();
    const dialog = page.getByRole("dialog", { name: "Connect a model" });
    await dialog.getByText("Advanced settings", { exact: true }).click();
    const body = dialog.locator(".dlg-body");
    expect(await body.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    await body.evaluate((el) => el.scrollTo(0, 0));
    const actions = dialog.locator(".form-actions");
    await expect(actions).toBeInViewport({ ratio: 1 });
    const [actionsBottom, bodyBottom] = await body.evaluate((el) => [el.querySelector(".form-actions").getBoundingClientRect().bottom, el.getBoundingClientRect().bottom]);
    expect(Math.abs(actionsBottom - bodyBottom)).toBeLessThanOrEqual(2);
    // A change: «Unsaved changes» beside them.
    await dialog.locator('input[name="name"]').fill("Changed");
    await expect(actions.locator(".save-status")).toHaveText("Unsaved changes");
    await expect(actions.locator(".save-status")).toBeVisible();
  });
});

/** The organization's frame, on for this page only: its footer comes after the last form. */
const withFrame = (page) =>
  page.route("**/v1/admin/me", async (route) => {
    const res = await route.fetch();
    const me = await res.json();
    await route.fulfill({ response: res, json: { ...me, brand: { ...me.brand, frame: { enabled: true, footerText: "A project of the example region" } } } });
  });

for (const [width, height, text, frame] of [
  [390, 844, 20, true],
  [1093, 614, 16, false],
  [1366, 768, 16, true],
  [1526, 790, 16, true],
  [2576, 1300, 16, false],
])
  test(`the message of a save covers no bar, stays where it is when the bar comes and goes, and goes at the next change: ${width} px`, async ({ page }) => {
    test.setTimeout(120_000);
    await fromSources(page);
    const settings = await adminApi(page, "GET", "/settings");
    const hours = await adminApi(page, "GET", "/operator-hours");
    await page.setViewportSize({ width, height });
    await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: text, fixed: Math.round(text * 0.8) } });
    if (frame) await withFrame(page);
    // A webhook receives the weekly digest: ticking it adds no notice, which would move the form's bar under the message.
    await page.route("**/v1/admin/webhooks", (route) => route.fulfill({ json: [{ enabled: true, events: ["insights.digest"] }] }));
    // The same answer to every save: the server keeps what it has.
    await page.route("**/v1/admin/operator-hours", (route) => (route.request().method() === "PUT" ? route.fulfill({ json: hours }) : route.fallback()));
    try {
      await signIn(page);
      await expect(page.locator("footer.cf-foot")).toHaveCount(frame ? 1 : 0);
      for (const [view, formOf, change] of [
        ["settings", dataForm, (form) => form.getByRole("checkbox", { name: "Weekly insights digest" })],
        ["hours", (p) => shown(p).locator("form:has(.save-bar.sticky)").first(), (form) => form.locator("input[type=checkbox]:not(:disabled), input[type=radio]:not(:checked, :disabled)").filter({ visible: true }).first()],
      ]) {
        await page.evaluate((v) => (location.hash = `#/${v}`), view);
        await expect(shown(page)).toHaveAttribute("data-route", new RegExp(`^#/${view}`));
        await expect(page.locator("section.page[aria-busy]")).toHaveCount(0);
        if (view === "settings") await openCards(page);
        const form = formOf(page);
        const bar = form.locator(".save-bar");
        // Saved, and changed again while the message shows: the state beside Save is read the whole time, and «Saved.»
        // does not stand over a form changed again.
        await change(form).click();
        await expect(bar).toHaveCSS("position", "sticky");
        await form.evaluate((el) => el.scrollIntoView({ block: "start", behavior: "instant" }));
        let seen = await watchToast(page);
        await press(page, bar.locator('button[type="submit"]'));
        await expect(toast(page)).toHaveText("Saved.");
        await page.waitForTimeout(300);
        await change(form).click();
        await expect(bar.locator(".save-status")).toHaveText("Unsaved changes");
        await expect(toast(page)).toBeHidden({ timeout: 500 });
        expect(await seen(), `${view}: saved, then changed again`).toEqual({ tops: [expect.any(Number)], covers: 0, frames: expect.any(Number) });
        // A message with something to press stays when a first change brings the bar up, and when the bar goes again.
        await press(page, bar.locator('button[type="submit"]'));
        await expect(bar.locator(".save-status")).toHaveText(new RegExp(`^Saved at ${TIME}$`));
        const say = () => page.evaluate(async () => (await import("/admin/lib/saving.js")).toast("Verified answer saved: in use from the next question.", { action: { label: "See the answer", run: () => {} } }));
        await expect(bar).toHaveCSS("position", "static", { timeout: 8000 });
        // The box to change high in the window, clear of the message: a page that scrolls to reach it brings another form's
        // bar under the message, which then moves for that bar.
        await change(form).evaluate((el) => scrollBy({ top: el.getBoundingClientRect().top - 120, behavior: "instant" }));
        await say();
        seen = await watchToast(page);
        await change(form).click();
        await expect(bar).toHaveCSS("position", "sticky");
        await page.waitForTimeout(200);
        if (view === "settings") {
          await change(form).click();
          await expect(bar).toHaveCSS("position", "static");
        }
        await expect(toast(page)).toBeVisible();
        expect(await seen(), `${view}: the bar came and went`).toEqual({ tops: [expect.any(Number)], covers: 0, frames: expect.any(Number) });
        // The form's end, where the bar rests, scrolled through the message's place, down to the end of the page.
        await form.evaluate((el) => scrollBy({ top: el.querySelector(".save-bar").getBoundingClientRect().top - innerHeight, behavior: "instant" }));
        await say();
        seen = await watchToast(page);
        // One step a frame, from the page itself, before the frame as a hand scrolls, not among its callbacks.
        await page.evaluate(async () => {
          for (let i = 0; i < 40; i++) {
            scrollBy({ top: 10, behavior: "instant" });
            await new Promise((next) => requestAnimationFrame(() => setTimeout(next)));
          }
        });
        await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
        await page.waitForTimeout(200);
        const end = await seen();
        expect(end.covers, `${view}: scrolled to the end of the page`).toBe(0);
        expect(end.frames, view).toBeGreaterThan(30);
        // The next page starts with no message: this one stays nine seconds, also over another page.
        await page.evaluate(() => {
          document.querySelector(".toast-host:not([hidden]) .toast-close")?.click();
          scrollTo(0, 0);
        });
        await expect(toast(page)).toBeHidden();
      }
    } finally {
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await adminApi(page, "PATCH", "/settings", { weeklyDigest: settings.weeklyDigest });
    }
  });

test("a knowledge gap answered moves to «Answered» with the date and the answer, also when Insights is read again", async ({ page, baseURL }) => {
  const word = unique();
  const question = `Dove si ritira il lasciapassare ${word}?`;
  const source = await adminApi(page, "POST", "/sources", { name: `Gap answers ${word}`, type: "answers", url: null, access: ["public"], maxPages: 1 });
  try {
    await askAsVisitor(page, baseURL, question);
    await signIn(page);
    await openPage(page, "insights");
    const card = shown(page).locator(".card", { has: page.getByRole("heading", { name: "Knowledge gaps" }) });
    const done = card.locator("details.gaps-done");
    const open = card.locator("table:not(details table) tr", { hasText: word });
    await open.getByRole("button", { name: "Write the answer" }).click();
    const dialog = page.getByRole("dialog", { name: "Save as verified answer" });
    await dialog.getByLabel("Save in").selectOption({ label: source.name });
    // The assistant the question was asked in is ticked, so the answer is used there.
    const [assistant] = await adminApi(page, "GET", "/assistants");
    await expect(dialog.getByRole("checkbox", { name: assistant.name, exact: true })).toBeChecked();
    await dialog.locator('textarea[name="answer"]').fill("Allo sportello del municipio, dal lunedì al venerdì.");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(toast(page)).toHaveText(new RegExp(`^Verified answer saved at ${TIME}: in use from the next question\\.$`));

    // The row leaves the open gaps for «Answered», opened, with the date and the answer to open.
    await expect(open).toHaveCount(0);
    await expect(done).toHaveAttribute("open", "");
    await expect(done.locator("summary")).toHaveText(/^Answered \(\d+\)$/);
    const answered = done.locator("tr", { hasText: word });
    await expect(answered).toContainText(/Answer written on /);
    await expect(answered.getByRole("button", { name: "See the answer" })).toBeVisible();

    // Read again from the server: the same.
    await openPage(page, "overview");
    await openPage(page, "insights");
    await expect(open).toHaveCount(0);
    await done.locator("summary").click();
    await expect(answered).toContainText(/Answer written on /);
    await answered.getByRole("button", { name: "See the answer" }).click();
    // The answers of its source, opened on this one in the editor.
    await expect(page.locator("dialog[open]").last().locator('textarea[name="answer"]')).toHaveValue("Allo sportello del municipio, dal lunedì al venerdì.");
  } finally {
    await adminApi(page, "DELETE", `/sources/${source.id}`);
  }
});

test("a reply corrected from Conversations says «Corrected on …» with the answer, also when the conversation is opened again", async ({ page, baseURL }) => {
  const word = unique();
  const question = `Come si rinnova la tessera ${word}?`;
  const source = await adminApi(page, "POST", "/sources", { name: `Corrections ${word}`, type: "answers", url: null, access: ["public"], maxPages: 1 });
  try {
    await askAsVisitor(page, baseURL, question);
    await signIn(page);
    await openPage(page, "conversations");
    const openTranscript = async () => {
      await page.getByRole("button", { name: question }).first().click();
      const reply = page.locator("dialog[open]").last().locator(".msg").nth(1);
      await expect(reply).toBeVisible();
      return reply;
    };
    let reply = await openTranscript();
    await reply.getByRole("button", { name: "Correct this answer" }).click();
    const dialog = page.getByRole("dialog", { name: "Save as verified answer" });
    await dialog.getByLabel("Save in").selectOption({ label: source.name });
    await dialog.locator('textarea[name="answer"]').fill("Online, con la carta d'identità elettronica.");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(toast(page)).toHaveText(new RegExp(`^Verified answer saved at ${TIME}`));
    // The button gives way to the mark at once.
    await expect(reply.getByRole("button", { name: "Correct this answer" })).toHaveCount(0);
    await expect(reply).toContainText(/Corrected on /);
    // The toast is in the conversation's dialog, which is still open (the rest of the page is inert): its «See the answer»
    // works from the keyboard, and the focus comes back where it was once the answer is closed.
    const transcript = page.locator("dialog[open]").last();
    const see = transcript.locator(".toast-action");
    await expect(see).toHaveText("See the answer");
    const closeTranscript = transcript.locator(".top .dlg-close");
    await closeTranscript.focus();
    await see.focus();
    await expect(see).toBeFocused();
    await page.keyboard.press("Enter");
    const answerOpen = page.locator("dialog[open]").last().locator('textarea[name="answer"]');
    await expect(answerOpen).toHaveValue("Online, con la carta d'identità elettronica.");
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(1);
    await expect(closeTranscript).toBeFocused();

    // Opened again, read from the server: the mark, and the answer it opens.
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    reply = await openTranscript();
    await expect(reply).toContainText(/Corrected on /);
    await expect(reply.getByRole("button", { name: "Correct this answer" })).toHaveCount(0);
    await reply.getByRole("button", { name: "See the answer" }).click();
    await expect(page.locator("dialog[open]").last().locator('textarea[name="answer"]')).toHaveValue("Online, con la carta d'identità elettronica.");
  } finally {
    await adminApi(page, "DELETE", `/sources/${source.id}`);
  }
});

test("a gap answered by an editor, who cannot see which assistants read the answer, stays open while none does, as the server says", async ({ page, baseURL }) => {
  const word = unique();
  const question = `Dove si paga la mensa ${word}?`;
  const source = await adminApi(page, "POST", "/sources", { name: `Editor answers ${word}`, type: "answers", url: null, access: ["public"], maxPages: 1 });
  try {
    await askAsVisitor(page, baseURL, question);
    await signInAs(page, "editor");
    await openPage(page, "insights");
    const card = shown(page).locator(".card", { has: page.getByRole("heading", { name: "Knowledge gaps" }) });
    const open = card.locator("table:not(details table) tr", { hasText: word });
    await open.getByRole("button", { name: "Write the answer" }).click();
    const dialog = page.getByRole("dialog", { name: "Save as verified answer" });
    await dialog.getByLabel("Save in").selectOption({ label: source.name });
    // An editor does not see the assistants: nothing to tick, and no assistant reads this source.
    await expect(dialog.getByRole("group", { name: "Used by" })).toHaveCount(0);
    await dialog.locator('textarea[name="answer"]').fill("Alla cassa della scuola.");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(toast(page)).toHaveText(new RegExp(`^Verified answer saved at ${TIME}: in use from the next question wherever “${source.name}” is read\\.$`));
    // Read again as the server says: still open.
    await expect(shown(page).locator(".card", { has: page.getByRole("heading", { name: "Knowledge gaps" }) }).locator("table:not(details table) tr", { hasText: word })).toBeVisible();
    await expect(card.locator("details.gaps-done tr", { hasText: word })).toHaveCount(0);
    await openPage(page, "overview");
    await openPage(page, "insights");
    await expect(open).toBeVisible();
  } finally {
    await adminApi(page, "DELETE", `/sources/${source.id}`);
  }
});

test("a reply corrected into knowledge its assistant does not read keeps «Correct this answer», and the toast says why", async ({ page, baseURL }) => {
  const word = unique();
  const question = `Quando apre la piscina ${word}?`;
  const source = await adminApi(page, "POST", "/sources", { name: `Unread answers ${word}`, type: "answers", url: null, access: ["public"], maxPages: 1 });
  try {
    await askAsVisitor(page, baseURL, question);
    await signIn(page);
    await openPage(page, "conversations");
    const openTranscript = async () => {
      await page.getByRole("button", { name: question }).first().click();
      const reply = page.locator("dialog[open]").last().locator(".msg").nth(1);
      await expect(reply).toBeVisible();
      return reply;
    };
    let reply = await openTranscript();
    await reply.getByRole("button", { name: "Correct this answer" }).click();
    const dialog = page.getByRole("dialog", { name: "Save as verified answer" });
    await dialog.getByLabel("Save in").selectOption({ label: source.name });
    // The assistant that replied is ticked: left out here, so it will not read the answer.
    const [assistant] = await adminApi(page, "GET", "/assistants");
    await dialog.getByRole("checkbox", { name: assistant.name, exact: true }).uncheck();
    await dialog.locator('textarea[name="answer"]').fill("Dalle 9 alle 19.");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(toast(page)).toHaveText(new RegExp(`^Verified answer saved at ${TIME}, but no assistant reads “${source.name}” yet`));
    await expect(reply.getByRole("button", { name: "Correct this answer" })).toBeVisible();
    await expect(reply).not.toContainText(/Corrected on /);
    // Opened again, as the server says: not corrected.
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    reply = await openTranscript();
    await expect(reply.getByRole("button", { name: "Correct this answer" })).toBeVisible();
    await expect(reply).not.toContainText(/Corrected on /);
  } finally {
    await adminApi(page, "DELETE", `/sources/${source.id}`);
  }
});

test("Insights says every gap has an answer only when none is open, listed or not", async ({ page }) => {
  const now = new Date().toISOString();
  let open = 3;
  // The server's Insights with one gap listed, answered, and `open` gaps of the period still open.
  await page.route("**/v1/admin/insights?*", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    const answered = { question: "Dove si vota?", count: 2, lastAskedAt: now, gapKey: "ab12", assistantIds: [], answer: { sourceId: "src_none", answerId: "va_none", at: now } };
    await route.fulfill({ response, json: { ...json, quotesWithheld: false, knowledgeGaps: [answered], knowledgeGapsOpen: open } });
  });
  try {
    await signIn(page);
    await openPage(page, "insights");
    const card = shown(page).locator(".card", { has: page.getByRole("heading", { name: "Knowledge gaps" }) });
    await expect(card).toContainText("Gaps still open, asked less often: 3.");
    await expect(card.getByText("Every gap of this period has an answer.")).toBeHidden();
    open = 0;
    await openPage(page, "overview");
    await openPage(page, "insights");
    await expect(card.getByText("Every gap of this period has an answer.")).toBeVisible();
    await expect(card.getByText(/^Gaps still open/)).toBeHidden();
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
});

test("an Inbox view is said saved only once stored: the 31st, or one the browser refuses, keeps its name with the reason", async ({ page }) => {
  // Two channels, so the Inbox offers Filters, where «Save as a view» is, whatever other specs created.
  await page.route("**/v1/admin/widgets", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const list = await response.json();
    await route.fulfill({ response, json: [...list, { ...list[0], id: "00000000-0000-4000-8000-0000000000f1", name: "Second channel e2e" }] });
  });
  try {
    await signIn(page);
    await page.evaluate((w) => (location.hash = `#/inbox?q=${w}`), unique());
    await expect(shown(page).locator(".ib")).toBeVisible();
    const field = shown(page).getByRole("textbox", { name: "Name of the view" });
    const saveAs = async (name) => {
      if (!(await field.isVisible())) {
        const open = shown(page).getByRole("button", { name: "Save as a view" });
        if (!(await open.isVisible())) await shown(page).getByRole("button", { name: /^Filters/ }).click();
        await open.click();
      }
      await field.fill(name);
      await field.press("Enter");
    };
    const views = () => page.evaluate(() => {
      const key = Object.keys(localStorage).find((k) => k.startsWith("m-ai-a-admin-inbox-views:"));
      return key ? JSON.parse(localStorage.getItem(key)).map((v) => v.name) : [];
    });
    await saveAs("First view e2e");
    await expect(toast(page)).toHaveText("View saved.");
    // 30 views kept, the most a person keeps: a 31st is refused, said, and its name stays to save once one is removed.
    await page.evaluate(() => {
      const key = Object.keys(localStorage).find((k) => k.startsWith("m-ai-a-admin-inbox-views:"));
      const [first] = JSON.parse(localStorage.getItem(key));
      localStorage.setItem(key, JSON.stringify(Array.from({ length: 30 }, (_, i) => ({ ...first, name: `View ${i + 1} e2e` }))));
    });
    await saveAs("Thirty-first view e2e");
    await expect(toast(page)).toHaveText("You have 30 views: remove one before saving another.");
    await expect(field).toHaveValue("Thirty-first view e2e");
    await expect(field).toBeFocused();
    expect(await views()).not.toContain("Thirty-first view e2e");
    expect(await views()).toHaveLength(30);
    // A browser that keeps no more (storage full or off): not said saved, the name kept.
    await page.evaluate(() => {
      const key = Object.keys(localStorage).find((k) => k.startsWith("m-ai-a-admin-inbox-views:"));
      localStorage.setItem(key, JSON.stringify(JSON.parse(localStorage.getItem(key)).slice(0, 29)));
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) {
        if (String(k).startsWith("m-ai-a-admin-inbox-views:")) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
        return set.call(this, k, v);
      };
    });
    await field.press("Enter");
    await expect(toast(page)).toHaveText("The view could not be saved: this browser keeps no more data for the console.");
    await expect(field).toHaveValue("Thirty-first view e2e");
    expect(await views()).not.toContain("Thirty-first view e2e");
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
});

test("a dialog takes no changes while it saves, so nothing typed meanwhile is lost when it closes", async ({ page }) => {
  const name = `Held dialog e2e ${unique()}`;
  const assistant = await adminApi(page, "POST", "/assistants", { name });
  let release = () => {};
  try {
    await signIn(page);
    await openPage(page, "assistants");
    await page.locator("main tr", { hasText: name }).getByRole("button", { name: "Edit" }).click();
    const dlg = page.locator("dialog[open]");
    const field = dlg.getByRole("textbox", { name: "Name", exact: true });
    await field.fill(`${name} saved`);
    const held = new Promise((ok) => (release = ok));
    await page.route(new RegExp(`/v1/admin/assistants/${assistant.id}(\\?.*)?$`), async (route) => {
      if (route.request().method() !== "PATCH") return route.fallback();
      await held;
      await route.continue();
    });
    await dlg.getByRole("button", { name: "Save" }).click();
    // While the server has not answered: the text is read-only, the focus and the cursor stay, and typing changes nothing.
    await expect(field).toHaveAttribute("readonly", "");
    await field.click();
    await page.keyboard.press("End");
    await page.keyboard.type(" typed meanwhile");
    await expect(field).toHaveValue(`${name} saved`);
    release();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    expect((await adminApi(page, "GET", `/assistants/${assistant.id}`)).name).toBe(`${name} saved`);
  } finally {
    release();
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await adminApi(page, "DELETE", `/assistants/${assistant.id}`);
  }
});

test("a Team row shows one action and puts the others behind «⋯»", async ({ page }) => {
  const email = `row-actions-${Date.now()}@example.com`;
  const user = await adminApi(page, "POST", "/users", { email, name: "Row actions e2e", role: "viewer" });
  try {
    await signIn(page);
    await openPage(page, "team");
    const person = page.getByRole("row").filter({ hasText: email });
    // In its actions, the main one and «⋯», nothing else to read across (Details shows on a phone only). The role's
    // cell has a sites button too once there is more than one site.
    await expect(person.getByRole("button", { name: /^(Send set-password link|New link)$/ })).toBeVisible();
    await expect(person.getByRole("cell").last().locator("button:visible")).toHaveCount(2);
    await person.getByRole("button", { name: "More actions for Row actions e2e" }).click();
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem", { name: "Disable" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Remove" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
  } finally {
    await adminApi(page, "DELETE", `/users/${user.id}`);
  }
});

test("a menu taller than a short screen scrolls to the item the keyboard reaches, and stays open while it scrolls", async ({ page }) => {
  const email = `short-menu-${Date.now()}@example.com`;
  const user = await adminApi(page, "POST", "/users", { email, name: "Short menu e2e", role: "viewer" });
  try {
    await signIn(page);
    await openPage(page, "team");
    // A screen lower than the menu (a phone held sideways with large text): the menu scrolls inside its 8 px margins.
    await page.setViewportSize({ width: 1280, height: 64 });
    const more = page.getByRole("button", { name: "More actions for Short menu e2e" });
    await more.focus();
    await page.keyboard.press("ArrowUp");
    const menu = page.getByRole("menu");
    const items = menu.getByRole("menuitem");
    await expect(items.last()).toBeFocused();
    expect(await menu.evaluate((m) => m.scrollHeight > m.clientHeight + 1), "the menu is taller than the screen").toBe(true);
    const whole = (item) => item.evaluate((el) => {
      const box = el.closest("[role=menu]").getBoundingClientRect();
      const r = el.getBoundingClientRect();
      return r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5;
    });
    expect(await whole(items.last()), "the last item, reached with ↑, shows whole").toBe(true);
    await page.keyboard.press("Home");
    await expect(items.first()).toBeFocused();
    expect(await whole(items.first()), "the first item, reached with Home, shows whole").toBe(true);
    // Its own scroll keeps it open; the page's closes it (its button would be elsewhere).
    await menu.evaluate((m) => new Promise((ok) => {
      // The page's listener (capture) has run once the menu's own scroll event reaches it.
      m.addEventListener("scroll", ok, { once: true });
      m.scrollTop = m.scrollTop > 0 ? 0 : m.scrollHeight;
    }));
    await expect(menu).toBeVisible();
    await page.evaluate(() => document.dispatchEvent(new Event("scroll")));
    await expect(menu).toBeHidden();
    await expect(more).toBeFocused();
  } finally {
    await adminApi(page, "DELETE", `/users/${user.id}`);
  }
});

/** Requests to `pattern` with `method` held until `answer()`; `bodies` gets what each sent. */
async function holdRequests(page, pattern, method, reply = (route) => route.fallback()) {
  const waiting = [];
  const bodies = [];
  await page.route(pattern, async (route) => {
    if (route.request().method() !== method) return route.fallback();
    bodies.push(route.request().postDataJSON());
    await new Promise((resolve) => waiting.push(resolve));
    return reply(route);
  });
  return { bodies, answer: () => waiting.shift()?.(), release: () => waiting.splice(0).forEach((go) => go()) };
}

test("the name people see, changed while it saves on My account, keeps what was typed since, to save", async ({ page }) => {
  const held = await holdRequests(page, "**/v1/admin/me/public-name", "PUT", (route) => {
    const { publicName } = route.request().postDataJSON();
    return route.fulfill({ json: { publicName, visitorName: publicName } });
  });
  try {
    // A person: an admin key has no account, so My account shows no name to set.
    await signInAs(page, "admin");
    await page.evaluate(() => (location.hash = "#/account"));
    await expect(shown(page)).toHaveAttribute("data-route", /^#\/account/);
    const form = shown(page).locator("form", { has: page.locator('input[name="publicName"]') });
    const input = form.locator('input[name="publicName"]');
    await input.fill("Anna");
    await form.getByRole("button", { name: "Save" }).click();
    await expect.poll(() => held.bodies.length).toBe(1);
    await input.fill("Anna Bianchi");
    held.answer();
    await expect(toast(page)).toHaveText(new RegExp(`^Saved at ${TIME}$`));
    // Not drawn again with the name saved: what was typed since stays, and leaving asks.
    await expect(input).toHaveValue("Anna Bianchi");
    expect(held.bodies).toEqual([{ publicName: "Anna" }]);
    await page.locator('.nav [data-view="team"]').click();
    const ask = page.getByRole("dialog", { name: "Save your changes before leaving?" });
    await expect(ask).toBeVisible();
    await ask.getByRole("button", { name: "Leave without saving" }).click();
  } finally {
    held.release();
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
});

test("a logo removed while the console look saves stays to save, and the next save sends it", async ({ page }) => {
  const logo = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
  const before = (await adminApi(page, "GET", "/settings")).brand;
  await adminApi(page, "PATCH", "/settings", { brand: { logo } });
  const held = await holdRequests(page, "**/v1/admin/settings", "PATCH");
  try {
    await signIn(page);
    await openPage(page, "settings");
    const look = shown(page).locator("form.brand-form");
    const status = look.locator(".save-bar .save-status");
    await look.locator('input[name="brand.name"]').fill(`Sportello ${unique()}`);
    await look.locator('.save-bar button[type="submit"]').click();
    await expect.poll(() => held.bodies.length).toBe(1);
    await look.getByRole("button", { name: "Remove logo" }).click();
    held.answer();
    await expect(toast(page)).toHaveText("Saved. The console now uses this look. Changes made since are not saved yet.");
    await expect(status).toHaveText("Unsaved changes");
    expect(held.bodies[0].brand).not.toHaveProperty("logo");
    // The logo removed meanwhile goes with the next save.
    await look.locator('.save-bar button[type="submit"]').click();
    await expect.poll(() => held.bodies.length).toBe(2);
    held.answer();
    await expect(status).toHaveText(new RegExp(`^Saved at ${TIME}$`));
    expect(held.bodies[1].brand.logo).toBeNull();
  } finally {
    held.release();
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await adminApi(page, "PATCH", "/settings", { brand: { name: before.name ?? null, subtitle: before.subtitle ?? null, logo: before.logo ?? null } });
  }
});

test("the Passwords card keeps a box changed while it saves: the card is not drawn again over it", async ({ page }) => {
  let off = false;
  let readAfter = 0;
  // Single sign-on set up and its owner linked, so passwords may be turned off; the server is not asked to.
  await page.route("**/v1/admin/sso", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const json = await response.json();
    return route.fulfill({ response, json: { ...json, enabled: true, ownerLinked: true, updatedAt: json.updatedAt ?? new Date().toISOString() } });
  });
  const held = await holdRequests(page, "**/v1/admin/settings", "PATCH", (route) => ((off = true), route.fulfill({ json: {} })));
  await page.route("**/v1/admin/settings", async (route) => {
    if (route.request().method() !== "GET" || !off) return route.fallback();
    readAfter++;
    const response = await route.fetch();
    return route.fulfill({ response, json: { ...(await response.json()), localPasswords: false } });
  });
  try {
    await signIn(page);
    await openPage(page, "team");
    const card = shown(page).locator(".card", { has: page.getByRole("heading", { name: "Passwords" }) });
    const allow = card.getByRole("checkbox", { name: "Allow passwords in this organization" });
    await expect(allow).toBeChecked();
    await allow.uncheck();
    await card.locator('.save-bar button[type="submit"]').click();
    await page.locator("dialog[open]", { hasText: "Turn passwords off?" }).getByRole("button", { name: "Turn off" }).click();
    await expect.poll(() => held.bodies.length).toBe(1);
    // Ticked again while it saves: that stays, unsaved, and the page is not read again over it.
    await allow.check();
    held.answer();
    await expect(toast(page)).toHaveText("Passwords are off.");
    await page.waitForTimeout(1500);
    expect(readAfter).toBe(0);
    await expect(allow).toBeChecked();
    await expect(card.locator(".save-bar .save-status")).toHaveText("Unsaved changes");
    expect(held.bodies).toEqual([{ localPasswords: false }]);
  } finally {
    held.release();
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
});

test("the answers editor, changed while it saves, is compared with what was saved: typed back to it, nothing is left", async ({ page }) => {
  const source = await adminApi(page, "POST", "/sources", { name: `Editor answers ${unique()}`, type: "answers", url: null, access: ["public"], maxPages: 1 });
  const question = `Come si rinnova la tessera ${unique()}?`;
  await adminApi(page, "PUT", `/sources/${source.id}/answers`, { question, answer: "The first answer." });
  try {
    await signIn(page);
    await openPage(page, "knowledge");
    await page.locator("tr", { hasText: source.name }).first().getByRole("button", { name: "Answers", exact: true }).click();
    const dlg = page.getByRole("dialog", { name: new RegExp(`Verified answers: ${source.name}`) });
    await dlg.locator("tr", { hasText: question }).getByRole("button", { name: "Edit" }).click();
    const held = await holdRequests(page, `**/v1/admin/sources/${source.id}/answers`, "PUT");
    const text = dlg.locator('[name="answer"]');
    const status = dlg.locator(".save-bar .save-status");
    await text.fill("Saved once here.");
    await dlg.getByRole("button", { name: "Save answer" }).click();
    await expect.poll(() => held.bodies.length).toBe(1);
    await text.fill("Typed meanwhile.");
    held.answer();
    await expect(toast(page)).toHaveText(/^Verified answer saved/);
    await expect(status).toHaveText("Unsaved changes");
    // Back to what was saved: nothing left to save. Back to the text as opened: that is a change now.
    await text.fill("Saved once here.");
    await expect(status).not.toHaveText("Unsaved changes");
    await text.fill("The first answer.");
    await expect(status).toHaveText("Unsaved changes");
    held.release();
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await adminApi(page, "DELETE", `/sources/${source.id}`);
  }
});
