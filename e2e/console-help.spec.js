// The console's help (1.0.55, a conversation since 1.0.59): the Help panel answers from the user guide of the version
// installed (here without a model connection of the organisation's own, so with the guide's own steps), beside a page that
// stays usable, on a desktop and on a phone with large text; and the notice of what changed in the version installed, once per person.
import { expect, expectAccessible, openPage, signInAs, test } from "./helpers.js";
import { pageBeside, painted } from "./menu-place.js";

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
  await expect(answer.locator(".help-why")).toHaveText("Qui trovi solo come si usa la console: su questo non c'è nulla. Puoi partire da qui oppure guardare tutti gli argomenti:");
  await expect(answer.locator(".help-part")).toHaveCount(0);
  // Of the console, it only says that it has not found it.
  await ask(page, "domani piove sul sito?");
  await expect(answer.locator(".help-why")).toHaveText("Non l'ho trovato nella guida. Puoi partire da qui oppure guardare tutti gli argomenti:");
  await expect(answer.locator(".help-starter")).toHaveCount(3);
  await answer.locator(".help-starter").first().click();
  await expect(page.locator(".help-panel .help-turn")).toHaveCount(3);
  await expect(page.locator(".help-panel .help-waiting")).toHaveCount(0);
  // The question pressed is the answer's name: said once.
  await expect(answer.locator(".help-first")).toBeVisible();
  await expect(answer.locator(".help-first h4")).toHaveCount(0);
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
  // One press back to it, where it is in the list.
  await answer.getByRole("button", { name: "Torna agli argomenti" }).click();
  await expect(answer).toHaveCount(0);
  await expect(topics.getByRole("button", { name: "Cambiare la tua password" })).toBeFocused();
  await expect(topics.getByRole("button", { name: "Cambiare la tua password" })).toBeInViewport({ ratio: 1 });
  // Escape still closes the panel from there.
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
});

test("Help says who does what this person's role cannot, and where they see it: no button to a page that refuses them", async ({ page }) => {
  await signInAs(page, "agent", { lang: "it" });
  await openPage(page, "hours");
  await page.locator(".side .help-open").click();
  const answer = page.locator(".help-panel .help-turn").last();
  // How it is now, on the page open: where to see it first.
  await ask(page, "siamo aperti sabato?");
  await expect(answer.locator("p")).toHaveText(["In questa pagina puoi vedere com'è adesso.", "Per cambiare qualcosa, chiedi a chi ha il ruolo Proprietario o Amministratore."]);
  await expect(answer.locator("a, button, details")).toHaveCount(0);
  // How to do it, on another they open: who can first, then the way there.
  await ask(page, "Come cambio il colore della chat?");
  await expect(answer.locator("h4")).toHaveText("Cambiare i colori della chat");
  await expect(answer.locator("p:not(.help-question)")).toHaveText(["Il tuo ruolo non può farlo. Chiedi a chi ha il ruolo Proprietario o Amministratore.", "In Widget puoi vedere com'è adesso."]);
  await expect(answer.locator("a")).toHaveText(["Apri Widget"]);
  // On one they do not.
  await ask(page, "come aggiungo un collega");
  await expect(answer.locator("h4")).toHaveText("Aggiungere un collega");
  await expect(answer.locator("p:not(.help-question)")).toHaveText(["Il tuo ruolo non può farlo. Chiedi a chi ha il ruolo Proprietario o Amministratore."]);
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
    // What is above has less room and may be a line longer: the browser keeps what is in sight where it is.
    await page.waitForTimeout(400);
    const beside = await page.evaluate(() => scrollY);
    expect(Math.abs(beside - at), `${view}, opened`).toBeLessThan(60);
    await page.keyboard.type("come cambio il colore della chat");
    expect(await page.evaluate(() => scrollY), `${view}, written`).toBe(beside);
    await page.keyboard.press("Enter");
    await expect(page.locator(".help-panel .help-waiting")).toHaveCount(0);
    await press(page.locator(".help-panel .help-new"));
    await page.keyboard.type("a");
    expect(await page.evaluate(() => scrollY), `${view}, written again`).toBe(beside);
    await page.keyboard.press("Escape");
    await expect(page.locator(".help-panel")).toBeHidden();
    await expect.poll(() => page.evaluate(() => scrollY), `${view}, closed`).toBe(at);
  }
});

test("between a phone and a computer the page stands in the room beside Help, nothing of it under the panel", async ({ page }) => {
  test.slow();
  await signInAs(page, "admin", { lang: "it" });
  const panel = page.locator("aside.help-panel");
  for (const width of [900, 768, 601]) {
    await page.setViewportSize({ width, height: 1024 });
    await page.locator(".mobilebar .help-open").click();
    await expect(page.locator(".mobilebar .help-open")).toHaveAttribute("aria-expanded", "true");
    for (const view of ["overview", "inbox", "knowledge", "widgets", "settings"]) {
      await page.evaluate((to) => (location.hash = `#/${to}`), view);
      await expect(page.locator(`section.page:not(.pending)[data-route^="#/${view}"]`)).toBeVisible();
      const label = `${view}, ${width}`;
      // The width the page is laid out in: clientWidth counts the scrollbar's place where there is no scrollbar.
      const { from, room } = await panel.evaluate((el) => ({ from: el.getBoundingClientRect().x, room: document.documentElement.getBoundingClientRect().right - 340 }));
      expect(from, label).toBe(room);
      expect(await pageBeside(page, "main", from), label).toEqual({ wider: false, under: false, past: [] });
    }
    await page.locator(".mobilebar .help-open").click();
    await expect(panel).toBeHidden();
  }
});

