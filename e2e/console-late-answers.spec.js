// What a person does while an answer is still on its way (1.0.56): a list filtered anew, a search left waiting, a rule
// changed again while it is saved.
import { allowConsoleError, expect, openPage, seed, signIn, signInAs, test } from "./helpers.js";

const shown = (page) => page.locator("section.page:not(.pending)");

test("conversations: once every row loaded is deleted, the next ones are read at once", async ({ page }) => {
  const at = new Date().toISOString();
  const row = (id) => ({ id, widgetId: seed().widgetId, assistantId: null, title: `Good morning ${id}`, messageCount: 2, createdAt: at, updatedAt: at, subjectId: `anon:${id}`, subjectKind: "anonymous", mode: "assistant", channel: null, handoffRequestedAt: null, handoffEnded: null });
  let release;
  const held = new Promise((ok) => (release = ok));
  await page.route(/\/v1\/admin\/conversations\?/, async (route) => {
    const q = new URL(route.request().url()).searchParams;
    if (q.has("handoff")) return route.fallback();
    const older = q.get("cursor");
    if (older) await held;
    await route.fulfill({ json: older === "2.conv_made_2" ? { items: [row("conv_made_3")], nextCursor: null } : { items: [row("conv_made_1"), row("conv_made_2")], nextCursor: "2.conv_made_2" } }).catch(() => {});
  });
  await page.route(/\/v1\/admin\/conversations\/conv_made_/, (route) => (route.request().method() === "DELETE" ? route.fulfill({ status: 204 }) : route.fallback()));
  await signIn(page);
  await openPage(page, "conversations");
  const titles = shown(page).locator(".cv-list .cell-btn");
  const none = shown(page).getByText("No conversations yet.");
  const remove = async () => {
    await shown(page).getByRole("button", { name: /^More actions for / }).first().click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
  };
  await remove();
  await expect(titles).toHaveText(["Good morning conv_made_2"]);
  await remove();
  await expect(titles).toHaveCount(0);
  await expect(none).toBeHidden();
  release();
  await expect(titles).toHaveText(["Good morning conv_made_3"]);
  await expect(titles).toBeFocused();
  await expect(shown(page).getByRole("button", { name: "Load more" })).toBeHidden();
  await remove();
  await expect(none).toBeVisible();
});

test("audit log: «Load more» right after a change of the filter adds nothing under the old entries", async ({ page }) => {
  const entry = (n, action) => ({ id: `made-${n}`, at: new Date(Date.now() - n * 60_000).toISOString(), action, status: 200, actor: { type: "key", id: "made", name: `Actor ${n}` }, target: { type: "source", id: `made-${n}` } });
  const asked = [];
  let release;
  const held = new Promise((ok) => (release = ok));
  await page.route(/\/v1\/admin\/audit-log\?/, async (route) => {
    const q = new URL(route.request().url()).searchParams;
    asked.push(`${q.get("action") ?? ""}|${q.get("cursor") ?? ""}`);
    // The filtered list comes late, whoever asks for it.
    if (q.get("action")) await held;
    const items = q.get("action") ? [entry(10, "sources.create")] : [entry(1, "keys.create"), entry(2, "keys.create")];
    await route.fulfill({ json: { items, nextCursor: q.get("action") ? null : "older" } }).catch(() => {});
  });
  await signIn(page);
  await openPage(page, "audit");
  const rows = shown(page).locator("tbody tr");
  await expect(rows).toHaveCount(2);
  const kind = shown(page).locator("label.check select").first();
  await kind.selectOption(await kind.locator("option").evaluateAll((all) => all.find((o) => o.value).value));
  await shown(page).getByRole("button", { name: "Load more" }).click();
  release();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Actor 10");
  await page.waitForTimeout(300);
  await expect(rows).toHaveCount(1);
  // One request for the new filter, none for «more» of the old one.
  expect(asked.filter((x) => !x.startsWith("|"))).toHaveLength(1);
});

