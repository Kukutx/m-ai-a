// Whoever signs in next sees nothing of the one before. An answer the console asked for while one organization was
// signed in arrives after the next one signed in (Sign out then Sign in, or "Sign in again" with another organization's
// key): it is dropped, and the next one's own answers show (lib/session.js changeIdentity). The late answer is the
// Inbox count of visitors waiting, which the console asks for on its own after signing in. The quick replies kept for
// the one before are forgotten. "Sign in again" closed with Esc asks again at the next refused request, and what was
// typed stays until it is saved.
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { adminKeyForm, allowConsoleError, expect, fromSources, seed, test, title, withTestDatabase } from "./helpers.js";

const WAITING = /\/v1\/admin\/conversations\?handoff=waiting/;
const count = (page) => page.locator('.nav [data-view="inbox"] .nav-count [aria-hidden="true"]');

const tenants = () => import(pathToFileURL(join(import.meta.dirname, "..", "apps", "server", "dist", "platform", "tenants.js")).href);
/** The organizations a test made, deleted after it: the specs after this one expect one organization. */
const made = [];

/** A second organization with its own admin key, as the platform API makes one. */
async function otherOrganization() {
  const { createTenantWithKey } = await tenants();
  const { tenant, key } = await withTestDatabase((sql) => createTenantWithKey(sql, { name: "Second organization", externalId: null, metadata: {}, adminKeyName: "e2e" }));
  made.push(tenant.id);
  return { tenantId: tenant.id, key };
}

test.afterEach(async ({ page }) => {
  // The console still open reads the waiting count on its own: closed first, so no read is refused (403, an error in
  // its console) once its organization is suspended.
  await page.close();
  const { deleteTenant } = await tenants();
  await withTestDatabase(async (sql) => {
    for (const id of made.splice(0)) {
      await sql`UPDATE tenants SET status = 'suspended' WHERE id = ${id}`;
      expect(await deleteTenant(sql, id)).toBe("deleted");
    }
  });
});

/**
 * Holds the waiting check of the first key (A) until the test answers it, with one visitor of A's waiting; the other
 * key's (B) is answered at once, with two of B's.
 */
async function holdFirst(page, keyA) {
  const held = [];
  await page.route(WAITING, (route) => {
    if (route.request().headers().authorization === `Bearer ${keyA}`) held.push(route);
    else void route.fulfill({ json: { items: [{ id: "cnv_b_waiting_1" }, { id: "cnv_b_waiting_2" }], nextCursor: null } });
  });
  return held;
}

/** A's answer, late. Nothing to answer once the page cancelled the request. */
async function answerLate(page, held) {
  for (const route of held) await route.fulfill({ json: { items: [{ id: "cnv_a_waiting" }], nextCursor: null } }).catch(() => {});
  // What the page would do with it takes a moment: then nothing of A's shows.
  await page.waitForTimeout(500);
}

async function keySignIn(page, key) {
  const form = await adminKeyForm(page);
  await form.locator("input").fill(key);
  await form.locator('button[type="submit"]').click();
  await expect(title(page)).toBeVisible();
}

/** B's count of visitors waiting, and none of A's: on the menu, in the tab title, in what the tabs share. */
async function onlyB(page, tenantId) {
  await expect(count(page)).toHaveText("2");
  await expect(page).toHaveTitle(/^\(2\) /);
  // What the tabs share is kept per organization and person: B's, and none holds A's request.
  const shared = await page.evaluate((t) => Object.keys(localStorage).filter((k) => k.startsWith(`m-ai-a-admin-waiting:${t}:`)).map((k) => localStorage.getItem(k)), tenantId);
  expect(shared.length).toBeGreaterThan(0);
  expect(shared.join("")).not.toContain("cnv_a_waiting");
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.getItem("m-ai-a-admin-lang") || localStorage.setItem("m-ai-a-admin-lang", "en"));
});

test("an answer asked for before Sign out does not show for whoever signs in next", async ({ page }) => {
  const a = seed().adminKey;
  const b = await otherOrganization();
  const held = await holdFirst(page, a);
  await page.goto("/admin/");
  await keySignIn(page, a);
  await expect.poll(() => held.length).toBe(1);

  // Signing out cancels what the page still waits for.
  const cancelled = page.waitForEvent("requestfailed", (r) => WAITING.test(r.url()));
  await page.locator("details.account summary").click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.locator(".login")).toBeVisible();
  await cancelled;

  await keySignIn(page, b.key);
  await onlyB(page, b.tenantId);
  await answerLate(page, held);
  await onlyB(page, b.tenantId);
});

