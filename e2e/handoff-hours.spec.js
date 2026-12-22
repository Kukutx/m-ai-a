import { expect, expectAccessible, test } from "./helpers.js";
import { handoffWidget } from "./handoff-widget.js";

// Operator hours and the leave-a-contact form (1.0.49) as a visitor meets them on a website (the demo page, in
// Italian): outside the hours the start screen says when the team is back; a request then gets the office's contacts
// and, only with the widget's form on, the form, which reaches the Inbox.

const YES = "Sì, parlare con un operatore";
const CLOSED = /^Al momento non c'è nessuno del team disponibile\. Il team torna .+\.$/;

/** Closed now (UTC): open only from 09:00 to 10:00 in three days; contact mode. Tenant-wide: put back in `finally`. */
const closedNow = () => ({
  timeZone: "UTC",
  weekly: {},
  exceptions: [{ date: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10), ranges: [{ from: "09:00", to: "10:00" }] }],
  outsideHours: "contact",
});

/** The person button pressed and Yes answered; the box the visitor then gets. */
async function askOutside(page, widgetId) {
  await page.goto(`/demo?widget=${widgetId}&locale=it`);
  await page.getByRole("button", { name: "Assistente virtuale" }).click();
  const panel = page.locator(".ga-panel");
  // With operator hours its name goes on with the team's availability.
  await panel.locator('button[aria-label^="Parla con un operatore"]').click();
  await panel.getByRole("button", { name: YES }).click();
  const box = panel.locator(".ga-busy").last();
  await expect(box).toBeVisible();
  return { panel, box };
}

test("outside the hours: the person button says when the team is back; the form is off unless the widget turns it on", async ({ page, request }) => {
  const w = await handoffWidget(request);
  try {
    await w.admin("PUT", "/operator-hours", { hours: closedNow() });
    await page.goto(`/demo?widget=${w.widget.id}&locale=it`);
    await page.getByRole("button", { name: "Assistente virtuale" }).click();
    const panel = page.locator(".ga-panel");
    // No line on the start screen (1.0.50): the person button's dot, and its name and tooltip, say it.
    await expect(panel.locator(".ga-avail")).toHaveCount(0);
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
    // The request it made waits, as one passed on outside hours.
    await expect(panel.locator(".ga-wait")).toBeVisible();
    await expectAccessible(page);
    const id = await w.conversation(page);
    const conv = await w.admin("GET", `/conversations/${id}`);
    expect(conv.handoffContact).toMatchObject({ email: "mario.rossi@example.com", phone: null, message: "Vorrei sapere lo stato della mia pratica." });
    expect(conv.handoffOutsideHours).toBe(true);
  } finally {
    await w.admin("PUT", "/operator-hours", { hours: null });
    await w.remove();
  }
});