test("audit log: after a filter that could not be read, «Load more» reads that filter's entries in place of the old ones", async ({ page }) => {
  allowConsoleError(page, /status of 503 .*\/v1\/admin\/audit-log/);
  const entry = (n, action) => ({ id: `made-${n}`, at: new Date(Date.now() - n * 60_000).toISOString(), action, status: 200, actor: { type: "key", id: "made", name: `Actor ${n}` }, target: { type: "source", id: `made-${n}` } });
  let fails = true;
  await page.route(/\/v1\/admin\/audit-log\?/, async (route) => {
    const q = new URL(route.request().url()).searchParams;
    if (!q.get("action")) return route.fulfill({ json: { items: [entry(1, "keys.create"), entry(2, "keys.create")], nextCursor: "older" } });
    if (fails) return route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "later", requestId: "r" } } });
    return route.fulfill({ json: { items: [entry(10, "sources.create")], nextCursor: null } });
  });
  await signIn(page);
  await openPage(page, "audit");
  const rows = shown(page).locator("tbody tr");
  await expect(rows).toHaveCount(2);
  const kind = shown(page).locator("label.check select").first();
  await kind.selectOption(await kind.locator("option").evaluateAll((all) => all.find((o) => o.value).value));
  await expect(shown(page).getByRole("alert")).toBeVisible();
  fails = false;
  await shown(page).getByRole("button", { name: "Load more" }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Actor 10");
  await expect(shown(page).getByRole("alert")).toHaveCount(0);
});

test("conversations: a search still waiting does not bring back who went to another page", async ({ page }) => {
  await signIn(page);
  await openPage(page, "conversations");
  await shown(page).getByRole("searchbox").fill("identity card");
  await openPage(page, "assistants");
  await page.waitForTimeout(900);
  expect(new URL(page.url()).hash).toBe("#/assistants");
});

test("what the provider can see: an approval in advance is renewed for the same months, and what is changed while it is saved stays", async ({ page }) => {
  const day = 86_400_000;
  const view = { available: true, provider: { legalName: null, hostingProvider: null, hostingCountry: null, privacyContact: null, securityContact: null }, policy: { mode: "standing_configuration", standingUntil: new Date(Date.now() + 20 * day).toISOString() }, pending: [], active: [], operators: [], management: { mode: "own", setBy: null, setAt: null, paused: null } };
  const sent = [];
  let release;
  let held = null;
  await page.route(/\/v1\/admin\/support(\?|$)/, async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: view });
    sent.push(route.request().postDataJSON());
    await held;
    view.policy.standingUntil = new Date(Date.now() + 90 * day).toISOString();
    await route.fulfill({ json: view.policy });
  });
  await page.route(/\/v1\/admin\/support\/grants/, (route) => route.fulfill({ json: { items: [], nextCursor: null } }));
  await signInAs(page, "owner");
  await openPage(page, "settings");
  const card = shown(page).locator("#support-access");
  const months = card.locator('input[name="standingMonths"]');
  const save = card.locator('button[type="submit"]');
  await expect(card).toContainText("Approved in advance until");
  await expect(months).toHaveValue("");
  // Three months again, as the first time: a change to save.
  await months.fill("3");
  await expect(save).toHaveText("Save");
  held = new Promise((ok) => (release = ok));
  await save.click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toEqual({ mode: "standing_configuration", standingMonths: 3 });
  // Another number while the first is saved.
  await months.fill("6");
  release();
  await expect(page.locator(".toast-text")).toContainText("Changes made since are not saved yet");
  await expect(months).toHaveValue("6");
  await expect(months).toBeFocused();
  await expect(save).toHaveText("Save");
  held = null;
  await save.click();
  await expect.poll(() => sent.at(-1).standingMonths).toBe(6);
  await expect(months).toHaveValue("");
  await expect(save).toHaveText("No changes");
});
