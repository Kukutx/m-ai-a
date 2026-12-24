import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, expectAccessible, signInAs, test, withTestDatabase } from "./helpers.js";
import { handoffWidget } from "./handoff-widget.js";

// Operator hours and the leave-a-contact form (1.0.49) as a visitor meets them on a website (the demo page, in
// Italian): outside the hours the start screen says when the team is back; a request then gets the office's contacts
// and, only with the widget's form on, the form, which reaches the Inbox. While nobody from the team can answer (1.0.54)
// nothing offers a person: outside the hours with only the contacts, the person button shows them at once; within the
// hours with nobody online, the card says so and offers the contacts and leaving the request, in the visitor's language.

const YES = "Sì, parlare con un operatore";
const THANKS = "Grazie: il team risponderà qui o al recapito indicato, quando qualcuno sarà disponibile.";
/** A laptop, and a 390 px phone with its text at 125 % (the page then lays out 312 px). */
const SCREENS = [
  ["laptop", { width: 1366, height: 768 }],
  ["phone", { width: 312, height: 675 }],
];

/** The element's first line is in the chat's visible area (not scrolled out above or below it). */
async function inView(panel, el) {
  const [box, view] = [await el.boundingBox(), await panel.locator(".ga-body").boundingBox()];
  expect(box.y, "starts below the top of the chat").toBeGreaterThanOrEqual(view.y - 0.5);
  expect(box.y + Math.min(box.height, 24), "its first line above the bottom of the chat").toBeLessThanOrEqual(view.y + view.height + 0.5);
}
/** All of `el` inside the chat's visible area, with no scrolling. */
async function fullyInView(panel, el, what) {
  const [box, view] = [await el.boundingBox(), await panel.locator(".ga-body").boundingBox()];
  expect(box.y, `${what}: starts below the top of the chat`).toBeGreaterThanOrEqual(view.y - 0.5);
  expect(box.y + box.height, `${what}: ends above the bottom of the chat`).toBeLessThanOrEqual(view.y + view.height + 0.5);
}
const CLOSED = /^Al momento non c'è nessuno del team disponibile\. Il team torna .+\.$/;

/** Closed now (UTC): open only from 09:00 to 10:00 in three days; contact mode. Tenant-wide: put back in `finally`. */
const closedNow = () => ({
  timeZone: "UTC",
  weekly: {},
  exceptions: [{ date: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10), ranges: [{ from: "09:00", to: "10:00" }] }],
  outsideHours: "contact",
});

/** Open all day (UTC), so a request is taken. */
const ALL_DAY = [{ from: "00:00", to: "24:00" }];
const openNow = () => ({ timeZone: "UTC", weekly: Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((d) => [d, ALL_DAY])) });

/**
 * A tenant of its own, whose team has nobody signed in to the console (other specs leave the seeded tenant's people
 * signed in, which counts as someone online); with `online`, one person who answers in the Inbox has just opened the
 * console. `key`: its admin key; `remove()` deletes it with all it has, so later specs find one tenant again.
 */
