// A list's row actions (1.0.56, lib/ui.js rowAction): icons below 90rem of window, words from it, each one's word as its
// name; what deletes or revokes keeps its word. API keys keep Rename and Revoke on one line. The Settings cards that
// the server's operator sets show their values as text. A topic's suggested article shows two points, the rest behind
// «Show all». The operator-set cards and the topics are answered here (page.route): nothing on the server changes for
// them.
import { expect, openPage, seed, signIn, test } from "./helpers.js";

test.describe.configure({ timeout: 120_000 });

const auth = () => ({ authorization: `Bearer ${seed().adminKey}` });
const shownPage = (page) => page.locator("section.page:not(.pending)");
const stamp = () => Date.now().toString(36);

/** How each row action of `rows` is drawn: an icon (its word as a tip) or its word, and its accessible name. */
const drawn = (rows) =>
  rows.locator(".row-act").evaluateAll((els) =>
    els.map((b) => {
      const word = b.querySelector(".row-act-name");
      const svg = b.querySelector("svg");
      return {
        name: word.textContent,
        icon: !!svg && getComputedStyle(svg).display !== "none" && getComputedStyle(word).position === "absolute",
        word: getComputedStyle(word).position === "static" && (!svg || getComputedStyle(svg).display === "none"),
        width: Math.round(b.getBoundingClientRect().width),
      };
    }),
  );

test("row actions: icons below 90rem of window with their words as names, words from it; Delete keeps its word", async ({ page, request }) => {
  const made = await (await request.post("/v1/admin/actions", { headers: auth(), data: { name: `righe_${stamp()}`, title: "Look up a request", description: "Finds a request by its number.", url: "https://api.example.com/requests" } })).json();
  try {
    await page.setViewportSize({ width: 1366, height: 900 });
    await signIn(page);
    await openPage(page, "actions");
    const row = shownPage(page).locator("tr", { hasText: "Look up a request" });
    let acts = await drawn(row);
    expect(acts.map((a) => a.name)).toEqual(["Edit", "Test"]);
    expect(acts.every((a) => a.icon && !a.word && a.width <= 48), JSON.stringify(acts)).toBe(true);
    await expect(row.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
    // Delete keeps its word.
    await expect(row.getByRole("button", { name: "Delete" })).toHaveText("Delete");

    // Knowledge: the demo source's actions, Delete behind «⋯».
    await openPage(page, "knowledge");
    const source = shownPage(page).locator("tbody tr").first();
    acts = await drawn(source);
    expect(acts.length, JSON.stringify(acts)).toBeGreaterThan(1);
    expect(acts.every((a) => a.icon), JSON.stringify(acts)).toBe(true);
    await source.getByRole("button", { name: /^More actions for / }).click();
    await expect(page.getByRole("menuitem", { name: "Delete" })).toBeVisible();
    await page.keyboard.press("Escape");

    // From 90rem: the words, and no icon.
    await page.setViewportSize({ width: 1600, height: 900 });
    acts = await drawn(source);
    expect(acts.every((a) => a.word && !a.icon), JSON.stringify(acts)).toBe(true);
  } finally {
    await request.delete(`/v1/admin/actions/${made.id}`, { headers: auth() });
  }
});

test("API keys: Rename and Revoke on one line, Revoke in words, at every width", async ({ page, request }) => {
  const made = await (await request.post("/v1/admin/keys", { headers: auth(), data: { name: `Agent checks ${stamp()}` } })).json();
  const id = made.id ?? made.key?.id;
  try {
    await signIn(page);
    for (const [width, height] of [[2576, 1300], [1366, 900], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await openPage(page, "settings");
      const row = shownPage(page).locator(".set-keys tr", { hasText: "Agent checks" });
      const rename = row.getByRole("button", { name: "Rename" });
      const revoke = row.getByRole("button", { name: "Revoke" });
      await expect(revoke).toHaveText("Revoke");
      const [a, b] = [await rename.boundingBox(), await revoke.boundingBox()];
      expect(Math.abs(a.y - b.y), `${width}: ${JSON.stringify([a, b])}`).toBeLessThanOrEqual(1);
    }
  } finally {
    if (id) await request.delete(`/v1/admin/keys/${id}`, { headers: auth() });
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

test("Operator hours: a day's «Add a range» is a «+» below 90rem, named with its day", async ({ page }) => {
  // A schedule as the page reads it, answered here.
  const week = { mon: [{ from: "09:00", to: "13:00" }], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] };
  await page.route("**/v1/admin/operator-hours", (route) => (route.request().method() === "GET" ? route.fulfill({ json: { hours: { timeZone: "Europe/Rome", weekly: week, exceptions: [], outsideHours: "contact", message: null }, status: null } }) : route.fallback()));
  await page.setViewportSize({ width: 1366, height: 900 });
  await signIn(page);
  await openPage(page, "hours");
  const add = shownPage(page).getByRole("button", { name: "Add a range to Monday" });
  await expect(add).toBeVisible();
  const how = await add.evaluate((b) => ({ svg: getComputedStyle(b.querySelector("svg")).display, word: getComputedStyle(b.querySelector(".row-act-name")).position, width: b.getBoundingClientRect().width }));
  expect(how.svg).not.toBe("none");
  expect(how.word).toBe("absolute");
  expect(how.width).toBeLessThanOrEqual(48);
});

test("Analytics' top questions: «Add» under the heading «Suggested questions», its name whole; a «+» below 90rem", async ({ page }) => {
  await page.route("**/v1/admin/insights?*", async (route) => {
    const res = await route.fetch();
    const topQuestions = Array.from({ length: 5 }, (_, i) => ({ question: `What are the registry office's hours, case ${i + 1}?`, count: 5 - i }));
    await route.fulfill({ response: res, json: { ...(await res.json()), topQuestions } });
  });
  await page.setViewportSize({ width: 1600, height: 900 });
  await signIn(page);
  await openPage(page, "insights");
  const card = shownPage(page).locator(".card", { has: page.getByRole("heading", { name: "Top questions" }) });
  await expect(card.locator("thead th")).toHaveText(["Question", "Times asked", "Suggested questions"]);
  const add = card.getByRole("button", { name: "Add to suggested questions" });
  await expect(add).toHaveCount(5);
  await expect(add.first()).toHaveText("Add");
  expect((await drawn(card.locator("tbody tr").first()))[0]).toMatchObject({ word: true, icon: false });
  await page.setViewportSize({ width: 1366, height: 900 });
  expect((await drawn(card.locator("tbody tr").first()))[0]).toMatchObject({ word: false, icon: true });
});
