// The 1.0.55 look sweep's console fixes: the audit log in words, with objects by name; a new playbook's code name made
// from its title; a field the browser refuses marked by the console, also under «Advanced settings»; the verified
// answers dialog with one title and its form at hand; Insights on a wide screen; dialog titles at most two lines; the
// user menu's developer link only for those who can make API keys.
import { allowConsoleError, expect, openPage, seed, signIn, signInAs, test } from "./helpers.js";

test.describe.configure({ timeout: 120_000 });

const auth = () => ({ authorization: `Bearer ${seed().adminKey}` });
const tag = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function post(page, path, data) {
  const res = await page.request.post(`/v1/admin${path}`, { headers: auth(), data });
  expect(res.ok(), await res.text()).toBe(true);
  return res.json();
}

test("the audit log names each action in words and what it changed by its name, the ID in the details only", async ({ page }) => {
  const t = tag();
  const playbook = await post(page, "/playbooks", { name: `audit-${t}`, title: `Audit log playbook ${t}`, description: "When the e2e test needs it.", instructions: "1. Answer." });
  const reply = await post(page, "/saved-replies", { title: `Audit log reply ${t}`, body: "Thank you, we will answer soon.", language: "en", personal: false });
  try {
    await signIn(page);
    await openPage(page, "audit");
    // Every action on the first page reads as words, never as the server's code ("saved-replies.create").
    const badges = page.locator("section.page:not(.pending) tbody td:nth-child(2) .badge:not(.warn)");
    await expect(badges.first()).toBeVisible();
    for (const text of await badges.allTextContents()) expect(text, "an action shown as its code").not.toMatch(/^[a-z][a-z-]*\.[a-z-]+$/);

    // Filtered by what was changed: the playbook by its title, not its ID.
    await page.getByRole("searchbox", { name: "ID of what was changed" }).fill(playbook.id);
    const row = page.locator("section.page:not(.pending) tbody tr", { hasText: `Audit log playbook ${t}` });
    await expect(row).toHaveCount(1);
    await expect(row.locator(".badge").first()).toHaveText("Playbook: create");
    await expect(row).not.toContainText(playbook.id);
    // The details: titled with the action's words, the ID beside the name.
    await row.getByRole("button", { name: "Details" }).click();
    const details = page.getByRole("dialog", { name: "Playbook: create" });
    await expect(details).toBeVisible();
    await expect(details.locator("tbody")).toContainText(`Audit log playbook ${t} · ${playbook.id}`);
    await details.getByRole("button", { name: "Close" }).first().click();

    // A quick reply, which showed «saved-replies.create».
    await page.getByRole("searchbox", { name: "ID of what was changed" }).fill(reply.id);
    const replyRow = page.locator("section.page:not(.pending) tbody tr").first();
    await expect(replyRow.locator(".badge").first()).toHaveText("Quick reply: create");
    await expect(replyRow).not.toContainText(reply.id);
  } finally {
    await page.request.delete(`/v1/admin/playbooks/${playbook.id}`, { headers: auth() });
    await page.request.delete(`/v1/admin/saved-replies/${reply.id}`, { headers: auth() });
  }
});

