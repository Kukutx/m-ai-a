// Pictures of the first day, not committed to the branch: SHOTS_DIR, SHOTS_TAG (prima | dopo).
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { adminKeyForm, clearSignInLimits, expect, nextKeyField, seed, test, withTestDatabase } from "./helpers.js";
import { httpsDoor } from "./https-door.js";
import { installed } from "./preview.js";

const { origin, port, doorPort, database } = installed;
const { hostname } = new URL(origin);
const server = `http://localhost:${port}`;
const dir = process.env.SHOTS_DIR ?? "shots";
const tag = process.env.SHOTS_TAG ?? "dopo";
mkdirSync(dir, { recursive: true });
test.use({ launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined, args: [`--host-resolver-rules=MAP ${hostname} 127.0.0.1:${doorPort}`] } });

let child;
let closeDoor = async () => {};
test.beforeAll(async ({ playwright }) => {
  test.setTimeout(180_000);
  child = spawn(process.execPath, [join(import.meta.dirname, "start-server.mjs")], {
    env: { ...process.env, E2E_PORT: String(port), E2E_DATABASE_URL: database, E2E_STATE: installed.state, E2E_AS_INSTALLED: origin, CONSOLE_PREVIEW: "true", E2E_PREVIEW_MAIL_PORT: process.env.E2E_FIRST_DAY_MAIL_PORT ?? "0" },
    stdio: ["ignore", "ignore", "inherit"],
  });
  const api = await playwright.request.newContext();
  await expect.poll(() => api.get(`${server}/healthz`).then((r) => r.ok(), () => false), { timeout: 150_000 }).toBe(true);
  await api.dispose();
  closeDoor = await httpsDoor(hostname, doorPort, port);
});
test.afterAll(async () => {
  await closeDoor();
  const gone = new Promise((r) => child.once("exit", r));
  child.kill("SIGTERM");
  await gone;
});

const VIEWS = [
  { name: "1526", context: { viewport: { width: 1526, height: 790 } } },
  { name: "1366", context: { viewport: { width: 1366, height: 768 } } },
  { name: "390-125", context: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, text: 1.25 },
  { name: "360-125", context: { viewport: { width: 360, height: 640 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, text: 1.25 },
];
const call = async (request, method, path, data) => {
  const res = await request.fetch(`${server}/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed(installed.state).adminKey}` }, data });
  return res.status() === 204 ? null : res.json();
};

