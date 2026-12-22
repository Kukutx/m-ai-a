// The classic console as the built server gives it (consoleBundle.ts): a first visit asks for few files, a second for
// none of them, and a server too busy to take a request (HTTP 508 from a shared host, 503 from a proxy) is asked again
// instead of leaving the page blank or without its look; when it stays busy the page says so, with a button. So is a file
// that came cut in the middle, or not at all. Every other spec runs on the bundle too, but for the tests that call
// fromSources.
import { existsSync } from "node:fs";
import { createServer, request as ask } from "node:http";
import { chromium, firefox } from "@playwright/test";
import { allowConsoleError, expect, fromSources, seed, signIn, test, title } from "./helpers.js";

const busy = { status: 508, contentType: "text/html", body: "<h1>508 Resource Limit Is Reached</h1>" };
/** What the page needs, by the names it has or could have (theme.js is written in the page now). */
const FILES = {
  theme: /\/admin\/theme\.[\w.]*js(\?|$)/,
  script: /\/admin\/console\.[0-9a-f]+\.js(\?|$)/,
  stylesheet: /\/admin\/console\.[0-9a-f]+\.css(\?|$)/,
  translation: /\/admin\/it\.[0-9a-f]+\.json(\?|$)/,
};
const COMBINATIONS = [["script"], ["stylesheet"], ["theme", "script"], ["theme", "stylesheet"], ["script", "stylesheet"], ["theme", "script", "stylesheet"]];

const italian = (page) => page.addInitScript(() => localStorage.getItem("m-ai-a-admin-lang") || localStorage.setItem("m-ai-a-admin-lang", "it"));
/** Refuses these files `times` times each (until `up()`); `asked` counts what came. */
async function refuse(page, files, times) {
  allowConsoleError(page, /508|MIME type/);
  const asked = {};
  let left = times;
  for (const file of files) {
    asked[file] = 0;
    await page.route(FILES[file], (route) => (++asked[file] <= left ? route.fulfill(busy) : route.continue()));
  }
  return { asked, up: () => (left = 0) };
}
const said = (page) => page.getByRole("alert").filter({ hasText: "Il server è molto occupato e la pagina non si è caricata del tutto." });
const retry = (page) => page.getByRole("button", { name: "Riprova" });
/** The console is there in the reader's language, with its look and the focus in its first field, and nothing over it. */
async function opened(page) {
  await expect(page.locator(".login")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".login h1")).toHaveText("Accedi");
  await expect(page.locator(".login input:focus")).toHaveCount(1);
  await expect(said(page)).toHaveCount(0);
  expect(await page.evaluate(() => [...document.styleSheets].some((s) => /console\./.test(s.href ?? "") && s.cssRules.length > 100))).toBe(true);
}
/** Lets the page's own waits pass, without waiting for them, until the console's files were asked for `times` times. */
async function until(page, asked, times) {
  await expect(async () => {
    await page.clock.runFor(1000);
    for (const [file, n] of Object.entries(asked)) if (file !== "theme") expect(n, file).toBe(times);
  }).toPass({ timeout: 25_000, intervals: [50] });
}

test("a first visit asks for few files, compressed and kept for good, the translation too; the next one takes them from the browser", async ({ page }) => {
  const asked = [];
  page.on("response", (r) => /^\/admin\/.*\.(js|css|json)$/.test(new URL(r.url()).pathname) && asked.push(r));
  await signIn(page, { lang: "it" });
  expect(asked.map((r) => new URL(r.url()).pathname.replace(/[0-9a-f]{10}/, "HASH")).sort()).toEqual(["/admin/console.HASH.css", "/admin/console.HASH.js", "/admin/it.HASH.json"]);
  for (const r of asked) {
    expect(r.headers()["cache-control"], r.url()).toContain("immutable");
    expect(r.headers()["content-encoding"], r.url()).toMatch(/^(br|gzip)$/);
  }
  await page.goto("/demo");
  await page.goto("/admin/");
  await expect(title(page)).toBeVisible();
  const kept = await page.evaluate(() => performance.getEntriesByType("resource").filter((e) => /\/admin\/(console|it)\./.test(e.name)).map((e) => e.transferSize));
  expect(kept).toEqual([0, 0, 0]);
});