test("the audit log asks again for the names it could not read, and names an object by its current name", async ({ page }) => {
  const t = tag();
  const playbook = await post(page, "/playbooks", { name: `renamed-${t}`, title: `Old title ${t}`, description: "When the e2e test needs it.", instructions: "1. Answer." });
  const renamed = await page.request.patch(`/v1/admin/playbooks/${playbook.id}`, { headers: auth(), data: { title: `New title ${t}`, ...(playbook.revision === undefined ? {} : { revision: playbook.revision }) } });
  expect(renamed.ok(), await renamed.text()).toBe(true);
  // The list of playbooks fails once, as the audit log first reads it.
  let failed = 0;
  await page.route(/\/v1\/admin\/playbooks(\?|$)/, (route) => {
    if (route.request().method() === "GET" && page.url().includes("#/audit") && !failed++) return route.fulfill({ status: 500, json: { error: { code: "internal", message: "e2e" } } });
    return route.continue();
  });
  allowConsoleError(page, /status of 500 .*\/v1\/admin\/playbooks/);
  try {
    await signIn(page);
    await openPage(page, "audit");
    await expect.poll(() => failed).toBe(1);
    // The next load asks again: the entry made with the old title shows the playbook's name now.
    await page.getByRole("searchbox", { name: "ID of what was changed" }).fill(playbook.id);
    const created = page.locator("section.page:not(.pending) tbody tr", { has: page.locator(".badge", { hasText: "Playbook: create" }) });
    await expect(created).toHaveCount(1);
    await expect(created).toContainText(`New title ${t}`);
    expect(failed).toBe(2);
  } finally {
    await page.request.delete(`/v1/admin/playbooks/${playbook.id}`, { headers: auth() });
  }
});

test("a new playbook's code name is made from its title, and a refused one is marked under Advanced settings, in words", async ({ page }) => {
  await signIn(page);
  await openPage(page, "playbooks");
  await page.getByRole("button", { name: "New playbook" }).click();
  const dlg = page.getByRole("dialog", { name: "New playbook" });
  // The title comes first; the code name follows it, folded away.
  await expect(dlg.locator("input, textarea").first()).toHaveAttribute("name", "title");
  const name = dlg.locator('input[name="name"]');
  await expect(name).toBeHidden();
  const t = tag();
  await dlg.getByLabel("Title").fill(`Città: prenotazione ${t}`);
  await dlg.getByLabel("When to use").fill("When someone asks to book an appointment at an office.");
  await dlg.getByLabel("Steps").fill("1. Ask which service it is for.\n2. Give the link to book.");
  await expect(name).toHaveValue(`citta-prenotazione-${t}`);

  // A title that gives no code name (digits only): Create opens the fold and says why on the field, focused there,
  // with no browser bubble and nothing marked elsewhere.
  await dlg.getByLabel("Title").fill("2026");
  await expect(name).toHaveValue("");
  await dlg.getByRole("button", { name: "Create" }).click();
  await expect(dlg.locator("details.fm-more")).toHaveAttribute("open", "");
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(dlg.locator("[data-field-error]")).toHaveText(["Fill in this field."]);
  await expect(dlg.getByLabel("Title")).not.toHaveAttribute("aria-invalid", "true");
  // A title that gives one again: the code name follows and its mark goes, with no new press of Create.
  await dlg.getByLabel("Title").fill(`Booking ${t}`);
  await expect(name).toHaveValue(`booking-${t}`);
  await expect(dlg.locator("[data-field-error]")).toHaveCount(0);
  await expect(name).not.toHaveAttribute("aria-invalid", "true");
  // A name of the wrong form: the rule in words.
  await name.fill("Booking 2026");
  await expect(dlg.locator("[data-field-error]")).toHaveCount(0);
  await dlg.locator("details.fm-more > summary").click();
  await dlg.getByRole("button", { name: "Create" }).click();
  await expect(name).toBeFocused();
  await expect(dlg.locator("[data-field-error]")).toHaveText(["Lowercase letters, digits, - and _, starting with a letter."]);
  // Fixed, it saves; the list shows the title and the number of steps, not the code name.
  await name.fill(`booking-${t}`);
  await dlg.getByLabel("Title").fill(`Booking ${t}`);
  await expect(name).toHaveValue(`booking-${t}`);
  await dlg.getByRole("button", { name: "Create" }).click();
  await expect(dlg).toBeHidden();
  const row = page.locator("section.page:not(.pending) tbody tr", { hasText: `Booking ${t}` });
  await expect(row).toContainText("2 steps");
  await expect(row).not.toContainText(`booking-${t}`);
  const { items } = await (await page.request.get("/v1/admin/playbooks", { headers: auth() })).json();
  for (const x of items.filter((p) => p.name === `booking-${t}`)) await page.request.delete(`/v1/admin/playbooks/${x.id}`, { headers: auth() });
});