test("the quick replies kept for whoever signed out do not show for whoever signs in next", async ({ page, request }) => {
  await fromSources(page);
  const a = seed().adminKey;
  const b = await otherOrganization();
  const name = `First organization's reply ${Date.now()}`;
  const reply = await request.post("/v1/admin/saved-replies", { headers: { authorization: `Bearer ${a}` }, data: { title: name, body: "Only theirs.", personal: false } });
  expect(reply.status(), await reply.text()).toBe(201);
  // The Inbox's picker, opened in the page with the console's own module (the list it keeps lasts a minute).
  const picked = () =>
    page.evaluate(async () => {
      const { quickReplies } = await import("/admin/views/replies.js");
      const input = document.createElement("textarea");
      const { button, picker } = quickReplies(input, {});
      const box = document.createElement("div");
      box.append(input, button, picker);
      document.body.append(box);
      button.click();
      const list = picker.querySelector(".qr-list");
      for (let i = 0; i < 100 && !list.querySelector(".qr-item, .qr-empty, .notice"); i++) await new Promise((r) => setTimeout(r, 50));
      const text = list.textContent;
      box.remove();
      return text;
    });
  try {
    await page.goto("/admin/");
    await keySignIn(page, a);
    expect(await picked()).toContain(name);

    await page.locator("details.account summary").click();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.locator(".login")).toBeVisible();
    await keySignIn(page, b.key);
    const forB = await picked();
    expect(forB).not.toContain(name);
    expect(forB).toContain("No quick replies yet.");
  } finally {
    await request.delete(`/v1/admin/saved-replies/${(await reply.json()).id}`, { headers: { authorization: `Bearer ${a}` } });
  }
});

test("the Inbox of whoever signed out does not open for whoever signs in next: not its filters, nor where «← Inbox» goes back to", async ({ page, request }) => {
  const a = seed().adminKey;
  const b = await otherOrganization();
  // Two channels, so the Inbox has its Filters.
  const head = { authorization: `Bearer ${a}` };
  const [assistant] = await (await request.get("/v1/admin/assistants", { headers: head })).json();
  const res = await request.post("/v1/admin/widgets", { headers: head, data: { name: `Second channel ${Date.now()}`, assistantId: assistant.id, allowedOrigins: [], defaultLocale: "en" } });
  expect(res.status(), await res.text()).toBe(201);
  const { widget } = await res.json();
  const inbox = page.locator("section.page:not(.pending)").filter({ has: page.locator(".ib") });
  const back = page.locator("section.page:not(.pending) .rp-back");
  try {
    await page.goto("/admin/");
    await keySignIn(page, a);
    const theirs = `#/inbox?tab=resolved&site=${widget.id}`;
    await page.goto(`/admin/${theirs}`);
    await inbox.locator(".ib-filters-btn").click();
    await expect(inbox.locator(".ib-filters")).toBeVisible();
    await page.goto("/admin/#/replies");
    await expect(back).toHaveAttribute("href", theirs);

    await page.locator("details.account summary").click();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.locator(".login")).toBeVisible();
    await keySignIn(page, b.key);
    await page.goto("/admin/#/replies");
    await expect(back).toHaveAttribute("href", "#/inbox");
    await page.goto("/admin/#/inbox?tab=resolved");
    // Closed, as for anyone new (their organization may have nothing to filter: said by the attribute).
    await expect(inbox.locator(".ib-filters")).toHaveAttribute("hidden", "");
  } finally {
    await request.delete(`/v1/admin/widgets/${widget.id}`, { headers: head });
  }
});