async function ownTenant(request, { online = false } = {}) {
  const server = join(import.meta.dirname, "..", "apps", "server");
  const tenants = await import(pathToFileURL(join(server, "dist", "platform", "tenants.js")).href);
  const name = `Handoff ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const { tenant, key } = await withTestDatabase((sql) => tenants.createTenantWithKey(sql, { name, externalId: null, metadata: {}, adminKeyName: "e2e" }));
  const remove = () =>
    withTestDatabase(async (sql) => {
      await tenants.updateTenant(sql, tenant.id, { status: "suspended" });
      expect(await tenants.deleteTenant(sql, tenant.id)).toBe("deleted");
    });
  if (online) {
    const res = await request.post("/v1/admin/users", { headers: { authorization: `Bearer ${key}` }, data: { email: `agent-${name.replace(/\W/g, "")}@example.com`, name: "Agent Example", role: "agent" } });
    expect(res.status(), await res.text()).toBe(201);
    const { id } = await res.json();
    const { createLoginCode, redeemLoginCode } = await import(pathToFileURL(join(server, "dist", "auth", "console.js")).href);
    await withTestDatabase(async (sql) => redeemLoginCode(sql, await createLoginCode(sql, id), 1, { ip: null, userAgent: "e2e" }));
  }
  return { key, remove };
}

/** The person button pressed; the box the visitor then gets (1.0.54: at once, nothing would reach the team: no card). */
async function askOutside(page, widgetId) {
  await page.goto(`/demo?widget=${widgetId}&locale=it`);
  await page.getByRole("button", { name: "Assistente virtuale" }).click();
  const panel = page.locator(".ga-panel");
  // With operator hours its name goes on with the team's availability.
  await panel.locator('button[aria-label^="Parla con un operatore"]').click();
  const box = panel.locator(".ga-busy").last();
  await expect(box).toBeVisible();
  await expect(panel.locator(".ga-propose")).toHaveCount(0);
  await expect(panel.getByRole("button", { name: YES })).toHaveCount(0);
  return { panel, box };
}

test("outside the hours: the start screen and the person button say when the team is back; the form is off unless the widget turns it on", async ({ page, request }) => {
  const w = await handoffWidget(request);
  try {
    await w.admin("PUT", "/operator-hours", { hours: closedNow() });
    await page.goto(`/demo?widget=${w.widget.id}&locale=it`);
    await page.getByRole("button", { name: "Assistente virtuale" }).click();
    const panel = page.locator(".ga-panel");
    // The start screen says it before anyone asks (1.0.55): the way to a person, with when the team is back under it.
    const row = panel.locator(".ga-team");
    await expect(row).toBeVisible();
    await expect(row).toHaveAttribute("data-open", "false");
    // Named by what a tap does: outside the hours with nothing passed on, the office's contacts.
    await expect(row.locator(".ga-team-text > b")).toHaveText("Contatti dell'ufficio");
    await expect(row.locator(".ga-team-text > span")).toHaveText(/^Il team torna /);
    // The header's person button too: its dot, and its name and tooltip.
    const person = panel.locator('button[aria-label^="Parla con un operatore. Il team torna"]');
    await expect(person).toBeVisible();
    await expect(person).toHaveAttribute("data-open", "false");
    // Off (the default): the closed text and the office's contacts, no form.
    const { box } = await askOutside(page, w.widget.id);
    await expect(box.locator("> span").first()).toHaveText(CLOSED);
    await expect(box.getByRole("link")).toHaveCount(3);
    await expect(panel.locator(".ga-contact-form")).toHaveCount(0);
  } finally {
    await w.admin("PUT", "/operator-hours", { hours: null });
    await w.remove();
  }
});

test("the leave-a-contact form, on: by keyboard, errors on the field, the privacy notice, thanks; the Inbox has the contact", async ({ page, request }) => {
  const w = await handoffWidget(request);
  try {
    const current = await w.admin("GET", `/widgets/${w.widget.id}`);
    await w.admin("PATCH", `/widgets/${w.widget.id}`, { features: { ...current.features, contactForm: true }, theme: { ...current.theme, privacyUrl: "https://www.comune.example.it/privacy" } });
    await w.admin("PUT", "/operator-hours", { hours: closedNow() });
    const { panel } = await askOutside(page, w.widget.id);
    const form = panel.getByRole("form", { name: "Recapito per essere ricontattati" });
    await expect(form).toBeVisible();
    await expect(form.getByText("Questi dati servono solo per rispondere alla richiesta.")).toBeVisible();
    await expect(form.getByRole("link", { name: /Informativa/ })).toHaveAttribute("href", "https://www.comune.example.it/privacy");
    await expectAccessible(page);
    // Sent empty: the error is said and the focus goes to the e-mail field.
    await form.getByRole("button", { name: "Invia" }).click();
    await expect(form.getByRole("alert")).toHaveText("Inserire un indirizzo e-mail o un numero di telefono.");
    const email = form.getByRole("textbox", { name: "E-mail" });
    await expect(email).toBeFocused();
    await expect(email).toHaveAttribute("aria-invalid", "true");
    // A wrong phone: its own error, under the phone field (1.0.54).
    const phone = form.getByRole("textbox", { name: "Telefono" });
    await phone.fill("chiamatemi");
    await form.getByRole("button", { name: "Invia" }).click();
    await expect(form.getByRole("alert")).toHaveText("Verificare il numero di telefono.");
    await expect(phone).toBeFocused();
    await expect(phone).toHaveAccessibleDescription("Verificare il numero di telefono.");
    const below = await form.evaluate((f) => {
      const field = f.querySelector('input[type="tel"]');
      // The phone's own error, the one its description names (each field has one, the e-mail's hidden now).
      const alert = f.querySelector(`#${field.getAttribute("aria-describedby")}`).getBoundingClientRect();
      return Math.round(alert.top - field.getBoundingClientRect().bottom);
    });
    expect(below).toBeGreaterThanOrEqual(0);
    expect(below).toBeLessThan(24);
    await phone.fill("");
    await email.focus();
    // By keyboard: the e-mail, Tab to the phone, Tab to the message, then Enter in a field sends.
    await page.keyboard.type("mario.rossi@example.com");
    await page.keyboard.press("Tab");
    await expect(form.getByRole("textbox", { name: "Telefono" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(form.getByRole("textbox", { name: "Messaggio (facoltativo)" })).toBeFocused();
    await page.keyboard.type("Vorrei sapere lo stato della mia pratica.");
    await email.focus();
    await page.keyboard.press("Enter");
    // The thanks names where the answer goes (XC-26).
    await expect(panel.locator(".ga-contact-sent")).toHaveText("Grazie: un operatore risponderà a mario.rossi@example.com il prima possibile.");
    await expect(panel.locator(".ga-contact-sent")).toBeFocused();
    await expect(form).toHaveCount(0);
    // The request it made is left for the team (1.0.54): the thanks is the one state, no wait above the input.
    await expect(panel.locator(".ga-wait")).toBeHidden();
    await expect(panel.locator(".ga-subtitle")).toHaveText("Richiesta inviata");
    await expectAccessible(page);
    const id = await w.conversation(page);
    const conv = await w.admin("GET", `/conversations/${id}`);
    expect(conv.handoffContact).toMatchObject({ email: "mario.rossi@example.com", phone: null, message: "Vorrei sapere lo stato della mia pratica." });
    expect(conv.handoffOutsideHours).toBe(true);
    // A reload (1.0.54): the thanks under the office's contacts again, not an empty form.
    await page.reload();
    await page.getByRole("button", { name: "Assistente virtuale" }).click();
    await expect(panel.locator(".ga-busy").last()).toBeVisible();
    await expect(panel.locator(".ga-contact-sent")).toHaveText(THANKS);
    await expect(panel.locator(".ga-contact-form")).toHaveCount(0);
    await expect(panel.locator(".ga-subtitle")).toHaveText("Richiesta inviata");
    // In the console's Inbox (1.0.54): the contact for those who answer visitors (an agent), never for an editor.
    for (const [role, sees] of [["agent", true], ["editor", false]]) {
      const staff = await page.context().newPage();
      await signInAs(staff, role);
      await staff.evaluate((hash) => (location.hash = hash), `#/inbox?tab=waiting&c=${id}`);
      await staff.reload();
      // The request's header, drawn (who asks on one line, the wait on the next) before the contact is looked for.
      await expect(staff.locator(".ib-head .ib-head-meta")).toHaveCount(1);
      await expect(staff.locator(".ib-head .ib-head-why")).toBeVisible();
      // In the header and in the details column (one of them shown, by the pane's width).
      if (sees) await expect(staff.locator(".ib-contact").first()).toContainText("mario.rossi@example.com");
      else {
        await expect(staff.locator(".ib-contact")).toHaveCount(0);
        await expect(staff.getByText("mario.rossi@example.com")).toHaveCount(0);
      }
      await staff.close();
    }
  } finally {
    await w.admin("PUT", "/operator-hours", { hours: null });
    await w.remove();
  }
});

