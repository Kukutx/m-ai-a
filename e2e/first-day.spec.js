// The first day of whoever installs the product on a server of their own: the server as install.sh leaves it (an address
// on https, the first setup's own assistant, widget and source, the notes of the releases as they are), the sign-in with
// the key it printed, and the first page read in Italian. What the installation made by itself is never counted as
// theirs, the lists say it is an example, and all of it goes in one go: the list shown, or nothing.
import { execFileSync, spawn } from "node:child_process";
import { join } from "node:path";
import { adminKeyForm, allowConsoleError, clearSignInLimits, expect, nextKeyField, openPage, seed, settled, test, title } from "./helpers.js";
import { httpsDoor } from "./https-door.js";
import { installed } from "./preview.js";

const { origin, port, doorPort, database } = installed;
const { hostname } = new URL(origin);
const server = `http://localhost:${port}`;

// One day, in its order: each part finds what the one before left.
test.describe.configure({ mode: "serial" });
test.use({
  baseURL: origin,
  locale: "it-IT",
  ignoreHTTPSErrors: true,
  launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined, args: [`--host-resolver-rules=MAP ${hostname} 127.0.0.1:${doorPort}`] },
});

let child;
let closeDoor = async () => {};
test.beforeAll(async ({ playwright }) => {
  test.setTimeout(120_000);
  child = spawn(process.execPath, [join(import.meta.dirname, "start-server.mjs")], {
    env: {
      ...process.env, E2E_PORT: String(port), E2E_DATABASE_URL: database, E2E_STATE: installed.state, E2E_AS_INSTALLED: origin, CONSOLE_PREVIEW: "true",
      // A mail port of its own: the preview's server, still running, holds the one a runner set for it.
      E2E_PREVIEW_MAIL_PORT: process.env.E2E_FIRST_DAY_MAIL_PORT ?? "0",
    },
    stdio: ["ignore", "ignore", "inherit"],
  });
  const api = await playwright.request.newContext();
  await expect.poll(() => api.get(`${server}/healthz`).then((r) => r.ok(), () => false), { timeout: 90_000 }).toBe(true);
  await api.dispose();
  closeDoor = await httpsDoor(hostname, doorPort, port);
});
test.afterAll(async () => {
  await closeDoor();
  const gone = new Promise((r) => child.once("exit", r));
  child.kill("SIGTERM");
  await gone;
});
test.beforeEach(() => clearSignInLimits(database));