test("a code name taken by someone else while the form was open is shown on the field, with Advanced settings open", async ({ page }) => {
  const t = tag();
  await signIn(page);
  await openPage(page, "playbooks");
  await page.getByRole("button", { name: "New playbook" }).click();
  const dlg = page.getByRole("dialog", { name: "New playbook" });
  const name = dlg.locator('input[name="name"]');
  await dlg.getByLabel("Title").fill(`Collision ${t}`);
  await expect(name).toHaveValue(`collision-${t}`);
  await dlg.getByLabel("When to use").fill("When two people make the same playbook at once.");
  await dlg.getByLabel("Steps").fill("1. Answer.");
  // Someone else saves a playbook with the same code name meanwhile.
  const first = await post(page, "/playbooks", { name: `collision-${t}`, title: `Collision ${t}`, description: "Saved first, from another tab.", instructions: "1. Answer." });
  try {
    allowConsoleError(page, /status of 409 .*\/v1\/admin\/playbooks/);
    await dlg.getByRole("button", { name: "Create" }).click();
    await expect(dlg.locator("details.fm-more")).toHaveAttribute("open", "");
    await expect(name).toBeFocused();
    await expect(name).toHaveAttribute("aria-invalid", "true");
    await expect(dlg.locator("[data-field-error]")).toHaveText(["This name is already in use: choose another one."]);
    // Another name saves it.
    await name.fill(`collision-${t}-2`);
    await dlg.getByRole("button", { name: "Create" }).click();
    await expect(dlg).toBeHidden();
  } finally {
    const { items } = await (await page.request.get("/v1/admin/playbooks", { headers: auth() })).json();
    for (const x of items.filter((p) => p.name.startsWith(`collision-${t}`))) await page.request.delete(`/v1/admin/playbooks/${x.id}`, { headers: auth() });
    expect(first.id).toBeTruthy();
  }
});

test("the verified answers dialog: one title with the source under it, plain words, and its form one press away", async ({ page }) => {
  const t = tag();
  // A source name (at most 200 characters) that needs more than two lines in the dialog's header on a phone.
  const longName = `Answers checked by the registry office ${t} ${"and the tax office, the technical office and the library ".repeat(5)}`.slice(0, 200).trim();
  const source = await post(page, "/sources", { name: longName, type: "answers" });
  try {
    for (let i = 1; i <= 12; i++) {
      const res = await page.request.put(`/v1/admin/sources/${source.id}/answers`, { headers: auth(), data: { question: `How do I book appointment number ${i}?`, answer: `Book it online or call the office (${i}).` } });
      expect(res.ok(), await res.text()).toBe(true);
    }
    await signIn(page);
    await openPage(page, "knowledge");
    // A phone, from here: the menu is folded away there, the page is already open.
    await page.setViewportSize({ width: 390, height: 844 });
    const row = page.locator("section.page:not(.pending) tr", { hasText: `Answers checked by the registry office ${t}` });
    await expect(row.first()).toBeVisible();
    // On a phone Answers is in the row, or behind its «⋯».
    const answersButton = row.getByRole("button", { name: "Answers", exact: true }).locator("visible=true");
    if (await answersButton.count()) await answersButton.first().click();
    else {
      await row.locator("button.row-more").locator("visible=true").first().click();
      await page.getByRole("menuitem", { name: "Answers", exact: true }).click();
    }
    const dlg = page.getByRole("dialog", { name: `Verified answers: ${longName}` });
    await expect(dlg).toBeVisible();
    await expect(dlg.locator(".top h2")).toHaveText("Verified answers");
    const sub = dlg.locator(".top .dlg-sub");
    await expect(sub).toHaveText(longName);
    // At most two lines, the whole name on hover.
    const lines = await sub.evaluate((el) => Math.round(el.clientHeight / parseFloat(getComputedStyle(el).lineHeight)));
    expect(lines).toBeLessThanOrEqual(2);
    await expect(sub).toHaveAttribute("title", longName);
    await expect(dlg).not.toContainText("embedding");
    await expect(dlg).not.toContainText("Markdown");
    // «Add an answer» at the top brings the form into view, ready to type.
    await dlg.getByRole("button", { name: "Add an answer" }).click();
    const question = dlg.getByLabel("Question", { exact: true });
    await expect(question).toBeFocused();
    await expect(question).toBeInViewport();
  } finally {
    await page.request.delete(`/v1/admin/sources/${source.id}`, { headers: auth() });
  }
});