test("an answer asked for before Sign in again with another organization's key does not show for it", async ({ page, request }) => {
  allowConsoleError(page, /status of 401/);
  const seedKey = { authorization: `Bearer ${seed().adminKey}` };
  const made = await request.post("/v1/admin/keys", { headers: seedKey, data: { name: "Revoked while signed in" } });
  expect(made.status(), await made.text()).toBe(201);
  const a = await made.json();
  const b = await otherOrganization();
  const held = await holdFirst(page, a.key);
  await page.goto("/admin/");
  await keySignIn(page, a.key);
  await expect.poll(() => held.length).toBe(1);

  // A's key is revoked: the next page asks to sign in again, and B's key is typed there.
  expect((await request.delete(`/v1/admin/keys/${a.apiKey.id}`, { headers: seedKey })).status()).toBe(204);
  await page.locator(".nav [data-view]").nth(1).click();
  const dlg = page.getByRole("dialog", { name: "Sign in again" });
  await expect(dlg).toBeVisible();
  await dlg.locator('input[name="adminKey"]').fill(b.key);
  await dlg.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(dlg).toHaveCount(0);

  await onlyB(page, b.tenantId);
  await answerLate(page, held);
  await onlyB(page, b.tenantId);
});

test("Go to the sign-in page from Sign in again cancels what the page still waits for", async ({ page, request }) => {
  allowConsoleError(page, /status of 401/);
  const seedKey = { authorization: `Bearer ${seed().adminKey}` };
  const made = await request.post("/v1/admin/keys", { headers: seedKey, data: { name: "Revoked, then the sign-in page" } });
  expect(made.status(), await made.text()).toBe(201);
  const a = await made.json();
  const held = await holdFirst(page, a.key);
  await page.goto("/admin/");
  await keySignIn(page, a.key);
  await expect.poll(() => held.length).toBe(1);

  expect((await request.delete(`/v1/admin/keys/${a.apiKey.id}`, { headers: seedKey })).status()).toBe(204);
  await page.locator(".nav [data-view]").nth(1).click();
  const dlg = page.getByRole("dialog", { name: "Sign in again" });
  await expect(dlg).toBeVisible();
  const cancelled = page.waitForEvent("requestfailed", (r) => WAITING.test(r.url()));
  await dlg.getByRole("button", { name: "Go to the sign-in page" }).click();
  await expect(page.locator(".login")).toBeVisible();
  await cancelled;
});

test("Sign in again closed with Esc comes back at the next Create, and what was typed stays until it is saved", async ({ page, request }) => {
  await fromSources(page);
  allowConsoleError(page, /status of 401/);
  const seedKey = { authorization: `Bearer ${seed().adminKey}` };
  const res = await request.post("/v1/admin/keys", { headers: seedKey, data: { name: "Revoked while a form is open" } });
  expect(res.status(), await res.text()).toBe(201);
  const a = await res.json();
  await page.goto("/admin/");
  await keySignIn(page, a.key);
  await page.evaluate(() => (location.hash = "#/assistants"));
  await expect(title(page)).toHaveText(/Assistants/);
  await page.getByRole("button", { name: "New assistant" }).click();
  const form = page.getByRole("dialog", { name: "New assistant" });
  const typed = "Typed before the key was revoked";
  await form.getByRole("textbox", { name: /^Name\b/ }).first().fill(typed);

  // The key is revoked while the form is open: each Create asks to sign in again, also after the dialog was closed.
  // Until the first «Sign in again», the waiting count read in the background (the console reads it again once the
  // inbox's stream opens, and at each change) answers as before: the first one comes from Create, not from a read that
  // found the ended session first, which the console meets the same way.
  await page.route(WAITING, (route) => route.fulfill({ json: { items: [], nextCursor: null } }));
  expect((await request.delete(`/v1/admin/keys/${a.apiKey.id}`, { headers: seedKey })).status()).toBe(204);
  const again = page.getByRole("dialog", { name: "Sign in again" });
  for (let i = 0; i < 2; i++) {
    await form.getByRole("button", { name: "Create" }).click();
    await expect(again, `Sign in again at Create ${i + 1}`).toBeVisible();
    if (i === 0) await page.unroute(WAITING);
    await page.keyboard.press("Escape");
    await expect(again).toHaveCount(0);
    // A check in the background meanwhile (the waiting count) does not ask again: only the next step does.
    await page.evaluate(() => import("/admin/lib/waiting.js").then((w) => w.checkWaitingNow()));
    await expect(again).toHaveCount(0);
    await expect(form.getByRole("textbox", { name: /^Name\b/ }).first()).toHaveValue(typed);
  }

  // Signed in again, the same form saves what was typed.
  await form.getByRole("button", { name: "Create" }).click();
  await again.locator('input[name="adminKey"]').fill(seed().adminKey);
  await again.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(again).toHaveCount(0);
  await form.getByRole("button", { name: "Create" }).click();
  await expect(form).toHaveCount(0);
  const saved = (await (await request.get("/v1/admin/assistants", { headers: seedKey })).json()).find((x) => x.name === typed);
  expect(saved).toBeTruthy();
  // The specs after this one expect the seeded assistant only.
  expect((await request.delete(`/v1/admin/assistants/${saved.id}`, { headers: seedKey })).ok()).toBe(true);
});

