import { allowConsoleError, expect, expectAccessible, openPage, seed, signIn, signInAs, test } from "./helpers.js";
import { openRow } from "./dialog-actions.js";
import { audit } from "./form-audit.js";
import { handoffWidget, openChat } from "./handoff-widget.js";

// Requests that find their group by themselves, by topic (1.0.56), in Italian: the setting and the topics on the
// «Uffici» page, a visitor whose request goes to the office it concerns and who changes it with one tap, before anyone is
// told or until someone takes it, the question when nothing is clear, and the same on a phone with larger text. The groups, the word and the
// choice are the organization's: put back after each test, also one that failed.

const CHANGE = "Cambiare destinatario";
const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });

/** The admin API with the seeded key. */
const api = (request) => async (method, path, data) => {
  const res = await request.fetch(`/v1/admin${path}`, { method, headers: headers(), ...(data === undefined ? {} : { data }) });
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
};

test.afterEach(async ({ request }) => {
  const call = api(request);
  for (const t of (await call("GET", "/teams")).teams) await call("DELETE", `/teams/${t.id}`);
  await call("PUT", "/team-settings", { label: "groups", choice: "visitor" });
});

/** Two offices with their topics, and the automatic choice. */
async function offices(call, { tributi = [], anagrafe = [] } = {}) {
  await call("PUT", "/team-settings", { label: "offices", choice: "auto" });
  return {
    tributi: await call("POST", "/teams", { name: "Tributi", description: "Tasse e pagamenti", topics: ["TARI", "IMU"], memberIds: tributi }),
    anagrafe: await call("POST", "/teams", { name: "Anagrafe", description: "Certificati", topics: ["carta d'identità", "residenza"], memberIds: anagrafe }),
  };
}

