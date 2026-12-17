// The new console's Overview, Conversations and Insights (React, preview at /console/), against the server with
// CONSOLE_PREVIEW on (e2e/preview.js). The Overview as the classic one's scenarios in console.spec.js: the period's
// figures with their change, a visitor waiting, what needs a person (one line per kind of problem), the health report
// for the period, the export as a spreadsheet, and the widgets not ready with their lists. On a laptop (1440, English, light) and a phone (390, Italian, browser
// text at 125 %, dark). Each screen: no sideways scrolling, no serious axe finding (WCAG 2.2 AA); the keyboard reaches
// every control in order, each with a visible focus ring.
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import { adminKeyForm, allowConsoleError, consolePages, expect, seed, test } from "./helpers.js";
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

async function signIn(page, path = "/console/overview") {
  await page.goto(path);
  const field = page.locator("#signin-key");
  const keyWay = page.getByRole("button", { name: /^(Sign in with the admin key|Accedi con la chiave di amministrazione)$/ });
  // A fresh database has no password yet: the admin key is the first way in; otherwise it is one click away.
  await expect(field.or(keyWay)).toBeVisible();
  if (!(await field.isVisible())) await keyWay.click();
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
      return { name: (el.getAttribute("aria-label") ?? el.textContent ?? "").replace(/\s+/g, " ").trim(), shown: r.width > 0 && r.height > 0 };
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

    // The models behind each alias, folded as in the classic console.
    await page.getByText("Model types", { exact: true }).click();
    await expect(page.getByRole("list", { name: "Model types" }).or(page.getByRole("table", { name: "Model types" })).first()).toContainText("standard");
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
    const note = confirm.getByLabel("Note (optional)");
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

    // The classic console asks for its own sign-in, then opens Quick setup itself, once: the address forgets it.
    const dialog = tab.getByRole("dialog", { name: "Quick setup" });
    const login = tab.locator(".login");
    await expect(login.or(dialog)).toBeVisible();
    if (await login.isVisible()) {
      const form = await adminKeyForm(tab);
      await form.locator("input").fill(key());
      await form.locator('button[type="submit"]').click();
    }
    await expect(dialog).toBeVisible();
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
      // The address opened anew (the development session is in memory: a reload signs in again) shows the same list.
      await signIn(page, `/console/conversations?q=${visitorId}`);
      await expect(table.getByRole("row")).toHaveCount(3);
      await expect(page.getByRole("searchbox", { name: "Search titles and visitors" })).toHaveValue(visitorId);
      const row = table.getByRole("row").filter({ hasText: `anonymous · anon:${visitorId}` }).filter({ hasNotText: `${visitorId}-gone` });
      await expect(row.getByText("Handoff requested")).toBeVisible();
      await expectScreenOk(page);

      // The transcript: who wrote what, the person of the team on the right, the visitor's photo and file.
      const title = row.getByRole("button").first();
      await title.click();
      const transcript = page.getByRole("dialog").filter({ has: page.getByRole("list", { name: "Messages" }) });
      await expect(transcript).toBeVisible();
      await expect(transcript).toContainText(`anonymous · anon:${visitorId}`);
      await expect(transcript).toContainText("Request for a person: waited");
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

      // The last activity filters what is loaded, and says so; Clear filters empties the search and the address.
      await page.getByRole("combobox", { name: "Last activity" }).selectOption({ label: "Today" });
      await expect(page.getByRole("status").filter({ hasText: "2 of 2 loaded conversations." })).toBeVisible();
      await page.getByRole("button", { name: "Clear filters" }).click();
      await expect(page).toHaveURL(/\/console\/conversations$/);
      await expect(page.getByRole("searchbox", { name: "Search titles and visitors" })).toHaveValue("");
      await expect(page.getByRole("combobox", { name: "Last activity" })).toHaveValue("0");

      // The export of the last 30 days: the server's spreadsheet, one row per message, and the JSON for developers.
      await page.getByRole("button", { name: "Export" }).click();
      const exporting = page.getByRole("dialog", { name: "Export" });
      const [csv] = await Promise.all([page.waitForEvent("download"), exporting.getByRole("button", { name: "Download" }).click()]);
      expect(csv.suggestedFilename()).toMatch(/^conversations-\d{4}-\d{2}-\d{2}\.csv$/);
      const bytes = readFileSync(await csv.path());
      expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
      const lines = bytes.subarray(3).toString("utf8").split("\r\n");
      expect(lines[0]).toBe("conversation_id,conversation_title,conversation_started_at,widget_id,assistant_id,visitor,visitor_kind,message_id,message_at,written_by,team_member,message,status,rating,rating_comment,offered_person");
      // Each text quoted; the reply of the person of the team by name.
      expect(lines.some((l) => l.startsWith(`"${c.id}",`) && l.includes(`"anon:${visitorId}","anonymous"`) && l.includes(`"team","Maria Rossi","Thank you, the reading is registered."`))).toBe(true);
      await expect(exporting).toBeHidden();
      await page.getByRole("button", { name: "Export" }).click();
      await exporting.getByRole("radio", { name: "NDJSON" }).click();
      const [ndjson] = await Promise.all([page.waitForEvent("download"), exporting.getByRole("button", { name: "Download" }).click()]);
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
      await expect(transcript).toContainText(`anonymous · anon:${visitorId}-gone`);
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
      await signIn(page, `/console/conversations?q=${visitorId}-gone`);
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
    await expect(list).toContainText(`anonimo · anon:${visitorId}`);
    await expectScreenOk(page);
    await list.getByRole("button").first().click();
    const transcript = page.getByRole("dialog").filter({ has: page.getByRole("list", { name: "Messaggi" }) });
    await expect(transcript.getByText("Visitatore", { exact: true })).toBeVisible();
    await expect(transcript.getByRole("button", { name: "Dettagli" })).toBeVisible();
    await expectScreenOk(page);
    await transcript.getByRole("button", { name: "Dettagli" }).click();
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
      await expect(figures.locator('[data-slot="card-description"]')).toHaveText(["Conversations", "Resolved by the assistant", "Questions", "Answered from knowledge", "Handoffs to people", "Satisfaction"]);
      await expect(figures).toContainText(/Helpful: \d+ · not helpful: [1-9]\d*/);
      await expectScreenOk(page);

      // A knowledge gap becomes a case of a test set; Escape asks before the typed phrases go.
      const gap = card(page, "Knowledge gaps").getByRole("listitem").filter({ hasText: question });
      await expect(gap).toContainText("3×");
      // Each row's button says which question it adds.
      const toSuite = gap.getByRole("button", { name: `Add to a test set: ${question}`, exact: true });
      await toSuite.click();
      const suiteDialog = page.getByRole("dialog", { name: "Add to a test set" });
      await suiteDialog.getByRole("combobox", { name: "Test set" }).selectOption({ label: suiteName });
      await expect(suiteDialog.getByRole("textbox", { name: "Question" })).toHaveValue(question);
      const must = suiteDialog.getByRole("textbox", { name: "Must include" });
      await must.fill("Sunday\n\nopening hours");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Keep editing" }).click();
      await expect(must).toHaveValue("Sunday\n\nopening hours");
      await expectScreenOk(page);
      await suiteDialog.getByRole("button", { name: "Add" }).click();
      await expect(suiteDialog).toBeHidden();
      // The row says it is added, on the same button, which keeps the focus and adds nothing more.
      const addedToSuite = gap.getByRole("button", { name: `Added to a test set: ${question}`, exact: true });
      await expect(addedToSuite).toBeFocused();
      await expect(addedToSuite).toHaveAttribute("aria-disabled", "true");
      // Playwright waits for an aria-disabled button to be enabled: the click is forced to show it does nothing.
      await addedToSuite.click({ force: true });
      await expect(suiteDialog).toHaveCount(0);
      const { items: cases } = await (await request.get(`/v1/admin/evals/${suite.id}/cases`, { headers: admin() })).json();
      expect(cases.map((x) => ({ question: x.question, mustInclude: x.mustInclude }))).toEqual([{ question, mustInclude: ["Sunday", "opening hours"] }]);

      // The answer rated not helpful, under the question it answered; its correction opens here, from the reply without
      // its citation marks when it cites the knowledge, else empty, as in a conversation (the saves themselves:
      // "Verified answers from Insights and Conversations" below).
      const ratedRow = card(page, "Answers rated not helpful").getByRole("listitem").filter({ hasText: `Not what I asked, ${tag}` });
      await expect(ratedRow).toContainText(question);
      const correct = ratedRow.getByRole("button", { name: `Correct this answer: ${question}`, exact: true });
      await correct.click();
      const fixing = page.getByRole("dialog", { name: "Save as verified answer" });
      await expect(fixing.getByRole("textbox", { name: "Question" })).toHaveValue(question);
      await expect(fixing.getByRole("textbox", { name: "Answer" })).toHaveValue(answer.citations?.length ? answer.content.replace(/ ?\[\d{1,2}\]/g, "").trim() : "");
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
      await expect(suggest.getByRole("status")).toHaveText("A visitor's words: rewrite them as the team would ask.");
      const rewritten = `When does the swimming pool open on Sunday? ${tag}`;
      await text.fill(rewritten);
      await expect(suggest.getByRole("status")).toHaveText("");
      await expectScreenOk(page);
      // Emptied, the question is asked for under its field, not by the browser's bubble.
      await text.fill("");
      await suggest.getByRole("button", { name: "Add" }).click();
      await expect(suggest.getByRole("alert")).toHaveText("Write the question.");
      await expect(text).toBeFocused();
      await expect(text).toHaveAttribute("aria-invalid", "true");
      await text.fill(rewritten);
      await expect(suggest.getByRole("alert")).toHaveCount(0);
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
      await page.getByRole("radio", { name: "30 days" }).click();
      await expect(page).toHaveURL(/\/console\/insights\?days=30$/);
      await expect(topics.getByRole("button", { name: "Analyze the last 30 days" })).toBeVisible();

      const stops = await keyboardWalk(page);
      // The period is one stop, the chosen one.
      for (const name of ["30 days", "Added to a test set: ", "Correct this answer: ", "Added to suggested questions: ", "Analyze the last 30 days"]) expect(stops.some((s) => s.startsWith(name)), `${name} in ${JSON.stringify(stops)}`).toBe(true);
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
    await expect(page.getByRole("region", { name: "I dati del periodo" })).toContainText("Risposte basate sulle fonti");
    await expect(card(page, "Domande più frequenti").getByRole("listitem").first()).toBeVisible();
    await expectScreenOk(page);
    await card(page, "Domande più frequenti").getByRole("button", { name: "Aggiungi alle domande suggerite" }).first().click();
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
  /** Every verified answer of every answers source, as the API reads them back. */
  async function verifiedAnswers(request) {
    const sources = await (await request.get("/v1/admin/sources", { headers: admin() })).json();
    const lists = await Promise.all(sources.filter((s) => s.type === "answers").map(async (s) => (await request.get(`/v1/admin/sources/${s.id}/answers`, { headers: admin() })).json()));
    return lists.flat();
  }
  /** A visitor's question with personal data in it, as stored when the assistant does not mask messages. */
  const personal = (what, tag) => `${what} ${tag}? Write to luca.verdi.${tag}@example.com or call 339 555 1234`;
  /**
   * Saved masked: neither the e-mail nor the phone number is kept (masked by the server, or already hidden by the dialog
   * from the conversation, in words), and the question is a visitor's words.
   */
  function expectMasked(saved, tag) {
    expect(saved, `a verified answer for ${tag}`).toBeTruthy();
    expect(saved.question).not.toContain("@example.com");
    expect(saved.question).not.toContain("555 1234");
    expect(saved.question).toMatch(/\[email\]|\[e-mail hidden\]/);
    expect(saved.question).toMatch(/\[phone\]|\[phone number hidden\]/);
    expect(saved.questionFromVisitor).toBe(true);
  }
  const HIDDEN = /^Hidden because the visitor wrote it about themselves: /;
  /** What is hidden, by name: names and postal addresses are left to the person. */
  const CHECK = /^Only e-mails, phone numbers, tax codes, IBANs, VAT and card numbers are hidden\. Check names, addresses, birth dates and ID numbers yourself\.$/;
  const REPLACES = "This question already has a verified answer here: the Answer shows it, and saving replaces it.";
  /** Insights with these gaps and rated answers, whatever the database holds. */
  async function insightsWith(page, { gaps = [], downvoted = [] }) {
    await page.route("**/v1/admin/insights?*", async (route) => {
      // Whatever assistant is chosen, these lists (an assistant made up for the filter is not the server's).
      const url = new URL(route.request().url());
      url.searchParams.delete("assistantId");
      const res = await route.fetch({ url: url.href });
      const body = await res.json();
      const now = new Date().toISOString();
      await route.fulfill({
        response: res,
        json: {
          ...body,
          quotesWithheld: false,
          knowledgeGaps: gaps.map((question) => ({ question, count: 3, lastAskedAt: now })),
          // An assistant's own reply, written to the end, citing the knowledge, unless a row says otherwise.
          downvoted: downvoted.map((d, i) => ({
            conversationId: `conv_e2e_rated_${i}`,
            messageId: `msg_e2e_rated_${i}`,
            assistantId: "ast_e2e_rated",
            comment: null,
            createdAt: now,
            complete: true,
            byPerson: false,
            cited: true,
            handoff: false,
            handoffProposed: false,
            ...d,
          })),
        },
      });
    });
  }

  test("Insights: write a gap's answer, correct a rated one, and a save someone else's overtook; personal data stays out", async ({ page, request, baseURL }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.emulateMedia({ colorScheme: "light" });
    const tag = `ins${Date.now().toString(36)}`;
    const gapQuestion = personal("When is the registry office open", tag);
    // A real conversation behind the rated reply: what its visitor wrote about themselves is hidden before saving; the
    // office's number in the reply stays. Made-up details: an example.com address, numbers from the unassigned +39 00.
    const email = `luca.verdi.${tag}@example.com`;
    const ratedQuestion = `How do I renew my identity card ${tag}? Write to ${email} or call +39 000 000 0000`;
    const ratedChat = await chat(request, baseURL, `e2e-rated-visitor-${tag}`, ratedQuestion);
    const { assistantId } = await (await request.get(`/v1/admin/widgets/${seed(preview.state).widgetId}`, { headers: admin() })).json();
    const assistants = await (await request.get("/v1/admin/assistants", { headers: admin() })).json();
    // A gap a verified answer already covers: its save races one made meanwhile by someone else.
    const raced = `Where do I pay the waste tax ${tag}?`;
    const sources = await (await request.get("/v1/admin/sources", { headers: admin() })).json();
    const answers =
      sources.find((s) => s.type === "answers") ??
      (await (await request.post("/v1/admin/sources", { headers: admin(), data: { name: `Verified answers ${tag}`, type: "answers", url: null, access: ["public"], maxPages: 1 } })).json());
    const first = await (await request.put(`/v1/admin/sources/${answers.id}/answers`, { headers: admin(), data: { question: raced, answer: "At the town hall." } })).json();
    // An answers source no assistant reads yet, so «Used by» shows what it ticks; a test set for the correction.
    const corrections = await (await request.post("/v1/admin/sources", { headers: admin(), data: { name: `Corrections ${tag}`, type: "answers", url: null, access: ["public"], maxPages: 1 } })).json();
    const suite = await (await request.post("/v1/admin/evals", { headers: admin(), data: { name: `Corrections e2e ${tag}`, assistantId } })).json();
    await insightsWith(page, {
      gaps: [gapQuestion, raced],
      downvoted: [
        { question: ratedQuestion, answer: `We will write to ${email} and call +39 000 000 0000 [1]. The office: +39 000 111 2222 [2].`, conversationId: ratedChat.id, assistantId },
        // No button where a conversation's reply has none.
        { question: `A person of the team replied ${tag}`, answer: "I checked: from 9.", byPerson: true },
        { question: `Only offered a person ${tag}`, answer: "Would you like to talk to a person?", handoffProposed: true },
        { question: `Only handed over ${tag}`, answer: "", handoff: true, cited: false },
        { question: `Stopped half-way ${tag}`, answer: "From", complete: false },
        // A reply that cites nothing is no starting point.
        { question: `Found nothing ${tag}`, answer: "I found nothing about this.", cited: false, conversationId: ratedChat.id, assistantId },
      ],
    });

    // A second assistant in the filter, so the list can be shown for one assistant or another.
    await page.route("**/v1/admin/assistants", async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const res = await route.fetch();
      await route.fulfill({ response: res, json: [...(await res.json()), { ...assistants[0], id: "ast_e2e_other", name: `Another assistant ${tag}`, sourceIds: [] }] });
    });
    await signIn(page, "/console/insights?days=7");
    const gaps = card(page, "Knowledge gaps");
    const gapRow = gaps.getByRole("listitem").filter({ hasText: `registry office open ${tag}` });
    // The gap: the question only, the person writes the answer.
    const write = gapRow.getByRole("button", { name: named("Write the answer", gapQuestion), exact: true });
    await write.click();
    const dialog = page.getByRole("dialog", { name: "Save as verified answer" });
    await expect(dialog.getByRole("textbox", { name: "Question" })).toHaveValue(gapQuestion);
    // The first focus is on the first field, not on Cancel.
    await expect(dialog.getByRole("combobox", { name: "Save in" })).toBeFocused();
    await expect(dialog.getByRole("textbox", { name: "Answer" })).toHaveValue("");
    await dialog.getByRole("textbox", { name: "Answer" }).fill("Monday to Friday, 9 to 12.");
    await expectScreenOk(page);
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    // Saved: the row says so on the same button, which keeps the focus and does nothing more.
    const written = gapRow.getByRole("button", { name: named("Saved as a verified answer", gapQuestion), exact: true });
    await expect(written).toBeFocused();
    await expect(written).toHaveAttribute("aria-disabled", "true");
    await written.click({ force: true });
    await expect(dialog).toHaveCount(0);
    // The mark holds for the site and assistant shown when it was saved: another assistant's list offers it again.
    const assistantFilter = page.getByRole("combobox", { name: "Assistant" });
    await assistantFilter.selectOption("ast_e2e_other");
    await expect(page).toHaveURL(/assistant=ast_e2e_other/);
    await expect(write).toBeVisible();
    await expect(written).toHaveCount(0);
    await assistantFilter.selectOption("");
    await expect(written).toBeVisible();

    // The rated replies follow a conversation's rules: no button on a person's reply, an offer of a person, a handoff
    // alone or a reply cut short; an uncited reply starts with an empty Answer.
    const rated = card(page, "Answers rated not helpful");
    // Six rows: the first five show, the sixth one click away.
    await rated.getByRole("button", { name: "Show all (6)" }).click();
    for (const what of ["A person of the team replied", "Only offered a person", "Only handed over", "Stopped half-way"]) {
      const row = rated.getByRole("listitem").filter({ hasText: `${what} ${tag}` });
      await expect(row).toBeVisible();
      await expect(row.getByRole("button")).toHaveCount(0);
    }
    await rated.getByRole("button", { name: named("Correct this answer", `Found nothing ${tag}`), exact: true }).click();
    await expect(dialog.getByRole("textbox", { name: "Answer" })).toHaveValue("");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();

    // The rated reply that cites: without its citation marks, and without what the visitor wrote about themselves.
    const ratedRow = rated.getByRole("listitem").filter({ hasText: `identity card ${tag}` });
    await ratedRow.getByRole("button", { name: named("Correct this answer", ratedQuestion), exact: true }).click();
    const correctedAnswer = "We will write to [e-mail hidden] and call [phone number hidden]. The office: +39 000 111 2222.";
    await expect(dialog.getByRole("textbox", { name: "Question" })).toHaveValue(`How do I renew my identity card ${tag}? Write to [e-mail hidden] or call [phone number hidden]`);
    await expect(dialog.getByRole("textbox", { name: "Answer" })).toHaveValue(correctedAnswer);
    await expect(dialog.getByText(HIDDEN)).toContainText("[e-mail hidden]");
    await expect(dialog.getByText(HIDDEN)).toContainText("[phone number hidden]");
    await expect(dialog.getByText(CHECK)).toBeVisible();
    // «Used by» ticks the conversation's assistant, and only it, in a source no assistant reads yet.
    await dialog.getByRole("combobox", { name: "Save in" }).selectOption(corrections.id);
    // By its id, not its name: in a full run other specs, running alongside, leave assistants with the same names.
    await expect(dialog.locator(`[role=checkbox][id="verify-use-${assistantId}"]`)).toBeChecked();
    await expect(dialog.getByRole("checkbox", { checked: true })).toHaveCount(1);
    await dialog.getByRole("combobox", { name: "Also add to a test set" }).selectOption(suite.id);
    // The test set refuses the case once: the answer is saved, the dialog says what is not done yet; saving again
    // finishes it, and nothing is saved twice.
    let refused = false;
    allowConsoleError(page, /status of 500 .*\/v1\/admin\/evals\/\w+\/cases/);
    await page.route(`**/v1/admin/evals/${suite.id}/cases`, async (route) => {
      if (route.request().method() === "POST" && !refused) {
        refused = true;
        return route.fulfill({ status: 500, json: { error: { code: "internal", message: "Internal error" } } });
      }
      return route.fallback();
    });
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    const left = `The answer is saved, but it is not yet added to the test set Corrections e2e ${tag}. Saving again finishes this, without saving anything twice.`;
    await expect(dialog.getByText(left)).toBeVisible();
    // The reason takes the focus: read out, and in view above the actions.
    await expect(page.locator(":focus")).toContainText(left);
    await expect(page.locator(":focus")).toBeInViewport();
    await expectScreenOk(page);
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(ratedRow.getByRole("button", { name: named("Saved as a verified answer", ratedQuestion), exact: true })).toBeFocused();

    const saved = await verifiedAnswers(request);
    expectMasked(saved.find((a) => a.question.includes(`registry office open ${tag}`)), tag);
    const corrected = saved.filter((a) => a.question.includes(`identity card ${tag}`));
    expect(corrected).toHaveLength(1);
    expectMasked(corrected[0], tag);
    expect(corrected[0].sourceId).toBe(corrections.id);
    expect(corrected[0].answer).toBe(correctedAnswer);
    const { items: cases } = await (await request.get(`/v1/admin/evals/${suite.id}/cases`, { headers: admin() })).json();
    expect(cases).toHaveLength(1);
    expect(cases[0].expectedAnswer).toBe(correctedAnswer);
    for (const kept of [JSON.stringify(corrected), JSON.stringify(cases)]) {
      expect(kept).not.toContain(email);
      expect(kept).not.toContain("000 000 0000");
    }
    expect((await (await request.get(`/v1/admin/assistants/${assistantId}`, { headers: admin() })).json()).sourceIds).toContain(corrections.id);

    // Someone else saves the same answer while this save is on its way: refused (409), the typed answer kept; read
    // again, it saves over theirs with the person's own words.
    const racedRow = gaps.getByRole("listitem").filter({ hasText: raced });
    await racedRow.getByRole("button", { name: named("Write the answer", raced), exact: true }).click();
    await dialog.getByRole("combobox", { name: "Save in" }).selectOption(answers.id);
    // The question already has a verified answer there: the Answer starts from it, and the dialog says saving replaces it.
    await expect(dialog.getByText(REPLACES)).toBeVisible();
    await expect(dialog.getByRole("textbox", { name: "Answer" })).toHaveValue("At the town hall.");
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
    await expectScreenOk(page);
    await dialog.getByRole("button", { name: "Reload and keep my changes" }).click();
    await expect(dialog.getByText("Reloaded as saved by the other person, with your changes kept. Check them, then save.")).toBeVisible();
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(racedRow.getByRole("button", { name: named("Saved as a verified answer", raced), exact: true })).toBeFocused();
    const after = (await verifiedAnswers(request)).find((a) => a.id === first.id);
    expect(after.answer).toBe("At the town hall, or online with pagoPA.");
  });

  test("Conversations: a reply's «Correct this answer» saves the visitor's question masked, the transcript stays", async ({ page, request, baseURL }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.emulateMedia({ colorScheme: "light" });
    const tag = `conv${Date.now().toString(36)}`;
    const question = personal("What documents do I need for a residence change", tag);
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
    await expectScreenOk(page);
    await correct.click();
    const dialog = page.getByRole("dialog", { name: "Save as verified answer" });
    // What the visitor wrote about themselves is hidden before anything is saved, and the dialog says so.
    await expect(dialog.getByRole("textbox", { name: "Question" })).toHaveValue(`What documents do I need for a residence change ${tag}? Write to [e-mail hidden] or call [phone number hidden]`);
    await expect(dialog.getByText(HIDDEN)).toBeVisible();
    const answer = dialog.getByRole("textbox", { name: "Answer" });
    if (!(await answer.inputValue())) await answer.fill("An identity document and the new address.");
    // Checked scrolled to its end, every box of «Used by» in view: in a full run other specs leave several assistants,
    // and axe measures a box that passes under the sticky actions as crowded, though no one can reach it there.
    await dialog.evaluate((d) => (d.scrollTop = d.scrollHeight));
    await expectScreenOk(page);
    // Escape with changes asks first, and closes only this dialog: the transcript stays open behind it.
    await answer.fill("An identity document and the new address, at the registry office.");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Keep editing" }).click();
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(transcript).toBeVisible();
    const saved = transcript.getByRole("button", { name: named("Saved as a verified answer", question), exact: true });
    await expect(saved).toBeFocused();
    await expect(saved).toHaveAttribute("aria-disabled", "true");
    const stored = (await verifiedAnswers(request)).find((a) => a.question.includes(`residence change ${tag}`));
    expectMasked(stored, tag);
    expect(stored.answer).toBe("An identity document and the new address, at the registry office.");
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
    await expectScreenOk(page);
    await dialog.getByRole("button", { name: "Annulla" }).click();
    await expect(dialog).toBeHidden();
    await expect(transcript).toBeVisible();
    await expect(correct).toBeFocused();
    // Saved: the longer words wrap inside the reply instead of running out of it.
    await correct.click();
    await dialog.getByRole("textbox", { name: /^Risposta/ }).fill("Dalla sezione Widget: copia il codice e incollalo nel sito.");
    await dialog.getByRole("button", { name: "Salva", exact: true }).click();
    await expect(dialog).toBeHidden();
    const saved = transcript.getByRole("button", { name: /^Salvata come risposta verificata: / });
    await expect(saved).toBeFocused();
    const inside = await saved.evaluate((b) => {
      const r = b.getBoundingClientRect();
      const reply = b.closest("li").getBoundingClientRect();
      return r.left >= reply.left - 0.5 && r.right <= reply.right + 0.5;
    });
    expect(inside).toBe(true);
    // Wrapped, its lines start at its left edge, the first one with the check mark: not centred. Measured where they
    // are drawn: browsers name the same alignment differently (Chromium 159 says "flow-start" for flex-start).
    const starts = await saved.evaluate((b) => {
      const s = getComputedStyle(b);
      const edge = b.getBoundingClientRect().left + parseFloat(s.borderLeftWidth) + parseFloat(s.paddingLeft);
      const range = document.createRange();
      const text = [...b.querySelectorAll("*"), b].flatMap((e) => [...e.childNodes]).filter((n) => n.nodeType === 3 && n.textContent.trim());
      const lines = new Map();
      for (const node of text) {
        range.selectNodeContents(node);
        for (const r of range.getClientRects()) if (r.width) lines.set(Math.round(r.top), Math.min(lines.get(Math.round(r.top)) ?? Infinity, r.left));
      }
      const tops = [...lines.keys()].sort((x, y) => x - y);
      return { mark: Math.round(b.querySelector("svg").getBoundingClientRect().left - edge), later: tops.slice(1).map((top) => Math.round(lines.get(top) - edge)) };
    });
    expect(Math.abs(starts.mark)).toBeLessThanOrEqual(1);
    expect(starts.later.length).toBeGreaterThan(0);
    for (const offset of starts.later) expect(Math.abs(offset)).toBeLessThanOrEqual(1);
    await expectScreenOk(page);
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

    // The console keeps its sign-in in the tab's memory: each address opened anew signs in again.
    const signInAsAnalyst = async (path) => {
      await page.goto(path);
      await page.getByLabel("E-mail").fill(email);
      await page.getByLabel("Password", { exact: true }).fill(password);
      await page.getByLabel("Password", { exact: true }).press("Enter");
    };
    await signInAsAnalyst("/console/insights?days=7");
    await expect(page.getByRole("heading", { name: "Insights", level: 1 })).toBeVisible();
    const gapRow = card(page, "Knowledge gaps").getByRole("listitem").filter({ hasText: `pool open ${tag}` });
    const ratedRow = card(page, "Answers rated not helpful").getByRole("listitem").filter({ hasText: `library ${tag}` });
    await expect(gapRow).toBeVisible();
    await expect(ratedRow).toBeVisible();
    await expect(page.getByRole("button", { name: /^(Write the answer|Correct this answer)/ })).toHaveCount(0);

    await signInAsAnalyst(`/console/conversations?q=${visitorId}`);
    await page.getByRole("table", { name: "Conversations" }).getByRole("row").nth(1).getByRole("button").first().click();
    const transcript = page.getByRole("dialog").filter({ has: page.getByRole("list", { name: "Messages" }) });
    await expect(transcript.getByRole("button", { name: "Details" }).first()).toBeVisible();
    await expect(transcript.getByRole("button", { name: /^Correct this answer/ })).toHaveCount(0);
  });
});
