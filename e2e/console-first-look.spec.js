// The classic console for someone who opens it for the first time (1.0.59), in Italian: Quick setup ends by saying what is
// still missing, not that the assistant is ready; pages nobody needs say they are optional, what happens without them and
// who gives their connection details; the page of the messaging services has a name of its own; the weekly summary says when nobody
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
    const said = dialog.getByRole("status").filter({ hasText: "L'assistente è creato." });
    await expect(said).toBeFocused();
    await expect(dialog.locator(".rd-box")).not.toHaveAttribute("aria-busy", "true");
    await expect(dialog).not.toContainText(/assistente è pronto/i);
    // What is missing, then the code to paste.
    const order = await dialog.evaluate((d) => {
      const at = (el) => [...d.querySelectorAll("*")].indexOf(el);
      return [at(d.querySelector("[role=status]")), at(d.querySelector(".rd-box")), at(d.querySelector("pre"))];
    });
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order[0]).toBeGreaterThanOrEqual(0);
    // Only what holds back publishing, as many as the check counts; advice is counted beside the link, not listed.
    const states = await dialog.locator(".rd-list [data-check] .badge").allTextContents();
    expect(states.length).toBeGreaterThan(0);
    expect(new Set(states)).toEqual(new Set(["Da fare"]));
    const { widgetId, open } = (await (await page.request.get("/v1/admin/readiness", { headers: auth() })).json()).items.find((r) => r.widgetName?.includes(name));
    expect(widgetId).toBeTruthy();
    expect(states).toHaveLength(open.blocking);
    // Said once, at the top, with that number.
    await expect(said).toHaveText(`L'assistente è creato. ${states.length === 1 ? "Prima di pubblicare resta 1 punto." : `Prima di pubblicare restano ${states.length} punti.`}`);
    expect(open.advice).toBeGreaterThan(0);
    await expect(dialog.locator("p", { has: page.getByRole("link", { name: "Vedi il controllo completo" }) })).toHaveText(`Consigli da valutare: ${open.advice}. Vedi il controllo completo`);
    await expect(dialog.locator(".rd-summary")).toHaveCount(0);
    await expectAccessible(page, { include: "dialog[open]" });
    // The whole check, done items included, opens on the widget just made.
    const code = await dialog.locator("pre").innerText();
    await expect(dialog).toContainText("Lo ritrovi in Widget → Incorpora.");
    await dialog.getByRole("link", { name: "Vedi il controllo completo" }).click();
    const whole = page.getByRole("dialog", { name: "Verifica prima della pubblicazione" });
    await expect(whole).toContainText(name);
    await expect(dialog).toHaveCount(0);
    await expect(whole.locator(".rd-list [data-check]").nth(states.length)).toBeAttached();
    // The link left Quick setup: the code is where its last line said, under those very names.
    await page.keyboard.press("Escape");
    await expect(whole).toHaveCount(0);
    await openPage(page, "overview");
    await expect(page.locator('.nav [data-view="widgets"]')).toHaveText("Widget");
    await openPage(page, "widgets");
    await main(page).getByRole("row").filter({ hasText: name }).getByRole("button", { name: "Incorpora", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Incorpora" }).locator("pre").first()).toHaveText(code);
  } finally {
    const widgets = await (await page.request.get("/v1/admin/widgets", { headers: auth() })).json();
    for (const w of widgets.filter((x) => x.name?.includes(name))) await page.request.delete(`/v1/admin/widgets/${w.id}`, { headers: auth() });
    const assistants = await (await page.request.get("/v1/admin/assistants", { headers: auth() })).json();
    for (const a of assistants.filter((x) => x.name === name)) await page.request.delete(`/v1/admin/assistants/${a.id}`, { headers: auth() });
  }
});

for (const [view, path, example, optional, without, who] of [
  ["actions", "/actions", "per esempio lo stato di una pratica", "Facoltativo: nessuna azione è configurata.", "Senza azioni l'assistente risponde dalla base di conoscenza", "Servono i dati di collegamento da chi gestisce il programma."],
  ["mcp", "/mcp-servers", "per esempio per prenotare un appuntamento", "Facoltativo: nessun server MCP è collegato.", "senza, l'assistente risponde dalla base di conoscenza", "L'indirizzo e le credenziali li dà il fornitore del programma."],
  ["webhooks", "/webhooks", "per esempio per aprire un ticket", "Facoltativo: nessun webhook è configurato.", "Senza webhook, conversazioni e richieste di un operatore si leggono comunque in questa console.", "Servono i dati di collegamento da chi gestisce il programma."],
])
  test(`${view}: empty, the page says it is optional, what happens without it and who gives its connection details`, async ({ page }) => {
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
  await expect(main(page)).toContainText("Nessun servizio di messaggistica in questo elenco. Senza, l'assistente risponde solo sui siti.");
});

