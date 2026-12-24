import { allowConsoleError, expect, expectAccessible, openPage, seed, signIn, test, withTestDatabase } from "./helpers.js";

// Channels (1.0.52) in the console, with the simulator: no outside account and no model (extractive answers).
// A channel starts off, is switched on from its form, answers what is written in Try it with its sources, and a
// request for a person reaches the Inbox marked with the channel.

const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
const unique = (name) => `${name} ${Date.now().toString(36)}`;

test("a simulator channel starts off, is switched on, answers in Try it and passes a request for a person to the Inbox", async ({ page, request }) => {
  // The whole path of a channel, with the waits of its worker (2 s of quiet before a question).
  test.setTimeout(120_000);
  const name = unique("Simulator e2e");
  await signIn(page);
  await openPage(page, "channels");
  await expect(page.locator("section.page:not(.pending)")).toContainText("A new channel is off until you switch it on.");

  await page.getByRole("button", { name: "New channel" }).click();
  const create = page.locator("dialog[open]");
  await create.locator('input[name="name"]').fill(name);
  await create.locator('select[name="provider"]').selectOption("simulator");
  // The channel made here goes at the end, also when a check fails: the next tests count the channels.
  try {
    await create.getByRole("button", { name: "Create" }).click();

    // The connection form opens on the new channel, off.
    const form = page.locator("dialog[open]");
    await expect(form.locator(".top h2")).toHaveText(`Edit ${name}`);
    await expect(form.locator(".badge", { hasText: /^Switched off$/ })).toBeVisible();
    await expect(form).toContainText("Waiting for the first message (after switching on).");
    await form.locator('input[name="privacyUrl"]').fill("https://www.example.com/privacy");
    await form.getByRole("button", { name: "Switch on" }).click();
    await expect(page.locator("dialog[open] .badge", { hasText: /^On$/ })).toBeVisible();
    await expect(page.locator("dialog[open]")).toContainText("Waiting for the first message: write to the channel from a phone.");
    await expectAccessible(page, { include: "dialog[open]" });
    await page.locator("dialog[open]").getByRole("button", { name: "Close" }).first().click();

    // The list shows it on, with Try it.
    const row = page.locator("tr", { hasText: name });
    await expect(row.locator(".badge", { hasText: /^On$/ })).toBeVisible();
    await row.getByRole("button", { name: "Try it" }).click();
    const tryIt = page.locator("dialog[open]");
    await tryIt.locator('input[name="from"]').fill("+390000000777");
    await tryIt.locator('input[name="text"]').fill("How do I embed the assistant on a website?");
    await tryIt.getByRole("button", { name: "Send", exact: true }).click();
    // The first answer of a conversation opens with the AI notice and the privacy notice, and lists its sources.
    const answer = tryIt.locator(".sim-out").first();
    await expect(answer).toContainText("Privacy notice: https://www.example.com/privacy", { timeout: 20_000 });
    await expect(answer).toContainText("Sources");
    await expect(answer).toContainText(/1\. Embedding the assistant on a website/);
    // The next message can be written while the answers are read.
    await expect(tryIt.locator('input[name="text"]')).toBeEnabled();

    // Only asking for a person: the card at once, with its options as buttons; Yes sends the request.
    await tryIt.locator('input[name="text"]').fill("I want to talk to a person");
    await tryIt.getByRole("button", { name: "Send", exact: true }).click();
    const yes = tryIt.locator(".sim-choices button", { hasText: "Yes, talk to a person" });
    await expect(yes).toBeVisible({ timeout: 20_000 });
    await yes.click();
    await expect(tryIt.locator(".sim-choices button", { hasText: "Cancel the request" })).toBeVisible({ timeout: 20_000 });
    await tryIt.getByRole("button", { name: "Close" }).first().click();

    // In the Inbox, for those who may reply, the person's number (spaced for reading) is the row's name, with the
    // channel's mark before what they asked; the header names the channel once, here in the channel's own name.
    await openPage(page, "inbox");
    const item = page.locator(".ib-item", { hasText: "I want to talk to a person" }).filter({ has: page.locator(".ib-chan", { hasText: "Simulator" }) });
    await expect(item.first()).toBeVisible();
    await expect(item.first().locator(".ib-title")).toHaveText("+39 000 000 0777");
    await item.first().locator(".ib-open").click();
    await expect(page.locator(".ib-head-person")).toHaveText("+39 000 000 0777");
    await expect(page.locator(".ib-head")).toContainText(name);

    // Off again: the list says so and the readiness check names it.
    await openPage(page, "channels");
    await page.locator("tr", { hasText: name }).getByRole("button", { name: "Switch off" }).click();
    await page.locator("dialog[open]").getByRole("button", { name: "Switch off" }).click();
    await expect(page.locator("tr", { hasText: name }).locator(".badge", { hasText: /^Switched off$/ })).toBeVisible();
    const list = await (await request.get("/v1/admin/channels", { headers: headers() })).json();
    const id = list.items.find((x) => x.widget.name === name).widget.id;
    const readiness = await (await request.get(`/v1/admin/widgets/${id}/readiness`, { headers: headers() })).json();
    expect(readiness.items.find((i) => i.id === "channel")).toMatchObject({ state: "todo", reason: "off", fix: { page: "channels", id } });
  } finally {
    const left = (await (await request.get("/v1/admin/channels", { headers: headers() })).json()).items.find((x) => x.widget.name === name);
    if (left) await request.delete(`/v1/admin/widgets/${left.widget.id}`, { headers: headers() });
  }
});

