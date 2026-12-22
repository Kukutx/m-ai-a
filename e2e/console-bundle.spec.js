// The classic console as the built server gives it (consoleBundle.ts): a first visit asks for few files, a second for
// none of them, and a server too busy to take a request (HTTP 508 from a shared host, 503 from a proxy) is asked again
// instead of leaving the page blank. Every other spec runs on the bundle too, but for the tests that call fromSources.
import { allowConsoleError, expect, signIn, test, title } from "./helpers.js";

/** The scripts and stylesheets the page asks the server for, without those its cache already has. */
const files = (page) => {
  const asked = [];
  page.on("response", (res) => ["script", "stylesheet"].includes(res.request().resourceType()) && !res.fromServiceWorker() && asked.push(res));
  return asked;
};
const busy = { status: 508, contentType: "text/html", body: "<h1>508 Resource Limit Is Reached</h1>" };

/** Opens the console and waits until the page, after asking for itself again, is there whole: signing in before would type into a page about to be replaced. */
const opensByItself = async (page) => {
  await page.goto("/admin/", { waitUntil: "commit" });
  await page.waitForFunction(() => document.readyState === "complete" && document.querySelector(".login") && !sessionStorage.getItem("m-ai-a-admin-reloads"), null, { timeout: 20_000 });
};

test("a first visit asks for three files, compressed and kept for good; the next one takes them from the browser", async ({ page }) => {
  const asked = files(page);
  await signIn(page);
  const own = asked.filter((r) => new URL(r.url()).pathname.startsWith("/admin/"));
  expect(own.map((r) => new URL(r.url()).pathname.replace(/[0-9a-f]{10}/, "HASH")).sort()).toEqual(["/admin/console.HASH.css", "/admin/console.HASH.js", "/admin/theme.HASH.js"]);
  for (const r of own) {
    expect(r.headers()["cache-control"], r.url()).toContain("immutable");
    expect(r.headers()["content-encoding"], r.url()).toMatch(/^(br|gzip)$/);
  }
  await page.goto("/demo");
  await page.goto("/admin/");
  await expect(title(page)).toBeVisible();
  const kept = await page.evaluate(() => performance.getEntriesByType("resource").filter((e) => /\/admin\/(console|theme)\./.test(e.name)).map((e) => e.transferSize));
  expect(kept).toEqual([0, 0, 0]);
});

test("the console's script refused twice: the page asks again by itself and opens", async ({ page }) => {
  allowConsoleError(page, /508/);
  let refused = 0;
  await page.route(/\/admin\/console\.[0-9a-f]+\.js$/, (route) => (refused < 2 ? (refused++, route.fulfill(busy)) : route.continue()));
  await opensByItself(page);
  await signIn(page);
  expect(refused).toBe(2);
});

test("a stylesheet refused once: the page asks again, and opens with its look", async ({ page }) => {
  allowConsoleError(page, /508|MIME type/);
  let refused = 0;
  await page.route(/\/admin\/console\.[0-9a-f]+\.css$/, (route) => (refused < 1 ? (refused++, route.fulfill(busy)) : route.continue()));
  await opensByItself(page);
  await signIn(page);
  expect(refused).toBe(1);
  expect(await page.evaluate(() => [...document.styleSheets].some((s) => /console\./.test(s.href ?? "") && s.cssRules.length > 100))).toBe(true);
});

test("the script refused every time: the page says so in the reader's language, and its button opens it later", async ({ page }) => {
  allowConsoleError(page, /508/);
  await page.addInitScript(() => localStorage.getItem("m-ai-a-admin-lang") || localStorage.setItem("m-ai-a-admin-lang", "it"));
  let up = false;
  let refused = 0;
  await page.route(/\/admin\/console\.[0-9a-f]+\.js$/, (route) => (up ? route.continue() : (refused++, route.fulfill(busy))));
  await page.goto("/admin/", { waitUntil: "commit" });
  const said = page.getByRole("alert");
  await expect(said).toContainText("Il server è molto occupato", { timeout: 25_000 });
  // The first load and three more, then it stops asking.
  expect(refused).toBe(4);
  up = true;
  await said.getByRole("button", { name: "Riprova" }).click();
  await expect(page.locator(".login")).toBeVisible();
});

test("a page's data refused once: asked again, with no error on the page", async ({ page }) => {
  allowConsoleError(page, /508/);
  await signIn(page);
  let refused = 0;
  await page.route(/\/v1\/admin\/assistants(\?|$)/, (route) => (refused < 1 && route.request().method() === "GET" ? (refused++, route.fulfill(busy)) : route.continue()));
  await page.goto("/admin/#/assistants");
  await expect(page.locator("section.page:not(.pending) table, section.page:not(.pending) .card").first()).toBeVisible();
  expect(refused).toBe(1);
  await expect(page.locator(".toast.error, .notice.error")).toHaveCount(0);
});
