// The console's help (1.0.55, a conversation since 1.0.59): the Help panel answers from the user guide of the version
// installed (here without a model connection of the organisation's own, so with the guide's own steps), beside a page that
// stays usable, on a desktop and on a phone with large text; and the notice of what changed in the version installed, once per person.
import { expect, expectAccessible, openPage, signInAs, test } from "./helpers.js";

const ask = async (page, question) => {
  const box = page.locator(".help-panel #help-q");
  await box.fill(question);
  await box.press("Enter");
  await expect(page.locator(".help-panel .help-waiting")).toHaveCount(0);
};

/** A question just asked stands at the top, whatever is open above it, so its answer is read without scrolling. */
const atTheTop = (turn, box) => expect.poll(async () => Math.round((await turn.boundingBox()).y - (await box.boundingBox()).y)).toBeLessThanOrEqual(24);

test("Help answers from the guide beside the page, which stays usable", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signInAs(page, "admin", { lang: "it" });
  const open = page.locator(".side .help-open");
  await expect(open).toHaveText("Aiuto");
  await open.click();
  const panel = page.locator("aside.help-panel");
  await expect(panel).toBeVisible();
  await expect(panel.locator("#help-q")).toBeFocused();
  // Questions to start from, for the page open and what this person does there.
  await expect(panel.locator(".help-starter")).toHaveCount(3);
  await ask(page, "Come aggiungo un sito web alla base di conoscenza?");
  // No model of the organisation's own: the guide's steps, whole, with the page they are done on and the rest closed.
  const answer = panel.locator(".help-turn").last();
  await expect(answer.locator(".help-first h4")).toHaveText("Aggiungere un sito alle fonti");
  await expect(answer.locator(".help-first ol > li")).toHaveCount(4);
  await expect(answer.locator(".help-first strong").filter({ hasText: "Aggiungi una fonte" })).toBeVisible();
  const more = answer.locator(".help-from");
  await expect(more.locator("> summary")).toHaveText("Leggi nella guida");
  await expect(more.locator(".help-part").first()).toBeHidden();
  await more.locator("> summary").click();
  await expect(more.locator(".help-place small").first()).toHaveText("Guida per gli amministratori › Base di conoscenza");
  await expectAccessible(page, { include: "aside.help-panel" });
  // The page beside it stays usable, the button opens the page meant, and the conversation goes on from there.
  await answer.getByRole("link", { name: "Apri Base di conoscenza" }).click();
  // The page before it stays until the new one is ready.
  await expect(page.locator("section.page:not(.pending) #page-title")).toHaveText("Base di conoscenza");
  await openPage(page, "widgets");
  await expect(panel).toBeVisible();
  const asked = page.waitForRequest((r) => r.url().endsWith("/v1/admin/help/ask"));
  await ask(page, "Come sospendo la chat?");
  expect((await asked).postDataJSON()).toMatchObject({ question: "Come sospendo la chat?", lang: "it", page: "Widget", pageId: "widgets", history: [{ question: "Come aggiungo un sito web alla base di conoscenza?" }] });
  await expect(panel.locator(".help-turn")).toHaveCount(2);
  await expect(answer.locator(".help-first h4")).toHaveText("Spegnere la chat per un periodo");
  await atTheTop(answer, panel.locator(".help-out"));
  // Already on that page: no button to it.
  await expect(answer.locator(".help-pages a")).toHaveCount(0);
  await panel.getByRole("button", { name: "Nuova domanda" }).click();
  await expect(panel.locator(".help-turn")).toHaveCount(0);
  // Escape closes it and gives the focus back to the button.
  await panel.locator("#help-q").press("Escape");
  await expect(panel).toBeHidden();
  await expect(open).toBeFocused();
});

test("Help says when the guide has no answer, and where to start again", async ({ page }) => {
  await signInAs(page, "admin", { lang: "it" });
  await page.locator(".side .help-open").click();
  // A subject of the organisation's own, which the guide only names in an example.
  await ask(page, "quando scade la tari?");
  const answer = page.locator(".help-panel .help-turn").last();
  await expect(answer.locator(".help-why")).toHaveText("Non l'ho trovato nella guida. Puoi partire da qui oppure guardare tutti gli argomenti:");
  await expect(answer.locator(".help-part")).toHaveCount(0);
  await expect(answer.locator(".help-starter")).toHaveCount(3);
  await answer.locator(".help-starter").first().click();
  await expect(page.locator(".help-panel .help-turn")).toHaveCount(2);
  await expect(page.locator(".help-panel .help-waiting")).toHaveCount(0);
  await expect(answer.locator(".help-first")).toBeVisible();
});