test("the steps name the page of the hours as the menu does, with offices and without", async ({ page }) => {
  let count = 2;
  await page.route("**/v1/admin/me", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: res.ok() ? { ...(await res.json()), teams: { label: "groups", count } } : await res.json() });
  });
  await signInAs(page, "admin", { lang: "it" });
  const steps = page.locator(".help-turn").last().locator(".help-first ol");
  for (const [now, name] of [[2, "Orari generali"], [0, "Orari degli operatori"]]) {
    count = now;
    await page.reload();
    await expect(page.locator(".side .nav .nav-item").filter({ hasText: name })).toBeVisible();
    await page.locator(".side .help-open").click();
    await ask(page, "come cambio gli orari di apertura");
    await expect(steps.locator("strong").first()).toHaveText(name);
  }
  // And the page and the button as the organization calls them.
  await ask(page, "come creo un ufficio");
  await expect(steps).toContainText("Gruppi");
  await expect(steps).toContainText("Nuovo gruppo");
  await expect(steps).not.toContainText("Uffici");
});

test("a window opened from the page shows the steps being followed under its title", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await signInAs(page, "admin", { lang: "it" });
  await openPage(page, "team");
  await page.locator(".side .help-open").click();
  await ask(page, "come aggiungo un collega");
  await page.locator("section.page").getByRole("button", { name: "Invita", exact: true }).click();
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
  await page.locator("section.page").getByRole("button", { name: "Invita", exact: true }).click();
  await expect(steps.locator("summary")).toBeVisible();
  await expect(steps.locator("ol")).toBeHidden();
});

test("folding and opening those steps leaves the window's top where it is, under the pointer", async ({ page }) => {
  test.slow();
  const windows = [["team", "come aggiungo un collega", "Invita"], ["replies", "come aggiungo una risposta rapida", "Nuova risposta"], ["knowledge", "come aggiungo un sito alle fonti", "Aggiungi una fonte"]];
  await page.setViewportSize({ width: 1366, height: 768 });
  await signInAs(page, "admin", { lang: "it" });
  for (const [width, height] of [[1526, 790], [1366, 768], [390, 844]]) {
    await page.setViewportSize({ width, height });
    for (const [view, question, button] of windows) {
      const label = `${view}, ${width}x${height}`;
      // (Quick replies have no entry in the menu.)
      await page.evaluate((to) => (location.hash = `#/${to}`), view);
      await expect(page.locator(`section.page:not(.pending)[data-route^="#/${view}"]`), label).toBeVisible();
      await page.locator(width > 900 ? ".side .help-open" : ".mobilebar .help-open").click();
      await ask(page, question);
      await page.locator(".help-panel .help-close").click();
      if (width > 900) await page.locator(".side .help-open").click();
      await page.locator("section.page:not(.pending)").getByRole("button", { name: button }).first().click();
      const dlg = page.locator("dialog[open]");
      const summary = dlg.locator(".help-steps > summary");
      await expect(summary, label).toBeVisible();
      const from = await dlg.boundingBox();
      const at = await summary.boundingBox();
      const list = dlg.locator(".help-steps ol");
      const shown = await list.isVisible();
      for (const now of [!shown, shown, !shown]) {
        await page.mouse.click(at.x + 40, at.y + at.height / 2);
        await expect(list, label).toBeVisible({ visible: now });
        await painted(page);
        const box = await dlg.boundingBox();
        expect(Math.abs(box.y - from.y), `${label}: its top`).toBeLessThanOrEqual(1);
        expect(box.y + box.height, `${label}: its foot`).toBeLessThanOrEqual(height);
      }
      await dlg.locator(".dlg-close").click();
      await expect(dlg).toHaveCount(0);
      if (width > 900) await page.locator(".help-panel .help-close").click();
    }
  }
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
    // What opens is as tall as a finger needs.
    expect((await panel.locator(".help-from > summary").boundingBox()).height).toBeGreaterThanOrEqual(44);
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
    await page.locator("section.page").getByRole("button", { name: "Invita", exact: true }).tap();
    const steps = page.locator("dialog[open] .help-steps");
    await expect(steps.locator("ol")).toBeHidden();
    expect((await steps.locator("summary").boundingBox()).height).toBeGreaterThanOrEqual(44);
    await steps.locator("summary").tap();
    await expect(steps.locator("ol > li").first()).toBeInViewport();
    expect(await page.locator("dialog[open]").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  });
});

test.describe("on a small phone with larger text", () => {
  test.use({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });

  test("the field to ask in is one line, and what can be pressed is as tall as a finger needs", async ({ page, context }) => {
    await (await context.newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
    await signInAs(page, "admin", { lang: "it" });
    await page.locator(".mobilebar .help-open").tap();
    const panel = page.locator("aside.help-panel");
    const field = panel.locator("#help-q");
    expect(await field.evaluate((el) => (el.clientHeight - parseFloat(getComputedStyle(el).paddingTop) - parseFloat(getComputedStyle(el).paddingBottom)) / parseFloat(getComputedStyle(el).lineHeight))).toBeLessThan(1.5);
    await panel.locator(".help-topics > summary").tap();
    await panel.locator(".help-topic").filter({ hasText: "Cambiare i colori della chat" }).tap();
    await expect(panel.locator(".help-first")).toBeVisible();
    const expectTall = async (parts) => {
      for (const what of parts) expect((await panel.locator(what).first().boundingBox()).height, what).toBeGreaterThanOrEqual(44);
    };
    await expectTall([".help-back", ".help-new", ".help-close", ".help-ask .btn"]);
    await ask(page, "Come aggiungo un sito web alla base di conoscenza?");
    await expect(panel.locator(".help-from > summary")).toBeVisible();
    await expectTall([".help-from > summary"]);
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