test("the offices page: who chooses is saved at once, topics one per line, a long list folded, a topic that fits anything refused", async ({ page, request }) => {
  const call = api(request);
  await call("PUT", "/team-settings", { label: "offices" });
  await signIn(page, { lang: "it" });
  await openPage(page, "teams");
  // Nothing to choose between yet.
  await expect(page.getByText("Senza uffici, tutte le richieste arrivano a chiunque possa rispondere.")).toBeVisible();
  await expect(page.getByRole("radio", { name: /^Automatico, per argomento/ })).toHaveCount(0);

  await page.getByRole("button", { name: "Nuovo ufficio" }).click();
  const dialog = page.getByRole("dialog", { name: "Nuovo ufficio" });
  await dialog.getByRole("textbox", { name: "Nome" }).fill("Anagrafe");
  const topics = dialog.getByRole("textbox", { name: "Argomenti (facoltativi)" });
  await topics.fill("carta d'identità\ninformazioni");
  expect.soft(await audit(dialog)).toEqual([]);
  allowConsoleError(page, /status of 400 .*\/v1\/admin\/teams/);
  await dialog.getByRole("button", { name: "Aggiungi", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText("«informazioni» va bene per ogni richiesta: indicare un argomento, es. carta d'identità.");
  await expect(topics).toBeFocused();
  await topics.fill("carta d'identità\nresidenza, cambio di indirizzo\nstato di famiglia\ncertificato di nascita\nleva militare\nelezioni\nAIRE\ncimiteri\nmatrimoni");
  await dialog.getByRole("button", { name: "Aggiungi", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect((await call("GET", "/teams")).teams[0].topics).toEqual(["carta d'identità", "residenza", "cambio di indirizzo", "stato di famiglia", "certificato di nascita", "leva militare", "elezioni", "AIRE", "cimiteri", "matrimoni"]);

  // The first eight, and the rest behind a button.
  const list = page.getByRole("list", { name: "Argomenti" });
  await expect(list.getByText("AIRE")).toBeVisible();
  await expect(list.getByText("cimiteri")).toBeHidden();
  await list.getByRole("button", { name: "Altri 2" }).click();
  await expect(list.getByText("cimiteri")).toBeVisible();
  await expect(page.getByText("Nessuna richiesta", { exact: true })).toBeVisible();

  const auto = page.getByRole("radio", { name: /^Automatico, per argomento/ });
  await expect(page.getByRole("radio", { name: /^Chi scrive/ })).toBeChecked();
  await auto.check();
  await expect.poll(async () => (await call("GET", "/teams")).choice).toBe("auto");
  await expectAccessible(page);
  await page.reload();
  await expect(page.getByRole("radio", { name: /^Automatico, per argomento/ })).toBeChecked();
});

test("slow answers on the offices page: the last choice, the last period, the last word and each move hold, and the page shows what the server has", async ({ page, request }) => {
  const call = api(request);
  const { tributi, anagrafe } = await offices(call);
  const scuola = await call("POST", "/teams", { name: "Scuola", topics: ["mensa"], memberIds: [] });
  await call("PUT", "/team-settings", { choice: "visitor" });
  await signIn(page, { lang: "it" });
  await openPage(page, "teams");

  /** The first request to `url` is held (its answer, or with `before` itself) until the next one has been answered, or a second has passed. */
  const slowFirst = async (url, { before = false, answer = (res) => ({ response: res }) } = {}) => {
    let seen = 0;
    let settled = 0;
    let next;
    const second = new Promise((resolve) => (next = resolve));
    await page.route(url, async (route) => {
      if (route.request().method() === "OPTIONS") return route.continue();
      const n = ++seen;
      const held = () => (n === 1 ? Promise.race([second, new Promise((r) => setTimeout(r, 1000))]) : null);
      if (before) await held();
      const res = await route.fetch();
      if (!before) await held();
      await route.fulfill(await answer(res, route));
      if (n > 1) setTimeout(next, 100);
      settled++;
    });
    return { seen: () => seen, settled: () => settled, off: () => page.unroute(url) };
  };
  const chosen = (name) => page.getByRole("radio", { name });

  // Automatic and at once the person who writes: the last one holds.
  let slow = await slowFirst("**/v1/admin/team-settings");
  await chosen(/^Automatico/).check();
  await expect.poll(slow.seen).toBe(1);
  await chosen(/^Chi scrive/).check();
  await expect.poll(slow.settled).toBe(2);
  await expect(chosen(/^Chi scrive/)).toBeChecked();
  await page.waitForTimeout(300);
  await expect(chosen(/^Chi scrive/)).toBeChecked();
  expect((await call("GET", "/teams")).choice).toBe("visitor");
  await slow.off();

  // 7 days and at once 90: the numbers and the button of the 90; a period that cannot be read changes neither.
  const counted = async (res, route) => {
    const days = Number(new URL(route.request().url()).searchParams.get("days"));
    const list = await res.json();
    return { response: res, json: { ...list, teams: list.teams.map((t) => ({ ...t, requests: { sent: days, stayed: 1 } })) } };
  };
  slow = await slowFirst(/\/v1\/admin\/teams\?days=/, { answer: counted });
  const period = (days) => page.getByRole("group", { name: "Periodo" }).getByRole("button", { name: `${days} giorni` });
  await period(7).click();
  await expect.poll(slow.seen).toBe(1);
  await period(90).click();
  await expect.poll(slow.settled).toBe(2);
  await page.waitForTimeout(300);
  const row = page.locator(`[data-row="${tributi.id}"]`);
  await expect(row).toContainText("Rimaste qui: 1 su 90");
  await expect(period(90)).toHaveAttribute("aria-pressed", "true");
  await expect(period(7)).toHaveAttribute("aria-pressed", "false");
  await slow.off();
  allowConsoleError(page, /status of 503 .*\/v1\/admin\/teams/);
  await page.route(/\/v1\/admin\/teams\?days=/, (route) => route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "later", requestId: "r" } } }));
  await period(7).click();
  await expect(page.getByRole("dialog").or(page.getByRole("alert")).first()).toBeVisible();
  await expect(row).toContainText("Rimaste qui: 1 su 90");
  await expect(period(90)).toHaveAttribute("aria-pressed", "true");
  await page.unroute(/\/v1\/admin\/teams\?days=/);
  await page.reload();

  // Two moves in a row: the second waits for the page to show the first, never undoes it.
  slow = await slowFirst("**/v1/admin/team-order");
  const up = async (name) => {
    await page.getByRole("button", { name: `Altre azioni per ${name}` }).click();
    await page.getByRole("menuitem", { name: "Sposta su" }).click();
  };
  const rows = page.locator("section.page:not(.pending) tbody tr[data-row]");
  await up("Scuola");
  await expect.poll(slow.seen).toBe(1);
  await up("Anagrafe");
  await expect(rows.nth(1)).toHaveAttribute("data-row", scuola.id);
  await page.waitForTimeout(300);
  await expect(rows.nth(1)).toHaveAttribute("data-row", scuola.id);
  expect((await call("GET", "/teams")).teams.map((t) => t.id)).toEqual([tributi.id, scuola.id, anagrafe.id]);
  await slow.off();

  // The word, changed twice: the last one, also when the first request reaches the server after it.
  slow = await slowFirst("**/v1/admin/team-settings", { before: true });
  const word = page.getByRole("combobox", { name: "Nome nella console" });
  await word.selectOption("groups");
  await expect.poll(slow.seen).toBe(1);
  await word.selectOption("offices");
  await expect.poll(slow.settled).toBe(2);
  await page.waitForTimeout(300);
  await expect(word).toHaveValue("offices");
  expect((await call("GET", "/teams")).label).toBe("offices");
});