test("Help has all its topics one click away, and each gives its steps", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  await page.locator(".side .help-open").click();
  const panel = page.locator("aside.help-panel");
  const topics = panel.locator(".help-start .help-topics");
  await expect(topics.locator(".help-topic").first()).toBeHidden();
  await topics.locator("> summary").click();
  await expect(topics.getByRole("button", { name: "Rispondere a una richiesta" })).toBeVisible();
  // Only what this person's role does.
  await expect(topics.getByRole("button", { name: "Aggiungere un collega" })).toHaveCount(0);
  await expectAccessible(page, { include: "aside.help-panel" });
  await topics.getByRole("button", { name: "Cambiare la tua password" }).press("Enter");
  const answer = panel.locator(".help-turn").last();
  await expect(answer.locator(".help-question")).toHaveText("Cambiare la tua password");
  await expect(answer.locator(".help-question")).toBeFocused();
  await expect(answer.locator(".help-first ol > li")).not.toHaveCount(0);
  await expect(answer.locator(".help-first h4")).toHaveCount(0);
  await atTheTop(answer, panel.locator(".help-out"));
  // Escape still closes the panel from there.
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
});

test("Help says who does what this person's role cannot, and where they see it: no button to a page that refuses them", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  await openPage(page, "hours");
  await page.locator(".side .help-open").click();
  const answer = page.locator(".help-panel .help-turn").last();
  // On the page open.
  await ask(page, "siamo aperti sabato?");
  await expect(answer.locator("p")).toHaveText(["In questa pagina puoi vedere com'è adesso.", "Per «Impostare gli orari di apertura e i giorni di chiusura» chiedi a chi ha il ruolo Proprietario o Amministratore."]);
  await expect(answer.locator("a, button, details")).toHaveCount(0);
  // On another they open: the way there first.
  await ask(page, "Come cambio il colore della chat?");
  await expect(answer.locator("p").first()).toHaveText("In Widget puoi vedere com'è adesso.");
  await expect(answer.locator("a")).toHaveText(["Apri Widget"]);
  await expect(answer.locator(".help-why")).toHaveText("Per «Cambiare i colori della chat» chiedi a chi ha il ruolo Proprietario o Amministratore.");
  // On one they do not.
  await ask(page, "come aggiungo un collega");
  await expect(answer.locator("h4")).toHaveText("Aggiungere un collega");
  await expect(answer.locator(".help-why")).toHaveText("Il tuo ruolo non può farlo. Chiedi a chi ha il ruolo Proprietario o Amministratore.");
  await expect(answer.locator("a, button, details")).toHaveCount(0);
});

test("the page beside Help stays where it is while somebody writes and reads there", async ({ page }) => {
  await page.setViewportSize({ width: 1526, height: 790 });
  await signInAs(page, "admin", { lang: "it" });
  // Real clicks and keys: Playwright's own scroll the page to what they act on.
  const press = async (el) => {
    const box = await el.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  };
  // A page with a save bar, and one without: each keeps its own room for the fields it scrolls to.
  for (const [view, y] of [["settings", 300], ["knowledge", 100]]) {
    await openPage(page, view);
    await expect(page.locator("section.page:not([aria-busy])")).toBeVisible();
    await page.evaluate((to) => scrollTo(0, to), y);
    const at = await page.evaluate(() => scrollY);
    expect(at, view).toBeGreaterThan(0);
    await press(page.locator(".side .help-open"));
    await expect(page.locator(".help-panel #help-q")).toBeFocused();
    await page.keyboard.type("come cambio il colore della chat");
    expect(await page.evaluate(() => scrollY), `${view}, written`).toBe(at);
    await page.keyboard.press("Enter");
    await expect(page.locator(".help-panel .help-waiting")).toHaveCount(0);
    await press(page.locator(".help-panel .help-new"));
    await page.keyboard.type("a");
    await page.keyboard.press("Escape");
    await expect(page.locator(".help-panel")).toBeHidden();
    expect(await page.evaluate(() => scrollY), `${view}, closed`).toBe(at);
  }
});

