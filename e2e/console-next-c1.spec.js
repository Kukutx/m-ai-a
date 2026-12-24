// The new console's Overview, Conversations and Insights (React, preview at /console/), against the server with
// CONSOLE_PREVIEW on (e2e/preview.js). The Overview as the classic one's scenarios in console.spec.js: the period's
// figures with their change, a visitor waiting, what needs a person (one line per kind of problem), the health report
// for the period, the export as a spreadsheet, and the widgets not ready with their lists. On a laptop (1440, English, light) and a phone (390, Italian, browser
// text at 125 %, dark). Each screen: no sideways scrolling, no serious axe finding (WCAG 2.2 AA); the keyboard reaches
// every control in order, each with a visible focus ring.
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import { allowConsoleError, consolePages, expect, nextKeyField, seed, test } from "./helpers.js";
import { preview } from "./preview.js";

const key = () => seed(preview.state).adminKey;

/**
 * A link to a page goes where the page table says now: to the new console once the page moved, else to its classic
 * page, in a new tab. So a page moving breaks nothing here.
 */
async function expectPageLink(link, id, search = "") {
  const moved = consolePages().find((p) => p.id === id)?.built;
  await expect(link).toHaveAttribute("href", moved ? `/console/${id}${search}` : `/admin/#/${id}${search}`);
  if (moved) await expect(link).not.toHaveAttribute("target", "_blank");
  else await expect(link).toHaveAttribute("target", "_blank");
}

/** A visitor of the demo widget asks a question (answered from the built-in knowledge) and, with `person`, asks for a person. */
async function visitor(request, baseURL, question, { person = false } = {}) {
  const headers = { origin: baseURL };
  const post = async (path, data, token) => {
    const res = await request.post(path, { headers: { ...headers, ...(token ? { authorization: `Bearer ${token}` } : {}) }, data });
    expect(res.ok(), `${path}: ${await res.text()}`).toBe(true);
    return res.json();
  };
  const { token } = await post("/v1/sessions", { widgetId: seed(preview.state).widgetId, anonymousId: `e2e-overview-${Date.now()}-${Math.random().toString(36).slice(2, 9)}` });
  const conversation = await post("/v1/conversations", {}, token);
  const { run } = await post(`/v1/conversations/${conversation.id}/runs`, { content: question }, token);
  await expect
    .poll(async () => (await (await request.get(`/v1/runs/${run.id}`, { headers: { ...headers, authorization: `Bearer ${token}` } })).json()).status, { timeout: 20_000 })
    .not.toMatch(/^(queued|running)$/);
  if (person) await post(`/v1/conversations/${conversation.id}/handoff`, { reason: "a question for the office" }, token);
}

/** Nobody waits for a person: a try of these tests that failed later on leaves its visitor waiting for the next one. */
async function nobodyWaiting(request) {
  const headers = { authorization: `Bearer ${key()}` };
  const { items } = await (await request.get("/v1/admin/conversations?handoff=waiting&limit=100", { headers })).json();
  for (const { id } of items) expect((await request.post(`/v1/admin/conversations/${id}/release`, { headers, data: {} })).ok()).toBe(true);
}

async function signIn(page, path = "/console/overview") {
  await page.goto(path);
  const field = await nextKeyField(page);
  await field.fill(key());
  await field.press("Enter");
}