test("a request goes to the office it concerns; the visitor reads which and changes it until someone takes it", async ({ page, request, browser }) => {
  test.setTimeout(120_000);
  const call = api(request);
  const w = await handoffWidget(request);
  const visitorContext = await browser.newContext({ baseURL: `http://localhost:${process.env.E2E_PORT ?? 8788}`, viewport: { width: 1366, height: 768 } });
  try {
    const tina = await signInAs(page, "agent", { lang: "it" });
    const { tributi, anagrafe } = await offices(call, { tributi: [tina], anagrafe: [tina] });
    const visitor = await visitorContext.newPage();
    const { panel } = await openChat(visitor, w.widget.id);
    const input = panel.locator(".ga-input");
    await input.fill("Vorrei parlare con qualcuno per la TARI");
    await input.press("Enter");

    // The card names the office, and has a way to another one.
    const card = panel.getByRole("group", { name: "Parlare con un operatore?" });
    await expect(card.getByText(/Se ne occupa: Tributi\.$/)).toBeVisible();
    await expect(card.getByRole("button")).toHaveText(["Sì, parlare con un operatore", "No, continuare con l'assistente", CHANGE]);
    await card.getByRole("button", { name: "Sì, parlare con un operatore" }).click();
    await expect(panel.locator(".ga-handoff")).toContainText("Se ne occupa: Tributi. Ho inoltrato la tua richiesta all'ufficio.");
    const id = await w.conversation(visitor);
    const team = async () => (await call("GET", `/conversations/${id}`)).team?.id ?? null;
    expect(await team()).toBe(tributi.id);
    await expectAccessible(visitor);

    // One tap opens the other offices; leaving it so changes nothing.
    await panel.getByRole("button", { name: CHANGE }).click();
    const other = panel.getByRole("group", { name: CHANGE });
    await expect(other.getByRole("button")).toHaveText(["Anagrafe", "Non so", "Lasciare così"]);
    await expectAccessible(visitor);
    await other.getByRole("button", { name: "Lasciare così" }).click();
    await expect(other).toHaveCount(0);
    expect(await team()).toBe(tributi.id);
    await panel.getByRole("button", { name: CHANGE }).click();
    await other.getByRole("button", { name: "Anagrafe" }).click();
    await expect(panel.locator(".ga-handoff").last()).toContainText("La richiesta è stata passata a: Anagrafe.");
    expect(await team()).toBe(anagrafe.id);
    // Only the newest notice has the button.
    await expect(panel.getByRole("button", { name: CHANGE })).toHaveCount(1);
    await expect(panel.locator(".ga-handoff").last().getByRole("button", { name: CHANGE })).toBeVisible();

    // The operator reads how it got there; once taken, the visitor can no longer change it. On a wide page the history is
    // in the details beside the conversation; on a narrower one its header may fold it.
    await page.setViewportSize({ width: 1920, height: 1080 });
    await openPage(page, "inbox");
    await page.locator(".ib-item", { has: page.locator(".ib-team", { hasText: "Anagrafe" }) }).locator(".ib-open").click();
    const history = page.locator(".ib-team-history").filter({ visible: true });
    await history.getByText("Storico dell'ufficio").click();
    await expect(history.getByText("È andata a Tributi in automatico, per l'argomento «TARI»")).toBeVisible();
    await expect(history.getByText("Chi ha scritto l'ha spostata da Tributi a Anagrafe")).toBeVisible();
    await page.getByRole("button", { name: "Prendi in carico" }).click();
    await expect.poll(async () => (await call("GET", `/conversations/${id}`)).mode).toBe("human");
    await expect(panel.getByRole("button", { name: CHANGE })).toHaveCount(0);

    // The page's number: the one that first went to Tributi did not stay.
    await openPage(page, "teams");
    await expect(page.locator(`[data-row="${tributi.id}"]`)).toContainText("Rimaste qui: 0 su 1");
  } finally {
    await visitorContext.close();
    // Off the Inbox first: its next refresh would ask for the request that goes with the widget.
    await page.goto("/healthz").catch(() => {});
    await w.remove();
  }
});