test("a window opened from the page shows the steps being followed under its title", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await signInAs(page, "admin", { lang: "it" });
  await openPage(page, "team");
  await page.locator(".side .help-open").click();
  await ask(page, "come aggiungo un collega");
  await page.locator("section.page").getByRole("button", { name: "Invita" }).click();
  const dlg = page.locator("dialog[open]");
  const steps = dlg.locator(".help-steps");
  await expect(steps.locator("summary")).toHaveText("Aiuto: Aggiungere un collega");
  await expect(steps.locator("ol > li").first()).toBeInViewport({ ratio: 1 });
  // The steps alone, and the form keeps the first place for the keyboard.
  await expect(steps.locator("ol")).toBeVisible();
  expect(await steps.locator(".body").evaluate((el) => [...el.children].find((x) => x.checkVisibility()).tagName)).toBe("OL");
  expect(await dlg.evaluate((el) => el.querySelector(".dlg-body").contains(document.activeElement))).toBe(true);
  await expectAccessible(page, { include: "dialog[open]" });
  await steps.locator("summary").click();
  await expect(steps.locator("ol")).toBeHidden();
  await dlg.locator(".dlg-close").click();
  // Closed there, closed in the next one.
  await page.locator("section.page").getByRole("button", { name: "Invita" }).click();
  await expect(steps.locator("summary")).toBeVisible();
  await expect(steps.locator("ol")).toBeHidden();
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
    await expect(panel.locator(".help-first ol")).toBeVisible();
    await panel.locator(".help-from > summary").tap();
    await panel.locator(".help-part summary").first().tap();
    const out = panel.locator(".help-out");
    expect(await out.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    const ask1 = panel.locator(".help-ask .btn");
    expect((await ask1.boundingBox()).height).toBeGreaterThanOrEqual(44);
    // Closed to go on and opened again, the answer is where it was read.
    await out.evaluate((el) => (el.scrollTop += 40));
    const at = await out.evaluate((el) => el.scrollTop);
    expect(at).toBeGreaterThan(0);
    await panel.locator(".help-close").tap();
    await expect(panel).toBeHidden();
    await open.tap();
    expect(await out.evaluate((el) => el.scrollTop)).toBe(at);
    await panel.locator(".help-pages a").tap();
    await expect(panel).toBeHidden();
    // The window of that page has the steps one line away.
    await expect(page.locator("section.page:not(.pending) #page-title")).toHaveText("Utenti e accesso");
    await page.locator("section.page").getByRole("button", { name: "Invita" }).tap();
    const steps = page.locator("dialog[open] .help-steps");
    await expect(steps.locator("ol")).toBeHidden();
    expect((await steps.locator("summary").boundingBox()).height).toBeGreaterThanOrEqual(44);
    await steps.locator("summary").tap();
    await expect(steps.locator("ol > li").first()).toBeInViewport();
    expect(await page.locator("dialog[open]").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  });
});

test("a new account has no notice of what changed on any page; the notes are in its account menu", async ({ page }) => {
  // The server's own notes: nothing is put in their place.
  const answer = page.waitForResponse((r) => r.url().endsWith("/v1/admin/me/whats-new"));
  await signInAs(page, "admin", { lang: "it" });
  const { current, unseen, version } = await (await answer).json();
  expect(unseen).toEqual([]);
  for (const view of ["overview", "widgets", "settings"]) {
    await openPage(page, view);
    await expect(page.locator(".whats-new")).toHaveCount(0);
  }
  // A version still being prepared may have no notes yet.
  await page.locator("details.account > summary").click();
  await expect(page.locator(".account-menu .notes-open")).toHaveText(current ? [`Novità della versione ${version}`] : []);
});

/** Notes of the version the server runs, short. */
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
  // Only where the console opens: every other page starts at its own top.
  await openPage(page, "conversations");
  await expect(bar).toHaveCount(0);
  await openPage(page, "inbox");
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