test("within the hours with nobody online: the card says so, the office's contacts first, then leave the request; nobody is waited for", async ({ page, request }) => {
  const tenant = await ownTenant(request);
  const w = await handoffWidget(request, {}, { adminKey: tenant.key });
  try {
    const current = await w.admin("GET", `/widgets/${w.widget.id}`);
    await w.admin("PATCH", `/widgets/${w.widget.id}`, { features: { ...current.features, contactForm: true } });
    await w.admin("PUT", "/operator-hours", { hours: openNow() });
    // A short screen, where the card with the office's contacts is taller than the chat.
    await page.setViewportSize({ width: 1280, height: 520 });
    await page.goto(`/demo?widget=${w.widget.id}&locale=it`);
    await page.getByRole("button", { name: "Assistente virtuale" }).click();
    const panel = page.locator(".ga-panel");
    // The chat as a visitor sees it a moment after opening it.
    await page.waitForTimeout(1000);
    await panel.locator('button[aria-label^="Parla con un operatore. Al momento non c\'è nessuno"]').click();
    const card = panel.locator(".ga-propose");
    await expect(card).toBeVisible();
    // It shows from its start, the line on who answers, not cut at the top.
    const [box, view] = [await card.boundingBox(), await panel.locator(".ga-body").boundingBox()];
    expect(box.height).toBeGreaterThan(view.height);
    expect(box.y).toBeGreaterThanOrEqual(view.y);
    await expect(card.locator(".ga-propose-q")).toHaveText("Al momento non c'è nessuno del team disponibile.");
    await expect(card).not.toContainText("Parlare con un operatore?");
    await expect(card.getByRole("link")).toHaveCount(3);
    await expect(card.getByRole("button")).toHaveText(["Lasciare la richiesta al team", "Continuare con l'assistente"]);
    await expectAccessible(page);
    await card.getByRole("button", { name: "Lasciare la richiesta al team" }).click();
    await expect(panel.locator(".ga-handoff").last()).toContainText("Ho inoltrato la richiesta al team. Al momento non c'è nessuno disponibile. Il team risponderà qui quando qualcuno sarà disponibile.");
    await expect(panel.getByRole("log").getByText("Richiesta lasciata al team.")).toBeVisible();
    // The office's contacts follow the notice, in the card's look; the card itself gave way to the answer chosen.
    await expect(panel.locator(".ga-handoff").last().locator(".ga-contacts .ga-link-card")).toHaveCount(3);
    await expect(panel.locator(".ga-propose")).toHaveCount(0);
    // Nobody is waited for (1.0.54): no limit, no minutes, one line (the notice says the team answers here once someone
    // is there, at no set time); the input invites the visitor to say what they need.
    await expect(panel.locator(".ga-wait-text")).toHaveText("Richiesta lasciata al team");
    await expect(panel.locator(".ga-wait-more")).toBeHidden();
    await expect(panel.locator(".ga-input")).toHaveAttribute("placeholder", "Descrivere qui la richiesta…");
    await expect(panel.locator(".ga-wait")).not.toContainText("In attesa di un operatore");
    const conv = await w.admin("GET", `/conversations/${await w.conversation(page)}`);
    expect([conv.handoffExpiresAt, conv.waitingSince === null]).toEqual([null, false]);
    await expectAccessible(page);
    // A contact left with the form after it, then a reload: the thanks again under the request, not an empty form.
    const form = panel.getByRole("form", { name: "Recapito per essere ricontattati" });
    await form.getByRole("textbox", { name: "E-mail" }).fill("mario.rossi@example.com");
    await form.getByRole("button", { name: "Invia" }).click();
    await expect(panel.locator(".ga-contact-sent")).toBeVisible();
    await page.reload();
    await page.getByRole("button", { name: "Assistente virtuale" }).click();
    await expect(panel.locator(".ga-handoff").last()).toContainText("Ho inoltrato la richiesta al team.");
    await expect(panel.locator(".ga-contact-sent")).toHaveText(THANKS);
    await expect(panel.locator(".ga-contact-form")).toHaveCount(0);
    await expect(panel.locator(".ga-wait")).toBeHidden();
    await expect(panel.locator(".ga-subtitle")).toHaveText("Richiesta inviata");
  } finally {
    await tenant.remove();
  }
});