test("«Add an answer» never saves over the answer open in the editor, and marks of a refused save go with its draft", async ({ page }) => {
  const t = tag();
  const source = await post(page, "/sources", { name: `Answers kept apart ${t}`, type: "answers" });
  const answers = () => page.request.get(`/v1/admin/sources/${source.id}/answers`, { headers: auth() }).then((r) => r.json());
  try {
    const put = await page.request.put(`/v1/admin/sources/${source.id}/answers`, { headers: auth(), data: { question: "How do I renew an identity card?", answer: "Book it at the registry office." } });
    expect(put.ok(), await put.text()).toBe(true);
    await signIn(page);
    await openPage(page, "knowledge");
    const row = page.locator("section.page:not(.pending) tr", { hasText: `Answers kept apart ${t}` });
    await row.getByRole("button", { name: "Answers", exact: true }).locator("visible=true").first().click();
    const dlg = page.getByRole("dialog", { name: `Verified answers: Answers kept apart ${t}` });
    const question = dlg.getByLabel("Question", { exact: true });
    const answer = dlg.getByLabel("Answer", { exact: true });

    // An empty save is refused on its fields; opening an answer replaces the draft, and its marks go with it.
    await dlg.getByRole("button", { name: "Save answer" }).click();
    await expect(dlg.locator("[data-field-error]").first()).toHaveText("Fill in this field.");
    await dlg.locator("tr", { hasText: "How do I renew an identity card?" }).getByRole("button", { name: "Edit" }).click();
    await expect(question).toHaveValue("How do I renew an identity card?");
    await expect(dlg.locator("[data-field-error]")).toHaveCount(0);
    await expect(question).not.toHaveAttribute("aria-invalid", "true");

    // Changed, then «Add an answer»: asked first; Cancel keeps the change in the editor.
    await question.fill("How do I renew an identity card quickly?");
    await dlg.getByRole("button", { name: "Add an answer" }).click();
    const leave = page.getByRole("dialog", { name: "Leave without saving your changes?" });
    await leave.getByRole("button", { name: "Cancel" }).click();
    await expect(question).toHaveValue("How do I renew an identity card quickly?");
    await expect(dlg.getByRole("heading", { name: "Edit answer" })).toBeVisible();
    // Asked again and left: an empty form for a new answer, which is saved as one.
    await dlg.getByRole("button", { name: "Add an answer" }).click();
    await leave.getByRole("button", { name: "Leave without saving" }).click();
    await expect(dlg.getByRole("heading", { name: "Add an answer" })).toBeVisible();
    await expect(question).toHaveValue("");
    await expect(question).toBeFocused();
    await question.fill("Where do I pay the waste tax?");
    await answer.fill("At the tax office, or online.");
    await dlg.getByRole("button", { name: "Save answer" }).click();
    await expect(dlg.locator("tbody tr")).toHaveCount(2);
    const saved = (await answers()).map((a) => `${a.question} | ${a.answer}`).sort();
    expect(saved).toEqual(["How do I renew an identity card? | Book it at the registry office.", "Where do I pay the waste tax? | At the tax office, or online."]);
  } finally {
    await page.request.delete(`/v1/admin/sources/${source.id}`, { headers: auth() });
  }
});

