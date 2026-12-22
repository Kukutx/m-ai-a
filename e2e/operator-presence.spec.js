import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, expectAccessible, test, withTestDatabase } from "./helpers.js";
import { handoffWidget } from "./handoff-widget.js";

// Available or away (1.0.55): a person who answers requests turns the switch in the Inbox off, and visitors are told
// on the start screen that nobody from the team is available, until they turn it on again. In Italian, in a tenant of
// its own, whose only person who answers is the one signed in here (other specs leave the seeded tenant's people
// signed in, which counts as someone online).

const ALL_DAY = [{ from: "00:00", to: "24:00" }];
const OPEN_NOW = { timeZone: "UTC", weekly: Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((d) => [d, ALL_DAY])) };
const server = join(import.meta.dirname, "..", "apps", "server");

/** A tenant of its own with one person who answers requests; `remove()` deletes it with all it has. */
async function ownTenantWithAgent(request) {
  const tenants = await import(pathToFileURL(join(server, "dist", "platform", "tenants.js")).href);
  const name = `Presence ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const { tenant, key } = await withTestDatabase((sql) => tenants.createTenantWithKey(sql, { name, externalId: null, metadata: {}, adminKeyName: "e2e" }));
  const res = await request.post("/v1/admin/users", { headers: { authorization: `Bearer ${key}` }, data: { email: `agent-${name.replace(/\W/g, "")}@example.com`, name: "Agent Example", role: "agent" } });
  expect(res.status(), await res.text()).toBe(201);
  const { id } = await res.json();
  const { createLoginCode, redeemLoginCode } = await import(pathToFileURL(join(server, "dist", "auth", "console.js")).href);
  const { token } = await withTestDatabase(async (sql) => redeemLoginCode(sql, await createLoginCode(sql, id), 1, { ip: null, userAgent: "e2e" }));
  const remove = () =>
    withTestDatabase(async (sql) => {
      await tenants.updateTenant(sql, tenant.id, { status: "suspended" });
      expect(await tenants.deleteTenant(sql, tenant.id)).toBe("deleted");
    });
  return { key, token, remove };
}

/** What a new visitor reads on the start screen: a page of its own, so the settings are not the ones read before. */
async function startScreen(browser, baseURL, widgetId) {
  const context = await browser.newContext({ baseURL, locale: "it-IT" });
  try {
    const page = await context.newPage();
    await page.goto(`/demo?widget=${widgetId}&locale=it`);
    await page.getByRole("button", { name: "Assistente virtuale" }).click();
    const row = page.locator(".ga-panel .ga-team");
    await expect(row).toBeVisible();
    return { open: await row.getAttribute("data-open"), text: await row.locator(".ga-team-text > span").innerText() };
  } finally {
    await context.close();
  }
}

test("away in the Inbox: visitors are told that nobody is available, until the switch is on again", async ({ page, request, browser, baseURL }) => {
  const tenant = await ownTenantWithAgent(request);
  const w = await handoffWidget(request, {}, { adminKey: tenant.key });
  try {
    await w.admin("PUT", "/operator-hours", { hours: OPEN_NOW });
    await page.addInitScript((t) => {
      localStorage.setItem("m-ai-a-admin-lang", "it");
      sessionStorage.setItem("m-ai-a-admin-key", t);
    }, tenant.token);
    await page.goto("/admin/#/inbox");
    const available = page.getByRole("switch", { name: "Disponibile" });
    await expect(available).toBeChecked();
    await expect(page.locator(".ib-presence-hint").first()).toBeHidden();
    await expectAccessible(page, { include: ".ib-rail-foot" });
    expect(await startScreen(browser, baseURL, w.widget.id)).toEqual({ open: "true", text: "Una persona del team è disponibile ora." });

    // Away: said under the switch and kept on the server, so a new page of the console shows it too.
    const card = page.locator(".side .account > .who");
    const height = (await card.boundingBox()).height;
    await expect(card.locator(".role")).toHaveText("Operatore");
    await available.click();
    await expect(available).not.toBeChecked();
    // The switch keeps the focus while it saves and after (never disabled meanwhile).
    await expect(available).toBeFocused();
    await expect(available).toBeEnabled();
    await expect(page.getByText("Assente: per i visitatori non risulti disponibile. Continui a vedere le richieste e a rispondere.")).toBeVisible();
    await expectAccessible(page, { include: ".ib-rail-foot" });
    await page.reload();
    await expect(page.getByRole("switch", { name: "Disponibile" })).not.toBeChecked();
    // Said by the role in the account card, which is as tall as before; also on the other pages of the console.
    await expect(card.locator(".role")).toHaveText("Operatore · Assente");
    expect((await card.boundingBox()).height).toBe(height);
    await page.goto("/admin/#/account");
    await expect(card.locator(".role")).toHaveText("Operatore · Assente");
    await page.goto("/admin/#/inbox");
    expect(await startScreen(browser, baseURL, w.widget.id)).toEqual({ open: "false", text: "Al momento non c'è nessuno del team disponibile." });

    // On again, by keyboard.
    await page.getByRole("switch", { name: "Disponibile" }).focus();
    await page.keyboard.press("Space");
    await expect(page.getByRole("switch", { name: "Disponibile" })).toBeChecked();
    await expect(page.getByRole("switch", { name: "Disponibile" })).toBeFocused();
    await expect(card.locator(".role")).toHaveText("Operatore");
    await expect(page.locator(".ib-presence-hint").first()).toBeHidden();
    expect(await startScreen(browser, baseURL, w.widget.id)).toEqual({ open: "true", text: "Una persona del team è disponibile ora." });
  } finally {
    await w.admin("PUT", "/operator-hours", { hours: null });
    await w.remove();
    // The console still open reads the waiting count and its presence on its own: closed first, so no read is refused
    // (403, an error in its console) once its organization is suspended.
    await page.close();
    await tenant.remove();
  }
});