test("a refused switch-on shows in the list once the form closes, and leaves nothing unsaved", async ({ page, request }) => {
  const [assistant] = await (await request.get("/v1/admin/assistants", { headers: headers() })).json();
  const name = unique("Telegram refused");
  const created = await request.post("/v1/admin/widgets", { headers: headers(), data: { kind: "channel", name, assistantId: assistant.id, defaultLocale: "en" } });
  expect(created.status()).toBe(201);
  const id = (await created.json()).widget.id;
  try {
    expect((await request.put(`/v1/admin/widgets/${id}/channel`, { headers: headers(), data: { provider: "telegram", settings: {} } })).status()).toBe(200);
    await signIn(page);
    await openPage(page, "channels");
    const row = page.locator("tr", { hasText: name });
    await expect(row).toContainText("Off: fields to fill in");
    await row.getByRole("button", { name: "Set up" }).click();
    const form = page.locator("dialog[open]");
    await form.locator('input[name="secrets.botToken"]').fill("000000:e2e-not-a-token");
    // This server's address is http://: Telegram's register refuses it before calling anything.
    const registered = page.waitForResponse((r) => r.url().includes(`/widgets/${id}/channel/register`));
    await form.getByRole("button", { name: "Switch on" }).click();
    expect((await (await registered).json()).code).toBe("not_https");
    await form.locator(".top").getByRole("button", { name: "Close" }).click();
    // The switch-on saved the form: closing asks nothing, and the list shows what was saved and the refusal.
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await expect(row).not.toContainText("fields to fill in");
    await expect(row).toContainText("Last error");
    await expect(row).toContainText("did not take this server's address");
  } finally {
    // In the database: deleting it through the API would ask Telegram about the bot's address.
    await withTestDatabase((sql) => sql`DELETE FROM widgets WHERE id = ${id}`);
  }
});

test("a test message's recipient is no unsaved change: closing asks nothing, while a setting typed still asks", async ({ page, request }) => {
  const [assistant] = await (await request.get("/v1/admin/assistants", { headers: headers() })).json();
  const name = unique("Simulator unsaved");
  const created = await request.post("/v1/admin/widgets", { headers: headers(), data: { kind: "channel", name, assistantId: assistant.id, defaultLocale: "en" } });
  expect(created.status()).toBe(201);
  const id = (await created.json()).widget.id;
  try {
    expect((await request.put(`/v1/admin/widgets/${id}/channel`, { headers: headers(), data: { provider: "simulator", settings: {} } })).status()).toBe(200);
    await signIn(page);
    await openPage(page, "channels");
    const row = page.locator("tr", { hasText: name });
    const form = page.locator("dialog[open]");
    const close = () => form.first().locator(".top").getByRole("button", { name: "Close" }).click();
    // Only the recipient typed (nothing sent): Close closes the form at once.
    await row.getByRole("button", { name: "Set up" }).click();
    await form.getByText("Send a test message").click();
    await form.locator('input[name="testTo"]').fill("+390000000002");
    await close();
    await expect(form).toHaveCount(0);
    // A setting typed too: Close asks first.
    await row.getByRole("button", { name: "Set up" }).click();
    await form.getByText("Send a test message").click();
    await form.locator('input[name="testTo"]').fill("+390000000002");
    await form.locator('input[name="privacyUrl"]').fill("https://www.example.com/privacy");
    await close();
    const ask = form.last();
    await expect(ask).toContainText("Save your changes before leaving?");
    await ask.getByRole("button", { name: "Leave without saving" }).click();
    await expect(form).toHaveCount(0);
  } finally {
    await withTestDatabase((sql) => sql`DELETE FROM widgets WHERE id = ${id}`);
  }
});