async function expectScreenOk(page, only) {
  // Read once settled: a dialog fading in is part transparent, and its colours would be measured half-way.
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity).map((a) => a.finished.catch(() => {}))));
  const axe = new AxeBuilder({ page });
  if (only) axe.include(only);
  const { violations } = await axe.withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  const serious = violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.help} — ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(", ")}`);
  expect(serious, "accessibility violations").toEqual([]);
  // One main, landmarks not nested: whatever impact axe gives them.
  expect(violations.filter((v) => v.id.startsWith("landmark")).map((v) => v.id), "landmarks").toEqual([]);
  const sideways = await page.evaluate(() => document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth);
  expect(sideways, "the page scrolls sideways").toBeLessThanOrEqual(0);
}

/**
 * The same with a window open, on a screen tall enough for all of it: in a lower one its content scrolls under its
 * footer, and a tick box cut there to a line of pixels is measured as too near the one above it, wherever the scrolling
 * happens to stop (the more assistants the database has, the lower they go).
 */
async function expectWindowOk(page) {
  const size = page.viewportSize();
  await page.setViewportSize({ ...size, height: 2000 });
  await expectScreenOk(page);
  await page.setViewportSize(size);
}

/** Tab from the page's title through the page: every stop in the main area, on screen, with a visible focus ring. */
async function keyboardWalk(page) {
  await page.getByRole("heading", { level: 1 }).focus();
  const stops = [];
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press("Tab");
    const inMain = await page.evaluate(() => Boolean(document.activeElement?.closest("#main")));
    if (!inMain) break;
    // The ring eases in (transition): read once settled.
    await expect
      .poll(() =>
        page.evaluate(() => {
          const el = document.activeElement;
          const s = getComputedStyle(el);
          return (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) || (s.boxShadow !== "none" && s.boxShadow !== "");
        }),
      )
      .toBe(true);
    const stop = await page.evaluate(() => {
      const el = document.activeElement;
      el.scrollIntoView({ block: "nearest" });
      const r = el.getBoundingClientRect();
      return { name: (el.getAttribute("aria-label") ?? el.labels?.[0]?.textContent ?? el.textContent ?? "").replace(/\s+/g, " ").trim(), shown: r.width > 0 && r.height > 0 };
    });
    expect(stop.shown, stop.name).toBe(true);
    stops.push(stop.name);
  }
  return stops;
}

test.describe("the Overview in the new console", () => {
  test.describe.configure({ mode: "serial" });

  test("a laptop: figures, a visitor waiting, what needs a person, the period, the health report and the export", async ({ page, request, baseURL }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: "light" });
    await nobodyWaiting(request);
    await visitor(request, baseURL, "How do I add the assistant to my website?");
    await visitor(request, baseURL, "What does the assistant do with my data?");
    await visitor(request, baseURL, "Can a person help me with my invoice?", { person: true });

    await signIn(page);
    await expect(page.getByRole("heading", { name: "Overview", level: 1 })).toBeVisible();
    await expect(page).toHaveURL(/\/console\/overview$/);
    // The menu marks the page as here, not in the classic console.
    await expect(page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
    // One main landmark, the page's content: the first Tab offers to skip to it.
    await expect(page.getByRole("main")).toHaveCount(1);
    const firstStop = await page.evaluate(() => document.querySelector("a[href], button, input, select, textarea, [tabindex]:not([tabindex='-1'])")?.textContent);
    expect(firstStop).toBe("Skip to content");
    await page.getByRole("link", { name: "Skip to content" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("main")).toBeFocused();

    // The welcome: the period in a sentence, the visitor waiting, and the way to them.
    const welcome = page.getByRole("heading", { level: 2, name: /^Good (morning|afternoon|evening)/ });
    await expect(welcome).toBeVisible();
    await expect(page.locator("#main")).toContainText(/In the last 7 days your assistants had \d+ conversations\./);
    await expect(page.locator("#main")).toContainText("1 visitor is waiting for a person.");
    const requests = page.getByRole("link", { name: /Go to the requests/ });
    await expectPageLink(requests, "inbox");

    // Five figures, each with its change against the previous period.
    const figures = page.getByRole("region", { name: "The period's figures" });
    // Each name links to where it is looked into: pages still in the classic console say so, and open a new tab.
    await expect(figures.locator('[data-slot="card-description"]')).toHaveText([/^Conversations/, /^Resolved by the assistant/, /^Handed to a person/, /^Questions without an answer/, /^Helpful ratings/]);
    await expectPageLink(figures.getByRole("link", { name: "Conversations", exact: true }), "conversations");
    // Insights with the period.
    await expectPageLink(figures.getByRole("link", { name: "Helpful ratings", exact: true }), "insights", "?days=7");
    await expect(figures).toContainText(/vs previous 7 days|none in the previous 7 days|no data for the previous 7 days/);

    // What needs a person: one line per kind; the visitor waiting first, with the way to the inbox.
    const attention = page.locator("li[data-kind]");
    await expect(page.locator('li[data-kind="waiting"]')).toContainText("1 visitor waiting for a person");
    const kinds = await attention.evaluateAll((els) => els.map((el) => el.dataset.kind));
    expect(new Set(kinds).size, "one line per kind of problem").toBe(kinds.length);

    // The widgets not ready, when there are: one line that opens their lists here.
    const notReady = page.locator('li[data-kind="readiness"]');
    if (await notReady.count()) {
      await notReady.getByRole("button").click();
      const dialog = page.getByRole("dialog", { name: "Widgets not ready" });
      await expect(dialog.getByRole("region").first()).toBeVisible();
      await expectScreenOk(page);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(notReady.getByRole("button")).toBeFocused();
    }

    // The conversations per day: one tab stop, the arrow keys read each day.
    const chart = page.getByRole("group", { name: /Conversations per day\. Use the arrow keys/ });
    await chart.focus();
    await page.keyboard.press("End");
    await expect(page.locator("#main [aria-live=polite]").filter({ hasText: /conversations \d+, resolved by the assistant \d+, handed to a person \d+\./ })).toHaveCount(1);

    await expectScreenOk(page);
    const stops = await keyboardWalk(page);
    for (const name of ["Export", "7 days", "Go to the requests", "Conversations", "Resolved by the assistant", "Helpful ratings"]) expect(stops.some((s) => s.startsWith(name)), `${name} in ${JSON.stringify(stops)}`).toBe(true);
    expect(stops.some((s) => s.startsWith("Conversations per day."))).toBe(true);

    // The overview's period as a CSV: a byte order mark, the header and one row per day (as the classic Overview's Export).
    await page.getByRole("button", { name: "Export" }).click();
    const exportDialog = page.getByRole("dialog", { name: "Export" });
    await expect(exportDialog).toContainText("Download the figures of these 7 days");
    const [download] = await Promise.all([page.waitForEvent("download"), exportDialog.getByRole("button", { name: "Download" }).click()]);
    expect(download.suggestedFilename()).toMatch(/^usage-\d{4}-\d{2}-\d{2}-\d{4}-\d{2}-\d{2}-day-organisation\.csv$/);
    const bytes = readFileSync(await download.path());
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(bytes.subarray(3).toString("utf8").split("\r\n")[0]).toMatch(/^bucket,bucket_start,bucket_end,organisation_id,organisation_name,conversations,/);
    await expect(exportDialog).toBeHidden();

    // Another period: the address keeps it, and the health report is of that period.
    await page.getByRole("radio", { name: "90 days" }).click();
    await expect(page).toHaveURL(/\/console\/overview\?days=90$/);
    await expect(page.getByRole("region", { name: "Health and forecast" })).toContainText("Last 90 days");
    await expect(page.locator("#main")).toContainText(/In the last 90 days your assistants had/);
    // The figures of usage and health are on Usage, for the same period.
    await page.getByRole("link", { name: "Answers, speed, daily budgets and storage are on Usage." }).click();
    // The new page's title takes the focus.
    await expect(page.getByRole("heading", { name: "Usage", level: 1 })).toBeFocused();
    await expect(page).toHaveURL(/\/console\/usage\?days=90$/);
    await page.goBack();
    await expect(page.getByRole("heading", { name: "Overview", level: 1 })).toBeVisible();

    // The models behind each type, by the name people see, folded as in the classic console.
    await page.getByText("Model types", { exact: true }).click();
    await expect(page.getByRole("list", { name: "Model types" }).or(page.getByRole("table", { name: "Model types" })).first()).toContainText("Standard");
    await expectScreenOk(page);
  });

  test("the not-ready lists: when the line that opened them went away meanwhile, Esc gives the focus to the card's title", async ({ page, request }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    const admin = { authorization: `Bearer ${key()}` };
    const { assistantId } = await (await request.get(`/v1/admin/widgets/${seed(preview.state).widgetId}`, { headers: admin })).json();
    // A channel of its own: not ready, so it has a line of its own, which goes once the channel leaves the list.
    const created = await request.post("/v1/admin/widgets", { headers: admin, data: { kind: "channel", name: `Focus channel ${Date.now()}`, assistantId, defaultLocale: "en" } });
    expect(created.ok(), await created.text()).toBe(true);
    const { widget } = await created.json();
    try {
      await signIn(page);
      const line = page.locator('li[data-kind="channels-readiness"]');
      await expect(line).toContainText("1 channel not ready");
      // Deleted elsewhere after the Overview loaded: the lists, read again as they open, no longer have it.
      expect((await request.delete(`/v1/admin/widgets/${widget.id}`, { headers: admin })).status()).toBe(204);
      await line.getByRole("button").click();
      const dialog = page.getByRole("dialog", { name: "Channels not ready" });
      await expect(dialog).toBeVisible();
      await expect(line).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(page.getByRole("heading", { name: "Needs attention", level: 2 })).toBeFocused();
    } finally {
      await request.delete(`/v1/admin/widgets/${widget.id}`, { headers: admin });
    }
  });

  test("a phone in Italian with larger text, dark: the same page fits and reads", async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "dark" });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
    await page.addInitScript(() => localStorage.setItem("m-ai-a-console-lang", "it"));
    await signIn(page);
    await expect(page.getByRole("heading", { name: "Panoramica", level: 1 })).toBeVisible();
    await expect(page.getByRole("region", { name: "I dati del periodo" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Da controllare", level: 2 })).toBeVisible();
    await expect(page.getByRole("region", { name: "Stato e previsioni" })).toBeVisible();
    await expectScreenOk(page);
    await page.getByRole("radio", { name: "30 giorni" }).click();
    await expect(page).toHaveURL(/\?days=30$/);
    await expect(page.getByRole("region", { name: "Stato e previsioni" })).toContainText("Ultimi 30 giorni");
    await expectScreenOk(page);
  });

  test("Back twice while asked about typed text: the answer is for the first Back, and the address stays with the page", async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page);
    const heading = (name) => page.getByRole("heading", { name, level: 1 });
    await expect(heading("Overview")).toBeVisible();
    // Two pages behind this one: Usage, then the Overview again.
    await page.getByRole("link", { name: "Answers, speed, daily budgets and storage are on Usage." }).click();
    await expect(heading("Usage")).toBeVisible();
    await page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Overview" }).click();
    await expect(heading("Overview")).toBeVisible();

    // A note typed in a confirmation: a new widget's privacy review is a person's to confirm, so it is not ready.
    await page.locator('li[data-kind="readiness"]').getByRole("button").click();
    await page.getByRole("dialog", { name: "Widgets not ready" }).getByRole("button", { name: "Confirm…" }).first().click();
    const confirm = page.getByRole("dialog", { name: /^Confirm:/ });
    const note = confirm.getByRole("textbox", { name: "Note (optional)", exact: true });
    await note.fill("Seen by the data-protection officer");

    const asked = page.getByText("You have changes that are not saved. Leave without saving them?");
    await page.goBack();
    await expect(asked).toBeVisible();
    // Back again while asked: set aside, the one question stays for the first Back.
    await page.goBack();
    await expect(asked).toHaveCount(1);
    await page.getByRole("button", { name: "Keep editing" }).click();
    await expect(asked).toBeHidden();
    await expect(page).toHaveURL(/\/console\/overview(\?|$)/);
    await expect(note).toHaveValue("Seen by the data-protection officer");
    await expect(note).toBeFocused();

    // Leaving: the page and the address both go where the first Back led, and Forward comes back here.
    await page.goBack();
    await expect(asked).toBeVisible();
    await page.goBack();
    await page.getByRole("button", { name: "Leave without saving" }).click();
    await expect(heading("Usage")).toBeVisible();
    await expect(page).toHaveURL(/\/console\/usage(\?|$)/);
    await page.goForward();
    await expect(heading("Overview")).toBeVisible();
    await expect(page).toHaveURL(/\/console\/overview(\?|$)/);
  });

  test("Getting started's Quick setup lands in the classic console's Quick setup at once", async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    // No website allowed yet: Getting started offers Quick setup, which is still the classic console's.
    await page.route("**/v1/admin/widgets", (route) => (route.request().method() === "GET" ? route.fulfill({ json: [] }) : route.fallback()));
    await signIn(page);
    const quick = page.getByRole("main").getByRole("link", { name: /^Quick setup/ });
    await expect(quick).toHaveAttribute("href", "/admin/#/overview?open=quick-setup");
    await expect(quick).toHaveAttribute("target", "_blank");
    const [tab] = await Promise.all([page.context().waitForEvent("page"), quick.click()]);

    // The classic console goes on with the browser's session, without a sign-in of its own, and opens Quick setup
    // itself, once: the address forgets it.
    const dialog = tab.getByRole("dialog", { name: "Quick setup" });
    await expect(dialog).toBeVisible();
    await expect(tab.locator(".login")).toHaveCount(0);
    await expect(tab).toHaveURL(/\/admin\/#\/overview$/);
    await tab.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(tab.locator("section.page:not(.pending) #page-title")).toHaveText("Overview");
    await expect(tab.getByRole("dialog")).toHaveCount(0);
    await tab.close();
  });
});

/** A visitor of the demo widget, by their own id, asks a question and waits for the answer; their conversation and token. */
async function chat(request, baseURL, anonymousId, question) {
  const post = async (path, data, token) => {
    const res = await request.post(path, { headers: { origin: baseURL, ...(token ? { authorization: `Bearer ${token}` } : {}) }, data });
    expect(res.ok(), `${path}: ${await res.text()}`).toBe(true);
    return res.json();
  };
  const { token } = await post("/v1/sessions", { widgetId: seed(preview.state).widgetId, anonymousId });
  const conversation = await post("/v1/conversations", {}, token);
  const { run } = await post(`/v1/conversations/${conversation.id}/runs`, { content: question }, token);
  await expect
    .poll(async () => (await (await request.get(`/v1/runs/${run.id}`, { headers: { origin: baseURL, authorization: `Bearer ${token}` } })).json()).status, { timeout: 20_000 })
    .not.toMatch(/^(queued|running)$/);
  return { id: conversation.id, token, post };
}

/** `n` conversations of one visitor without a message, oldest first; their ids. */
async function conversations(request, baseURL, visitorId, n) {
  const headers = { origin: baseURL };
  const started = await request.post("/v1/sessions", { headers, data: { widgetId: seed(preview.state).widgetId, anonymousId: visitorId } });
  expect(started.ok(), await started.text()).toBe(true);
  const { token } = await started.json();
  const ids = [];
  for (let i = 0; i < n; i++) {
    const res = await request.post("/v1/conversations", { headers: { ...headers, authorization: `Bearer ${token}` }, data: {} });
    expect(res.ok(), await res.text()).toBe(true);
    ids.push((await res.json()).id);
  }
  return ids;
}

/** Deletes a row's conversation through its ⋯ menu; the confirmation, closed once the delete is done. */
async function deleteRow(page, row) {
  await row.getByRole("button", { name: /^More actions for / }).click();
  await page.getByRole("menu").getByRole("menuitem", { name: "Delete" }).click();
  const asked = page.getByRole("dialog", { name: "Delete this conversation permanently?" });
  await asked.getByRole("button", { name: "Delete" }).click();
  return asked;
}

test.describe("Conversations in the new console", () => {
  test.describe.configure({ mode: "serial" });
  const admin = () => ({ authorization: `Bearer ${key()}` });

  test("a laptop: find a conversation, read it with its files and an answer's details, export, delete", async ({ page, request, baseURL }) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: "light" });
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const visitorId = `e2e-conv-${stamp}`;

    // Files to a person are the widget's switches (1.0.50): on for this test, as they were afterwards.
    const widgetPath = `/v1/admin/widgets/${seed(preview.state).widgetId}`;
    const { features } = await (await request.get(widgetPath, { headers: admin() })).json();
    expect((await request.patch(widgetPath, { headers: admin(), data: { features: { ...features, attachments: true, attachmentsToPerson: true } } })).status()).toBe(200);
    try {
      // The visitor asks, asks for a person, Maria of the team takes over, and the visitor sends her a photo and a file.
      const c = await chat(request, baseURL, visitorId, "How do I add the assistant to my website?");
      await c.post(`/v1/conversations/${c.id}/handoff`, { reason: "a reading to register" }, c.token);
      expect((await request.post(`/v1/admin/conversations/${c.id}/assign`, { headers: admin(), data: { displayName: "Maria Rossi" } })).ok()).toBe(true);
      const png = Buffer.from(
        await page.evaluate(async () => {
          const canvas = document.createElement("canvas");
          canvas.width = 40;
          canvas.height = 30;
          const g = canvas.getContext("2d");
          g.fillStyle = "#c33";
          g.fillRect(0, 0, 40, 30);
          g.fillStyle = "#36c";
          g.fillRect(0, 0, 20, 30);
          const b = await new Promise((r) => canvas.toBlob(r, "image/png"));
          return [...new Uint8Array(await b.arrayBuffer())];
        }),
      );
      const upload = async (name, type, data) => {
        const res = await request.post(`/v1/conversations/${c.id}/attachments?name=${name}`, { headers: { origin: baseURL, authorization: `Bearer ${c.token}`, "content-type": type }, data });
        expect(res.status(), await res.text()).toBe(201);
        return (await res.json()).id;
      };
      const files = [await upload("meter.png", "image/png", png), await upload("notes.txt", "text/plain", Buffer.from("Meter reading: 12345\n"))];
      await c.post(`/v1/conversations/${c.id}/messages`, { content: "Here is the photo of the meter and my notes.", attachmentIds: files }, c.token);
      expect((await request.post(`/v1/admin/conversations/${c.id}/reply`, { headers: admin(), data: { content: "Thank you, the reading is registered." } })).ok()).toBe(true);
      // A second visitor's conversation, to delete.
      await chat(request, baseURL, `${visitorId}-gone`, "What does the assistant do with my data?");

      await signIn(page, "/console/conversations");
      await expect(page.getByRole("heading", { name: "Conversations", level: 1 })).toBeVisible();
      await expect(page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Conversations" })).toHaveAttribute("aria-current", "page");
      const table = page.getByRole("table", { name: "Conversations" });
      await expect(table.getByRole("row").nth(1)).toBeVisible();

      // Words in titles and visitors go to the server and into the address, so the list can be shared and reloaded.
      await page.getByRole("searchbox", { name: "Search titles and visitors" }).fill(visitorId);
      await expect(page).toHaveURL(new RegExp(`/console/conversations\\?q=${visitorId}$`));
      await expect(table.getByRole("row")).toHaveCount(3);
      // The address opened anew shows the same list, still signed in.
      await page.goto(`/console/conversations?q=${visitorId}`);
      await expect(table.getByRole("row")).toHaveCount(3);
      await expect(page.getByRole("searchbox", { name: "Search titles and visitors" })).toHaveValue(visitorId);
      const row = table.getByRole("row").filter({ hasText: `anon:${visitorId}` }).filter({ hasNotText: `${visitorId}-gone` });
      // Taken over: the list says by whom, not that a person is still asked for.
      await expect(row.getByText("Handled by Maria Rossi")).toBeVisible();
      await expect(row.getByText("Handoff requested")).toHaveCount(0);
      await expectScreenOk(page);

      // The transcript: who wrote what, the person of the team on the right, the visitor's photo and file.
      // In a low window, where the photo is further down than what shows.
      await page.setViewportSize({ width: 1440, height: 480 });
      const title = row.getByRole("button").first();
      await title.click();
      const transcript = page.getByRole("dialog").filter({ has: page.getByRole("list", { name: "Messages" }) });
      await expect(transcript).toBeVisible();
      await expect(transcript).toContainText(`· anon:${visitorId}`);
      await expect(transcript).toContainText(/Request for a person: handled by Maria Rossi · waited /);
      // Open, it is one click from the Inbox's view that holds it.
      await expect(transcript.getByRole("link", { name: "Open in the Inbox" })).toHaveAttribute("href", `/admin/#/inbox?tab=active&c=${c.id}`);
      const messages = transcript.getByRole("list", { name: "Messages" }).locator(":scope > li");
      await expect(messages.filter({ hasText: "Here is the photo of the meter and my notes." })).toContainText("Visitor");
      await expect(messages.filter({ hasText: "Thank you, the reading is registered." })).toContainText("Maria Rossi");
      // A picture is read once it comes into view (a long conversation does not fetch every attachment at once).
      const attachments = transcript.getByRole("list", { name: "Attachments" });
      await expect(attachments.getByRole("status", { name: "Loading…" })).toHaveCount(1);
      await attachments.scrollIntoViewIfNeeded();
      const thumb = transcript.getByRole("button", { name: "Open meter.png" });
      await expect(thumb).toBeVisible();
      await expect.poll(() => thumb.locator("img").evaluate((img) => img.naturalWidth)).toBe(40);
      await page.setViewportSize({ width: 1440, height: 900 });
      const [saved] = await Promise.all([page.waitForEvent("download"), transcript.getByRole("button", { name: /^Download notes\.txt / }).click()]);
      expect(saved.suggestedFilename()).toBe("notes.txt");
      expect(readFileSync(await saved.path(), "utf8")).toBe("Meter reading: 12345\n");
      await expectScreenOk(page);

      // The photo opens larger; Escape closes it and the focus is back on it.
      await thumb.click();
      const picture = page.getByRole("dialog", { name: "meter.png" });
      await expect(picture.getByRole("img", { name: "meter.png" })).toBeVisible();
      // Escape only once the picture has the focus: the browser handles a key before React's effects that make the
      // picture the top layer, so a key pressed as soon as the picture is drawn could close the transcript under it.
      await expect.poll(() => picture.evaluate((d) => d.contains(document.activeElement))).toBe(true);
      await page.keyboard.press("Escape");
      await expect(picture).toBeHidden();
      await expect(thumb).toBeFocused();

      // How the answer was made.
      const details = transcript.getByRole("button", { name: "Details" }).first();
      await details.click();
      const answer = page.getByRole("dialog", { name: "Answer details" });
      for (const part of ["Total time", "Tokens in / out", "Model", "Assistant version"]) await expect(answer.getByText(part, { exact: true })).toBeVisible();
      for (const part of ["Knowledge used", "Tools", "Timeline"]) await expect(answer.getByRole("heading", { name: part })).toBeVisible();
      await expect(answer).toContainText(/text chunks streamed · run /);
      await expectScreenOk(page);
      await page.keyboard.press("Escape");
      await expect(answer).toBeHidden();
      await expect(details).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(transcript).toBeHidden();
      await expect(title).toBeFocused();

      // Closed by the team: the list and the conversation say so, and nothing leads to the Inbox any more.
      expect((await request.post(`/v1/admin/conversations/${c.id}/release`, { headers: admin(), data: {} })).ok()).toBe(true);
      await page.goto(`/console/conversations?q=${visitorId}`);
      await expect(row.getByText("Resolved request")).toBeVisible();
      await expect(row.getByText(/Handoff requested|Handled by/)).toHaveCount(0);
      await title.click();
      await expect(transcript).toContainText(/Request for a person: Resolved/);
      await expect(transcript.getByRole("link", { name: "Open in the Inbox" })).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(transcript).toBeHidden();

      // The last activity filters what is loaded, and says so; Clear filters empties the search and the address.
      await page.getByRole("combobox", { name: "Last activity" }).selectOption({ label: "Today" });
      await expect(page.getByRole("status").filter({ hasText: "2 of 2 conversations" })).toBeVisible();
      await page.getByRole("button", { name: "Clear filters" }).click();
      await expect(page).toHaveURL(/\/console\/conversations$/);
      await expect(page.getByRole("searchbox", { name: "Search titles and visitors" })).toHaveValue("");
      await expect(page.getByRole("combobox", { name: "Last activity" })).toHaveValue("0");

      // The export of a period, the list's to begin with (none here: 30 days): the server's spreadsheet, one row per
      // message, and the JSON for developers.
      await page.getByRole("button", { name: "Export" }).click();
      const exporting = page.getByRole("dialog", { name: "Export" });
      const exported = exporting.getByRole("combobox", { name: "Period" });
      await expect(exported.locator("option:checked")).toHaveText("Last 30 days");
      await expectScreenOk(page);
      const [csv] = await Promise.all([page.waitForEvent("download"), exporting.getByRole("button", { name: "Download" }).click()]);
      expect(csv.suggestedFilename()).toMatch(/^conversations-\d{4}-\d{2}-\d{2}\.csv$/);
      const bytes = readFileSync(await csv.path());
      expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
      const lines = bytes.subarray(3).toString("utf8").split("\r\n");
      expect(lines[0]).toBe("conversation_id,conversation_title,conversation_started_at,widget_id,assistant_id,visitor,visitor_kind,message_id,message_at,written_by,team_member,message,status,rating,rating_comment,offered_person");
      // Each text quoted; the reply of the person of the team by name.
      expect(lines.some((l) => l.startsWith(`"${c.id}",`) && l.includes(`"anon:${visitorId}","anonymous"`) && l.includes(`"team","Maria Rossi","Thank you, the reading is registered."`))).toBe(true);
      await expect(exporting).toBeHidden();
      // The list's own period goes with it, and the server is asked for the one chosen in the window.
      const listed = page.getByRole("combobox", { name: "Last activity" });
      await listed.selectOption({ label: "Last 7 days" });
      await page.getByRole("button", { name: "Export" }).click();
      await expect(exported.locator("option:checked")).toHaveText("Last 7 days");
      await exported.selectOption({ label: "Last 365 days" });
      await exporting.getByRole("radio", { name: "NDJSON" }).click();
      const [ndjson, asked365] = await Promise.all([
        page.waitForEvent("download"),
        page.waitForRequest((r) => r.url().includes("/v1/admin/conversations/export")),
        exporting.getByRole("button", { name: "Download" }).click(),
      ]);
      expect(new URL(asked365.url()).searchParams.get("days")).toBe("365");
      await listed.selectOption({ label: "Any time" });
      expect(ndjson.suggestedFilename()).toMatch(/\.ndjson$/);
      const conversations = readFileSync(await ndjson.path(), "utf8").trim().split("\n").map((l) => JSON.parse(l));
      expect(conversations.find((x) => x.id === c.id)?.messages.length).toBeGreaterThanOrEqual(4);

      // Deleting asks first; the conversation leaves the list at once.
      await page.getByRole("searchbox", { name: "Search titles and visitors" }).fill(`${visitorId}-gone`);
      await page.getByRole("searchbox", { name: "Search titles and visitors" }).press("Enter");
      await expect(table.getByRole("row")).toHaveCount(2);
      // One action in sight per row, the title; the others in its menu, Open first and Delete last.
      const more = table.getByRole("button", { name: /^More actions for / });
      await more.click();
      const menu = page.getByRole("menu");
      await expect(menu.getByRole("menuitem")).toHaveText(["Open", "Delete"]);
      // The open menu hides the page under it (aria-hidden) and keeps the focus, as a dialog does; axe excuses that only
      // for a dialog, so the menu is read on its own.
      await expectScreenOk(page, '[role="menu"]');
      await menu.getByRole("menuitem", { name: "Open" }).click();
      await expect(transcript).toBeVisible();
      await expect(transcript).toContainText(`· anon:${visitorId}-gone`);
      await page.keyboard.press("Escape");
      await expect(transcript).toBeHidden();
      await expect(more).toBeFocused();
      await page.keyboard.press("Enter");
      await menu.getByRole("menuitem", { name: "Delete" }).click();
      const asked = page.getByRole("dialog", { name: "Delete this conversation permanently?" });
      await expectScreenOk(page);
      await asked.getByRole("button", { name: "Delete" }).click();
      await expect(asked).toBeHidden();
      await expect(page.locator("#main")).toContainText("No conversation matches.");
      // The delete is said where the list's status is read, in sight as well.
      await expect(page.locator("#main").getByRole("status").filter({ hasText: "Conversation deleted." })).toBeVisible();
      // Loaded anew: still signed in, and still gone.
      await page.goto(`/console/conversations?q=${visitorId}-gone`);
      await expect(page.locator("#main")).toContainText("No conversation matches.");

      // The keyboard reaches every control of the page in order, each with a visible ring.
      await page.getByRole("searchbox", { name: "Search titles and visitors" }).fill(visitorId);
      await expect(table.getByRole("row")).toHaveCount(2);
      const stops = await keyboardWalk(page);
      for (const name of ["Export", "Search titles and visitors", "Last activity", "Clear filters", "More actions for"]) expect(stops.some((s) => s.startsWith(name)), `${name} in ${JSON.stringify(stops)}`).toBe(true);
    } finally {
      await request.patch(widgetPath, { headers: admin(), data: { features } });
    }
  });

  test("a delete: Load more still reaches every older conversation", async ({ page, request, baseURL }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    const visitorId = `e2e-conv-paging-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    await conversations(request, baseURL, visitorId, 52);
    await signIn(page, `/console/conversations?q=${visitorId}`);
    const table = page.getByRole("table", { name: "Conversations" });
    // 50 to a page: the last row loaded is the one the next page starts after.
    await expect(table.getByRole("row")).toHaveCount(51);
    await expect(await deleteRow(page, table.getByRole("row").nth(50))).toBeHidden();
    await expect(table.getByRole("row")).toHaveCount(50);
    await page.getByRole("button", { name: "Load more" }).click();
    await expect(table.getByRole("row")).toHaveCount(52);
    await expect(page.getByRole("button", { name: "Load more" })).toHaveCount(0);
  });

  test("a delete: the lists of other filters read before do not show it again", async ({ page, request, baseURL }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const visitorId = `e2e-conv-lists-${stamp}`;
    // Another visitor's conversation stays in the list without the search.
    await conversations(request, baseURL, `e2e-conv-kept-${stamp}`, 1);
    await conversations(request, baseURL, visitorId, 1);
    await signIn(page, "/console/conversations");
    const table = page.getByRole("table", { name: "Conversations" });
    const mine = table.getByRole("row").filter({ hasText: visitorId });
    const kept = table.getByRole("row").filter({ hasText: `e2e-conv-kept-${stamp}` });
    await expect(mine).toHaveCount(1);
    await expect(kept).toHaveCount(1);
    const search = page.getByRole("searchbox", { name: "Search titles and visitors" });
    await search.fill(visitorId);
    await search.press("Enter");
    await expect(table.getByRole("row")).toHaveCount(2);
    await expect(await deleteRow(page, table.getByRole("row").nth(1))).toBeHidden();

    // The list without the search is read again on the way back; held here, what shows meanwhile is the one kept.
    let release;
    const held = new Promise((r) => (release = r));
    await page.route("**/v1/admin/conversations?*", async (route) => {
      await held;
      return route.fallback();
    });
    try {
      await page.getByRole("button", { name: "Clear filters" }).click();
      await expect(search).toHaveValue("");
      await expect(kept).toHaveCount(1);
      await expect(mine).toHaveCount(0);
    } finally {
      release();
      await page.unroute("**/v1/admin/conversations?*");
    }
  });

  test("a conversation deleted elsewhere meanwhile: the delete closes and its row leaves", async ({ page, request, baseURL }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    const visitorId = `e2e-conv-gone-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const ids = await conversations(request, baseURL, visitorId, 2);
    await signIn(page, `/console/conversations?q=${visitorId}`);
    const table = page.getByRole("table", { name: "Conversations" });
    await expect(table.getByRole("row")).toHaveCount(3);
    await table.getByRole("row").nth(1).getByRole("button", { name: /^More actions for / }).click();
    await page.getByRole("menu").getByRole("menuitem", { name: "Delete" }).click();
    const asked = page.getByRole("dialog", { name: "Delete this conversation permanently?" });
    await expect(asked).toBeVisible();
    // Someone else deletes both while the question is open; the server answers this delete with a 404.
    allowConsoleError(page, /status of 404 .*\/v1\/admin\/conversations\/conv_/);
    for (const id of ids) expect((await request.delete(`/v1/admin/conversations/${id}`, { headers: admin() })).ok()).toBe(true);
    await asked.getByRole("button", { name: "Delete" }).click();
    await expect(asked).toBeHidden();
    await expect(table.getByRole("row")).toHaveCount(2);
  });

  test("a phone in Italian with larger text, dark: the list and a conversation fit and read", async ({ page, request, baseURL }) => {
    test.setTimeout(90_000);
    const visitorId = `e2e-conv-phone-${Date.now()}`;
    await chat(request, baseURL, visitorId, "How do I add the assistant to my website?");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "dark" });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
    await page.addInitScript(() => localStorage.setItem("m-ai-a-console-lang", "it"));
    await signIn(page, `/console/conversations?q=${visitorId}`);
    await expect(page.getByRole("heading", { name: "Conversazioni", level: 1 })).toBeVisible();
    const list = page.getByRole("list", { name: "Conversazioni" });
    await expect(list.getByRole("listitem")).toHaveCount(1);
    await expect(list).toContainText(`anon:${visitorId}`);
    await expectScreenOk(page);
    await list.getByRole("button").first().click();
    const transcript = page.getByRole("dialog").filter({ has: page.getByRole("list", { name: "Messaggi" }) });
    await expect(transcript.getByText("Visitatore", { exact: true })).toBeVisible();
    await transcript.getByRole("button", { name: /^Altre azioni per / }).click();
    await expect(page.getByRole("menuitem")).toHaveText(["Dettagli", "Correggi questa risposta"]);
    await page.keyboard.press("Escape");
    await expectScreenOk(page);
    await transcript.getByRole("button", { name: /^Altre azioni per / }).click();
    await page.getByRole("menuitem", { name: "Dettagli" }).click();
    await expect(page.getByRole("dialog", { name: "Dettagli della risposta" })).toBeVisible();
    await expectScreenOk(page);
  });
});