test("the person button: nothing written, the offices at once; a clear question, the office named, and another one chosen before anyone is told; a subject no office has, the question", async ({ request, browser }) => {
  test.setTimeout(90_000);
  const call = api(request);
  const w = await handoffWidget(request);
  const visitorContext = await browser.newContext({ baseURL: `http://localhost:${process.env.E2E_PORT ?? 8788}`, viewport: { width: 1366, height: 768 } });
  try {
    await offices(call);
    await call("POST", "/teams", { name: "Turismo", description: "Eventi", topics: ["visite guidate"], memberIds: [] });
    const visitor = await visitorContext.newPage();
    const { panel, person } = await openChat(visitor, w.widget.id);
    const card = panel.getByRole("group", { name: "Parlare con un operatore?" });
    const names = () => card.locator(".ga-teams button > span").allTextContents();
    await person.click();
    await expect(card.getByText("A chi scrivere?")).toBeVisible();
    await card.getByRole("button", { name: "No, continuare con l'assistente" }).click();

    const input = panel.locator(".ga-input");
    const say = async (text, n) => {
      await input.fill(text);
      await input.press("Enter");
      await expect(panel.locator(".ga-msg-assistant:not(.ga-streaming)")).toHaveCount(n);
    };
    await say("Quando si fanno le visite guidate?", 1);
    await person.click();
    await expect(card.getByText(/Se ne occupa: Turismo\.$/)).toBeVisible();
    await expect(card.locator(".ga-teams")).toHaveCount(0);
    await card.getByRole("button", { name: "No, continuare con l'assistente" }).click();

    // A later subject no office has: never the office of the one before, which is only listed first.
    await say("E per il rinnovo della patente?", 2);
    await person.click();
    await expect(card.getByText("A chi scrivere?")).toBeVisible();
    expect((await names()).slice(0, 3)).toEqual(["Turismo", "Tributi", "Anagrafe"]);
    await expect(card.getByText("Consigliato")).toHaveCount(0);
    await expect(card.locator(".ga-teams .ga-btn-primary")).toHaveCount(0);
    await expectAccessible(visitor);
    await card.getByRole("button", { name: "No, continuare con l'assistente" }).click();

    // The newest subject names its office. Not that one: every office in the same card, with the focus on it, and nothing sent yet.
    await say("Cosa serve per la carta d'identità?", 3);
    await person.click();
    await expect(card.getByText(/Se ne occupa: Anagrafe\.$/)).toBeVisible();
    const id = await w.conversation(visitor);
    await card.getByRole("button", { name: CHANGE }).click();
    await expect(card.getByText("A chi scrivere?")).toBeVisible();
    expect(await names()).toEqual(["Tributi", "Anagrafe", "Turismo", "Non so", "No, continuare con l'assistente"]);
    await expect(card).toBeFocused();
    await expectAccessible(visitor);
    expect((await call("GET", `/conversations/${id}`)).handoffRequestedAt).toBeNull();
    await card.getByRole("button", { name: "Turismo" }).click();
    await expect(panel.locator(".ga-handoff")).toContainText("Ho inoltrato la tua richiesta all'ufficio.");
    expect((await call("GET", `/conversations/${id}`)).team.name).toBe("Turismo");
  } finally {
    await visitorContext.close();
    await w.remove();
  }
});

