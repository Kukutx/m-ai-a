// The new console's Overview (React, preview at /console/), against the server with CONSOLE_PREVIEW on (e2e/preview.js),
// as the classic Overview's scenarios in console.spec.js: the period's figures with their change, a visitor waiting,
// what needs a person (one line per kind of problem), the health report for the period, the export as a spreadsheet,
// and the widgets not ready with their lists. On a laptop (1440, English, light) and a phone (390, Italian, browser
// text at 125 %, dark). Each screen: no sideways scrolling, no serious axe finding (WCAG 2.2 AA); the keyboard reaches
// every control in order, each with a visible focus ring.
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import { expect, seed, test } from "./helpers.js";
import { preview } from "./preview.js";

const key = () => seed(preview.state).adminKey;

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

async function expectScreenOk(page) {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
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

    // The welcome: the period in a sentence, the visitor waiting, and the way to them (the inbox is still classic: a new tab).
    const welcome = page.getByRole("heading", { level: 2, name: /^Good (morning|afternoon|evening)/ });
    await expect(welcome).toBeVisible();
    await expect(page.locator("#main")).toContainText(/In the last 7 days your assistants had \d+ conversations\./);
    await expect(page.locator("#main")).toContainText("1 visitor is waiting for a person.");
    const requests = page.getByRole("link", { name: /Go to the requests/ });
    await expect(requests).toHaveAttribute("href", "/admin/#/inbox");
    await expect(requests).toHaveAttribute("target", "_blank");

    // Five figures, each with its change against the previous period.
    const figures = page.getByRole("region", { name: "The period's figures" });
    // Each name links to where it is looked into (still the classic pages: they say so, and open a new tab).
    await expect(figures.locator('[data-slot="card-description"]')).toHaveText([/^Conversations/, /^Resolved by the assistant/, /^Handed to a person/, /^Questions without an answer/, /^Helpful ratings/]);
    await expect(figures.getByRole("link", { name: "Conversations (classic console, new tab)" })).toHaveAttribute("href", "/admin/#/conversations");
    await expect(figures.getByRole("link", { name: "Helpful ratings (classic console, new tab)" })).toHaveAttribute("href", "/admin/#/insights?days=7");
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
    await page.getByText("Model aliases", { exact: true }).click();
    await expect(page.getByRole("list", { name: "Model aliases" }).or(page.getByRole("table", { name: "Model aliases" })).first()).toContainText("standard");
    await expectScreenOk(page);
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
});