test.describe("Insights in the new console", () => {
  test.describe.configure({ mode: "serial" });
  const admin = () => ({ authorization: `Bearer ${key()}` });
  /** A card of the page by its title. */
  const card = (page, title) => page.locator('[data-slot="card"]').filter({ has: page.getByRole("heading", { name: title, exact: true }) });

  test("a laptop: the figures, a gap to a test set, a top question to the suggested ones, a rating, the topics", async ({ page, request, baseURL }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: "light" });
    // Letters, so no run of digits reads as a phone number and is masked.
    const tag = Date.now().toString(36);
    const question = `When is the municipal swimming pool open on Sundays, ${tag}?`;
    // Asked three times, about what the built-in knowledge does not cover: a gap, and among the top questions.
    const chats = [];
    for (let i = 0; i < 3; i++) chats.push(await chat(request, baseURL, `e2e-insights-${tag}-${i}`, question));
    // One answer rated not helpful, with a comment.
    const visitor = { origin: baseURL, authorization: `Bearer ${chats[0].token}` };
    const { items: messages } = await (await request.get(`/v1/conversations/${chats[0].id}/messages`, { headers: visitor })).json();
    const answer = messages.findLast((m) => m.role === "assistant");
    const rated = await request.post(`/v1/messages/${answer.id}/feedback`, { headers: visitor, data: { rating: "down", comment: `Not what I asked, ${tag}` } });
    expect(rated.status(), await rated.text()).toBe(204);

    const { assistantId } = await (await request.get(`/v1/admin/widgets/${seed(preview.state).widgetId}`, { headers: admin() })).json();
    const assistantPath = `/v1/admin/assistants/${assistantId}`;
    const { suggestions: before } = await (await request.get(assistantPath, { headers: admin() })).json();
    const suiteName = `Insights e2e ${tag}`;
    const suite = await (await request.post("/v1/admin/evals", { headers: admin(), data: { name: suiteName, assistantId } })).json();
    // Room for one more suggested question; the list as it was afterwards.
    expect((await request.patch(assistantPath, { headers: admin(), data: { suggestions: before.slice(0, 2) } })).ok()).toBe(true);
    try {
      await signIn(page, "/console/insights?days=7");
      await expect(page.getByRole("heading", { name: "Insights", level: 1 })).toBeVisible();
      await expect(page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Insights" })).toHaveAttribute("aria-current", "page");
      const figures = page.getByRole("region", { name: "The period's figures" });
      await expect(figures.locator('[data-slot="card-description"]')).toHaveText(["Conversations", /^Resolved by the assistant/, "Questions", "Questions without an answer", "Handed to a person", "Helpful ratings"]);
      await expect(figures).toContainText(/Helpful: \d+ · not helpful: [1-9]\d*/);
      // How «Resolved» is counted, behind its «?».
      const counted = page.getByRole("dialog", { name: "Resolved by the assistant" });
      await expect(counted).toBeHidden();
      await figures.getByRole("button", { name: "More about Resolved by the assistant" }).click();
      await expect(counted).toContainText(/^Resolved: the last question got an answer/);
      await expectScreenOk(page);
      await page.keyboard.press("Escape");
      await expect(counted).toBeHidden();

      // A knowledge gap becomes a case of a test set; Escape asks before the typed phrases go.
      const gap = card(page, "Knowledge gaps").getByRole("listitem").filter({ hasText: question });
      await expect(gap).toContainText("3×");
      // Each row's menu says which question it is about.
      const more = gap.getByRole("button", { name: `More actions for ${question}`, exact: true });
      const toSuite = page.getByRole("menu").getByRole("menuitem", { name: "Add to a test set" });
      await more.click();
      await toSuite.click();
      const suiteDialog = page.getByRole("dialog", { name: "Add to a test set" });
      await suiteDialog.getByRole("combobox", { name: "Test set" }).selectOption({ label: suiteName });
      await expect(suiteDialog.getByRole("textbox", { name: "Question" })).toHaveValue(question);
      const must = suiteDialog.getByRole("textbox", { name: "Expected phrases in the answer (optional)", exact: true });
      await must.fill("Sunday\n\nopening hours");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Keep editing" }).click();
      await expect(must).toHaveValue("Sunday\n\nopening hours");
      await expectScreenOk(page);
      await suiteDialog.getByRole("button", { name: "Add" }).click();
      await expect(suiteDialog).toBeHidden();
      // The row says it is added, and has the focus there: the menu it was chosen from had nothing else, and is gone.
      await expect(gap.getByText("Added to a test set")).toBeVisible();
      await expect(gap.locator("[data-slot=written-mark]")).toBeFocused();
      await expect(more).toHaveCount(0);
      const { items: cases } = await (await request.get(`/v1/admin/evals/${suite.id}/cases`, { headers: admin() })).json();
      expect(cases.map((x) => ({ question: x.question, mustInclude: x.mustInclude }))).toEqual([{ question, mustInclude: ["Sunday", "opening hours"] }]);

      // The answer rated not helpful, under the question it answered; its correction opens here, from the reply without
      // its citation marks (the saves themselves: "Verified answers from Insights and Conversations" below).
      const ratedRow = card(page, "Answers rated not helpful").getByRole("listitem").filter({ hasText: `Not what I asked, ${tag}` });
      await expect(ratedRow).toContainText(question);
      const correct = ratedRow.getByRole("button", { name: `Correct this answer: ${question}`, exact: true });
      await correct.click();
      const fixing = page.getByRole("dialog", { name: "Save as verified answer" });
      await expect(fixing.getByRole("textbox", { name: "Question" })).toHaveValue(question);
      await expect(fixing.getByRole("textbox", { name: "Answer" })).toHaveValue(answer.content.replace(/ ?\[\d{1,2}\]/g, "").trim());
      await page.keyboard.press("Escape");
      await expect(fixing).toBeHidden();
      await expect(correct).toBeFocused();
      // The gap's own: the question only.
      await gap.getByRole("button", { name: `Write the answer: ${question}`, exact: true }).click();
      await expect(fixing.getByRole("textbox", { name: "Question" })).toHaveValue(question);
      await expect(fixing.getByRole("textbox", { name: "Answer" })).toHaveValue("");
      await page.keyboard.press("Escape");
      await expect(fixing).toBeHidden();

      // A top question becomes a suggested question: marked as a visitor's words until it is rewritten.
      const top = card(page, "Top questions").getByRole("listitem").filter({ hasText: question });
      await expect(top).toContainText("3×");
      const toSuggested = top.getByRole("button", { name: `Add to suggested questions: ${question}`, exact: true });
      await toSuggested.click();
      const suggest = page.getByRole("dialog", { name: "Add to suggested questions" });
      await suggest.getByRole("combobox", { name: "Assistant" }).selectOption(assistantId);
      const text = suggest.getByRole("textbox", { name: "Suggested question" });
      await expect(text).toHaveValue(question);
      await expect(suggest.getByRole("status")).toHaveText("These are a visitor's words: rewrite them as your team would say them.");
      const rewritten = `When does the swimming pool open on Sunday? ${tag}`;
      await text.fill(rewritten);
      await expect(suggest.getByRole("status")).toHaveText("");
      await expectScreenOk(page);
      // Emptied, the question is asked for under its field, not by the browser's bubble.
      await text.fill("");
      await suggest.getByRole("button", { name: "Add" }).click();
      // Under the field and read with it as the focus goes there (no alert besides: it would be heard twice).
      await expect(suggest.getByText("Write the question.")).toBeVisible();
      await expect(text).toHaveAccessibleDescription(/Write the question\./);
      await expect(text).toBeFocused();
      await expect(text).toHaveAttribute("aria-invalid", "true");
      await text.fill(rewritten);
      await expect(suggest.getByText("Write the question.")).toHaveCount(0);
      await suggest.getByRole("button", { name: "Add" }).click();
      await expect(suggest).toBeHidden();
      await expect(top.getByRole("button", { name: `Added to suggested questions: ${question}`, exact: true })).toBeFocused();
      expect((await (await request.get(assistantPath, { headers: admin() })).json()).suggestions).toEqual([...before.slice(0, 2), rewritten]);

      // The topics: the button is off while the analysis runs, the focus on the card's title; then the groups.
      const topics = card(page, "Topics");
      await topics.getByRole("button", { name: "Analyze the last 7 days" }).click();
      await expect(topics.getByRole("heading", { name: "Topics" })).toBeFocused();
      await expect(topics.getByRole("table", { name: "Topics" })).toBeVisible({ timeout: 60_000 });
      await expect(topics.getByRole("button", { name: "Analyze the last 7 days" })).toBeEnabled();
      await expect(topics).toContainText(/ distinct questions? · grouped by /);
      await expectScreenOk(page);

      // Another period goes into the address, and the analysis follows it.
      await page.getByRole("combobox", { name: "Period" }).selectOption({ label: "Last 30 days" });
      await expect(page).toHaveURL(/\/console\/insights\?days=30$/);
      await expect(topics.getByRole("button", { name: "Analyze the last 30 days" })).toBeVisible();

      const stops = await keyboardWalk(page);
      for (const name of ["Period", "Write the answer: ", "Correct this answer: ", "Added to suggested questions: ", "Analyze the last 30 days"]) expect(stops.some((s) => s.startsWith(name)), `${name} in ${JSON.stringify(stops)}`).toBe(true);
    } finally {
      await request.patch(assistantPath, { headers: admin(), data: { suggestions: before } });
      await request.delete(`/v1/admin/evals/${suite.id}`, { headers: admin() });
    }
  });

  test("a long list shows its first five rows, the rest one click away: the lists and the topics", async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1366, height: 768 });
    // Seven knowledge gaps, whatever the database holds.
    await page.route("**/v1/admin/insights?*", async (route) => {
      const res = await route.fetch();
      const body = await res.json();
      const gaps = Array.from({ length: 7 }, (_, i) => ({ question: `Gap question ${i + 1}`, count: 7 - i, lastAskedAt: new Date().toISOString() }));
      await route.fulfill({ response: res, json: { ...body, quotesWithheld: false, knowledgeGaps: gaps } });
    });
    // And a finished analysis of seven topics.
    await page.route("**/v1/admin/insights/topics", async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const now = new Date().toISOString();
      const topic = (i) => ({ name: `Topic ${i + 1}`, questions: 7 - i, conversations: 7 - i, unanswered: 1, downvoted: 0, handoffs: 0, problemRate: 0.2, examples: [], relatedDocuments: [], suggestion: null });
      const report = { id: "rep_e2e_seven", assistantId: null, days: 7, from: now, to: now, status: "completed", trigger: "manual", method: "keywords", questionCount: 28, topics: Array.from({ length: 7 }, (_, i) => topic(i)), summary: null, error: null, createdAt: now, completedAt: now };
      await route.fulfill({ json: { items: [report] } });
    });
    await signIn(page, "/console/insights?days=7");
    const gaps = card(page, "Knowledge gaps");
    await expect(gaps.getByRole("listitem")).toHaveText([/Gap question 1/, /Gap question 2/, /Gap question 3/, /Gap question 4/, /Gap question 5/]);
    const all = gaps.getByRole("button", { name: "Show all (7)" });
    await expect(all).toHaveAttribute("aria-expanded", "false");
    await all.click();
    await expect(gaps.getByRole("listitem")).toHaveCount(7);
    const fewer = gaps.getByRole("button", { name: "Show fewer" });
    await expect(fewer).toBeFocused();
    await expect(fewer).toHaveAttribute("aria-expanded", "true");
    await fewer.click();
    await expect(gaps.getByRole("listitem")).toHaveCount(5);

    // The topics the same way: the five that go worst in sight, the rest one click away.
    const topics = card(page, "Topics");
    const topicRows = topics.getByRole("table", { name: "Topics" }).locator("tbody").getByRole("row");
    await expect(topicRows).toHaveCount(5);
    await expect(topicRows.first()).toContainText("Topic 1");
    const allTopics = topics.getByRole("button", { name: "Show all topics (7)" });
    await expect(allTopics).toHaveAttribute("aria-expanded", "false");
    await expect(allTopics).toHaveAttribute("aria-controls", /.+/);
    await allTopics.click();
    await expect(topicRows).toHaveCount(7);
    await expect(topicRows.last()).toContainText("Topic 7");
    const fewerTopics = topics.getByRole("button", { name: "Show fewer" });
    await expect(fewerTopics).toBeFocused();
    await expect(fewerTopics).toHaveAttribute("aria-expanded", "true");
    await fewerTopics.click();
    await expect(topicRows).toHaveCount(5);
    await expect(topics.getByRole("button", { name: "Show all topics (7)" })).toBeFocused();
    // The topics come right under the figures, before the lists.
    const order = await page.locator("#main").evaluate((main) => {
      const at = (name) => [...main.querySelectorAll("[role=heading], h2")].findIndex((h) => h.textContent?.trim() === name);
      return { figures: [...main.querySelectorAll("section")].findIndex((x) => x.getAttribute("aria-label") === "The period's figures"), topics: at("Topics"), gaps: at("Knowledge gaps") };
    });
    expect(order.topics, JSON.stringify(order)).toBeLessThan(order.gaps);
    await expectScreenOk(page);
  });

  test("a phone in Italian with larger text, dark: the figures, the lists and a dialog fit and read", async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "dark" });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
    await page.addInitScript(() => localStorage.setItem("m-ai-a-console-lang", "it"));
    await signIn(page, "/console/insights?days=7");
    await expect(page.getByRole("heading", { name: "Analisi", level: 1 })).toBeVisible();
    await expect(page.getByRole("region", { name: "I dati del periodo" })).toContainText("Domande senza risposta");
    await expect(card(page, "Domande più frequenti").getByRole("listitem").first()).toBeVisible();
    await expectScreenOk(page);
    await card(page, "Domande più frequenti").getByRole("button", { name: /^Altre azioni per / }).first().click();
    await page.getByRole("menuitem", { name: "Aggiungi alle domande suggerite" }).click();
    const suggest = page.getByRole("dialog", { name: "Aggiungi alle domande suggerite" });
    await expect(suggest.getByRole("textbox", { name: "Domanda suggerita" })).toBeVisible();
    await expectScreenOk(page);
    // Nothing typed: Escape closes at once.
    await page.keyboard.press("Escape");
    await expect(suggest).toBeHidden();
  });
});