/**
 * Forgets the last visitor from a page of the same site without the widget: cleared under a running widget, a
 * request of its can follow the old conversation with a new visitor's session, which the server answers with a 404.
 */
async function newVisitor(page) {
  await page.goto("/healthz");
  await page.evaluate(() => localStorage.clear());
}

for (const [mode, hours] of [
  ["outside the hours with only the contacts, after the person button", closedNow],
  ["within the hours with nobody online, after leaving the request", openNow],
])
  test(`${mode}: the notice with the office's contacts and the form shows from its first line, on a laptop and a phone`, async ({ page, request }) => {
    const tenant = await ownTenant(request);
    const w = await handoffWidget(request, {}, { adminKey: tenant.key });
    try {
      const current = await w.admin("GET", `/widgets/${w.widget.id}`);
      await w.admin("PATCH", `/widgets/${w.widget.id}`, { features: { ...current.features, contactForm: true } });
      await w.admin("PUT", "/operator-hours", { hours: hours() });
      for (const [screen, size] of SCREENS) {
        await page.setViewportSize(size);
        // A new visitor each time.
        await newVisitor(page);
        await page.goto(`/demo?widget=${w.widget.id}&locale=it`);
        await page.getByRole("button", { name: "Assistente virtuale" }).click();
        const panel = page.locator(".ga-panel");
        await panel.locator('button[aria-label^="Parla con un operatore"]').click();
        // Outside the hours the contacts come at once; with nobody online, once the request is left for the team.
        if (hours === openNow) await panel.getByRole("button", { name: "Lasciare la richiesta al team" }).click();
        const notice = panel.locator(hours === openNow ? ".ga-handoff" : ".ga-busy").last();
        await expect(notice).toBeVisible();
        await expect(panel.getByRole("form", { name: "Recapito per essere ricontattati" })).toBeVisible();
        await page.waitForTimeout(300);
        await test.step(screen, () => inView(panel, notice.locator("> span").first()));
      }
    } finally {
      await tenant.remove();
    }
  });