/** The admin API with the installation's key, past the browser. */
const call = async (request, method, path, data) => {
  const res = await request.fetch(`${server}/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed(installed.state).adminKey}` }, data });
  expect(res.ok(), `${method} ${path}: ${res.status()} ${await res.text()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
};
async function signIn(page) {
  await page.goto("/admin/");
  const form = await adminKeyForm(page);
  await form.locator("input").fill(seed(installed.state).adminKey);
  await form.locator('button[type="submit"]').click();
  await expect(title(page)).toBeVisible();
}
const shown = (page) => page.locator("section.page:not(.pending)");
const steps = (page) => shown(page).getByRole("heading", { name: /^Primi passi/ });
/** The server refuses to delete a list that changed: the browser logs the answer. */
const REFUSED = /status of 409 .*\/v1\/admin\/examples\?revision=/;
const NOTHING_DONE = /^Primi passi · 0 su \d+ completati$/;

/** How far the buttons of a confirmation end from the foot of its window: nothing is read under them, or behind them. */
const underButtons = (dialog) =>
  dialog.evaluate((d) => {
    const [body, foot] = [d.querySelector(".dlg-body"), d.querySelector(".confirm > .row.end")].map((x) => x.getBoundingClientRect());
    return Math.round(Math.abs(body.bottom - foot.bottom));
  });

test("the first page after the first sign-in counts nothing as done, offers Quick setup and has nothing of the examples to check", async ({ page }) => {
  await signIn(page);
  const first = page.getByRole("region", { name: "Configura questa installazione" });
  // The language this console is read in; no name but the organization's own.
  await expect(first.locator('select[name="installationLanguage"]')).toHaveValue("it");
  await expect(first.locator('input[name="organization"]')).toHaveValue("");
  await first.locator('input[name="organization"]').fill("Ente di esempio");
  await first.getByRole("button", { name: "Salva e inizia" }).click();
  await expect(first).toHaveCount(0);

  await expect(steps(page)).toHaveText(NOTHING_DONE);
  await expect(shown(page).getByRole("button", { name: "Configurazione rapida" })).toBeVisible();
  const rows = shown(page).locator(".steps > li");
  await expect(rows.first()).toContainText("Crea il tuo account");
  for (const row of await rows.all()) await expect(row).toContainText("da fare");
  await expect(shown(page).getByText(/widget da completare prima/)).toHaveCount(0);
  // Two by two on a laptop; what to do is said for the next step only, there and on a phone.
  await page.setViewportSize({ width: 1366, height: 768 });
  const top = async (i) => (await rows.nth(i).boundingBox()).y;
  expect(await top(1)).toBe(await top(0));
  expect(await top(2)).toBeGreaterThan(await top(0));
  for (const size of [{ width: 1366, height: 768 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size);
    await expect(rows.nth(0).locator("div")).toBeVisible();
    await expect(rows.nth(1).locator("a")).toBeVisible();
    await expect(rows.nth(1).locator("div")).toBeHidden();
  }
  await page.setViewportSize({ width: 1366, height: 768 });
  // A short list: the whole of it stands above the buttons.
  await shown(page).getByRole("button", { name: "Elimina gli esempi" }).click();
  const asked = page.locator("dialog[open]");
  await expect(asked).toContainText("Eliminare gli esempi?");
  expect(await underButtons(asked)).toBe(0);
  const last = asked.locator(".examples-list dd").last();
  await expect(last).toHaveText("Guida introduttiva (prova)");
  expect((await last.boundingBox()).y + (await last.boundingBox()).height).toBeLessThanOrEqual((await asked.locator(".confirm > .row.end").boundingBox()).y);
  await asked.getByRole("button", { name: "Annulla" }).click();
  await expect(asked).toHaveCount(0);

  for (const view of ["knowledge", "assistants", "widgets"]) {
    await openPage(page, view);
    const items = shown(page).locator("tbody tr");
    await expect(items).toHaveCount(1);
    await expect(items.getByText("Esempio", { exact: true })).toBeVisible();
  }
});

test("the new console reads the same", async ({ page }) => {
  await page.goto("/console/overview");
  const field = await nextKeyField(page);
  await field.fill(seed(installed.state).adminKey);
  await field.press("Enter");
  await expect(page.getByRole("heading", { name: NOTHING_DONE })).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: /^Configurazione rapida/ })).toBeVisible();
  await expect(page.getByRole("main").getByText(/widget non pront/)).toHaveCount(0);
  // What the widget page here cannot do yet opens where it can be done.
  for (const id of ["website", "privacy", "questions"]) await expect(page.locator(`[data-step="${id}"] a`)).toHaveAttribute("href", "/admin/#/widgets");
  for (const id of ["widgets", "knowledge"]) {
    await settled(page, () => page.getByRole("navigation", { name: "Pagine" }).locator(`a[href="/console/${id}"]`).click());
    await expect(page.getByRole("main").getByText("Esempio", { exact: true }).filter({ visible: true })).toHaveCount(1);
  }
});

for (const [width, height, text] of [[1526, 790, 1], [390, 844, 1.25]])
  test(`the new console draws the first page once, ${width} px, and says what was done meanwhile in another tab`, async ({ page, request }) => {
    await page.setViewportSize({ width, height });
    if (text !== 1) await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 16 * text, fixed: Math.round(13 * text) } });
    await page.goto("/console/overview");
    const field = await nextKeyField(page);
    await field.fill(seed(installed.state).adminKey);
    await field.press("Enter");
    await expect(page.getByRole("heading", { name: NOTHING_DONE })).toBeVisible();
    // The answers come one after another, the steps' last.
    let done = [];
    for (const [path, ms] of [["setup", 700], ["readiness", 300], ["mcp-servers", 400], ["capacity", 500]])
      await page.route(new RegExp(`/v1/admin/${path}(\\?|$)`), async (route) => {
        await new Promise((r) => setTimeout(r, ms));
        if (path !== "setup") return route.continue();
        const json = await call(request, "GET", "/setup");
        await route.fulfill({ json: { ...json, steps: json.steps.map((s) => ({ ...s, done: done.includes(s.id) })), quickSetup: !done.length } });
      });
    // Where the first figure stands in every frame, from the first one it is in.
    await page.addInitScript(() => {
      window.stood = [];
      const look = () => {
        const figure = document.querySelector("main .tile-grid [data-slot=card]");
        if (figure) {
          const y = Math.round(figure.getBoundingClientRect().top + window.scrollY);
          if (window.stood.at(-1) !== y) window.stood.push(y);
        }
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await page.reload();
    await expect(page.getByRole("heading", { name: NOTHING_DONE })).toBeVisible();
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => window.stood)).toHaveLength(1);
    // The greeting does not say that all is in order right above eight steps to do.
    await expect(page.locator("main p").filter({ hasText: "Nessuna conversazione negli ultimi 7 giorni." })).toHaveText("Nessuna conversazione negli ultimi 7 giorni.");

    const titles = () => page.locator("main .setup-steps > li").evaluateAll((all) => all.map((li) => Math.round(li.querySelector("a, strong").getBoundingClientRect().left)));
    const before = await titles();
    done = ["assistant", "website", "questions"];
    await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
    await expect(page.getByRole("heading", { name: /^Primi passi · 3 su \d+ completati$/ })).toBeVisible();
    await expect(page.getByRole("main").getByRole("link", { name: /^Configurazione rapida/ })).toHaveCount(0);
    expect(await titles()).toEqual(before);
  });

test("the example is tried from the first page, and answers what its page offers to ask", async ({ page, context }) => {
  await signIn(page);
  await expect(steps(page)).toHaveText(NOTHING_DONE);
  const opened = context.waitForEvent("page");
  await shown(page).getByRole("link", { name: "Prova l'esempio" }).click();
  const demo = await opened;
  await expect(demo).toHaveTitle(/^Pagina di prova\b/);
  await expect(demo.locator("#nav .logo")).toHaveText("Pagina di prova");
  // The questions are offered once a check found their answers in the sources.
  const questions = demo.locator("#ask button");
  await expect(async () => {
    await demo.reload();
    await expect(questions).toHaveCount(3, { timeout: 2000 });
  }).toPass({ timeout: 60_000 });
  // Pressed one after the other, as they stand: each finds its answer after the ones before.
  for (const i of [0, 1, 2]) {
    await questions.nth(i).click();
    await expect(demo.locator(".ga-msg-user")).toHaveCount(i + 1);
    await expect(demo.locator(".ga-msg-assistant").last().locator(".ga-sources")).toBeVisible({ timeout: 30_000 });
    await expect(demo.locator(".ga-msg-assistant:has(.ga-sources)")).toHaveCount(i + 1);
  }
  await demo.close();
  // A try is nobody's work: no figure of the organization's counts it.
  await page.reload();
  await expect(steps(page)).toHaveText(NOTHING_DONE);
  await expect(shown(page).locator(".stat.kpi .v").first()).toHaveText("0");
  await expect(shown(page).getByText(/domand[ae] senza risposta:/)).toHaveCount(0);
});

test("kept, the examples can be deleted from Settings, in both consoles", async ({ page, request }) => {
  await signIn(page);
  await expect(steps(page)).toHaveText(NOTHING_DONE);
  // Kept here only: the answer of the server is changed, not the server.
  await page.route(/\/v1\/admin\/examples\/keep$/, (route) => route.fulfill({ status: 204 }));
  await page.route(/\/v1\/admin\/setup$/, async (route) => {
    const json = await call(request, "GET", "/setup");
    await route.fulfill({ json: { ...json, examples: { ...json.examples, offered: false } } });
  });
  await shown(page).getByRole("button", { name: "Tienili" }).click();
  await expect(page.locator(".toast-text")).toHaveText("Gli esempi restano. Puoi eliminarli in Impostazioni.");
  await expect(shown(page).getByRole("button", { name: "Elimina gli esempi" })).toHaveCount(0);
  await openPage(page, "settings");
  const card = shown(page).locator(".set-examples");
  await expect(card).toContainText("Esempi per provare il prodotto: 1 widget, 1 assistente e 1 fonte.");
  await expect(card.getByRole("button", { name: "Tienili" })).toHaveCount(0);
  await card.getByRole("button", { name: "Elimina gli esempi" }).click();
  // Not deleted: the page is not drawn again, which would take it to its top.
  await card.evaluate((el) => el.setAttribute("data-same", ""));
  await page.locator("dialog[open]").getByRole("button", { name: "Annulla" }).click();
  await expect(card.getByRole("button", { name: "Elimina gli esempi" })).toBeFocused();
  await page.waitForTimeout(500);
  await expect(page.locator(".set-examples[data-same]")).toBeVisible();
  // On a phone the closed card says what there is.
  const { width, height } = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await card.locator(".card-head").click();
  await expect(card.locator(".card-state")).toHaveText("1 widget, 1 assistente e 1 fonte");
  await page.setViewportSize({ width, height });
  // Deleted (here only, as above), the card says so where one is looking, and has the focus.
  await page.route(/\/v1\/admin\/examples\?revision=/, (route) => route.fulfill({ json: { removed: [] } }));
  await card.getByRole("button", { name: "Elimina gli esempi" }).click();
  await page.locator("dialog[open]").getByRole("button", { name: "Elimina gli esempi" }).click();
  await expect(card.locator("p")).toHaveText("Esempi eliminati.");
  await expect(card.getByRole("button")).toHaveCount(0);
  await expect(card.getByRole("heading", { name: "Esempi" })).toBeFocused();
  await expect(card.getByRole("heading", { name: "Esempi" })).toBeInViewport();
  // Said once: no second line comes over it.
  await expect(page.locator(".toast-text", { hasText: "Esempi eliminati" })).toHaveCount(0);

  await page.goto("/console/settings");
  const field = await nextKeyField(page);
  await field.fill(seed(installed.state).adminKey);
  await field.press("Enter");
  const lasting = page.getByRole("region", { name: "Esempi" });
  await expect(lasting.getByRole("button", { name: "Tienili" })).toHaveCount(0);
  await lasting.getByRole("button", { name: "Elimina gli esempi" }).click();
  await page.getByRole("dialog", { name: "Eliminare gli esempi?" }).getByRole("button", { name: "Annulla" }).click();
  await expect(lasting.getByRole("button", { name: "Elimina gli esempi" })).toBeFocused();
});

for (const [width, height, text] of [[1526, 790, 1], [360, 640, 1.25]])
  test(`the new console says what became of the examples in their place: the page moves once, ${width} px`, async ({ page, request }) => {
    allowConsoleError(page, /status of 500 .*\/v1\/admin\/examples/);
    await page.setViewportSize({ width, height });
    if (text !== 1) await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 16 * text, fixed: Math.round(13 * text) } });
    // What is kept or deleted is so here only, and what the server says next takes its time.
    let examples;
    let refusals = 0;
    const slowly = (route, answer) => new Promise((r) => setTimeout(r, 400)).then(() => route.fulfill(answer));
    await page.route(/\/v1\/admin\/setup$/, async (route) => {
      const json = await call(request, "GET", "/setup");
      await slowly(route, { json: { ...json, examples: examples === undefined ? json.examples : examples && { ...json.examples, ...examples } } });
    });
    await page.route(/\/v1\/admin\/examples(\/keep$|\?revision=)/, async (route) => {
      if (refusals-- > 0) return slowly(route, { status: 500, json: { error: { code: "internal", message: "boom" } } });
      examples = route.request().method() === "DELETE" ? null : { offered: false };
      await slowly(route, { status: 200, json: { removed: [] } });
    });
    // Where what follows the examples stands, in every frame.
    await page.addInitScript(() => {
      window.stood = [];
      const look = () => {
        const next = document.querySelector("main .tile-grid [data-slot=card]") ?? [...document.querySelectorAll("main section")].at(-1);
        if (next) {
          const { top, bottom } = next.getBoundingClientRect();
          const y = Math.round((next.matches("section") ? bottom : top) + window.scrollY);
          if (window.stood.at(-1) !== y) window.stood.push(y);
        }
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await page.goto("/console/overview");
    const field = await nextKeyField(page);
    await field.fill(seed(installed.state).adminKey);
    await field.press("Enter");
    const main = page.getByRole("main");
    const offered = main.getByRole("button", { name: "Elimina gli esempi" });
    const sure = page.getByRole("dialog").getByRole("button", { name: "Elimina gli esempi" });
    const from = () => page.evaluate(() => (window.stood = window.stood.slice(-1)));
    const stood = () => page.evaluate(() => window.stood);

    for (const [act, said] of [
      [async () => main.getByRole("button", { name: "Tienili" }).click(), "Gli esempi restano. Puoi eliminarli in Impostazioni."],
      [async () => offered.click().then(() => sure.click()), "Esempi eliminati."],
    ]) {
      examples = undefined;
      await page.goto("/console/overview");
      await expect(offered).toBeVisible();
      await page.waitForTimeout(300);
      await from();
      await act();
      await expect(main.getByText(said)).toBeVisible();
      await page.waitForTimeout(900);
      expect(await stood(), said).toHaveLength(2);
      await expect(offered).toHaveCount(0);
    }
    // Refused twice: the page moves for the first refusal, and once more when the answer is yes.
    examples = undefined;
    refusals = 2;
    await page.goto("/console/overview");
    await expect(offered).toBeVisible();
    await page.waitForTimeout(300);
    await from();
    const keep = main.getByRole("button", { name: "Tienili" });
    for (const _ of [1, 2]) {
      await keep.click();
      await page.waitForTimeout(700);
      await expect(main.getByRole("alert")).toBeVisible();
    }
    expect(await stood()).toHaveLength(2);
    await keep.click();
    await expect(main.getByText("Gli esempi restano.")).toBeVisible();
    await page.waitForTimeout(900);
    expect(await stood()).toHaveLength(3);

    // In Settings, the section's own height.
    examples = undefined;
    await page.goto("/console/settings");
    const lasting = page.getByRole("region", { name: "Esempi" });
    await expect(lasting.getByRole("button", { name: "Elimina gli esempi" })).toBeVisible();
    await page.waitForTimeout(300);
    await from();
    await lasting.getByRole("button", { name: "Elimina gli esempi" }).click();
    await sure.click();
    await expect(lasting.getByText("Esempi eliminati.")).toBeVisible();
    await page.waitForTimeout(900);
    expect(await stood(), "Settings").toHaveLength(2);
  });

test("on a phone the list of the first steps is no longer in the new console than in the classic one", async ({ page, context }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await (await context.newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 20, fixed: 16 } });
  await signIn(page);
  await expect(steps(page)).toHaveText(NOTHING_DONE);
  const height = (list) => list.evaluate((el) => Math.round(el.getBoundingClientRect().height));
  const classic = await height(shown(page).locator(".steps"));
  await page.goto("/console/overview");
  const field = await nextKeyField(page);
  await field.fill(seed(installed.state).adminKey);
  await field.press("Enter");
  await expect(page.getByRole("heading", { name: NOTHING_DONE })).toBeVisible();
  expect(await height(page.locator("main .setup-steps"))).toBeLessThanOrEqual(classic);
});

test("once visitors write, both consoles say that nobody has an account of their own, to who may create one", async ({ page, request }) => {
  await page.route(/\/v1\/admin\/setup$/, async (route) => {
    const json = await call(request, "GET", "/setup");
    await route.fulfill({ json: { ...json, inUse: true, examples: null } });
  });
  const me = /\/v1\/admin\/me(\?|$)/;
  const mayNot = async (route) => {
    // Asked here and not through the page: only the browser knows where the installation's address is.
    const who = await call(request, "GET", "/me");
    await route.fulfill({ json: { ...who, permissions: who.permissions.filter((x) => x !== "security:manage") } });
  };
  await signIn(page);
  await expect(shown(page).getByRole("link", { name: "Crea il tuo account" })).toHaveAttribute("href", "#/team");
  await expect(steps(page)).toHaveCount(0);
  await page.route(me, mayNot);
  await page.reload();
  await expect(shown(page).getByRole("heading", { name: "Da controllare" })).toBeVisible();
  await expect(shown(page).getByText("Crea il tuo account")).toHaveCount(0);
  await page.unroute(me);

  await page.goto("/console/overview");
  const field = await nextKeyField(page);
  await field.fill(seed(installed.state).adminKey);
  await field.press("Enter");
  const main = page.getByRole("main");
  await expect(main.getByRole("link", { name: /^Crea il tuo account/ })).toBeVisible();
  // «e-mail» stays on one line there, with a sign that is not seen after its hyphen.
  await expect(main.getByText(/^Entra con la tua e-.?mail; la chiave di amministrazione resta per le emergenze\.$/u)).toBeVisible();
  await page.route(me, mayNot);
  await page.reload();
  await expect(main.locator(".tile-grid [data-slot=card]").first()).toBeVisible();
  await expect(main.getByText("Crea il tuo account")).toHaveCount(0);
});

test("the example sites added later are examples too; a list that changed under the question deletes nothing", async ({ page, request }) => {
  test.setTimeout(120_000);
  allowConsoleError(page, REFUSED);
  execFileSync(process.execPath, [join(import.meta.dirname, "..", "apps", "server", "dist", "cli", "seed.js"), "--demo-gallery"], {
    env: { ...process.env, NODE_ENV: "production", DATABASE_URL: database, PUBLIC_BASE_URL: origin, SECRET_KEY: "e2e-only-secret-key-not-for-real-use-0123456789" },
    stdio: "pipe",
  });
  await page.goto("/console/overview");
  const field = await nextKeyField(page);
  await field.fill(seed(installed.state).adminKey);
  await field.press("Enter");
  await expect(page.getByRole("heading", { name: NOTHING_DONE })).toBeVisible();
  await expect(page.getByRole("main").getByText(/widget non pront/)).toHaveCount(0);
  await expect(page.getByText("Esempi per provare il prodotto: 15 widget, 15 assistenti, 15 fonti e 14 serie di test.")).toBeVisible();

  await page.getByRole("button", { name: "Elimina gli esempi" }).click();
  const dialog = page.getByRole("dialog", { name: "Eliminare gli esempi?" });
  await expect(dialog.getByText("Da eliminare: 15 widget, 15 assistenti, 15 fonti e 14 serie di test.")).toBeVisible();
  await expect(dialog.getByText("Widget (15)")).toBeAttached();
  // Longer than the window, it opens at its beginning, and again when the list is another one.
  const title = dialog.getByRole("heading", { name: "Eliminare gli esempi?" });
  const read = () => dialog.evaluate((el) => ({ longer: el.scrollHeight > el.clientHeight, from: el.scrollTop }));
  await expect.poll(read).toEqual({ longer: true, from: 0 });
  await expect(title).toBeFocused();
  await expect(dialog.getByRole("button", { name: "Annulla" })).toBeInViewport({ ratio: 1 });
  await dialog.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  // Somebody makes one of them theirs while the question is open.
  const widgets = await call(request, "GET", "/widgets");
  await call(request, "PATCH", `/widgets/${widgets[3].id}`, { name: "Il nostro sito" });
  await dialog.getByRole("button", { name: "Elimina gli esempi" }).click();
  await expect(dialog.getByText("Nel frattempo qualcosa è cambiato, quindi non è stato eliminato nulla. Ecco l'elenco aggiornato.")).toBeVisible();
  await expect(dialog.getByText("Widget (14)")).toBeAttached();
  await expect(title).toBeFocused();
  await expect.poll(read).toEqual({ longer: true, from: 0 });
  expect(await call(request, "GET", "/widgets")).toHaveLength(15);
  await dialog.getByRole("button", { name: "Annulla" }).click();
  await expect(dialog).toBeHidden();
});

test("the classic console deletes the examples in one go, after saying what goes; what somebody made theirs stays", async ({ page, request }) => {
  allowConsoleError(page, REFUSED);
  await signIn(page);
  await expect(steps(page)).toHaveText(NOTHING_DONE);
  await shown(page).getByRole("button", { name: "Elimina gli esempi" }).click();
  const dialog = page.locator("dialog[open]");
  await expect(dialog).toContainText("Eliminare gli esempi?");
  await expect(dialog).toContainText("Widget (14)");
  await expect(dialog).toContainText("Questi restano, perché in uso:");
  // Longer than the window, it is read from its beginning, with its buttons in view.
  await expect(dialog.getByText("Ciò che hai modificato è tuo e resta.")).toBeInViewport();
  await expect(dialog.getByRole("button", { name: "Annulla" })).toBeInViewport({ ratio: 1 });
  expect(await underButtons(dialog)).toBe(0);
  // Changed meanwhile here too: it asks again, with the list as it is now.
  const widgets = await call(request, "GET", "/widgets");
  await call(request, "PATCH", `/widgets/${widgets[4].id}`, { name: "Il nostro negozio" });
  await dialog.getByRole("button", { name: "Elimina gli esempi" }).click();
  await expect(dialog.getByText("Nel frattempo qualcosa è cambiato")).toBeInViewport();
  await expect(dialog).toContainText("Widget (13)");
  expect(await call(request, "GET", "/widgets")).toHaveLength(15);
  await dialog.getByRole("button", { name: "Elimina gli esempi" }).click();
  // The page is read again once they are gone.
  await expect(shown(page).getByRole("button", { name: "Elimina gli esempi" })).toHaveCount(0);
  await expect(page.locator(".toast-text")).toHaveText("Esempi eliminati.");
  expect((await call(request, "GET", "/widgets")).map((w) => w.name).sort()).toEqual(["Il nostro negozio", "Il nostro sito"]);
  await expect(steps(page)).toHaveText(NOTHING_DONE);
});

test("Quick setup ends with one state, the check's, and the first page says the same of the site", async ({ page }) => {
  await signIn(page);
  await shown(page).getByRole("button", { name: "Configurazione rapida" }).click();
  const dialog = page.getByRole("dialog", { name: "Configurazione rapida" });
  await dialog.getByRole("radio").last().check();
  await dialog.getByLabel(/^Indirizzo del tuo sito/).fill("https://www.comune.example");
  await dialog.getByRole("button", { name: "Crea", exact: true }).click();
  // Every row of the list, whatever it is: the number is theirs.
  const todo = dialog.locator(".rd-item");
  await expect(todo.first()).toBeVisible();
  const left = `Prima di pubblicare restano ${await todo.count()} punti.`;
  await expect(dialog.locator(".qs-done > .notice")).toHaveText(`L'assistente è creato. ${left}`);
  await expect(dialog).not.toContainText(/pronto/i);
  await expect(dialog).toContainText("Finché non termina, l'assistente risponde solo con le pagine già lette");
  await dialog.getByRole("button", { name: "Chiudi" }).click();
  await expect(dialog).toHaveCount(0);

  const site = shown(page).locator('[data-step="website"]');
  await expect(site).toContainText(`Indirizzo autorizzato. ${left}`);
  await site.getByRole("link").click();
  await expect(page.getByRole("dialog", { name: /^Verifica prima della pubblicazione/ }).locator(".rd-summary")).toContainText(left);
});
