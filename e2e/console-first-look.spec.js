// The classic console for someone who opens it for the first time (1.0.59), in Italian: Quick setup ends by saying what is
// still missing, not that the assistant is ready; pages nobody needs say they are optional, what happens without them and
// who prepares them; the page of the messaging services has a name of its own; the weekly summary says when nobody
// receives it; a limit in tokens is told in answers; no variable of the server stands in a sentence.
import { expect, expectAccessible, openPage, seed, signIn, test } from "./helpers.js";

const auth = () => ({ authorization: `Bearer ${seed().adminKey}` });
const main = (page) => page.locator("section.page:not(.pending)");
/** The console's GET of `path` (any query) answered with `body`; the rest of the API answers as it is. */
const answer = (page, path, body) =>
  page.route((url) => url.pathname === `/v1/admin${path}`, (route) => (route.request().method() === "GET" ? route.fulfill({ json: body }) : route.fallback()));

test("Quick setup ends with what is still missing, then the code: nothing says the assistant is ready", async ({ page }) => {
  const name = `Primo sguardo ${Date.now().toString(36)}`;
  await signIn(page, { lang: "it" });
  await openPage(page, "assistants");
  await page.getByRole("button", { name: "Configurazione rapida" }).click();
  const dialog = page.getByRole("dialog", { name: "Configurazione rapida" });
  try {
    await dialog.getByRole("radio").last().check();
    await dialog.getByLabel(/^Nome/).fill(name);
    await dialog.getByRole("button", { name: "Crea" }).click();
    const said = dialog.getByRole("status").filter({ hasText: "Assistente creato." });
    await expect(said).toBeFocused();
    await expect(said).toContainText("controlla qui sotto che cosa manca");
    await expect(dialog.locator(".rd-box")).not.toHaveAttribute("aria-busy", "true");
    await expect(dialog).not.toContainText(/assistente è pronto/i);
    // What is missing, then the code to paste.
    const order = await dialog.evaluate((d) => {
      const at = (el) => [...d.querySelectorAll("*")].indexOf(el);
      return [at(d.querySelector("[role=status]")), at(d.querySelector(".rd-box")), at(d.querySelector("pre"))];
    });
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order[0]).toBeGreaterThanOrEqual(0);
    // Only what is to do: a badge per item, none of them done.
    const states = await dialog.locator(".rd-list [data-check] .badge").allTextContents();
    expect(states.length).toBeGreaterThan(0);
    expect(states).not.toContain("Fatto");
    await expectAccessible(page, { include: "dialog[open]" });
    // The whole check, done items included, opens on the widget just made.
    await dialog.getByRole("link", { name: "Vedi il controllo completo" }).click();
    const whole = page.getByRole("dialog", { name: "Verifica prima della pubblicazione" });
    await expect(whole).toContainText(name);
    await expect(dialog).toHaveCount(0);
    await expect(whole.locator(".rd-list [data-check]").nth(states.length)).toBeAttached();
  } finally {
    const widgets = await (await page.request.get("/v1/admin/widgets", { headers: auth() })).json();
    for (const w of widgets.filter((x) => x.name?.includes(name))) await page.request.delete(`/v1/admin/widgets/${w.id}`, { headers: auth() });
    const assistants = await (await page.request.get("/v1/admin/assistants", { headers: auth() })).json();
    for (const a of assistants.filter((x) => x.name === name)) await page.request.delete(`/v1/admin/assistants/${a.id}`, { headers: auth() });
  }
});

for (const [view, path, example, optional, without, who] of [
  ["actions", "/actions", "per esempio lo stato di una pratica", "Facoltativo: nessuna azione è configurata.", "Senza azioni l'assistente risponde dalla base di conoscenza", "Le prepara chi gestisce il programma da collegare."],
  ["mcp", "/mcp-servers", "per esempio per prenotare un appuntamento", "Facoltativo: nessun server MCP è collegato.", "senza, l'assistente risponde dalla base di conoscenza", "L'indirizzo e le credenziali li dà il fornitore del programma."],
  ["webhooks", "/webhooks", "per esempio per aprire un ticket", "Facoltativo: nessun webhook è configurato.", "Senza webhook, conversazioni e richieste di un operatore si leggono comunque in questa console.", "Li prepara chi gestisce il programma da avvisare."],
])
  test(`${view}: empty, the page says it is optional, what happens without it and who prepares it`, async ({ page }) => {
    await answer(page, path, []);
    await signIn(page, { lang: "it" });
    await openPage(page, view);
    const empty = main(page).locator(".optional-empty");
    await expect(empty.locator("strong")).toHaveText(optional);
    await expect(empty).toContainText(without);
    await expect(empty).toContainText(who);
    // The line at the top gives an example, before anyone opens a form.
    await expect(main(page)).toContainText(example);
    await expectAccessible(page, { include: "section.page:not(.pending)" });
  });