test("on a phone with large text the header says the request was sent in full, in Italian, English and Japanese", async ({ page, request }) => {
  const tenant = await ownTenant(request);
  const w = await handoffWidget(request, {}, { adminKey: tenant.key });
  try {
    const current = await w.admin("GET", `/widgets/${w.widget.id}`);
    // The widget offers English and Japanese (a text of its own in each), so its card texts come in them too.
    await w.admin("PATCH", `/widgets/${w.widget.id}`, {
      features: { ...current.features, contactForm: true },
      texts: { en: { subtitle: "Citizens' help desk" }, ja: { subtitle: "市民相談窓口" } },
    });
    await w.admin("PUT", "/operator-hours", { hours: openNow() });
    await page.setViewportSize(SCREENS[1][1]);
    for (const [locale, launcher, sent] of [
      ["it", "Assistente virtuale", "Richiesta inviata"],
      ["en", "Virtual assistant", "Request sent"],
      ["ja", /アシスタント/, "リクエスト送信済み"],
    ]) {
      await newVisitor(page);
      await page.goto(`/demo?widget=${w.widget.id}&locale=${locale}`);
      await page.getByRole("button", { name: launcher }).first().click();
      const panel = page.locator(".ga-panel");
      await panel.locator("button.ga-icon-btn[data-open]").click();
      await panel.locator(".ga-propose .ga-btn-primary").click();
      const form = panel.locator(".ga-contact-form");
      await form.locator('input[type="email"]').fill("mario.rossi@example.com");
      await form.locator('button[type="submit"]').click();
      await expect(panel.locator(".ga-contact-sent")).toBeVisible();
      const subtitle = panel.locator(".ga-asked .ga-subtitle");
      await expect(subtitle).toHaveText(sent);
      // Not cut: all of it fits, with no ellipsis.
      expect(await subtitle.evaluate((el) => el.scrollWidth - el.clientWidth), locale).toBeLessThanOrEqual(0);
    }
  } finally {
    await tenant.remove();
  }
});

