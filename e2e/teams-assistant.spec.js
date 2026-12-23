import { expect, expectAccessible, openPage, signInAs, test } from "./helpers.js";
import { handoffWidget, openChat } from "./handoff-widget.js";

// An assistant limited to some of the organization's groups (`handoff.teamIds`, 1.0.56), in Italian: a visitor chooses
// among its offices only, and the operator still moves the request to any office, here one closed for three days. The
// visitor then reads when that office is back, by its own hours, with its contacts.

/** Closed now (UTC): open only from 09:00 to 10:00 in three days. */
const closedNow = () => ({
  timeZone: "UTC",
  weekly: {},
  exceptions: [{ date: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10), ranges: [{ from: "09:00", to: "10:00" }] }],
});
const MOVED = /^La richiesta è stata passata a: Anagrafe\. Al momento non c'è nessuno disponibile\. Il servizio riprende .+ alle 9:00: la risposta arriverà qui\.$/;

test("an assistant offers only its offices; a request moved to a closed one, also once taken, says when it is back", async ({ page, request, browser }) => {
  test.setTimeout(120_000);
  const w = await handoffWidget(request);
  const visitorContext = await browser.newContext({ baseURL: `http://localhost:${process.env.E2E_PORT ?? 8788}`, viewport: { width: 1366, height: 768 } });
  try {
    await w.admin("PUT", "/team-settings", { label: "offices" });
    const tina = await signInAs(page, "agent", { lang: "it" });
    const tributi = await w.admin("POST", "/teams", { name: "Tributi", description: "TARI, IMU e tasse locali", memberIds: [tina] });
    await w.admin("POST", "/teams", { name: "Anagrafe", description: "Certificati e residenza", memberIds: [], hours: closedNow(), contacts: { url: null, phone: "+39 06 3333 4444", email: "anagrafe@example.org" } });
    const turismo = await w.admin("POST", "/teams", { name: "Turismo", description: "Eventi e visite guidate", memberIds: [tina] });
    await w.admin("PATCH", `/assistants/${w.assistant.id}`, { handoff: { ...w.assistant.handoff, teamIds: [turismo.id, tributi.id] } });

    // The card: its two offices, in the organization's order, and «Non so»; not the third.
    const visitor = await visitorContext.newPage();
    const { panel, person } = await openChat(visitor, w.widget.id);
    await person.click();
    const card = panel.getByRole("group", { name: "Parlare con un operatore?" });
    await expect(card.getByRole("button", { name: /^Tributi/ })).toBeVisible();
    await expect(card.getByRole("button", { name: /^Turismo/ })).toBeVisible();
    await expect(card.getByRole("button", { name: /^Anagrafe/ })).toHaveCount(0);
    await card.getByRole("button", { name: /^Turismo/ }).click();
    await expect.poll(() => w.conversation(visitor)).toBeTruthy();
    const id = await w.conversation(visitor);
    await expect.poll(async () => (await w.admin("GET", `/conversations/${id}`)).team?.name).toBe("Turismo");

    // Tina takes it, then moves it to the closed office, which this assistant does not offer.
    await openPage(page, "inbox");
    await page.locator(".ib-item", { has: page.locator(".ib-team", { hasText: "Turismo" }) }).locator(".ib-open").click();
    await page.getByRole("button", { name: "Prendi in carico" }).click();
    await expect.poll(async () => (await w.admin("GET", `/conversations/${id}`)).mode).toBe("human");
    // The page drawn again with it: a dialog opened a moment before would go with the page before.
    await expect(page.getByRole("button", { name: "Restituisci all'assistente" })).toBeVisible();
    await page.getByRole("button", { name: "Trasferisci a…" }).click();
    const dialog = page.getByRole("dialog", { name: "Trasferisci la richiesta" });
    await dialog.getByRole("radio", { name: "Anagrafe" }).check();
    await dialog.getByRole("button", { name: "Trasferisci" }).click();
    await expect(dialog).toHaveCount(0);

    // The visitor: where it went, when that office is back, its contacts; once, and still waiting.
    const line = panel.getByRole("log").getByText(MOVED);
    await expect(line).toBeVisible();
    await expect(line).toHaveCount(1);
    await expect(panel.locator(".ga-contacts").last()).toContainText("+39 06 3333 4444");
    await expect(panel.locator(".ga-wait")).toBeVisible();
    await expectAccessible(visitor);
    // A 390 px phone with its text at 125 % (the page then lays out 312 px): still all there.
    await visitor.setViewportSize({ width: 312, height: 675 });
    await line.scrollIntoViewIfNeeded();
    await expect(line).toBeVisible();
    expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth), "nothing past the chat's side").toBe(true);
  } finally {
    await visitorContext.close();
    // Off the Inbox first: its next refresh would ask for the request that goes with the widget.
    await page.goto("/healthz").catch(() => {});
    for (const t of (await w.admin("GET", "/teams")).teams) await w.admin("DELETE", `/teams/${t.id}`);
    await w.admin("PUT", "/team-settings", { label: "groups" });
    await w.remove();
  }
});