test("the page of the messaging services is «Messaggistica», in the menu, in its title and where others name it; its address stays", async ({ page }) => {
  await answer(page, "/widgets", []);
  await signIn(page, { lang: "it" });
  await expect(page.locator('.nav [data-view="channels"]')).toHaveText("Messaggistica");
  await openPage(page, "channels");
  await expect(page).toHaveURL(/#\/channels$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Messaggistica");
  await expect(page).toHaveTitle(/^Messaggistica/);
  await expect(main(page)).toContainText("Nessun servizio di messaggistica è collegato: l'assistente risponde solo sui siti.");
});

test("Settings: the weekly summary ticked with no webhook that receives it says so, with the way to add one", async ({ page }) => {
  const hook = (over) => ({ id: "whk_1", url: "https://tool.example.com/in", description: "", events: ["handoff.requested"], enabled: true, createdAt: "2026-12-01T10:00:00Z", updatedAt: "2026-12-01T10:00:00Z", ...over });
  let hooks = [];
  await page.route((url) => url.pathname === "/v1/admin/webhooks", (route) => route.fulfill({ json: hooks }));
  await signIn(page, { lang: "it" });
  const digest = () => main(page).getByRole("checkbox", { name: "Riepilogo settimanale delle analisi" });
  const said = () => main(page).getByRole("status").filter({ hasText: "Nessun webhook riceve questo riepilogo" });
  // None at all, one for another event, one for this event but switched off: nobody receives it.
  for (const list of [[], [hook({})], [hook({ events: ["insights.digest"], enabled: false })]]) {
    hooks = list;
    await openPage(page, "overview");
    await openPage(page, "settings");
    await digest().uncheck();
    await expect(said()).toHaveCount(0);
    await digest().check();
    await expect(said()).toBeVisible();
    await expect(said().getByRole("link", { name: "Aggiungi un webhook" })).toHaveAttribute("href", "#/webhooks");
    await expectAccessible(page, { include: ".set-data" });
    await digest().uncheck();
    await expect(said()).toHaveCount(0);
  }
  hooks = [hook({ events: ["insights.digest"] })];
  await openPage(page, "overview");
  await openPage(page, "settings");
  await digest().check();
  await expect(said()).toHaveCount(0);
});

test("Settings and a widget: a limit in tokens says how many answers it is, from what this installation used", async ({ page }) => {
  await page.route((url) => url.pathname === "/v1/admin/capacity" && url.searchParams.get("days") === "30", async (route) => {
    const res = await route.fetch();
    const report = await res.json();
    Object.assign(report.current, { inputTokens: 50_000, outputTokens: 10_000, byKind: { cloud: 40, local: 0, extractive: 7, other: 0 } });
    await route.fulfill({ response: res, json: report });
  });
  await signIn(page, { lang: "it" });
  await openPage(page, "settings");
  const limit = main(page).getByLabel("Limite giornaliero di token per widget");
  await limit.fill("200000");
  await expect(limit).toHaveAccessibleDescription(/Circa 130 risposte al giorno, secondo la media degli ultimi 30 giorni\./);
  await limit.fill("");
  await openPage(page, "widgets");
  await main(page).getByRole("button", { name: "Modifica" }).first().click();
  const dialog = page.locator("dialog[open]");
  await dialog.getByText("Impostazioni avanzate", { exact: true }).first().click();
  const own = dialog.getByLabel(/^Limite giornaliero di token/);
  await own.fill("3000");
  await expect(own).toHaveAccessibleDescription(/Circa 2 risposte al giorno/);
});

test("Overview: the alerts say a model type by its name, and the server's settings only under «Dettagli tecnici»", async ({ page }) => {
  await page.route((url) => url.pathname === "/v1/admin/capacity", async (route) => {
    const res = await route.fetch();
    const report = await res.json();
    report.alerts = [
      { code: "alias_missing", severity: "warning", target: null, params: { alias: "fast", assistants: "Sportello", count: 1 } },
      { code: "model_unreachable", severity: "warning", target: null, params: { deployment: "interno", fix: "allow" } },
      { code: "secret_unreadable", severity: "critical", target: null, params: { kind: "channel_connection", names: "Sportello", count: 1 } },
    ];
    await route.fulfill({ response: res, json: report });
  });
  await signIn(page, { lang: "it" });
  const overview = main(page);
  await expect(overview).toContainText("Nessun modello serve il tipo «Veloce»: i suoi assistenti usano i modelli del tipo «Standard»");
  await expect(overview.getByRole("link", { name: "Messaggistica" })).toHaveAttribute("href", "#/channels");
  // Folded, so the sentence reads without them; opened, whoever manages the server finds the names.
  for (const name of ["OUTBOUND_ALLOW_PRIVATE_NETWORKS=true", "SECRET_KEY, SECRET_KEY_PREVIOUS"]) {
    const code = overview.locator("code", { hasText: name });
    await expect(code).toBeHidden();
    await code.locator("xpath=ancestor::details[1]").locator("summary").click();
    await expect(code).toBeVisible();
  }
  const sentences = await overview.evaluate((el) => {
    const copy = el.cloneNode(true);
    for (const d of copy.querySelectorAll("details.fm-more code")) d.remove();
    return copy.textContent;
  });
  expect(sentences).not.toMatch(/\balias\b|SECRET_KEY|OUTBOUND_/);
});