test("on a phone with large text, nobody online: the card's two buttons show without scrolling, in Italian, English and Japanese; its contacts look as in a notice", async ({ page, request }) => {
  const tenant = await ownTenant(request);
  const w = await handoffWidget(request, {}, { adminKey: tenant.key });
  try {
    const current = await w.admin("GET", `/widgets/${w.widget.id}`);
    // The widget offers English and Japanese (a text of its own in each), so its card texts come in them too.
    await w.admin("PATCH", `/widgets/${w.widget.id}`, {
      features: { ...current.features, contactForm: true },
      texts: { en: { subtitle: "Citizens' help desk" }, ja: { subtitle: "市民相談窓口" } },
    });
    await w.admin("PUT", "/operator-hours", { hours: openNow() });
    await page.setViewportSize(SCREENS[1][1]);
    for (const [locale, launcher, leave, stay, note] of [
      ["it", "Assistente virtuale", "Lasciare la richiesta al team", "Continuare con l'assistente", "Se la richiesta viene lasciata, il team risponderà qui quando qualcuno sarà disponibile."],
      ["en", "Virtual assistant", "Leave my request for the team", "Continue with the assistant", "If you leave your request, the team will answer you here when someone is available."],
      ["ja", /アシスタント/, "担当者にリクエストを残す", "アシスタントを続ける", "リクエストを残すと、対応できる担当者がいるときに、こちらで返信します。"],
    ]) {
      await newVisitor(page);
      await page.goto(`/demo?widget=${w.widget.id}&locale=${locale}`);
      await page.getByRole("button", { name: launcher }).first().click();
      const panel = page.locator(".ga-panel");
      await panel.locator("button.ga-icon-btn[data-open]").click();
      const card = panel.locator(".ga-propose");
      await expect(card.locator(".ga-btn-primary")).toHaveText(leave);
      await page.waitForTimeout(300);
      await test.step(locale, async () => {
        await fullyInView(panel, card.getByRole("button", { name: leave }), `${locale} ${leave}`);
        await fullyInView(panel, card.getByRole("button", { name: stay }), `${locale} ${stay}`);
      });
      // The note on what leaving the request leads to: under the buttons, in the card's words.
      await expect(card.locator(".ga-confirm-row + .ga-propose-note")).toHaveText(note);
      // The office's contacts in the notices' look: the name in the link colour, the icon at the text's size on the link
      // cards' round tint (1.0.54).
      const look = await card.locator(".ga-link-card").first().evaluate((a) => {
        const svg = a.querySelector("svg");
        const s = getComputedStyle(svg);
        const glyph = svg.getBoundingClientRect().width - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
        return { name: getComputedStyle(a.querySelector("b")).color, icon: glyph / parseFloat(s.fontSize), disc: [s.borderRadius, s.backgroundColor !== "rgba(0, 0, 0, 0)"] };
      });
      const link = await card.locator(".ga-propose-icon").evaluate((el) => getComputedStyle(el).color);
      expect(look.name, `${locale}: the contact's name in the link colour`).toBe(link);
      expect(look.icon, `${locale}: the contact's icon at the text's size`).toBeLessThanOrEqual(1);
      expect(look.disc, `${locale}: the contact's icon on the link cards' tint`).toEqual(["50%", true]);
    }
    // A request typed over two lines (1.0.54): the answer's card keeps both buttons in view too, the question scrolled
    // up as far as needed.
    await newVisitor(page);
    await page.goto(`/demo?widget=${w.widget.id}&locale=it`);
    await page.getByRole("button", { name: "Assistente virtuale" }).first().click();
    const panel = page.locator(".ga-panel");
    const input = panel.getByRole("textbox");
    await input.fill("mi passa un impiegato per favore");
    await input.press("Enter");
    const card = panel.locator(".ga-msg-assistant .ga-propose");
    await expect(card.locator(".ga-btn-primary")).toHaveText("Lasciare la richiesta al team");
    await page.waitForTimeout(300);
    await test.step("typed", async () => {
      await fullyInView(panel, card.getByRole("button", { name: "Lasciare la richiesta al team" }), "typed: leave");
      await fullyInView(panel, card.getByRole("button", { name: "Continuare con l'assistente" }), "typed: continue");
    });
  } finally {
    await tenant.remove();
  }
});