test("Settings: the weekly summary ticked with no webhook that receives it says so, with the way to add one", async ({ page }) => {
  const hook = (over) => ({ id: "whk_1", url: "https://tool.example.com/in", description: "", events: ["handoff.requested"], enabled: true, createdAt: "2026-12-01T10:00:00Z", updatedAt: "2026-12-01T10:00:00Z", ...over });
  let hooks = [];
  await page.route((url) => url.pathname === "/v1/admin/webhooks", (route) => route.fulfill({ json: hooks }));
  await signIn(page, { lang: "it" });
  const digest = () => main(page).getByRole("checkbox", { name: "Riepilogo settimanale delle analisi" });
  const said = () => main(page).getByRole("status").filter({ hasText: "Nessun webhook riceve questo riepilogo" });
  // None at all, one for another event, one for this event but switched off: nobody receives it. One that exists is put
  // right in the list, so the link names the list.
  for (const [list, link] of [
    [[], "Aggiungi un webhook"],
    [[hook({})], "Webhook"],
    [[hook({ events: ["insights.digest"], enabled: false })], "Webhook"],
  ]) {
    hooks = list;
    await openPage(page, "overview");
    await openPage(page, "settings");
    await digest().uncheck();
    await expect(said()).toHaveCount(0);
    await digest().check();
    await expect(said()).toBeVisible();
    await expect(said().getByRole("link", { name: link, exact: true })).toHaveAttribute("href", "#/webhooks");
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

test("Settings, a widget and a messaging channel: a limit in tokens says how many answers it is, from what this installation used", async ({ page, request }) => {
  await page.route((url) => url.pathname === "/v1/admin/capacity" && url.searchParams.get("days") === "30", async (route) => {
    const res = await route.fetch();
    const report = await res.json();
    report.current.extractiveNoModel = 0;
    report.daily = [{ ...report.daily[0], answers: 47, failed: 0, extractive: 7, inputTokens: 50_000, outputTokens: 10_000 }];
    await route.fulfill({ response: res, json: report });
  });
  const [assistant] = await (await request.get("/v1/admin/assistants", { headers: auth() })).json();
  const name = `Canale limite ${Date.now().toString(36)}`;
  const { widget } = await (await request.post("/v1/admin/widgets", { headers: auth(), data: { kind: "channel", name, assistantId: assistant.id, defaultLocale: "it" } })).json();
  try {
    expect((await request.put(`/v1/admin/widgets/${widget.id}/channel`, { headers: auth(), data: { provider: "telegram", settings: {} } })).status()).toBe(200);
    await signIn(page, { lang: "it" });
    await openPage(page, "settings");
    const limit = main(page).getByLabel("Limite giornaliero di token per widget");
    // Empty: the server's own limit, said before the field is used, so a click on it moves nothing below.
    await expect(limit).toHaveValue("");
    await expect(limit).toHaveAccessibleDescription(/Circa [\d.]+ risposte al giorno, secondo la media di tutti i widget negli ultimi 30 giorni\./);
    const below = () => main(page).getByRole("checkbox", { name: "Riepilogo settimanale delle analisi" }).evaluate((el) => Math.round(el.getBoundingClientRect().top - document.querySelector(".set-data").getBoundingClientRect().top));
    const stood = await below();
    await limit.focus();
    expect(await below()).toBe(stood);
    await limit.fill("200000");
    await expect(limit).toHaveAccessibleDescription(/Circa 130 risposte al giorno, secondo la media di tutti i widget negli ultimi 30 giorni\./);
    await limit.fill("");
    await openPage(page, "widgets");
    await main(page).getByRole("button", { name: "Modifica" }).first().click();
    const dialog = page.locator("dialog[open]");
    await dialog.getByText("Impostazioni avanzate", { exact: true }).first().click();
    const own = dialog.getByLabel(/^Limite giornaliero di token/);
    const had = await own.inputValue();
    await own.fill("3000");
    await expect(own).toHaveAccessibleDescription(/Circa 2 risposte al giorno/);
    await own.fill(had);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    // A messaging channel has the same limit, and its own line stays first.
    await openPage(page, "channels");
    await main(page).getByRole("row").filter({ hasText: name }).getByRole("button", { name: "Configura" }).click();
    const channels = page.locator("dialog[open]").getByLabel(/^Limite giornaliero di token/);
    await expect(channels).toHaveAccessibleDescription(/^Oltre questo limite, .*Circa [\d.]+ risposte al giorno/);
    await channels.fill("3000");
    await expect(channels).toHaveAccessibleDescription(/Circa 2 risposte al giorno/);
  } finally {
    await request.delete(`/v1/admin/widgets/${widget.id}`, { headers: auth() });
  }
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