test("theme refused every time: the console opens all the same, as theme.js is written in the page", async ({ page }) => {
  await italian(page);
  const { asked } = await refuse(page, ["theme"], Infinity);
  await page.goto("/admin/", { waitUntil: "commit" });
  await opened(page);
  expect(asked.theme).toBe(0);
});

for (const files of COMBINATIONS) {
  const names = files.join(" and ");
  test(`${names} refused once: the console opens by itself, with its look`, async ({ page }) => {
    await italian(page);
    const { asked } = await refuse(page, files, 1);
    await page.goto("/admin/", { waitUntil: "commit" });
    await opened(page);
    for (const file of files) expect(asked[file], file).toBe(file === "theme" ? 0 : 2);
  });

  test(`${names} refused every time: the page says so in the reader's language, and its button opens the console later`, async ({ page }) => {
    await italian(page);
    const { asked, up } = await refuse(page, files, Infinity);
    // The page itself, once asked for again.
    let pages = 0;
    let pageBusy = true;
    const scripts = [];
    page.on("request", (r) => FILES.script.test(r.url()) && scripts.push(r.url()));
    await page.route((url) => url.pathname === "/admin/", (route) => (pages++ && pageBusy ? route.fulfill(busy) : route.continue()));
    await page.clock.install();
    await page.goto("/admin/", { waitUntil: "commit" });
    // The first time and three more, then it stops asking.
    await until(page, asked, 4);
    await page.clock.runFor(30_000);
    await until(page, asked, 4);
    // Each try of a module at an address of its own: browsers from before mid-2026 keep one that failed as failed.
    expect(new Set(scripts).size).toBe(scripts.length);
    await expect(said(page)).toBeVisible();
    await expect(page.locator(".login")).toBeHidden();
    // Still busy: the message stays, and not the host's error page.
    const again = retry(page);
    await again.click();
    await expect.poll(() => pages).toBe(2);
    await expect(again).toBeEnabled();
    await expect(said(page)).toBeVisible();
    pageBusy = false;
    up();
    await again.click();
    await opened(page);
  });
}

test("script and stylesheet refused three times: the page says so meanwhile, and the console opens by itself", async ({ page }) => {
  await italian(page);
  const { asked } = await refuse(page, ["script", "stylesheet"], 3);
  await page.clock.install();
  await page.goto("/admin/", { waitUntil: "commit" });
  await expect(async () => {
    await page.clock.runFor(500);
    await expect(said(page)).toBeVisible({ timeout: 200 });
  }).toPass({ timeout: 25_000, intervals: [50] });
  await until(page, asked, 4);
  await opened(page);
});

test("from the source files too, a stylesheet refused every time never leaves the console without its look and without a word", async ({ page }) => {
  await fromSources(page);
  await italian(page);
  FILES.look = /\/admin\/look\.css(\?|$)/;
  const { asked } = await refuse(page, ["look"], Infinity);
  await page.clock.install();
  await page.goto("/admin/", { waitUntil: "commit" });
  await until(page, asked, 4);
  await expect(said(page)).toBeVisible();
  await expect(retry(page)).toBeVisible();
  await expect(page.locator(".login")).toBeHidden();
});

test("the script there and the stylesheet still missing: nothing half drawn shows meanwhile", async ({ page }) => {
  await italian(page);
  const { asked, up } = await refuse(page, ["stylesheet"], Infinity);
  await refuse(page, ["script"], 1);
  await page.goto("/admin/", { waitUntil: "commit" });
  // Drawn by the script that came at its second try, and hidden while the stylesheet is asked for again.
  await page.locator(".login").waitFor({ state: "attached", timeout: 15_000 });
  await expect.poll(() => asked.stylesheet, { timeout: 15_000 }).toBeGreaterThan(1);
  await expect(page.locator(".login")).toBeHidden();
  await expect(said(page)).toBeVisible();
  up();
  await opened(page);
});