test("pictures", async ({ browser, request }) => {
  test.setTimeout(900_000);
  const problems = [];
  const open = async (v) => {
    await clearSignInLimits(database);
    const context = await browser.newContext({ ...v.context, baseURL: origin, locale: "it-IT", colorScheme: "light", ignoreHTTPSErrors: true });
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    if (v.text) await (await context.newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 16 * v.text, fixed: Math.round(13 * v.text) } });
    const shot = async (name, el) => {
      await page.waitForTimeout(500);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (wide > 0) problems.push(`${v.name} ${name}: the page scrolls sideways by ${wide} px`);
      await (el ?? page).screenshot({ path: join(dir, `${tag}-${v.name}-${name}.png`) }).catch((e) => problems.push(`${v.name} ${name}: ${e.message.split("\n")[0]}`));
    };
    return { context, page, shot };
  };
  // The classic console opens signed in after the new one; the new one asks again after the classic.
  const signedIn = { classic: new WeakSet(), next: new WeakSet() };
  const classic = async (page) => {
    await page.goto("/admin/");
    if (!signedIn.classic.has(page) && !signedIn.next.has(page)) {
      const form = await adminKeyForm(page);
      await form.locator("input").fill(seed(installed.state).adminKey);
      await form.locator('button[type="submit"]').click();
      signedIn.classic.add(page);
    }
    await expect(page.locator("section.page:not(.pending) #page-title")).toBeVisible();
    await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
  };
  const go = async (page, view) => {
    await page.goto(`/admin/#/${view}`);
    await expect(page.locator("section.page:not(.pending)")).toHaveAttribute("data-route", new RegExp(`^#/${view}`));
    await expect(page.locator("section.page:not(.pending) .loading")).toHaveCount(0);
  };
  const next = async (page, path) => {
    await page.goto(path);
    if (!signedIn.next.has(page)) {
      const field = await nextKeyField(page);
      await field.fill(seed(installed.state).adminKey);
      await field.press("Enter");
      await expect(field).toHaveCount(0);
      signedIn.next.add(page);
    }
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator('[data-slot="skeleton"]')).toHaveCount(0);
  };

  const step = async (name, fn, page) => fn().catch(async (e) => { problems.push(`${name}: ${e.message.split("\n").slice(0, 8).join(" / ")}`); await page?.screenshot({ path: join(dir, `ROTTO-${name.replace(/[^\w]+/g, "-")}.png`) }).catch(() => {}); });
  // The very first page, before the installation has its language and name.
  for (const v of [VIEWS[1], VIEWS[3]]) {
    const { context, page, shot } = await open(v);
    await classic(page);
    await shot("01-primo-accesso");
    await page.goto("/console/overview").catch(() => {});
    await step(`${v.name} first, new`, async () => {
      const field = page.locator("#signin-key");
      await field.fill(seed(installed.state).adminKey);
      await field.press("Enter");
      await page.waitForTimeout(3000);
      await shot("11-nuova-primo-accesso");
    });
    await context.close();
  }
  await call(request, "PUT", "/settings/installation", { language: "it", organization: "Ente di esempio" });
  const only = process.env.SHOTS_ONLY;
  for (const v of only ? [] : VIEWS) {
    const { context, page, shot } = await open(v);
    const main = page.locator("section.page:not(.pending)");
    await step(`${v.name} classic`, async () => {
      await classic(page);
      await shot("02-panoramica");
      const card = main.locator(".card").filter({ has: page.getByRole("heading", { name: /^Primi passi/ }) });
      if (await card.count()) { await shot("03-primi-passi", card.first()); console.log(`HEIGHT ${v.name} classic ${Math.round((await card.first().boundingBox()).height)}`); }
      const remove = main.getByRole("button", { name: "Elimina gli esempi" });
      if (await remove.count()) {
        await remove.click();
        await shot("04-elimina");
        await page.keyboard.press("Escape");
        await expect(page.locator("dialog[open]")).toHaveCount(0);
      }
      for (const view of ["widgets", "assistants", "knowledge"]) {
        await go(page, view);
        await shot(`05-${view}`);
      }
    });
    await step(`${v.name} new`, async () => {
      await next(page, "/console/overview");
      await shot("12-nuova-panoramica");
      const card = page.locator("main [data-slot=card]").filter({ has: page.getByRole("heading", { name: /^Primi passi/ }) });
      if (await card.count()) { await shot("13-nuova-primi-passi", card.first()); console.log(`HEIGHT ${v.name} new ${Math.round((await card.first().boundingBox()).height)}`); }
      const remove = page.getByRole("button", { name: "Elimina gli esempi" });
      if (await remove.count()) {
        await remove.click();
        await shot("14-nuova-elimina");
        await page.keyboard.press("Escape");
      }
      for (const view of ["widgets", "knowledge"]) {
        await next(page, `/console/${view}`);
        await shot(`15-nuova-${view}`);
      }
    });
    await context.close();
  }
  // Kept: the line after the press, then their lasting place in Settings.
  const offeredAgain = () => withTestDatabase((sql) => sql`UPDATE instance_settings SET value = value - 'keep' WHERE key = 'examples'`, database);
  for (const v of tag === "dopo" ? [VIEWS[1], VIEWS[3]] : []) {
    const { context, page, shot } = await open(v);
    const main = page.locator("section.page:not(.pending)");
    await step(`${v.name} kept, classic`, async () => {
      await classic(page);
      await main.getByRole("button", { name: "Tienili" }).click();
      await expect(page.locator(".toast-text")).toBeVisible();
      await shot("51-tienili");
      await go(page, "settings");
      await main.locator(".set-examples").scrollIntoViewIfNeeded();
      await shot("52-impostazioni-esempi");
      await offeredAgain();
    });
    await step(`${v.name} kept, new`, async () => {
      await next(page, "/console/overview");
      await page.getByRole("button", { name: "Tienili" }).click();
      await expect(page.getByText(/^Gli esempi restano/)).toBeVisible();
      await shot("53-nuova-tienili");
      await next(page, "/console/settings");
      await page.getByRole("region", { name: "Esempi" }).scrollIntoViewIfNeeded();
      await shot("54-nuova-impostazioni-esempi");
      await offeredAgain();
    });
    await context.close();
  }
  // Films: what became of the examples, each drawing of the page; kept or deleted here only, the server slow.
  for (const v of tag === "dopo" ? [VIEWS[0], VIEWS[3]] : []) {
    const { context, page, shot } = await open(v);
    const main = page.locator("section.page:not(.pending)");
    let examples;
    const slowly = (route, answer) => new Promise((r) => setTimeout(r, 400)).then(() => route.fulfill(answer));
    await page.route(/\/v1\/admin\/setup$/, async (route) => {
      const json = await call(request, "GET", "/setup");
      await slowly(route, { json: { ...json, examples: examples === undefined ? json.examples : examples && { ...json.examples, ...examples } } });
    });
    await page.route(/\/v1\/admin\/examples(\/keep$|\?revision=)/, async (route) => {
      examples = route.request().method() === "DELETE" ? null : { offered: false };
      await slowly(route, { status: 200, json: { removed: [] } });
    });
    const cdp = await context.newCDPSession(page);
    let frames = [];
    cdp.on("Page.screencastFrame", (f) => {
      if (frames.at(-1)?.data !== f.data) frames.push(f);
      cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
    });
    const film = async (name, act) => {
      await page.waitForTimeout(700);
      frames = [];
      await cdp.send("Page.startScreencast", { format: "jpeg", quality: 60, everyNthFrame: 1 });
      await page.waitForTimeout(300);
      const pressed = Date.now() / 1000;
      await act();
      await page.waitForTimeout(1800);
      await cdp.send("Page.stopScreencast");
      frames.forEach((f, i) => writeFileSync(join(dir, `film-${v.name}-${name}-${String(i).padStart(2, "0")}-${Math.round((f.metadata.timestamp - pressed) * 1000)}ms.jpg`), Buffer.from(f.data, "base64")));
      console.log(`FILM ${v.name} ${name}: ${frames.length} drawings`);
    };
    const offered = () => page.getByRole("button", { name: "Elimina gli esempi" }).first();
    await step(`${v.name} films, new`, async () => {
      for (const [path, name, act] of [
        ["/console/overview", "nuova-tienili", async () => page.getByRole("button", { name: "Tienili" }).click()],
        ["/console/overview", "nuova-elimina", null],
        ["/console/settings", "nuova-impostazioni-elimina", null],
      ]) {
        examples = undefined;
        await next(page, path);
        await offered().scrollIntoViewIfNeeded();
        if (act) { await film(name, act); continue; }
        await offered().click();
        const sure = page.getByRole("dialog").getByRole("button", { name: "Elimina gli esempi" });
        await sure.waitFor();
        await film(name, () => sure.click());
      }
      await shot("57-nuova-impostazioni-eliminati");
    }, page);
    await step(`${v.name} films, classic`, async () => {
      for (const [view, name, act] of [
        ["overview", "classica-tienili", async () => main.getByRole("button", { name: "Tienili" }).click()],
        ["overview", "classica-elimina", null],
        ["settings", "classica-impostazioni-elimina", null],
      ]) {
        examples = undefined;
        if (name === "classica-tienili") await classic(page);
        await page.goto("/admin/#/widgets");
        await go(page, view);
        if (view === "settings") {
          await main.locator(".set-examples").scrollIntoViewIfNeeded();
          await shot("63-impostazioni-chiusa", main.locator(".set-examples"));
          const fold = main.locator(".set-examples h2 button");
          if ((await fold.count()) && (await fold.getAttribute("aria-expanded")) === "false") await fold.click();
        }
        await expect(() => main.getByRole("button", { name: "Elimina gli esempi" }).scrollIntoViewIfNeeded({ timeout: 2000 })).toPass({ timeout: 15000 });
        if (act) { await film(name, act); continue; }
        await main.getByRole("button", { name: "Elimina gli esempi" }).click();
        const sure = page.locator("dialog[open]").getByRole("button", { name: "Elimina gli esempi" });
        await sure.waitFor();
        await film(name, () => sure.click());
      }
      await shot("64-impostazioni-eliminati");
    }, page);
    await context.close();
  }
  // In use, with the key alone: said among what to check. And the trial page, its three questions asked in order.
  for (const v of tag === "dopo" ? [VIEWS[1], VIEWS[3]] : []) {
    const { context, page, shot } = await open(v);
    const main = page.locator("section.page:not(.pending)");
    await step(`${v.name} trial page`, async () => {
      const [w] = await call(request, "GET", "/widgets");
      await page.goto(`/demo?widget=${w.id}`);
      await shot("67-pagina-di-prova");
      const asks = page.locator("#ask button");
      await expect(asks).toHaveCount(3);
      // On a phone the open chat is the whole page.
      for (const i of v.text ? [0] : [0, 1, 2]) {
        await asks.nth(i).click();
        await expect(page.locator(".ga-msg-user")).toHaveCount(i + 1);
        await page.waitForTimeout(2500);
        console.log(`TRIAL ${v.name} ${i + 1}: ${(await page.locator(".ga-msg-assistant").last().innerText()).replace(/\s+/g, " ").slice(0, 160)}`);
      }
      await shot("68-pagina-di-prova-tre-domande");
    });
    await page.route(/\/v1\/admin\/setup$/, async (route) => route.fulfill({ json: { ...(await call(request, "GET", "/setup")), inUse: true, examples: null } }));
    await step(`${v.name} in use`, async () => {
      await classic(page);
      await main.getByText("Crea il tuo account").scrollIntoViewIfNeeded();
      await shot("65-in-uso");
      await next(page, "/console/overview");
      await page.getByRole("main").getByText("Crea il tuo account").scrollIntoViewIfNeeded();
      await shot("66-nuova-in-uso");
    }, page);
    await context.close();
  }
  if (tag === "dopo" && !only) {
    // With the example sites, one in use and one changed under the question.
    execFileSync(process.execPath, [join(import.meta.dirname, "..", "apps", "server", "dist", "cli", "seed.js"), "--demo-gallery"], {
      env: { ...process.env, NODE_ENV: "production", DATABASE_URL: database, PUBLIC_BASE_URL: origin, SECRET_KEY: "e2e-only-secret-key-not-for-real-use-0123456789" },
      stdio: "pipe",
    });
    const widgets = await call(request, "GET", "/widgets");
    await call(request, "PATCH", `/widgets/${widgets[2].id}`, { name: "Il nostro sito", allowedOrigins: ["https://www.example.org"] });
    let i = 3;
    for (const v of [VIEWS[1], VIEWS[3]]) {
      const { context, page, shot } = await open(v);
      const main = page.locator("section.page:not(.pending)");
      await step(`${v.name} sites, classic`, async () => {
        await classic(page);
        await shot("21-siti-primi-passi", main.locator(".card").filter({ has: page.getByRole("heading", { name: /^Primi passi/ }) }).first());
        await main.getByRole("button", { name: "Elimina gli esempi" }).click();
        await shot("22-siti-elimina");
        await call(request, "PATCH", `/widgets/${widgets[i++].id}`, { name: `Il nostro sito ${i}` });
        await page.locator("dialog[open]").getByRole("button", { name: "Elimina gli esempi" }).click();
        await expect(page.locator("dialog[open]")).toContainText("Nel frattempo");
        await shot("23-siti-cambiato");
        await page.keyboard.press("Escape");
      });
      await step(`${v.name} sites, new`, async () => {
        await next(page, "/console/overview");
        await shot("31-nuova-siti-panoramica");
        await page.getByRole("button", { name: "Elimina gli esempi" }).click();
        await shot("32-nuova-siti-elimina");
        await call(request, "PATCH", `/widgets/${widgets[i++].id}`, { name: `Il nostro sito ${i}` });
        await page.getByRole("dialog").getByRole("button", { name: "Elimina gli esempi" }).click();
        await expect(page.getByRole("dialog")).toContainText("Nel frattempo");
        await shot("33-nuova-siti-cambiato");
      });
      await context.close();
    }
  }
  // The end of Quick setup, then the first page and the check it leads to.
  for (const v of [VIEWS[1], VIEWS[2]]) {
    const { context, page, shot } = await open(v);
    const main = page.locator("section.page:not(.pending)");
    await step(`${v.name} quick setup`, async () => {
      await classic(page);
      await go(page, "assistants");
      await main.getByRole("button", { name: "Configurazione rapida" }).click();
      const dialog = page.getByRole("dialog", { name: "Configurazione rapida" });
      await dialog.getByRole("radio").first().check();
      await dialog.getByLabel(/^Indirizzo del tuo sito/).fill("https://www.comune.example");
      await dialog.getByRole("button", { name: "Crea", exact: true }).click();
      await expect(dialog.locator(".rd-item").first()).toBeVisible();
      await shot("41-configurazione-rapida");
      await dialog.locator(".rd-item").first().scrollIntoViewIfNeeded();
      await dialog.locator(".rd-item").nth(3).scrollIntoViewIfNeeded();
      await shot("42-configurazione-rapida-punti");
      await page.keyboard.press("Escape");
      await go(page, "overview");
      await shot("43-primi-passi", main.locator(".card").filter({ has: page.getByRole("heading", { name: /^Primi passi/ }) }).first());
      const link = main.locator(".steps > li").filter({ hasText: "Autorizza il tuo sito" }).getByRole("link");
      if (tag === "dopo") {
        await link.click();
        await expect(page.locator("dialog[open] .rd-item").first()).toBeVisible();
        await shot("44-verifica");
        await page.keyboard.press("Escape");
      }
      await next(page, "/console/overview");
      await shot("45-nuova-primi-passi", page.locator("main [data-slot=card]").filter({ has: page.getByRole("heading", { name: /^Primi passi/ }) }).first());
    });
    await context.close();
  }
  if (tag === "dopo") {
    const { context, page, shot } = await open(VIEWS[3]);
    await step("deleted from Settings, new", async () => {
      await next(page, "/console/settings");
      const region = page.getByRole("region", { name: "Esempi" });
      await region.getByRole("button", { name: "Elimina gli esempi" }).click();
      await shot("55-nuova-impostazioni-elimina");
      await page.getByRole("dialog").getByRole("button", { name: "Elimina gli esempi" }).click();
      await expect(page.getByText(/^Esempi eliminati/)).toBeVisible();
      await region.scrollIntoViewIfNeeded();
      await shot("56-nuova-esempi-eliminati");
    });
    await context.close();
  }
  console.log(problems.length ? `PROBLEMS\n${problems.join("\n")}` : "NO PROBLEMS");
});
