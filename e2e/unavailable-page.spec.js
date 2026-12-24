// The page that a person reads while the service does not answer (deploy/unavailable/unavailable.html), as what stands in
// front of the server gives it. Which front gives it, and when: scripts/check-fronts.sh.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { allowConsoleError, expect, expectAccessible, test } from "./helpers.js";

const html = readFileSync(join(import.meta.dirname, "..", "deploy", "unavailable", "unavailable.html"), "utf8");
const AWAY = "/a/page/of/the/service?id=1";
const html200 = { status: 200, contentType: "text/html", body: "<p>something on the way</p>" };
const json200 = (body) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });

/** `page` at AWAY, which gives the page until `back()`; /readyz gives `ready()`. `asked` counts both, `other` what else is asked. */
async function away(page, ready = () => ({ status: 503, contentType: "text/html", body: html })) {
  allowConsoleError(page, /Failed to load resource/);
  const seen = { page: 0, readyz: 0, other: [] };
  let answers = false;
  await page.route("**/*", (route) => {
    const { pathname, search } = new URL(route.request().url());
    if (pathname + search === AWAY) {
      seen.page++;
      return route.fulfill(answers ? { ...html200, body: "<title>Back</title><h1>The page itself</h1>" } : { status: 503, contentType: "text/html", body: html });
    }
    if (pathname === "/readyz") {
      const answer = ready(seen.readyz++);
      return answer ? route.fulfill(answer) : route.abort();
    }
    seen.other.push(pathname);
    return route.abort();
  });
  return { seen, back: () => (answers = true) };
}

/** The page's waits pass at once, without chance in them; `waits` reads how long each would have been, in seconds, over reloads too. */
async function atOnce(page) {
  await page.addInitScript(() => {
    Math.random = () => 0.5;
    const real = window.setTimeout;
    window.setTimeout = (fn, ms) => {
      // The longest a question may take.
      if (ms === 10_000) return real(fn, ms);
      sessionStorage.setItem("waits", JSON.stringify([...JSON.parse(sessionStorage.getItem("waits") ?? "[]"), ms / 1000]));
      return real(fn, 20);
    };
  });
  return () => page.evaluate(() => JSON.parse(sessionStorage.getItem("waits") ?? "[]"));
}

for (const [locale, heading, lang] of [
  ["it-IT", "Torniamo subito", "it"],
  ["en-GB", "Back soon", "en"],
  ["de-DE", "Back soon", "en"],
])
  test.describe(`a browser in ${locale}`, () => {
    test.use({ locale });
    test(`reads «${heading}»: one language, nothing else loaded, nothing that moves, readable in the light and in the dark`, async ({ page }) => {
      const { seen } = await away(page);
      await page.setViewportSize({ width: 360, height: 640 });
      await page.goto(AWAY);
      await expect(page.getByRole("heading")).toHaveText([heading]);
      await expect(page).toHaveTitle(heading);
      await expect(page.locator("html")).toHaveAttribute("lang", lang);
      // No name written in the page: its line leaves no gap either.
      await expect(page.locator(".brand")).toHaveCSS("display", "none");
      for (const colorScheme of ["light", "dark"]) {
        await page.emulateMedia({ colorScheme });
        await expectAccessible(page);
      }
      // The phone's text at 125 %, with a long name in the page's one line for it.
      await page.evaluate(() => {
        document.documentElement.style.fontSize = "20px";
        document.querySelector(".brand").textContent = "Amministrazione".repeat(4);
      });
      await expect(page.locator(".brand")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "nothing past the edge").toBe(true);
      expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
      expect(seen.other.filter((path) => path !== "/favicon.ico")).toEqual([]);
    });
  });

test("without JavaScript it says it in both languages, and asks the browser to load the address again", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await away(page);
  await page.goto(AWAY);
  await expect(page.getByRole("heading")).toHaveText(["Torniamo subito", "Back soon"]);
  await expect(page.locator('meta[http-equiv="refresh"]')).toHaveAttribute("content", "30");
  await context.close();
});

test("it asks at growing intervals, and loads the address again only once the service itself says that it is ready", async ({ page }) => {
  const waits = await atOnce(page);
  // A 503, a page with 200 from something on the way, JSON that says no, no answer; then the 503 again.
  const said = [{ status: 503, contentType: "text/html", body: html }, html200, json200({ status: "starting" }), null];
  let ready = 0;
  const { seen, back } = await away(page, (n) => (ready-- > 0 ? json200({ status: "ok" }) : n in said ? said[n] : said[0]));
  await page.goto(AWAY);
  await expect.poll(async () => (await waits()).length).toBeGreaterThanOrEqual(9);
  expect((await waits()).slice(0, 9)).toEqual([2, 3, 5, 8, 13, 20, 30, 30, 30]);
  expect(seen.page).toBe(1);

  // Ready twice, and the address still gives this page: loaded again each time, and the waits go on from where they were.
  ready = 2;
  await expect.poll(() => seen.page).toBe(3);
  const asked = seen.readyz;
  await expect.poll(() => seen.readyz).toBeGreaterThan(asked + 2);
  // Each time up to 3 seconds after it heard so, not together with every other page that did.
  expect(new Set((await waits()).slice(9))).toEqual(new Set([30, 1.5]));

  back();
  ready = 1;
  await expect(page.getByRole("heading")).toHaveText("The page itself");
  expect(new URL(page.url()).search).toBe("?id=1");
});

test("a page nobody looks at asks once a minute, and soon again when someone does", async ({ page }) => {
  const waits = await atOnce(page);
  await page.addInitScript(() => {
    window.seenNow = "hidden";
    Object.defineProperty(document, "visibilityState", { get: () => window.seenNow });
  });
  const { seen } = await away(page);
  await page.goto(AWAY);
  await expect.poll(async () => (await waits()).length).toBeGreaterThanOrEqual(3);
  expect(new Set(await waits())).toEqual(new Set([60]));
  const asked = seen.readyz;
  await page.evaluate(() => {
    const now = Date.now() + 6000;
    Date.now = () => now;
    window.seenNow = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(async () => (await waits()).includes(1)).toBe(true);
  await expect.poll(() => seen.readyz).toBeGreaterThan(asked);
});

test("«Try again now» loads the address again as it is, with what comes after the #", async ({ page }) => {
  const { seen, back } = await away(page);
  await page.goto(`${AWAY}#part`);
  await expect(page.getByRole("heading")).toHaveText("Back soon");
  back();
  await page.getByRole("link", { name: "Try again now" }).click();
  await expect(page.getByRole("heading")).toHaveText("The page itself");
  expect(seen.page).toBe(2);
  expect(new URL(page.url()).hash).toBe("#part");
});