test("Insights on a wide screen: short lists side by side, the others across the page with text at a reading width, ratings without emoji", async ({ page }) => {
  await page.setViewportSize({ width: 2200, height: 1080 });
  await signIn(page);
  await openPage(page, "insights");
  const shown = page.locator("section.page:not(.pending)");
  const box = async (heading) => shown.locator(".card", { has: page.getByRole("heading", { name: heading, exact: true }) }).boundingBox();
  const gaps = await box("Knowledge gaps");
  const down = await box("Answers rated not helpful");
  expect(Math.abs(gaps.y - down.y)).toBeLessThan(2);
  expect(down.x).toBeGreaterThan(gaps.x + gaps.width - 1);
  const tools = await box("Tools");
  const guards = await box("Guardrails");
  expect(Math.abs(tools.y - guards.y)).toBeLessThan(2);
  // The top questions reach the gutter like the cards above them; only running text keeps a reading width.
  const top = await box("Top questions");
  expect(Math.abs(top.x + top.width - (down.x + down.width))).toBeLessThan(2);
  const paragraphs = shown.locator(".card.ins-read p");
  for (const width of await paragraphs.evaluateAll((els) => els.map((el) => getComputedStyle(el).maxInlineSize))) expect(width).not.toBe("none");
  await expect(shown.locator(".stat", { hasText: "Positive / negative ratings" }).locator(".v")).toHaveText(/^\d+ \/ \d+$/);
  await expect(shown).not.toContainText("👍");

  // Narrower (1600 px: each would get less than 48rem), one under the other.
  await page.setViewportSize({ width: 1600, height: 900 });
  const gaps2 = await box("Knowledge gaps");
  const down2 = await box("Answers rated not helpful");
  expect(down2.y).toBeGreaterThan(gaps2.y + gaps2.height - 1);
});

test("the user menu offers the API reference only to those who can make API keys", async ({ page, browser }) => {
  await signInAs(page, "agent");
  await page.locator("summary.who").click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  await expect(page.getByRole("link", { name: "API reference (OpenAPI)" })).toHaveCount(0);

  const context = await browser.newContext();
  const admin = await context.newPage();
  try {
    await signIn(admin);
    await admin.locator("summary.who").click();
    await expect(admin.getByRole("link", { name: "API reference (OpenAPI)" })).toBeVisible();
  } finally {
    await context.close();
  }
});

// A refused Save never says nothing: when the first field the browser refuses is in a part of the form hidden now
// (left over from a choice changed since), the words stay in sight by Save. Each case passes either way: once the
// page itself no longer checks the hidden field, the save simply goes through.
/** Waits for the Save to be answered: saved (`done()`) or refused with words in sight; returns the refusal's line or null. */
async function savedOrSaid(page, done) {
  const note = page.locator("[data-refused-note]");
  await expect.poll(async () => (await done()) || (await note.count()) > 0, { timeout: 15_000 }).toBe(true);
  if (await done()) return null;
  await expect(note).toHaveCount(1);
  await expect(note).toBeVisible();
  await expect(note).toBeInViewport();
  await expect(note).toContainText("It is in a part of the form that is not shown now.");
  return note;
}

test("operator hours: a special day left without a date, then «At any time», is said by Save", async ({ page }) => {
  const saved = [];
  await page.route("**/v1/admin/operator-hours", async (route) => {
    if (route.request().method() !== "PUT") return route.fulfill({ json: { hours: null, status: null } });
    saved.push(route.request().postDataJSON());
    return route.fulfill({ json: { hours: route.request().postDataJSON().hours, status: null } });
  });
  await signIn(page);
  await openPage(page, "hours");
  const shown = page.locator("section.page:not(.pending)");
  await shown.getByRole("radio", { name: /On a weekly schedule/ }).check();
  await shown.getByRole("button", { name: "Add a special day" }).click();
  await shown.getByRole("radio", { name: /At any time/ }).check();
  await shown.getByRole("button", { name: "Save" }).click();
  const note = await savedOrSaid(page, async () => saved.length > 0);
  if (!note) return expect(saved[0]).toEqual({ hours: null });
  await expect(note).toContainText("«Special day 1: date»: Fill in this field.");
  // Back on the schedule with the date given: the line goes, and the save goes through.
  await shown.getByRole("radio", { name: /On a weekly schedule/ }).check();
  await shown.getByLabel("Special day 1: date").fill("2027-01-06");
  await expect(note).toHaveCount(0);
  await shown.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => saved.length).toBe(1);
  expect(saved[0].hours.exceptions[0].date).toBe("2027-01-06");
});