test("from the keyboard: Try again keeps the focus while it asks and when it fails, and a try that fails is said again", async ({ page }) => {
  await italian(page);
  const { asked, up } = await refuse(page, ["script"], Infinity);
  // The page itself comes the first time; asked for again it is refused, when `answer` says so.
  let pages = 0;
  let pageBusy = true;
  let answer = null;
  await page.route((url) => url.pathname === "/admin/", async (route) => {
    if (!pages++ || !pageBusy) return route.continue();
    await new Promise((done) => (answer = done));
    return route.fulfill(busy);
  });
  await page.clock.install();
  await page.goto("/admin/", { waitUntil: "commit" });
  await until(page, asked, 4);
  await page.keyboard.press("Tab");
  await expect(retry(page)).toBeFocused();
  for (const time of [2, 3]) {
    await said(page).evaluate((alert) => (alert.dataset.read = "true"));
    await page.keyboard.press("Enter");
    await expect.poll(() => pages).toBe(time);
    // Asks once, also when it is pressed again meanwhile.
    await expect(retry(page)).toBeDisabled();
    await expect(retry(page)).toBeFocused();
    await page.keyboard.press("Enter");
    answer();
    await expect(retry(page)).toBeEnabled();
    await expect(retry(page)).toBeFocused();
    expect(pages).toBe(time);
    // Another alert than the one read out already.
    await expect(said(page)).toHaveCount(1);
    await expect(said(page)).not.toHaveAttribute("data-read");
  }
  pageBusy = false;
  up();
  await page.keyboard.press("Enter");
  await opened(page);
});

for (const [how, lose] of [
  ["refused", (route) => route.fulfill(busy)],
  ["lost with its connection", (route) => route.abort("connectionreset")],
]) {
  test(`the translation ${how} once: the console opens in the reader's language`, async ({ page }) => {
    allowConsoleError(page, /508|ERR_CONNECTION_RESET|integrity/);
    await italian(page);
    let asked = 0;
    await page.route(FILES.translation, (route) => (asked++ ? route.continue() : lose(route)));
    await page.goto("/admin/", { waitUntil: "commit" });
    await opened(page);
    expect(asked).toBe(2);
  });

  test(`the installation's name and language ${how} once: a first visit has both`, async ({ browser }) => {
    // A browser in a language the console does not have: the page's language is the installation's.
    const context = await browser.newContext({ locale: "de-DE" });
    const page = await context.newPage();
    const own = await (await context.request.get("/auth/brand")).json();
    let asked = 0;
    await page.route("**/auth/brand", (route) => (asked++ ? route.fulfill({ json: { ...own, name: "Marchio E2E", language: "it" } }) : lose(route)));
    await page.goto("/admin/", { waitUntil: "commit" });
    await opened(page);
    await expect(page).toHaveTitle("Accedi · Marchio E2E");
    expect(asked).toBe(2);
    await context.close();
  });
}

