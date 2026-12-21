// The console's help (1.0.55): the Help panel answers from the user guide of the version installed (here without a model
// connection of the organisation's own, so it shows the guide's parts), beside a page that stays usable, on a desktop
// and on a phone with large text; and the notice of what changed in the version installed, once per person.
import { expect, expectAccessible, openPage, signInAs, test } from "./helpers.js";

const ask = async (page, question) => {
  const box = page.locator(".help-panel #help-q");
  await box.fill(question);
  await box.press("Enter");
  await expect(page.locator(".help-panel .help-waiting")).toHaveCount(0);
};

test("Help answers from the guide beside the page, which stays usable", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signInAs(page, "admin", { lang: "it" });
  const open = page.locator(".side .help-open");
  await expect(open).toHaveText("Aiuto");
  await open.click();
  const panel = page.locator("aside.help-panel");
  await expect(panel).toBeVisible();
  await expect(panel.locator("#help-q")).toBeFocused();
  await ask(page, "Come aggiungo un sito web alla base di conoscenza?");
  // No model of the organisation's own: no written answer, the guide's parts instead.
  await expect(panel.locator(".help-why")).toContainText("Nessun modello di IA della tua organizzazione");
  const first = panel.locator(".help-part").first();
  await expect(first.locator("summary strong")).toHaveText("Aggiungere un sito web");
  await expect(first.locator("summary small")).toHaveText("Guida per gli amministratori › Base di conoscenza › Aggiungere un sito web");
  await first.locator("summary").click();
  await expect(first.locator(".body")).toContainText("Aggiungi una fonte");
  await expectAccessible(page, { include: "aside.help-panel" });
  // The page behind stays usable, and the next question is asked from the page open.
  await openPage(page, "widgets");
  await expect(panel).toBeVisible();
  const asked = page.waitForRequest((r) => r.url().endsWith("/v1/admin/help/ask"));
  await ask(page, "Come sospendo la chat?");
  expect((await asked).postDataJSON()).toMatchObject({ question: "Come sospendo la chat?", lang: "it", page: "Widget" });
  await expect(panel.locator(".help-part summary strong").first()).toHaveText("Sospendere la chat");
  // Escape closes it and gives the focus back to the button.
  await panel.locator("#help-q").press("Escape");
  await expect(panel).toBeHidden();
  await expect(open).toBeFocused();
});

test("Help says when the guide has nothing on a question", async ({ page }) => {
  await signInAs(page, "agent", { lang: "en" });
  await page.locator(".side .help-open").click();
  await ask(page, "zzzz qqqq");
  await expect(page.locator(".help-panel .help-why")).toHaveText("The guide has nothing on this. Try other words, or the name of the page.");
  await expect(page.locator(".help-panel .help-part")).toHaveCount(0);
});

test.describe("on a phone with large text", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });

  test("Help fills the screen, from the top bar, with nothing past its edge", async ({ page, context }) => {
    await (await context.newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
    await signInAs(page, "admin", { lang: "it" });
    const open = page.locator(".mobilebar .help-open");
    await expect(open).toBeVisible();
    await expect(open).toHaveAccessibleName("Aiuto");
    await open.tap();
    const panel = page.locator("aside.help-panel");
    const box = await panel.boundingBox();
    expect(box).toMatchObject({ x: 0, y: 0, width: 390 });
    await ask(page, "Come invito una persona?");
    await expect(panel.locator(".help-part").first()).toBeVisible();
    await panel.locator(".help-part summary").first().tap();
    const out = panel.locator(".help-out");
    expect(await out.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    const ask1 = panel.locator(".help-ask .btn");
    expect((await ask1.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await panel.locator(".help-top .btn").tap();
    await expect(panel).toBeHidden();
  });
});

/** The notes of the version the server runs, as the release writes them (the e2e servers have none of their own). */
const notesOf = (version) => ({
  version,
  sections: [
    { heading: "Novità", items: ["**Aiuto nella console.** Il pulsante **Aiuto** apre la guida."] },
    { heading: "Correzioni", items: ["**Telefono.** Le tabelle stanno nello schermo."] },
  ],
});

test("the notice of what changed shows once, opens the notes and stays in the account menu", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { version } = await (await page.request.get("/readyz")).json();
  let unseen = [notesOf(version)];
  await page.route("**/v1/admin/me/whats-new", (route) => route.fulfill({ json: { version, current: notesOf(version), unseen } }));
  await signInAs(page, "agent", { lang: "it" });
  const bar = page.locator(".whats-new");
  await expect(bar).toContainText(`È installata la versione ${version}.`);
  await expectAccessible(page, { include: ".whats-new" });
  const seen = page.waitForResponse((r) => r.url().endsWith("/v1/admin/me/whats-new/seen"));
  await bar.getByRole("button", { name: "Novità" }).click();
  const dlg = page.locator("dialog.notes-dialog");
  await expect(dlg.locator("h2")).toHaveText(`Novità della versione ${version}`);
  await expect(dlg.locator("h4")).toHaveText(["Novità", "Correzioni"]);
  await expect(dlg.locator("li").first()).toContainText("Aiuto nella console.");
  // Read: marked as seen with the account; the notice goes when the notes close, and the focus stays on the page.
  expect((await seen).status()).toBe(204);
  await dlg.locator(".dlg-close").click();
  await expect(bar).toHaveCount(0);
  await expect(page.locator("#main")).toBeFocused();
  unseen = [];
  await page.reload();
  await expect(page.locator("section.page:not(.pending) #page-title")).toBeVisible();
  await expect(page.locator(".whats-new")).toHaveCount(0);
  // Still one click away, in the account menu.
  await page.locator("details.account > summary").click();
  await page.locator(".account-menu .notes-open").click();
  await expect(page.locator("dialog.notes-dialog h2")).toHaveText(`Novità della versione ${version}`);
});

test("closing the notice marks it as seen", async ({ page }) => {
  const { version } = await (await page.request.get("/readyz")).json();
  await page.route("**/v1/admin/me/whats-new", (route) => route.fulfill({ json: { version, current: notesOf(version), unseen: [notesOf(version)] } }));
  await signInAs(page, "viewer", { lang: "en" });
  const seen = page.waitForRequest((r) => r.url().endsWith("/v1/admin/me/whats-new/seen"));
  await page.locator(".whats-new").getByRole("button", { name: "Close the notice" }).click();
  expect((await seen).postDataJSON()).toEqual({ version });
  await expect(page.locator(".whats-new")).toHaveCount(0);
  await expect(page.locator("#main")).toBeFocused();
});