test("models: a context window of 1, then an Anthropic model, is said by Connect", async ({ page }) => {
  // No provider is called: the server's model list and the connection test are answered here.
  await page.route(/\/v1\/admin\/model-connections\/models(\?|$)/, (route) => route.fulfill({ json: { models: ["claude-opus-5-5", "claude-sonnet-5-5"] } }));
  await page.route(/\/v1\/admin\/model-connections\/test(\?|$)/, (route) => route.fulfill({ json: { ok: true, durationMs: 420, reply: "OK" } }));
  const name = `Hidden context ${tag()}`;
  const mine = async () => (await (await page.request.get("/v1/admin/model-connections", { headers: auth() })).json()).filter((c) => c.name === name);
  try {
    await signIn(page);
    await openPage(page, "models");
    await page.getByRole("button", { name: "Connect a model" }).click();
    const dlg = page.getByRole("dialog", { name: "Connect a model" });
    await dlg.getByLabel("Provider").selectOption("ollama");
    await dlg.locator("details.fm-more > summary").click();
    await dlg.getByLabel("Name", { exact: true }).fill(name);
    await dlg.getByLabel("Context window (optional)").fill("1");
    await dlg.getByLabel("Provider").selectOption("anthropic");
    await dlg.getByLabel("API key").fill("sk-e2e-not-a-real-key-0123456789");
    await dlg.getByRole("button", { name: "Connect", exact: true }).click();
    const note = await savedOrSaid(page, async () => (await mine()).length > 0);
    if (note) await expect(note).toContainText("«Context window»: At least");
  } finally {
    for (const c of await mine()) await page.request.delete(`/v1/admin/model-connections/${c.id}`, { headers: auth() });
  }
});

test("knowledge: a malformed address, then Verified answers, is said by Add", async ({ page }) => {
  const name = `Hidden address ${tag()}`;
  const mine = async () => (await (await page.request.get("/v1/admin/sources", { headers: auth() })).json()).filter((s) => s.name === name);
  try {
    await signIn(page);
    await openPage(page, "knowledge");
    await page.getByRole("button", { name: "Add knowledge" }).click();
    const dlg = page.getByRole("dialog", { name: "Add knowledge" });
    await dlg.getByLabel("Name", { exact: true }).fill(name);
    await dlg.getByLabel("URL", { exact: true }).fill("not an address");
    await dlg.getByLabel("Type").selectOption("answers");
    await dlg.getByRole("button", { name: "Add", exact: true }).click();
    const note = await savedOrSaid(page, async () => (await mine()).length > 0);
    if (note) await expect(note).toContainText("«URL»: Enter a full address, starting with https://.");
  } finally {
    for (const s of await mine()) await page.request.delete(`/v1/admin/sources/${s.id}`, { headers: auth() });
  }
});

test("a refused Save is said once to screen readers, by its first field, with how many more there are", async ({ page }) => {
  await signIn(page);
  await openPage(page, "playbooks");
  await page.getByRole("button", { name: "New playbook" }).click();
  const dlg = page.getByRole("dialog", { name: "New playbook" });
  await dlg.getByRole("button", { name: "Create" }).click();
  await expect(dlg.getByLabel("Title")).toBeFocused();
  // The status line inside the dialog (a modal dialog hides the page behind it from screen readers).
  await expect(dlg.locator('[role="status"][aria-live="polite"]')).toHaveText("«Title»: Fill in this field. 3 more fields to correct.");
  // Its words in sight are the marks by the fields: no line by Create.
  await expect(dlg.locator("[data-refused-note]")).toHaveCount(0);
});