test("a contact left in one tab: the other tab shows the thanks too, not an empty form", async ({ page, request }) => {
  const tenant = await ownTenant(request);
  const w = await handoffWidget(request, {}, { adminKey: tenant.key });
  try {
    const current = await w.admin("GET", `/widgets/${w.widget.id}`);
    await w.admin("PATCH", `/widgets/${w.widget.id}`, { features: { ...current.features, contactForm: true } });
    await w.admin("PUT", "/operator-hours", { hours: openNow() });
    await page.goto(`/demo?widget=${w.widget.id}&locale=it`);
    await page.getByRole("button", { name: "Assistente virtuale" }).click();
    const a = page.locator(".ga-panel");
    await a.locator('button[aria-label^="Parla con un operatore. Al momento non c\'è nessuno"]').click();
    await a.getByRole("button", { name: "Lasciare la richiesta al team" }).click();
    await expect(a.getByRole("form", { name: "Recapito per essere ricontattati" })).toBeVisible();
    // A second tab on the same conversation, with the form under the request's notice.
    const other = await page.context().newPage();
    await other.goto(`/demo?widget=${w.widget.id}&locale=it`);
    await other.getByRole("button", { name: "Assistente virtuale" }).click();
    const b = other.locator(".ga-panel");
    await expect(b.getByRole("form", { name: "Recapito per essere ricontattati" })).toBeVisible();
    const form = a.getByRole("form", { name: "Recapito per essere ricontattati" });
    await form.getByRole("textbox", { name: "E-mail" }).fill("mario.rossi@example.com");
    await form.getByRole("button", { name: "Invia" }).click();
    // The tab that sent it names where the answer goes; the other, which never had the contact, says it without.
    await expect(a.locator(".ga-contact-sent")).toHaveText("Grazie: un operatore risponderà a mario.rossi@example.com il prima possibile.");
    await expect(b.locator(".ga-contact-sent")).toHaveText(THANKS);
    await expect(b.locator(".ga-contact-form")).toHaveCount(0);
    await expect(b.locator(".ga-wait")).toBeHidden();
    await other.close();
  } finally {
    await tenant.remove();
  }
});

test("a page in English: the card is all in English, also the line on who answers", async ({ page, request }) => {
  const tenant = await ownTenant(request);
  const w = await handoffWidget(request, {}, { adminKey: tenant.key });
  try {
    // The widget offers English (a text of its own in it), so its card texts come in English too.
    await w.admin("PATCH", `/widgets/${w.widget.id}`, { texts: { en: { subtitle: "Citizens' help desk" } } });
    await w.admin("PUT", "/operator-hours", { hours: openNow() });
    await page.goto(`/demo?widget=${w.widget.id}&locale=en`);
    await page.getByRole("button", { name: "Virtual assistant" }).click();
    const panel = page.locator(".ga-panel");
    await panel.locator('button[aria-label^="Talk to a person"]').click();
    const card = panel.locator(".ga-propose");
    await expect(card.locator(".ga-propose-q")).toHaveText("Nobody from the team is available right now.");
    await expect(card).not.toContainText("nessuno");
    await expect(card.getByRole("button")).toHaveText(["Leave my request for the team", "Continue with the assistant"]);
  } finally {
    await tenant.remove();
  }
});

test("within the hours with someone of the team online: the card offers a person, as before", async ({ page, request }) => {
  const tenant = await ownTenant(request, { online: true });
  const w = await handoffWidget(request, {}, { adminKey: tenant.key });
  try {
    await w.admin("PUT", "/operator-hours", { hours: openNow() });
    await page.goto(`/demo?widget=${w.widget.id}&locale=it`);
    await page.getByRole("button", { name: "Assistente virtuale" }).click();
    const panel = page.locator(".ga-panel");
    await panel.locator('button[aria-label^="Parla con un operatore. Una persona del team è disponibile"]').click();
    const card = panel.locator(".ga-propose");
    await expect(card.locator(".ga-propose-q")).toHaveText("Parlare con un operatore?");
    await expect(card).not.toContainText("nessuno");
    await expect(card.getByRole("link")).toHaveCount(0);
    await expect(card.getByRole("button")).toHaveText([YES, "No, continuare con l'assistente"]);
    await card.getByRole("button", { name: YES }).click();
    await expect(panel.locator(".ga-wait-text")).toHaveText("In attesa di un operatore");
  } finally {
    await tenant.remove();
  }
});
