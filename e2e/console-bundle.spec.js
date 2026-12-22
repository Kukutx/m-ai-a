// The classic console as the built server gives it (consoleBundle.ts): a first visit asks for few files, a second for
// none of them, and a server too busy to take a request (HTTP 508 from a shared host, 503 from a proxy) is asked again
// instead of leaving the page blank or without its look; when it stays busy the page says so, with a button. Every other
// spec runs on the bundle too, but for the tests that call fromSources.
import { allowConsoleError, expect, fromSources, seed, signIn, test, title } from "./helpers.js";

const busy = { status: 508, contentType: "text/html", body: "<h1>508 Resource Limit Is Reached</h1>" };
/** What the page needs, by the names it has or could have (theme.js is written in the page now). */
const FILES = {
  theme: /\/admin\/theme\.[\w.]*js(\?|$)/,
  script: /\/admin\/console\.[0-9a-f]+\.js(\?|$)/,
  stylesheet: /\/admin\/console\.[0-9a-f]+\.css(\?|$)/,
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
/** The console is there with its look, and nothing over it. */
async function opened(page) {
  await expect(page.locator(".login")).toBeVisible({ timeout: 15_000 });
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
    const again = said(page).getByRole("button", { name: "Riprova" });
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
  await expect(said(page).getByRole("button", { name: "Riprova" })).toBeVisible();
  await expect(page.locator(".login")).toBeHidden();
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