test("the overview's lines for a channel open the channel, one channel not ready at its readiness check, several Channels; the websites have their own line", async ({ page, request }) => {
  const [assistant] = await (await request.get("/v1/admin/assistants", { headers: headers() })).json();
  const name = unique("Overview channel");
  const site = unique("Overview site");
  const created = await request.post("/v1/admin/widgets", { headers: headers(), data: { kind: "channel", name, assistantId: assistant.id, defaultLocale: "en" } });
  expect(created.status()).toBe(201);
  const id = (await created.json()).widget.id;
  const made = await request.post("/v1/admin/widgets", { headers: headers(), data: { name: site, assistantId: assistant.id, allowedOrigins: ["https://www.example.com"] } });
  expect(made.status()).toBe(201);
  const siteId = (await made.json()).widget.id;
  let second;
  /** The widgets with a blocking readiness item, as the overview reads them. */
  const notReady = async () => (await (await request.get("/v1/admin/readiness?tz=UTC", { headers: headers() })).json()).items.filter((w) => !w.ready);
  try {
    // On the simulator and off, as every new channel: paused, and a blocking readiness item. The website widget paused too.
    expect((await request.put(`/v1/admin/widgets/${id}/channel`, { headers: headers(), data: { provider: "simulator", settings: {} } })).status()).toBe(200);
    expect((await request.post(`/v1/admin/widgets/${siteId}/pause`, { headers: headers(), data: { mode: "notice" } })).status()).toBe(200);
    for (const w of [id, siteId]) expect((await (await request.get(`/v1/admin/widgets/${w}/readiness`, { headers: headers() })).json()).ready).toBe(false);
    await signIn(page);
    const form = page.locator("dialog[open]");
    const close = async () => {
      await form.locator(".top").getByRole("button", { name: "Close" }).click();
      await expect(form).toHaveCount(0);
    };
    const line = async (text) => {
      await openPage(page, "overview");
      return page.locator(".attention li", { hasText: text });
    };

    // Off: named as a channel, with what people who write get; it opens the channel at its settings.
    const off = await line(`Channel off: ${name}`);
    await expect(off).toContainText(/Off since .+ by .+\. People who write are told that the assistant is paused\./);
    await off.getByRole("link").click();
    await expect(page).toHaveURL(/#\/channels$/);
    await expect(form.locator(".top h2")).toHaveText(`Edit ${name}`);
    await expect(form.locator("legend", { hasText: "State" })).toBeInViewport();
    await close();
    // Switched off by nobody named, and hidden: said so, without "by".
    await withTestDatabase((sql) => sql`UPDATE widgets SET paused_by = NULL, pause_mode = 'hide' WHERE id = ${id}`);
    const hidden = (await line(`Channel off: ${name}`)).locator(".small");
    await expect(hidden).toHaveText(/^Off since [^]+\. People who write get no reply\.$/);
    await expect(hidden).not.toContainText(" by ");

    // The only channel not ready: one line of its own (not under the websites), naming it and opening it at its readiness
    // check, which has the focus, with the first item (the channel's own) wholly in view once they are listed.
    expect((await notReady()).filter((w) => w.widgetKind === "channel").map((w) => w.widgetId)).toEqual([id]);
    const one = await line("channel to finish before going live");
    await expect(one.locator(".badge")).toHaveText("1");
    await expect(one.locator(".small")).toHaveText(name);
    await expect(one.getByRole("link")).toHaveAttribute("href", `#/channels?readiness=${encodeURIComponent(id)}`);
    await one.getByRole("link").click();
    await expect(page).toHaveURL(/#\/channels$/);
    await expect(form.locator(".top h2")).toHaveText(`Edit ${name}`);
    const heading = form.locator("h3.rd-heading");
    await expect(heading).toBeFocused();
    const item = form.locator('[data-check="channel"]');
    await expect(item).toContainText("The channel is off");
    await expect(heading).toBeInViewport();
    await expect(item).toBeInViewport({ ratio: 1 });
    await expect(form.locator(".rd-box")).not.toHaveAttribute("style", /min-height/);
    await close();
    // The check cannot be read: its error stays under the heading, which does not move down.
    const check = `**/v1/admin/widgets/${id}/readiness?*`;
    await page.route(check, (route) => route.fulfill({ status: 500, json: { error: { code: "internal", message: "Internal error" } } }));
    allowConsoleError(page, /status of 500 .*\/readiness\?/);
    await (await line("channel to finish before going live")).getByRole("link").click();
    await expect(heading).toBeFocused();
    await expect(form.locator(".rd-box")).not.toHaveAttribute("aria-busy");
    expect(await heading.evaluate((h) => h.getBoundingClientRect().top - h.closest(".dlg-body").getBoundingClientRect().top)).toBeLessThan(8);
    await page.unroute(check);
    await close();
    // Two channels not ready: one line names both and opens Channels.
    const other = unique("Overview channel two");
    const made2 = await request.post("/v1/admin/widgets", { headers: headers(), data: { kind: "channel", name: other, assistantId: assistant.id, defaultLocale: "en" } });
    expect(made2.status()).toBe(201);
    second = (await made2.json()).widget.id;
    const two = await line("channels to finish before going live");
    await expect(two.locator(".badge")).toHaveText("2");
    await expect(two.locator(".small")).toContainText(name);
    await expect(two.locator(".small")).toContainText(other);
    await expect(two.getByRole("link")).toHaveAttribute("href", "#/channels");
    await two.getByRole("link").click();
    await expect(page).toHaveURL(/#\/channels$/);
    await expect(page.locator(".nav [data-view=\"channels\"]")).toHaveAttribute("aria-current", "page");
    await expect(form).toHaveCount(0);

    // A website widget, as before: its settings in Widgets, and its readiness.
    const paused = await line(`Widget paused: ${site}`);
    await expect(paused).toContainText("Visitors see that the chat is paused");
    await paused.getByRole("link").click();
    await expect(page).toHaveURL(/#\/widgets$/);
    await expect(form.locator(".top h2")).toHaveText("Edit widget");
    await expect(form.locator(".top .dlg-sub")).toHaveText(site);
    await close();
    // Its line counts the websites only, never a channel, and opens Widgets: at the readiness check when it is the only one.
    const sites = (await notReady()).filter((w) => w.widgetKind !== "channel");
    expect(sites.map((w) => w.widgetId)).toContain(siteId);
    const website = await line(sites.length === 1 ? "widget to finish before going live" : "widgets to finish before going live");
    await expect(website.locator(".badge")).toHaveText(String(sites.length));
    await expect(website.locator(".small")).toContainText(site);
    await expect(website.locator(".small")).not.toContainText("Overview channel");
    await expect(website.getByRole("link")).toHaveAttribute("href", sites.length === 1 ? `#/widgets?readiness=${encodeURIComponent(siteId)}` : "#/widgets");
    await website.getByRole("link").click();
    await expect(page).toHaveURL(/#\/widgets$/);
    if (sites.length === 1) {
      await expect(form.locator(".top h2")).toHaveText("Readiness check");
      await expect(form.locator(".top .dlg-sub")).toHaveText(site);
      await close();
    }
  } finally {
    for (const w of [id, siteId, second].filter(Boolean)) await request.delete(`/v1/admin/widgets/${w}`, { headers: headers() });
  }
});

test("New channel, given up while it waits for the installation's languages (the page was left), opens nothing", async ({ page }) => {
  await signIn(page);
  // The languages are read once per page: unanswered until New channel asks, and then slow.
  let release;
  const released = new Promise((resolve) => (release = resolve));
  let asked = false;
  let slow = false;
  await page.route("**/v1/admin/defaults", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    if (!slow) return route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "not yet" } } });
    asked = true;
    await released;
    await route.continue();
  });
  allowConsoleError(page, /status of 503 .*\/v1\/admin\/defaults$/);
  await page.reload();
  await openPage(page, "channels");
  slow = true;
  await page.getByRole("button", { name: "New channel" }).click();
  await expect.poll(() => asked).toBe(true);
  // A page that does not read the languages itself (Widgets would wait for the same read).
  await openPage(page, "actions");
  const answered = page.waitForResponse((r) => r.url().endsWith("/v1/admin/defaults"));
  release();
  await answered;
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)));
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});