test("Sign in again with another organization's key over a form with something typed starts afresh for it: the draft is not kept for it", async ({ page, request }) => {
  await fromSources(page);
  allowConsoleError(page, /status of 401/);
  const seedKey = { authorization: `Bearer ${seed().adminKey}` };
  const res = await request.post("/v1/admin/keys", { headers: seedKey, data: { name: "Revoked, then another organization" } });
  expect(res.status(), await res.text()).toBe(201);
  const a = await res.json();
  const b = await otherOrganization();
  const prompts = [];
  page.on("dialog", (d) => {
    prompts.push(d.type());
    return d.dismiss();
  });
  await page.goto("/admin/");
  await keySignIn(page, a.key);
  await page.evaluate(() => (location.hash = "#/assistants"));
  await expect(title(page)).toHaveText(/Assistants/);
  await page.getByRole("button", { name: "New assistant" }).click();
  const form = page.getByRole("dialog", { name: "New assistant" });
  await form.getByRole("textbox", { name: /^Name\b/ }).first().fill("Typed by the one before");

  // As in the test above: until the first «Sign in again», the waiting count read in the background answers as before,
  // so the first one comes from Create, not from that read finding the ended session first.
  await page.route(WAITING, (route) => route.fulfill({ json: { items: [], nextCursor: null } }));
  expect((await request.delete(`/v1/admin/keys/${a.apiKey.id}`, { headers: seedKey })).status()).toBe(204);
  await form.getByRole("button", { name: "Create" }).click();
  const again = page.getByRole("dialog", { name: "Sign in again" });
  await expect(again).toBeVisible();
  await page.unroute(WAITING);
  await again.locator('input[name="adminKey"]').fill(b.key);
  await again.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(again).toHaveCount(0);
  await expect(form).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => import("/admin/lib/auth.js").then(({ me }) => me?.tenantId ?? null))).toBe(b.tenantId);
  await expect(title(page)).toBeVisible();
  expect(prompts).toEqual([]);
});

test("after Sign in again was closed, a page of the menu asks again instead of doing nothing", async ({ page, request }) => {
  allowConsoleError(page, /status of 401/);
  const seedKey = { authorization: `Bearer ${seed().adminKey}` };
  const res = await request.post("/v1/admin/keys", { headers: seedKey, data: { name: "Revoked before a menu click" } });
  expect(res.status(), await res.text()).toBe(201);
  const a = await res.json();
  await page.goto("/admin/");
  await keySignIn(page, a.key);
  await page.evaluate(() => (location.hash = "#/assistants"));
  await expect(title(page)).toHaveText(/Assistants/);

  // The key is revoked: the next page asks to sign in again, and Esc closes the dialog. Until then the waiting count read
  // in the background answers as before, so the first «Sign in again» comes from the menu (see the tests above).
  await page.route(WAITING, (route) => route.fulfill({ json: { items: [], nextCursor: null } }));
  expect((await request.delete(`/v1/admin/keys/${a.apiKey.id}`, { headers: seedKey })).status()).toBe(204);
  const again = page.getByRole("dialog", { name: "Sign in again" });
  await page.locator('.nav [data-view="widgets"]').click();
  await expect(again).toBeVisible();
  await page.unroute(WAITING);
  await page.keyboard.press("Escape");
  await expect(again).toHaveCount(0);

  // Another page of the menu: the dialog comes back, and the address stays that of the page on screen.
  await page.locator('.nav [data-view="knowledge"]').click();
  await expect(again).toBeVisible();
  await expect(page).toHaveURL(/#\/widgets$/);

  // Signed in again, the menu opens pages as before.
  await again.locator('input[name="adminKey"]').fill(seed().adminKey);
  await again.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(again).toHaveCount(0);
  await page.locator('.nav [data-view="knowledge"]').click();
  await expect(title(page)).toHaveText(/Knowledge/);
});