test("on a phone 390 px wide with the text at 125 % the card, the notice's button and the offices page stay on the screen, large enough to tap", async ({ page, request, browser }) => {
  test.setTimeout(120_000);
  const call = api(request);
  const w = await handoffWidget(request);
  const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2.625, baseURL: `http://localhost:${process.env.E2E_PORT ?? 8788}` };
  const visitorContext = await browser.newContext(phone);
  const larger = async (p) => (await p.context().newCDPSession(p)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
  const fitsWidth = (p) => p.evaluate(() => document.scrollingElement.scrollWidth <= window.innerWidth);
  try {
    await offices(call);
    const visitor = await visitorContext.newPage();
    await larger(visitor);
    const { panel } = await openChat(visitor, w.widget.id);
    const input = panel.locator(".ga-input");
    await input.fill("Vorrei parlare con qualcuno per la TARI");
    await input.press("Enter");
    const change = panel.getByRole("button", { name: CHANGE });
    await expect(change).toBeVisible();
    const inside = async (locator, outer) => {
      const [a, b] = [await locator.boundingBox(), await outer.boundingBox()];
      expect(a.height).toBeGreaterThanOrEqual(44);
      expect(a.x).toBeGreaterThanOrEqual(b.x);
      expect(a.x + a.width).toBeLessThanOrEqual(b.x + b.width + 1);
    };
    // On the card, before anyone is told; then under the notice.
    const offer = panel.getByRole("group", { name: "Parlare con un operatore?" });
    for (const b of await offer.getByRole("button").all()) await inside(b, offer);
    await offer.getByRole("button", { name: "Sì, parlare con un operatore" }).click();
    await expect(panel.locator(".ga-handoff")).toBeVisible();
    await inside(change, panel.locator(".ga-handoff"));
    await change.click();
    const card = panel.getByRole("group", { name: CHANGE });
    await expect(card).toBeVisible();
    for (const b of await card.getByRole("button").all()) await inside(b, card);
    expect(await fitsWidth(visitor)).toBe(true);

    // Opened from the menu, which a narrow window folds away.
    await signIn(page, { lang: "it" });
    await openPage(page, "teams");
    await larger(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole("radio", { name: /^Automatico, per argomento/ })).toBeChecked();
    // A row shows its title there: its topics are in it, opened.
    await openRow(page.locator("section.page:not(.pending) tbody tr", { has: page.locator(".tm-topics") }).first());
    await expect(page.getByRole("list", { name: "Argomenti" }).first()).toBeVisible();
    expect(await fitsWidth(page)).toBe(true);
  } finally {
    await visitorContext.close();
    await w.remove();
  }
});