test.describe("Verified answers from Insights and Conversations", () => {
  test.describe.configure({ mode: "serial" });
  const admin = () => ({ authorization: `Bearer ${key()}` });
  const card = (page, title) => page.locator('[data-slot="card"]').filter({ has: page.getByRole("heading", { name: title, exact: true }) });
  /** A row's button by its name: the action and its question, cut to 80 characters. */
  const named = (action, question) => `${action}: ${question.length > 80 ? `${question.slice(0, 79).trimEnd()}…` : question}`;
  /** The same once saved: when, then the question. */
  const said = (words, question) => new RegExp(`^${words} .+: ${named("", question).slice(2).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
  /** Every verified answer of every answers source, as the API reads them back. */
  async function verifiedAnswers(request) {
    const sources = await (await request.get("/v1/admin/sources", { headers: admin() })).json();
    const lists = await Promise.all(sources.filter((s) => s.type === "answers").map(async (s) => (await request.get(`/v1/admin/sources/${s.id}/answers`, { headers: admin() })).json()));
    return lists.flat();
  }
  /** A visitor's question with personal data in it, as stored when the assistant does not mask messages. */
  const personal = (what, tag) => `${what} ${tag}? Write to luca.verdi.${tag}@example.com or call 339 555 1234`;
  /** Saved masked by the server: neither the e-mail nor the phone number is kept, and the question is a visitor's words. */
  function expectMasked(saved, tag) {
    expect(saved, `a verified answer for ${tag}`).toBeTruthy();
    expect(saved.question).not.toContain("@example.com");
    expect(saved.question).not.toContain("555 1234");
    expect(saved.question).toContain("[email]");
    expect(saved.question).toContain("[phone]");
    expect(saved.questionFromVisitor).toBe(true);
  }
  /** Insights with these gaps and rated answers, whatever the database holds. */
  async function insightsWith(page, { gaps = [], downvoted = [], top, assistantIds }) {
    await page.route("**/v1/admin/insights?*", async (route) => {
      const res = await route.fetch();
      const body = await res.json();
      const now = new Date().toISOString();
      await route.fulfill({
        response: res,
        json: {
          ...body,
          quotesWithheld: false,
          ...(top ? { topQuestions: top.map((question) => ({ question, count: 3 })) } : {}),
          knowledgeGaps: gaps.map((question) => ({ question, count: 3, lastAskedAt: now, assistantIds })),
          downvoted: downvoted.map((d, i) => ({ conversationId: `conv_e2e_rated_${i}`, messageId: `msg_e2e_rated_${i}`, comment: null, createdAt: now, ...d })),
        },
      });
    });
  }

  test("Insights: write a gap's answer, correct a rated one, and never go over one unseen or overtaken; personal data stays out", async ({ page, request, baseURL }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.emulateMedia({ colorScheme: "light" });
    const tag = `ins${Date.now().toString(36)}`;
    const gapQuestion = personal("When is the registry office open", tag);
    const ratedQuestion = personal("How do I renew my identity card", tag);
    // A gap a verified answer already covers: its save races one made meanwhile by someone else.
    const raced = `Where do I pay the waste tax ${tag}?`;
    const sources = await (await request.get("/v1/admin/sources", { headers: admin() })).json();
    const answers =
      sources.find((s) => s.type === "answers") ??
      (await (await request.post("/v1/admin/sources", { headers: admin(), data: { name: `Verified answers ${tag}`, type: "answers", url: null, access: ["public"], maxPages: 1 } })).json());
    const first = await (await request.put(`/v1/admin/sources/${answers.id}/answers`, { headers: admin(), data: { question: raced, answer: "At the town hall." } })).json();
    // The rated reply is a real one, so its correction is linked to it.
    const c = await chat(request, baseURL, `e2e-correct-rated-${tag}`, ratedQuestion);
    const { items } = await (await request.get(`/v1/conversations/${c.id}/messages`, { headers: { origin: baseURL, authorization: `Bearer ${c.token}` } })).json();
    const { assistantId } = await (await request.get(`/v1/admin/widgets/${seed(preview.state).widgetId}`, { headers: admin() })).json();
    const reworded = `Waste tax office ${tag}?`;
    await insightsWith(page, {
      gaps: [gapQuestion, raced, reworded],
      // Asked in the site's assistant, which the window ticks: it reads the answers from the first save on.
      assistantIds: [assistantId],
      downvoted: [{ conversationId: c.id, messageId: items.findLast((m) => m.role === "assistant").id, assistantId, question: ratedQuestion, answer: "Book an appointment online [1] and bring a photo [2]." }],
    });

    await signIn(page, "/console/insights?days=7");
    const gaps = card(page, "Knowledge gaps");
    const gapRow = gaps.getByRole("listitem").filter({ hasText: `registry office open ${tag}` });
    // The gap: the question only, the person writes the answer.
    const write = gapRow.getByRole("button", { name: named("Write the answer", gapQuestion), exact: true });
    await write.click();
    const dialog = page.getByRole("dialog", { name: "Save as verified answer" });
    await expect(dialog.getByRole("textbox", { name: "Question" })).toHaveValue(gapQuestion);
    await expect(dialog.getByRole("textbox", { name: "Answer" })).toHaveValue("");
    await dialog.getByRole("textbox", { name: "Answer" }).fill("Monday to Friday, 9 to 12.");
    await expectWindowOk(page);
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    // Saved: the row says so on the same button, which keeps the focus and does nothing more.
    const written = gapRow.getByRole("button", { name: said("Answer written on", gapQuestion) });
    await expect(written).toBeFocused();
    await expect(written).toHaveAttribute("aria-disabled", "true");
    await written.click({ force: true });
    await expect(dialog).toHaveCount(0);

    // The rated answer: the reply without its citation marks as the starting point.
    const ratedRow = card(page, "Answers rated not helpful").getByRole("listitem").filter({ hasText: `identity card ${tag}` });
    await ratedRow.getByRole("button", { name: named("Correct this answer", ratedQuestion), exact: true }).click();
    await expect(dialog.getByRole("textbox", { name: "Question" })).toHaveValue(ratedQuestion);
    await expect(dialog.getByRole("textbox", { name: "Answer" })).toHaveValue("Book an appointment online and bring a photo.");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(ratedRow.getByRole("button", { name: said("Corrected on", ratedQuestion) })).toBeFocused();
    // The answer itself is one click away, in its source's window; closed, the focus is back on the link.
    const see = ratedRow.getByRole("button", { name: named("See the answer", ratedQuestion), exact: true });
    await see.click();
    const answersOf = page.getByRole("dialog").filter({ has: page.getByRole("textbox", { name: "Answer" }) });
    await expect(answersOf.getByRole("textbox", { name: "Answer" })).toHaveValue("Book an appointment online and bring a photo.");
    await expectWindowOk(page);
    await page.keyboard.press("Escape");
    await expect(answersOf).toBeHidden();
    await expect(see).toBeFocused();

    const saved = await verifiedAnswers(request);
    expectMasked(saved.find((a) => a.question.includes(`registry office open ${tag}`)), tag);
    expectMasked(saved.find((a) => a.question.includes(`identity card ${tag}`)), tag);
    expect(saved.find((a) => a.question.includes(`identity card ${tag}`)).answer).toBe("Book an appointment online and bring a photo.");

    // Someone else saves the same answer while this save is on its way: refused (409), the typed answer kept; read
    // again, it saves over theirs with the person's own words.
    const racedRow = gaps.getByRole("listitem").filter({ hasText: raced });
    await racedRow.getByRole("button", { name: named("Write the answer", raced), exact: true }).click();
    // The question has an answer: the window opens on it, in the source that has it.
    await expect(dialog.getByRole("textbox", { name: "Answer" })).toHaveValue("At the town hall.");
    await expect(dialog.getByRole("combobox", { name: "Save in" })).toHaveValue(answers.id);
    await dialog.getByRole("textbox", { name: "Answer" }).fill("At the town hall, or online with pagoPA.");
    let overtaken = false;
    allowConsoleError(page, /status of 409 .*\/v1\/admin\/sources\/src_\w+\/answers/);
    await page.route(`**/v1/admin/sources/${answers.id}/answers`, async (route) => {
      if (route.request().method() === "PUT" && !overtaken) {
        overtaken = true;
        const theirs = await request.put(`/v1/admin/sources/${answers.id}/answers`, { headers: admin(), data: { id: first.id, revision: first.revision, question: raced, answer: "At the town hall, Monday to Friday." } });
        expect(theirs.ok(), await theirs.text()).toBe(true);
      }
      await route.fallback();
    });
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "Reload and keep my changes" })).toBeVisible();
    await expect(dialog.getByRole("textbox", { name: "Answer" })).toHaveValue("At the town hall, or online with pagoPA.");
    await expectWindowOk(page);
    await dialog.getByRole("button", { name: "Reload and keep my changes" }).click();
    await expect(dialog.getByText("Reloaded as saved by the other person, with your changes kept. Check them, then save.")).toBeVisible();
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(racedRow.getByRole("button", { name: said("Answer written on", raced) })).toBeFocused();
    const now = async () => (await verifiedAnswers(request)).find((a) => a.id === first.id).answer;
    expect(await now()).toBe("At the town hall, or online with pagoPA.");

    // Another wording typed in the window, whose answer it did not show: asked first, that answer in view.
    const rewordedRow = gaps.getByRole("listitem").filter({ hasText: reworded });
    await rewordedRow.getByRole("button", { name: named("Write the answer", reworded), exact: true }).click();
    await dialog.getByRole("combobox", { name: "Save in" }).selectOption(answers.id);
    await expect(dialog.getByRole("textbox", { name: "Answer" })).toHaveValue("");
    await dialog.getByRole("textbox", { name: "Question" }).fill(raced);
    await dialog.getByRole("textbox", { name: "Answer" }).fill("Online only.");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    const asked = dialog.getByRole("alert").filter({ hasText: "Replace the answer this question already has?" });
    await expect(asked).toContainText("At the town hall, or online with pagoPA.");
    await expectWindowOk(page);
    expect(await now()).toBe("At the town hall, or online with pagoPA.");
    await asked.getByRole("button", { name: "Replace" }).click();
    await expect(dialog).toBeHidden();
    expect(await now()).toBe("Online only.");
  });

  test("a gap answered and added to a test set: its question keeps half the row, and what was done wraps inside the other", async ({ page, request }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.emulateMedia({ colorScheme: "light" });
    const question = `Which documents do I need to renew a child's identity card, and who comes to the office with them ${Date.now().toString(36)}?`;
    const { assistantId } = await (await request.get(`/v1/admin/widgets/${seed(preview.state).widgetId}`, { headers: admin() })).json();
    await page.route("**/v1/admin/evals", (route) => (route.request().method() === "GET" ? route.fulfill({ json: { items: [{ id: "evs_e2e", name: "Opening hours", assistantId: null, cases: 2 }] } }) : route.fallback()));
    await page.route("**/v1/admin/evals/*/cases", (route) => (route.request().method() === "POST" ? route.fulfill({ json: {} }) : route.fallback()));
    await insightsWith(page, { gaps: [question], assistantIds: [assistantId] });
    await signIn(page, "/console/insights?days=7");
    const row = card(page, "Knowledge gaps").getByRole("listitem").filter({ hasText: question });
    await row.getByRole("button", { name: /^More actions for / }).click();
    await page.getByRole("menuitem", { name: "Add to a test set" }).click();
    await page.getByRole("dialog", { name: "Add to a test set" }).getByRole("button", { name: "Add", exact: true }).click();
    await expect(row.getByText("Added to a test set")).toBeVisible();
    await expect(row.getByRole("button", { name: /^More actions for / })).toHaveCount(0);
    await row.getByRole("button", { name: /^Write the answer: / }).click();
    const dialog = page.getByRole("dialog", { name: "Save as verified answer" });
    await dialog.getByRole("textbox", { name: "Answer" }).fill("The child's old card and one parent.");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(row.getByRole("button", { name: /^(Answer written on|Saved as a verified answer)/ })).toBeFocused();
    await expect(row.getByRole("button", { name: /^See the answer: / })).toBeVisible();
    // A phone, and the two widths where the list is wide and what was done would take more than half of the row.
    for (const width of [390, 768, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      const seen = await row.evaluate((li) => {
        const box = li.getBoundingClientRect();
        const done = [...li.querySelectorAll("button, [data-slot=written-mark]")].map((el) => el.getBoundingClientRect()).filter((r) => r.width);
        const looks = [...li.querySelectorAll("[data-done]")].map((el) => [getComputedStyle(el).fontSize, getComputedStyle(el).fontWeight, getComputedStyle(el).color].join(" "));
        const [eye, saved, tested, ...ticks] = ["[data-row-action=clear]", "button[data-done]", "[data-slot=written-mark]", "button[data-done] svg", "[data-slot=written-mark] svg"].map((s) => li.querySelector(s).getBoundingClientRect());
        const middle = (r) => r.top + r.height / 2;
        const units = { eyeAfter: eye.left >= saved.right - 0.5, level: Math.abs(middle(eye) - middle(saved)) <= 1, under: tested.top >= Math.max(eye.bottom, saved.bottom) - 0.5, ticks: Math.abs(ticks[0].left - ticks[1].left) <= 0.5 };
        return { looks: [looks.length, new Set(looks).size], units, share: li.querySelector("p").getBoundingClientRect().width / box.width, out: done.filter((r) => r.left < box.left - 0.5 || r.right > box.right + 0.5).length };
      });
      expect(seen.share, `${width} px`).toBeGreaterThan(0.45);
      expect(seen.out, `${width} px`).toBe(0);
      // Both say what is done in the same look.
      expect(seen.looks, `${width} px`).toEqual([2, 1]);
      // The eye stays with the answer it opens, and the two ticks stand one under the other.
      expect(seen.units, `${width} px`).toEqual({ eyeAfter: true, level: true, under: true, ticks: true });
    }
  });

  for (const [name, size] of [["a laptop", { width: 1366, height: 768 }], ["a phone", { width: 390, height: 844 }]])
    test(`${name}: with many assistants the keyboard brings every tick box clear of the window's pinned header and footer`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.emulateMedia({ colorScheme: "light" });
      await page.route("**/v1/admin/assistants", async (route) => {
        if (route.request().method() !== "GET") return route.fallback();
        const res = await route.fetch();
        const [one] = await res.json();
        await route.fulfill({ response: res, json: Array.from({ length: 16 }, (_, i) => ({ ...one, id: `ast_e2e_${i}`, name: `Assistant ${i + 1}`, sourceIds: [] })) });
      });
      await insightsWith(page, { gaps: ["When is the registry office open?"] });
      await signIn(page, "/console/insights?days=7");
      await card(page, "Knowledge gaps").getByRole("button", { name: /^Write the answer/ }).click();
      const dialog = page.getByRole("dialog", { name: "Save as verified answer" });
      const boxes = dialog.getByRole("checkbox", { name: /^Assistant / });
      await expect(boxes).toHaveCount(16);
      await dialog.getByRole("textbox", { name: "Answer" }).focus();
      // Down through all of them and back up: whole, with its focus ring, between the two.
      const clear = () =>
        dialog.evaluate((d) => {
          const [box, head, foot] = [document.activeElement, d.querySelector("[data-slot=dialog-header]"), d.querySelector("[data-slot=dialog-footer]")].map((el) => el.getBoundingClientRect());
          const pinned = (el) => getComputedStyle(d.querySelector(`[data-slot=dialog-${el}]`)).position === "sticky";
          const [above, below] = [pinned("header") ? box.top - head.bottom : box.top, pinned("footer") ? foot.top - box.bottom : innerHeight - box.bottom];
          return { id: document.activeElement.id, above: Math.round(above), below: Math.round(below) };
        });
      const seen = [];
      for (const key of ["Tab", "Shift+Tab"]) {
        for (let i = 0; i < 16; i++) {
          if (key === "Tab" || i) await page.keyboard.press(key);
          await expect(boxes.nth(key === "Tab" ? i : 15 - i)).toBeFocused();
          seen.push(await clear());
        }
      }
      expect(seen.filter((x) => x.above < 4 || x.below < 4), JSON.stringify(seen)).toEqual([]);
      await expectWindowOk(page);
    });

  test("a phone, the text at 125 %: why a window's save failed is in sight above its pinned footer", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "light" });
    await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
    const question = "Which documents do I need to renew a child's identity card, and who comes to the office with them?";
    // The refusals below, each on purpose.
    allowConsoleError(page, /status of 503 .*\/v1\/admin\/(conversations\/export\?|assistants\/[^/]+\/suggestions$|evals\/[^/]+\/cases$|sources(\/[^/]+\/answers)?$)/);
    const down = (method) => (route) =>
      route.request().method() === method ? route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "The database is not reachable." } } }) : route.fallback();
    await page.route("**/v1/admin/conversations/export?*", down("GET"));
    await page.route("**/v1/admin/assistants/*/suggestions", down("POST"));
    await page.route("**/v1/admin/evals", (route) => (route.request().method() === "GET" ? route.fulfill({ json: { items: [{ id: "evs_e2e", name: "Opening hours", assistantId: null, cases: 2 }] } }) : route.fallback()));
    await page.route("**/v1/admin/evals/*/cases", down("POST"));
    await page.route("**/v1/admin/sources", down("POST"));
    await page.route("**/v1/admin/sources/*/answers", down("PUT"));
    await insightsWith(page, { gaps: [question], top: [question] });
    const refused = async (name, press) => {
      const dialog = page.getByRole("dialog", { name });
      await dialog.getByRole("button", { name: press, exact: true }).click();
      await expect(dialog.getByRole("alert")).toBeVisible();
      const room = await dialog.evaluate((d) => {
        const [notice, head, foot] = ["[role=alert]", "[data-slot=dialog-header]", "[data-slot=dialog-footer]"].map((s) => d.querySelector(s).getBoundingClientRect());
        const pinned = getComputedStyle(d.querySelector("[data-slot=dialog-header]")).position === "sticky";
        return { above: Math.round(notice.top - (pinned ? head.bottom : 0)), below: Math.round(foot.top - notice.bottom) };
      });
      expect.soft(Math.min(room.above, room.below), `${name}: ${JSON.stringify(room)}`).toBeGreaterThanOrEqual(0);
      return dialog;
    };

    await signIn(page, "/console/conversations");
    await page.getByRole("button", { name: "Export", exact: true }).click();
    await refused("Export", "Download");

    await page.goto("/console/insights?days=7");
    await card(page, "Top questions").getByRole("button", { name: /^More actions for / }).click();
    await page.getByRole("menuitem", { name: "Add to suggested questions" }).click();
    await (await refused("Add to suggested questions", "Add")).getByRole("button", { name: "Cancel" }).click();
    const gaps = card(page, "Knowledge gaps");
    await gaps.getByRole("button", { name: /^More actions for / }).click();
    await page.getByRole("menuitem", { name: "Add to a test set" }).click();
    await (await refused("Add to a test set", "Add")).getByRole("button", { name: "Cancel" }).click();
    await gaps.getByRole("button", { name: /^Write the answer/ }).click();
    await page.getByRole("dialog").getByRole("textbox", { name: "Answer" }).fill("The child's old card and one parent.");
    await refused("Save as verified answer", "Save");
  });

  test("Conversations: a reply's «Correct this answer» saves the visitor's question masked, the transcript stays", async ({ page, request, baseURL }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.emulateMedia({ colorScheme: "light" });
    const tag = `conv${Date.now().toString(36)}`;
    const question = personal("What documents do I need for a residence change", tag);
    // Its own words, which no reply gives already: a second try would find nothing changed.
    const right = `An identity document and the new address, at the registry office (${tag}).`;
    const visitorId = `e2e-correct-${tag}`;
    await chat(request, baseURL, visitorId, question);

    await signIn(page, `/console/conversations?q=${visitorId}`);
    const table = page.getByRole("table", { name: "Conversations" });
    await expect(table.getByRole("row")).toHaveCount(2);
    await table.getByRole("row").nth(1).getByRole("button").first().click();
    const transcript = page.getByRole("dialog").filter({ has: page.getByRole("list", { name: "Messages" }) });
    // The visitor's question has none; the assistant's reply has its button, named with the question before it.
    const correct = transcript.getByRole("button", { name: named("Correct this answer", question), exact: true });
    await expect(correct).toHaveCount(1);
    await expect(transcript.getByRole("button", { name: /^Correct this answer/ })).toHaveCount(1);
    await expectWindowOk(page);
    await correct.click();
    const dialog = page.getByRole("dialog", { name: "Save as verified answer" });
    await expect(dialog.getByRole("textbox", { name: "Question" })).toHaveValue(question);
    const answer = dialog.getByRole("textbox", { name: "Answer" });
    if (!(await answer.inputValue())) await answer.fill("An identity document and the new address.");
    await expectWindowOk(page);
    // Escape with changes asks first, and closes only this dialog: the transcript stays open behind it.
    await answer.fill(right);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Keep editing" }).click();
    // The conversation behind reads itself again before the save has ended: the button is gone before the window closes.
    const mark = page.locator("[data-slot=written-mark]", { hasText: /^Corrected on / });
    const late = async (route) => {
      if (route.request().method() === "GET") await expect(mark).toBeAttached({ timeout: 20_000 });
      await route.continue();
    };
    await page.route("**/v1/admin/sources", late);
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    await page.unroute("**/v1/admin/sources", late);
    await expect(transcript).toBeVisible();
    // The reply says it in place of the button, and the focus is there.
    const saved = transcript.locator("[data-slot=written-mark]", { hasText: /^Corrected on / });
    await expect(saved).toBeFocused();
    await expect(transcript.getByRole("button", { name: /^Correct this answer/ })).toHaveCount(0);
    const stored = (await verifiedAnswers(request)).find((a) => a.question.includes(`residence change ${tag}`));
    expectMasked(stored, tag);
    expect(stored.answer).toBe(right);
    // Read again, the conversation says it to everyone, from what the server keeps, with the way to that answer.
    await page.goto(`/console/conversations?q=${visitorId}`);
    await table.getByRole("row").nth(1).getByRole("button").first().click();
    await expect(transcript.getByText(/^Corrected on /)).toBeVisible();
    await expect(transcript.getByRole("button", { name: /^Correct this answer/ })).toHaveCount(0);
    await transcript.getByRole("button", { name: /^See the answer: / }).click();
    await expect(page.getByRole("dialog").getByRole("textbox", { name: "Answer" })).toHaveValue(right);
    await expectWindowOk(page);
    await page.keyboard.press("Escape");
    await expect(transcript.getByRole("button", { name: /^See the answer: / })).toBeFocused();
    // On a phone, where no icon says its name, the eye alone stays outside, and the menu has both in words; closed, the
    // focus is back on what opened it.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(transcript.getByRole("button", { name: "Details" })).toHaveCount(0);
    await expect(transcript.getByRole("button", { name: /^See the answer: / })).toBeVisible();
    const more = transcript.getByRole("button", { name: /^More actions for / });
    await more.click();
    await expect(page.getByRole("menuitem")).toHaveText(["Details", "See the answer"]);
    await page.getByRole("menuitem", { name: "See the answer" }).click();
    await expect(page.getByRole("dialog").getByRole("textbox", { name: "Answer" })).toHaveValue(right);
    await page.keyboard.press("Escape");
    await expect(more).toBeFocused();
  });

  test("a phone in Italian with larger text: the dialog over the full-screen transcript, scrolled, and the focus back", async ({ page, request, baseURL }) => {
    test.setTimeout(90_000);
    const tag = `phone${Date.now().toString(36)}`;
    const visitorId = `e2e-correct-${tag}`;
    await chat(request, baseURL, visitorId, `How do I add the assistant to my website ${tag}?`);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "light" });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
    await page.addInitScript(() => localStorage.setItem("m-ai-a-console-lang", "it"));
    await signIn(page, `/console/conversations?q=${visitorId}`);
    await page.getByRole("list", { name: "Conversazioni" }).getByRole("button").first().click();
    const transcript = page.getByRole("dialog").filter({ has: page.getByRole("list", { name: "Messaggi" }) });
    const correct = transcript.getByRole("button", { name: /^Correggi questa risposta: / });
    await correct.click();
    const dialog = page.getByRole("dialog", { name: "Salva come risposta verificata" });
    await expect(dialog).toBeVisible();
    // On top of the transcript: what is at the dialog's centre is the dialog.
    const onTop = await dialog.evaluate((d) => {
      const r = d.getBoundingClientRect();
      return d.contains(document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 200)));
    });
    expect(onTop).toBe(true);
    // Taller than the screen with larger text: it scrolls inside, down to Save, and nothing scrolls sideways.
    const save = dialog.getByRole("button", { name: "Salva", exact: true });
    await save.scrollIntoViewIfNeeded();
    await expect(save).toBeInViewport();
    await expectWindowOk(page);
    await dialog.getByRole("button", { name: "Annulla" }).click();
    await expect(dialog).toBeHidden();
    await expect(transcript).toBeVisible();
    await expect(correct).toBeFocused();
    // Saved: the longer words wrap inside the reply instead of running out of it.
    await correct.click();
    await dialog.getByRole("textbox", { name: /^Risposta/ }).fill("Dalla sezione Widget: copia il codice e incollalo nel sito.");
    await dialog.getByRole("button", { name: "Salva", exact: true }).click();
    await expect(dialog).toBeHidden();
    const saved = transcript.locator("[data-slot=written-mark]", { hasText: /^Corretta il / });
    await expect(saved).toBeFocused();
    const seen = await saved.evaluate((b) => {
      const [r, reply, head, eye] = [b, b.closest("li"), b.parentElement, b.closest("li").querySelector("[data-row-action=clear]")].map((x) => x.getBoundingClientRect());
      return {
        inside: r.left >= reply.left - 0.5 && r.right <= reply.right + 0.5,
        // The eye stands beside the words, level with the head they are in, not on a line of its own under them.
        beside: eye.left >= r.right && eye.top < r.bottom && eye.bottom > r.top,
        level: eye.top <= head.top + 1,
      };
    });
    expect(seen).toEqual({ inside: true, beside: true, level: true });
    await expectWindowOk(page);
  });

  test("without knowledge:write (an analyst), none of these buttons shows", async ({ page, request, baseURL }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1366, height: 768 });
    const tag = `analyst${Date.now().toString(36)}`;
    const visitorId = `e2e-correct-${tag}`;
    await chat(request, baseURL, visitorId, `Where is the library ${tag}?`);
    const email = `analyst-${tag}@example.com`;
    const password = "a quiet bookshelf in the corner";
    const user = await request.post("/v1/admin/users", { headers: admin(), data: { email, name: "Analyst e2e", role: "analyst" } });
    expect(user.status(), await user.text()).toBe(201);
    const link = await (await request.post(`/v1/admin/users/${(await user.json()).id}/password-link`, { headers: admin(), data: { purpose: "invite", send: false } })).json();
    const token = new URL(link.url.replace("#/set-password", "set-password")).searchParams.get("token");
    expect((await request.post("/auth/password-link", { headers: { origin: baseURL }, data: { token, password } })).status()).toBe(200);
    await insightsWith(page, { gaps: [`When is the pool open ${tag}?`], downvoted: [{ question: `Where is the library ${tag}?`, answer: "In Via Roma [1]." }] });

    await page.goto("/console/insights?days=7");
    await page.getByLabel("E-mail").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByLabel("Password", { exact: true }).press("Enter");
    await expect(page.getByRole("heading", { name: "Insights", level: 1 })).toBeVisible();
    const gapRow = card(page, "Knowledge gaps").getByRole("listitem").filter({ hasText: `pool open ${tag}` });
    const ratedRow = card(page, "Answers rated not helpful").getByRole("listitem").filter({ hasText: `library ${tag}` });
    await expect(gapRow).toBeVisible();
    await expect(ratedRow).toBeVisible();
    await expect(page.getByRole("button", { name: /^(Write the answer|Correct this answer)/ })).toHaveCount(0);

    await page.goto(`/console/conversations?q=${visitorId}`);
    await page.getByRole("table", { name: "Conversations" }).getByRole("row").nth(1).getByRole("button").first().click();
    const transcript = page.getByRole("dialog").filter({ has: page.getByRole("list", { name: "Messages" }) });
    await expect(transcript.getByRole("button", { name: "Details" }).first()).toBeVisible();
    await expect(transcript.getByRole("button", { name: /^Correct this answer/ })).toHaveCount(0);
  });
});