// Each file cut in the middle on its way, twice: with the connection closed, in the form the browser takes, or as a whole
// answer nothing tells is short. Chromium takes the first for a file that did not come, Firefox over HTTP/1.1 for a whole
// one (tried where it is installed; CI has Chromium alone). The browser keeps what comes, as with a real server.
for (const engine of [chromium, firefox])
  for (const how of ["the connection closed", "nothing telling"])
    test(`${engine.name()}: each file cut in the middle twice, ${how}: the console opens by itself, whole`, async ({ baseURL, launchOptions }) => {
      test.skip(engine !== chromium && !existsSync(engine.executablePath()), "not installed");
      const asked = {};
      const { hostname, port } = new URL(baseURL);
      const host = createServer((req, res) => {
        const file = Object.keys(FILES).find((name) => FILES[name].test(req.url));
        const cut = file && (asked[file] = (asked[file] ?? 0) + 1) <= 2;
        const headers = { ...req.headers, ...(how === "nothing telling" ? { "accept-encoding": "identity" } : {}) };
        const up = ask({ hostname, port, path: req.url, method: req.method, headers }, async (from) => {
          const chunks = [];
          for await (const chunk of from) chunks.push(chunk);
          const body = Buffer.concat(chunks);
          const half = body.subarray(0, body.length >> 1);
          const sent = cut && how === "nothing telling" ? half : body;
          const { "transfer-encoding": _, ...given } = from.headers;
          res.writeHead(from.statusCode, { ...given, "content-length": sent.length });
          if (cut && sent === body) res.write(half, () => setTimeout(() => res.destroy(), 100));
          else res.end(sent);
        });
        up.on("error", () => res.destroy());
        req.pipe(up);
      });
      await new Promise((done) => host.listen(0, "127.0.0.1", done));
      const browser = await engine.launch(engine === chromium ? launchOptions : {});
      try {
        const page = await browser.newPage({ locale: "it-IT" });
        await page.goto(`http://127.0.0.1:${host.address().port}/admin/`, { waitUntil: "commit" });
        await opened(page);
        expect(asked).toEqual({ script: 3, stylesheet: 3, translation: 3 });
      } finally {
        await browser.close();
        host.closeAllConnections();
        host.close();
      }
    });

const assistants = /\/v1\/admin\/assistants(\?|$)/;

test("a page's data refused once: asked again, with no error on the page", async ({ page }) => {
  allowConsoleError(page, /508/);
  await signIn(page);
  let refused = 0;
  await page.route(assistants, (route) => (refused < 1 && route.request().method() === "GET" ? (refused++, route.fulfill(busy)) : route.continue()));
  await page.goto("/admin/#/assistants");
  await expect(page.locator("section.page:not(.pending) table, section.page:not(.pending) .card").first()).toBeVisible();
  expect(refused).toBe(1);
  await expect(page.locator(".toast.error, .notice.error")).toHaveCount(0);
});

test("a page's data refused every time: the page says the server is busy, and Try again opens it", async ({ page }) => {
  allowConsoleError(page, /508/);
  await signIn(page);
  let up = false;
  await page.route(assistants, (route) => (up ? route.continue() : route.fulfill(busy)));
  await page.goto("/admin/#/assistants");
  const shown = page.locator("section.page:not(.pending)");
  await expect(shown.getByRole("alert")).toHaveText("The server is busy. Try again in a moment.", { timeout: 15_000 });
  // Still busy: said again, once.
  await shown.getByRole("button", { name: "Try again" }).click();
  await expect(shown.locator(".loading")).toBeVisible();
  await expect(shown.getByRole("alert")).toHaveText("The server is busy. Try again in a moment.", { timeout: 15_000 });
  up = true;
  await shown.getByRole("button", { name: "Try again" }).click();
  await expect(shown.locator("table, .card").first()).toBeVisible();
  await expect(shown.getByRole("alert")).toHaveCount(0);
});

test("a save refused by a busy server is sent once: the dialog says so and keeps what was typed", async ({ page, request }) => {
  allowConsoleError(page, /508/);
  await signIn(page);
  await page.goto("/admin/#/assistants");
  let sent = 0;
  await page.route(assistants, (route) => (route.request().method() === "POST" ? (sent++, route.fulfill(busy)) : route.continue()));
  await page.getByRole("button", { name: "New assistant" }).click();
  const dialog = page.getByRole("dialog");
  const name = `Busy ${Date.now()}`;
  await dialog.locator('[name="name"]').fill(name);
  await dialog.locator('button[type="submit"]').click();
  await expect(dialog.getByText("The server is busy. Try again in a moment.")).toBeVisible();
  // Longer than the waits of a read asked again.
  await page.waitForTimeout(6000);
  expect(sent).toBe(1);
  await expect(dialog.locator('[name="name"]')).toHaveValue(name);
  const all = await (await request.get("/v1/admin/assistants", { headers: { authorization: `Bearer ${seed().adminKey}` } })).json();
  expect(JSON.stringify(all)).not.toContain(name);
});
